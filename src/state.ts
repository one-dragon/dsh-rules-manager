/**
 * Panel settings persistence.
 *
 * Lives beside the profile's plugin data rather than inside it, so the file
 * survives plugin upgrades. Shape follows the reference skills-manager's
 * state.json: a flat object of sources/skills toggles plus display options.
 */
import type { Stats } from 'node:fs'
import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, normalize, sep } from 'node:path'
import { isRulesEntryLocation, type RulesEntryLocation } from './panel.ts'

/**
 * One rule's override: the three states the user can pin.
 *
 * The panel offers four choices, and "follow the file" is the absence of an
 * entry rather than a fourth value — so clearing an override deletes the key,
 * and an old state.json with no overrides reads exactly like one whose user
 * never pinned anything.
 */
export type RuleOverride = 'always' | 'requested' | 'off'

/** Whether a value read off disk is one of the three overrides this build knows. */
export function isRuleOverride(value: unknown): value is RuleOverride {
  return value === 'always' || value === 'requested' || value === 'off'
}

export interface ManagerState {
  readonly version: 2
  /** Per-source enable switches, keyed by `RuleSource.key`. */
  readonly sources: Record<string, boolean>
  /**
   * Per-rule overrides, keyed by source then by absolute rule-file path.
   *
   * Two levels for the same reason `sources` is keyed that way: the outer key is
   * `scopedKey(sourceKey, scope)`, so one tier's overrides are its own, and the
   * inner key is the rule file's absolute path — the only stable id a rule has
   * (its name comes from the file and is not unique) — run through
   * `overrideKey`, so one file has one key whatever spelling named it.
   */
  readonly overrides: Record<string, Record<string, RuleOverride>>
  /** Where the entry appears: settings only, sidebar only, or both. */
  readonly entryLocation: RulesEntryLocation
  /** Budget overrides; absent means use the built-in default. */
  readonly budgets: Record<string, number>
}

/**
 * Deployment-time override set by the plugin entry from `config.stateDir`.
 *
 * Precedence, highest first: this override (set only when a deployment
 * **explicitly** pins `config.stateDir`), `DSH_RULES_MANAGER_HOME`, then
 * `<home>/.dsh/rules-manager`. The environment variable therefore works in a
 * real deployment, and a test or a one-off run can redirect state without a
 * config block.
 */
let configuredDir: string | null = null

export function setStateDir(dir: string): void {
  configuredDir = dir === '' ? null : dir
}

function stateDir(): string {
  return configuredDir ?? process.env['DSH_RULES_MANAGER_HOME'] ?? join(homedir(), '.dsh', 'rules-manager')
}

export function statePath(): string {
  return join(stateDir(), 'state.json')
}

export function defaultState(): ManagerState {
  return { version: 2, sources: {}, overrides: {}, entryLocation: 'both', budgets: {} }
}

/**
 * Hard ceiling on the size of one state.json.
 *
 * A state file is switches and budgets — a few kilobytes at the very most — so
 * a megabyte is already two orders of magnitude past anything a settings file
 * needs. Anything larger is not a settings file, and must not be parsed: a
 * stray or hostile file could otherwise make the panel allocate a huge string
 * and run JSON.parse over it on every read.
 */
export const STATE_MAX_BYTES = 1_048_576

/**
 * The file as read, before anything in it is trusted.
 *
 * `sources` and `budgets` keep their declared types because every consumer only
 * compares them against `false` or a number, so a wrong type is inert.
 * `overrides` and `disabled` are `unknown`: they are walked, and their keys and
 * values become lookup ids, so each entry is checked before it is kept.
 */
interface StoredState {
  readonly sources?: Record<string, boolean>
  readonly budgets?: Record<string, number>
  readonly overrides?: unknown
  readonly disabled?: unknown
  readonly entryLocation?: unknown
}

/**
 * The legacy v1 `disabled` map, with every unusable entry dropped.
 *
 * Only the migration below reads this: a file written before the override layer
 * recorded "off" as a list of paths per source. Non-arrays and non-string paths
 * are discarded rather than trusted, because each path becomes a lookup key.
 */
function readDisabled(raw: unknown): Record<string, readonly string[]> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
  const out: Record<string, readonly string[]> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(value)) continue
    out[key] = value.filter((path): path is string => typeof path === 'string')
  }
  return out
}

/**
 * The v2 `overrides` map, with every unusable entry dropped.
 *
 * A source key is kept even when nothing inside it survives: an empty map under
 * a scoped key is meaningful — it says "this tier has no overrides of its own"
 * and stops the read from falling back to the legacy bare key. `overrideFor` in
 * `rule-state.ts` is what gives that empty map its meaning.
 *
 * A tier has to be a plain object. An array is not one even though
 * `typeof [] === 'object'`, and letting one through would be two bugs in one:
 * an empty array would stand in for the stored decision that `{}` is, and an
 * array holding a legal state would fabricate an override at the index "0".
 */
function readOverrides(raw: unknown): Record<string, Record<string, RuleOverride>> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
  const out: Record<string, Record<string, RuleOverride>> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
    const tier: Record<string, RuleOverride> = {}
    for (const [path, override] of Object.entries(value as Record<string, unknown>)) {
      // Re-keyed on the way in: a file a user hand-edited may spell a path the
      // way its own filesystem hands it out, and the lookup has to agree.
      if (isRuleOverride(override)) tier[overrideKey(path)] = override
    }
    out[key] = tier
  }
  return out
}

/**
 * Read state, falling back to defaults on any error rather than throwing.
 *
 * v1 files are migrated on the way out, never on disk: every path in
 * `disabled[K]` becomes `overrides[K][path] = 'off'`. An explicit v2 override for
 * the same path wins over the legacy list, so a file carrying both reads as the
 * user wrote it, and `writeState` then persists v2 only.
 */
export async function readState(): Promise<ManagerState> {
  try {
    const raw = await fs.readFile(statePath(), 'utf8')
    // Size first: an oversized file is refused before it is parsed at all.
    if (Buffer.byteLength(raw, 'utf8') > STATE_MAX_BYTES) return defaultState()
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return defaultState()
    const candidate = parsed as StoredState
    const overrides = readOverrides(candidate.overrides)
    for (const [key, paths] of Object.entries(readDisabled(candidate.disabled))) {
      const tier = overrides[key] ?? {}
      for (const path of paths) {
        // Explicit v2 wins: the legacy list is only the starting point. Both
        // spellings are consulted, because a file written by an older build
        // recorded whichever one its scan produced that day.
        const target = overrideKey(path)
        if (tier[target] === undefined && tier[path] === undefined) tier[target] = 'off'
      }
      overrides[key] = tier
    }
    return {
      version: 2,
      sources: candidate.sources ?? {},
      overrides,
      // Checked, not defaulted: the file is hand-editable, and a typo used to
      // travel through this read into the panel, where a location no branch
      // matched registered the entry into no slots at all and the panel simply
      // disappeared. `both` keeps it reachable so the typo can be corrected.
      entryLocation: isRulesEntryLocation(candidate.entryLocation) ? candidate.entryLocation : 'both',
      budgets: candidate.budgets ?? {},
    }
  } catch {
    return defaultState()
  }
}

/**
 * Refuse to write through a symbolic link.
 *
 * `rename` would happily replace the link itself, silently discarding the
 * indirection the user set up (and pointing the next write somewhere else).
 * The check runs before the temp file exists, so a refusal leaves the
 * directory — and any existing state.json — byte for byte as it was.
 */
async function assertNotSymlink(target: string): Promise<void> {
  let info: Stats
  try {
    info = await fs.lstat(target)
  } catch (error) {
    // Nothing at the target yet is the normal first-write case. Every other
    // lstat failure (a parent that is not a directory, a permission problem) is
    // a real write failure and is re-thrown rather than swallowed here.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  if (info.isSymbolicLink()) {
    throw new Error(`refusing to write ${basename(target)}: the target is a symbolic link`)
  }
}

/**
 * Write state atomically enough for a settings file: temp then rename.
 *
 * Always the v2 shape. The legacy `disabled` field is never written, so a file
 * this plugin touches stops carrying it the first time the settings change.
 */
export async function writeState(state: ManagerState): Promise<void> {
  const target = statePath()
  await assertNotSymlink(target)
  await fs.mkdir(dirname(target), { recursive: true })
  const temp = `${target}.tmp`
  await fs.writeFile(temp, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  await fs.rename(temp, target)
}

/** The tier a switch belongs to, when the caller knows one. */
export type Scope = 'user' | 'project'

/**
 * The key one source's switches are stored under.
 *
 * With a scope, `<scope>:<key>` — the same id the panel's `sourceId` builds, so
 * both halves address a tier identically. Without one, the bare key: what every
 * state file written before scoping holds, and what a client that sends no
 * scope still addresses.
 */
export function scopedKey(key: string, scope?: Scope): string {
  return scope === undefined ? key : `${scope}:${key}`
}

/**
 * The key one rule file's override is stored and looked up under.
 *
 * A path is not one string. Windows hands the same file out with a long or an
 * 8.3 short name, a drive letter in either case, and separators in either
 * direction; macOS reaches one file through more than one spelling too. A pin is
 * a decision about a file, so the key folds the differences the filesystem
 * itself does not distinguish: separator runs, `.` and `..` segments, and — on
 * Windows, where case is not meaningful — letter case.
 *
 * Without this, a state file written through one spelling silently stopped
 * matching a scan that spelled the path another way: the pin was in the file,
 * the panel showed the control, and the rule quietly kept following the file.
 * That is the failure mode worth the function.
 *
 * Separators fold to `/` on every platform, so a key reads the same whichever way
 * the path arrived — and a POSIX-looking path in a test keeps its meaning on
 * Windows. Case is kept on POSIX: it is meaningful there, and two files really
 * can differ by it. Aliases that resolve to a different string rather than a
 * different spelling — a symlink, an 8.3 short name, a `subst` drive — are still
 * two keys; the scan resolves the project directory once, so the plugin's own
 * rows carry that one spelling.
 */
export function overrideKey(path: string): string {
  // `normalize('')` is '.', which would invent a path out of an empty key. An
  // empty key stays empty — and stays as unusable as the reader left it.
  if (path === '') return ''
  const folded = normalize(path).replaceAll(sep, '/')
  return process.platform === 'win32' ? folded.toLowerCase() : folded
}

/**
 * Whether a source is enabled; absent means enabled.
 *
 * A scoped entry wins when present, so one tier's switch is its own; otherwise
 * the legacy bare entry still decides, so an existing state.json keeps working.
 */
export function isSourceEnabled(state: ManagerState, key: string, scope?: Scope): boolean {
  if (scope !== undefined) {
    const scoped = state.sources[scopedKey(key, scope)]
    if (scoped !== undefined) return scoped
  }
  return state.sources[key] !== false
}

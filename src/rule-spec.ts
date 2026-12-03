/**
 * Where a generated rule file goes, what it may say, and its exact bytes.
 *
 * The new-rule wizard's first half is pure text. Given a convention and a tier,
 * this module answers the absolute destination, which of the three creation
 * states (always / requested / off) that destination can express, the bytes to
 * paste, and whether a proposed file name is usable. It never opens a file for
 * writing: the plugin's read-only promise (see the repository AGENTS.md) still
 * holds, and the write path is a separate, later ticket
 * (docs/work/new-rule-wizard/issues/03-direct-write.md).
 *
 * Destinations are read out of `SOURCES` (src/scan.ts:44-371) rather than
 * copied, so a convention that moves its directory moves this module with it.
 * The one table written by hand is the family map below, because the scan table
 * records where a source lives, not the frontmatter vocabulary it shares with
 * its siblings (docs/work/new-rule-wizard/spec.md, "写入家族").
 */
import { join } from 'node:path'
import { SOURCES } from './scan.ts'
import type {
  RuleDraft,
  RuleFileNameError,
  RuleFileNameResult,
  RuleWriteFamily,
  RuleWriteSource,
  RuleWriteStates,
  RuleWriteTarget,
} from './panel.ts'
import type { RuleScope, RuleSource } from './types.ts'

/** A line break, spelled without an escape so this file reads as the bytes it emits. */
const NEWLINE = String.fromCharCode(10)

/** A carriage return, dropped before a frontmatter value is folded to one line. */
const CARRIAGE_RETURN = String.fromCharCode(13)

/** A Windows path separator, kept out of file names so a name cannot leave its target. */
const BACKSLASH = String.fromCharCode(92)

/** The state sets the three vocabularies can express; shared so calls allocate none. */
const ALWAYS: RuleWriteStates = ['always']
const ALWAYS_REQUESTED: RuleWriteStates = ['always', 'requested']
const REQUESTED_OFF: RuleWriteStates = ['requested', 'off']
const ALWAYS_OFF: RuleWriteStates = ['always', 'off']
const ALL_STATES: RuleWriteStates = ['always', 'requested', 'off']

/**
 * Which generation family each source renders through.
 *
 * The membership is docs/work/new-rule-wizard/spec.md:37-46. It is keyed by
 * source key, never by path: the paths live in `SOURCES` alone, and
 * tests/rule-spec.spec.ts walks all 22 keys and asserts the family of each, so a
 * new convention cannot arrive without one.
 */
const FAMILY_OF_SOURCE: Readonly<Record<string, RuleWriteFamily>> = {
  codebuddy: 'S1',
  cursor: 'S1',
  trae: 'S1',
  'trae-cn': 'S1',
  agents: 'S2',
  antigravity: 'S2',
  devin: 'S2',
  windsurf: 'S2',
  qoder: 'S2',
  'qoder-cn': 'S2',
  continue: 'S3',
  claude: 'S4',
  cline: 'S4',
  copilot: 'S5',
  kiro: 'S6',
  augment: 'S7',
  aiassistant: 'S8',
  roo: 'S9',
  junie: 'S9',
  amazonq: 'S9',
  tabnine: 'S9',
  lingma: 'S9',
}

/** Windows reserves these device names, with or without an extension. */
// https://learn.microsoft.com/en-us/windows/win32/fileio/naming-a-file
const RESERVED_NAMES: ReadonlySet<string> = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9',
])

/** The longest single path component the supported filesystems accept. */
const MAX_FILE_NAME = 255

/** The generation family of a source; every `SOURCES` key is in the map above. */
function familyOf(source: RuleSource): RuleWriteFamily {
  return FAMILY_OF_SOURCE[source.key]!
}

/**
 * Whether the convention has a home-directory *directory* at all.
 *
 * Only the directory fields count: a convention whose only home-directory
 * location is a single-file root (Windsurf's
 * `~/.codeium/windsurf/memories/global_rules.md`) has no user-tier target the
 * wizard could write into, and `writeSources` must not advertise one.
 */
function hasUserTier(source: RuleSource): boolean {
  return source.userPath !== undefined || (source.userPaths?.length ?? 0) > 0
}

/** Whether the convention has a project *directory* at all; same rule as above. */
function hasProjectTier(source: RuleSource): boolean {
  return source.projectDir !== undefined || (source.projectDirs?.length ?? 0) > 0
}

/**
 * Every convention the wizard can generate for, in scan order.
 *
 * `userScoped` and `projectScoped` are computed from the same directory
 * fields `writeTargets` walks, so the list the panel shows and the targets the
 * wizard offers cannot disagree — a source that has no directory in a tier
 * reports that tier as unscoped rather than offering an empty list.
 */
export function writeSources(): readonly RuleWriteSource[] {
  return SOURCES.map((source) => ({
    key: source.key,
    label: source.label,
    family: familyOf(source),
    userScoped: hasUserTier(source),
    projectScoped: hasProjectTier(source),
  }))
}

/** A path a source declares either literally or as a function of the environment. */
type DeclaredPath = string | ((env: NodeJS.ProcessEnv) => string)

/** A literal path stays as written; a function entry is asked for its path. */
function resolveDeclared(declared: DeclaredPath, env: NodeJS.ProcessEnv): string {
  return typeof declared === 'function' ? declared(env) : declared
}

/**
 * The project-level directory names a source declares, in scan order.
 *
 * These are the two fields the scan's project walk reads (src/scan.ts:482-488).
 * That helper is not exported, so the walk is repeated here rather than edited
 * into the scan module.
 */
function projectDirectories(source: RuleSource): readonly string[] {
  return [
    ...(source.projectDir === undefined ? [] : [source.projectDir]),
    ...(source.projectDirs ?? []),
  ]
}

/**
 * A directory target: the wizard may name a new file inside it.
 *
 * The default extension is the source's own suffix when it has one, because
 * Copilot only reads `*.instructions.md` (src/scan.ts:213-233, and the suffix
 * filter at src/scan.ts:623-631), then `.md` when the source reads it, then the
 * one extension the source does read (Cursor reads only `.mdc`,
 * src/scan.ts:62-71). A user-given extension is still checked against
 * `extensions`, so this default never widens what the source accepts.
 */
function directoryTarget(
  source: RuleSource,
  family: RuleWriteFamily,
  scope: RuleScope,
  path: string,
): RuleWriteTarget {
  const suffix = source.suffixes?.[0]
  return {
    sourceKey: source.key,
    label: source.label,
    family,
    scope,
    path,
    extension: suffix ?? (source.extensions.includes('.md') ? '.md' : source.extensions[0]!),
    suffix,
    extensions: source.extensions,
  }
}

/**
 * Every place a new rule file for this convention could go.
 *
 * `projectRoot` is the directory `findProjectRoot` returned
 * (src/scan.ts:714-732). It is null when no project root was found, and then the
 * project tier is empty rather than relative to the current directory: the scan
 * gates its project walk the same way (src/scan.ts:482-488), so the wizard
 * offers exactly what the scan would read back. Paths in both tiers are
 * absolute, because the user tier resolves through the home directory and the
 * project tier through the root.
 *
 * Only directories are returned. The single-file roots a convention declares in
 * `userFiles` / `projectFiles` are read whole and always-on by the scan
 * (src/scan.ts:651-659), so a rule added there could only be appended to text
 * every rule in that convention shares; the wizard creates independent rules
 * instead (docs/work/new-rule-wizard/spec.md, "为什么不支持单文件根").
 *
 * A `sourceKey` no convention uses returns nothing; the caller words that case.
 */
export function writeTargets(
  sourceKey: string,
  scope: RuleScope,
  projectRoot: string | null = null,
  env: NodeJS.ProcessEnv = process.env,
): readonly RuleWriteTarget[] {
  const source = SOURCES.find((candidate) => candidate.key === sourceKey)
  if (source === undefined) return []
  const family = familyOf(source)
  const targets: RuleWriteTarget[] = []
  if (scope === 'user') {
    for (const declared of [source.userPath, ...(source.userPaths ?? [])]) {
      if (declared === undefined) continue
      targets.push(directoryTarget(source, family, scope, resolveDeclared(declared, env)))
    }
    return targets
  }
  if (projectRoot === null) return []
  for (const declared of projectDirectories(source)) {
    targets.push(directoryTarget(source, family, scope, join(projectRoot, declared)))
  }
  return targets
}

/**
 * The creation states this target can express, in panel order.
 *
 * `off` is the same one-row spelling everywhere — `enabled: false` — because
 * that is the key this plugin's parser reads (src/parse.ts:311) and the one
 * CodeBuddy's own `.mdc` files already carry. A vendor that does not know the
 * key may still load the file in its own editor; the promise this row makes is
 * about what DSH injects, and the panel says so next to the choice.
 *
 * The exclusions are the point of the family table
 * (docs/work/new-rule-wizard/spec.md, "写入家族"):
 *
 * - The pure-markdown conventions (family S9: roo's directory, junie, amazonq,
 *   tabnine, lingma) document no frontmatter vocabulary at all, which is why
 *   their sources carry `emptyRuleType: 'always'` and an empty file derives
 *   always (src/scan.ts:155-172, :234-244, :245-256, :257-266, :297-307, and the
 *   derivation at src/parse.ts:387-401). A fence written into one of those files
 *   would be read as rule text by the vendor, so they are always-on only.
 * - Copilot (S5) documents no always-on key for a rules directory: a file there
 *   is either requestable through `applyTo` or carries no frontmatter
 *   (src/scan.ts:200-233).
 * - Augment's user tier ignores frontmatter and is always_apply
 *   (src/scan.ts:350-369, src/types.ts:178-187), so it offers always or off —
 *   `enabled` is not a state key and stays readable there.
 *
 * Claude Code and Cline (S4) document `paths` and nothing else — a rule without
 * it is loaded at launch, a rule with it is path-scoped
 * (https://docs.claude.com/en/docs/claude-code/memory,
 * https://docs.cline.bot/features/cline-rules) — which is why their `always`
 * renders as no frontmatter at all, and the rest of the families take all three.
 */
export function availableStates(target: RuleWriteTarget): RuleWriteStates {
  if (target.family === 'S9') return ALWAYS
  if (target.family === 'S5') return REQUESTED_OFF
  if (target.family === 'S7' && target.scope === 'user') return ALWAYS_OFF
  return ALL_STATES
}

/**
 * The exact bytes of the rule file for this target and draft.
 *
 * The file is its frontmatter fence followed by the body, except where the
 * family has no fence to write: a family with no vocabulary (S9) and the
 * always-on forms that are spelled as silence (S4, Augment's user tier) are the
 * body alone, because a fence there would either be read as rule text by the
 * vendor or earn the agent's "tier overridden" style of diagnostic
 * (src/parse.ts:354-361, :387-401). Rows are emitted in the order the vendor's
 * own examples show, and a row a state cannot be expressed without throws
 * instead of writing a file the agent will not load (src/parse.ts:404-406).
 */
export function renderRuleFile(target: RuleWriteTarget, input: RuleDraft): string {
  if (!availableStates(target).includes(input.state)) {
    throw new Error(
      target.label +
        ' 的这个落点不能表达「' +
        input.state +
        '」档位：' +
        availableStates(target).join(' / '),
    )
  }
  const rows = frontmatterRows(target, input)
  if (rows.length === 0) return input.body
  return ['---', ...rows, '---', ''].join(NEWLINE) + input.body
}

/**
 * The frontmatter lines a family writes for a state.
 *
 * One case per family, each returning rows in the vendor's documented spelling:
 * `alwaysApply` (S1), `trigger` (S2), `name` + `alwaysApply` (S3),
 * `paths` (S4), `applyTo` (S5), `inclusion` +
 * `fileMatchPattern` (S6), `type` (S7), `type: always on` + `pattern` (S8),
 * and nothing at all for S9. `off` is the same `enabled: false` row for every
 * family — no state key is added beside it, so a file created as 停用 differs
 * from the same file created as 常驻 by exactly that one row. The vocabulary is
 * docs/work/new-rule-wizard/spec.md, "写入家族", and, for the spellings this
 * plugin reads back, src/parse.ts:280-298, :326-335, :368-374.
 */
function frontmatterRows(target: RuleWriteTarget, input: RuleDraft): readonly string[] {
  switch (target.family) {
    case 'S1':
      if (input.state === 'always') {
        return [...optionalRow('description', input.description), 'alwaysApply: true']
      }
      if (input.state === 'requested') return [requiredRow('description', input.description, target)]
      return ['enabled: false']
    case 'S2':
      if (input.state === 'always') return ['trigger: always_on']
      if (input.state === 'requested') {
        return ['trigger: model_decision', ...optionalRow('description', input.description)]
      }
      return ['enabled: false']
    case 'S3':
      if (input.state === 'always') {
        return [
          requiredRow('name', input.name, target),
          ...optionalRow('description', input.description),
          'alwaysApply: true',
        ]
      }
      if (input.state === 'requested') {
        return [
          requiredRow('name', input.name, target),
          requiredRow('description', input.description, target),
        ]
      }
      return ['enabled: false']
    case 'S4':
      // Claude Code and Cline carry the conditional state in a `paths` list and
      // document nothing else: "Rules without paths frontmatter are loaded at
      // launch with the same priority as .claude/CLAUDE.md"
      // (https://docs.claude.com/en/docs/claude-code/memory), and Cline's
      // conditional rules "use YAML frontmatter at the top of your rule files"
      // with that same list (https://docs.cline.bot/features/cline-rules).
      // Neither documents an `alwaysApply` key and neither can express a manual
      // state from a file, so `always` is no frontmatter at all and
      // `availableStates` refuses the third state rather than writing a file the
      // convention would load anyway.
      if (input.state === 'always') return []
      if (input.state === 'off') return ['enabled: false']
      return pathsRows(input.glob ?? '', target)
    case 'S5':
      if (input.state === 'requested') return [requiredRow('applyTo', input.glob ?? '', target)]
      return ['enabled: false']
    case 'S6':
      if (input.state === 'always') return ['inclusion: always']
      if (input.state === 'requested') {
        return [
          'inclusion: fileMatch',
          requiredRow('fileMatchPattern', input.glob ?? '', target),
        ]
      }
      return ['enabled: false']
    case 'S7':
      // Augment's user tier is always_apply whatever the file says
      // (src/scan.ts:350-369, src/types.ts:178-187), and declaring a type there
      // would earn a "tier overridden" diagnostic (src/parse.ts:354-361), so the
      // user tier renders as plain markdown. The stop row is not a state key, so
      // it is the one row that tier still carries.
      if (input.state === 'off') return ['enabled: false']
      if (target.scope === 'user') return []
      if (input.state === 'always') return ['type: always_apply']
      return ['type: agent_requested']
    case 'S8':
      if (input.state === 'always') return ['type: always on']
      if (input.state === 'off') return ['enabled: false']
      return [requiredRow('pattern', input.glob ?? '', target), ...optionalRow('description', input.description)]
    case 'S9':
      return []
  }
}

/**
 * The `paths` block list an S4 conditional rule is scoped to.
 *
 * Both conventions write it as a YAML list, one quoted glob per row
 * (https://docs.claude.com/en/docs/claude-code/memory,
 * https://docs.cline.bot/features/cline-rules), and the plugin's own parser
 * reads that form back through its block-list support (src/parse.ts:196-204,
 * :326-331), so a rule this wizard writes is a requested rule when it is read
 * again. Commas separate several globs, the way Copilot's own `applyTo` does.
 */
function pathsRows(globs: string, target: RuleWriteTarget): readonly string[] {
  const entries = globs
    .split(',')
    .map((entry) => scalar(entry))
    .filter((entry) => entry !== '')
  if (entries.length === 0) {
    throw new Error(target.label + ' 的「paths」不能为空，否则这个档位写不进文件')
  }
  return ['paths:', ...entries.map((entry) => '  - "' + entry + '"')]
}

/** `key: value` when the value says something, and no row when it is blank. */
function optionalRow(key: string, value: string): readonly string[] {
  const text = scalar(value)
  return text === '' ? [] : [key + ': ' + text]
}

/**
 * `key: value` for a value the state cannot be expressed without.
 *
 * A blank description on a requestable rule or a blank glob on a pattern would
 * produce a file that names a state it does not carry (src/parse.ts:404-406),
 * so rendering refuses and the panel shows why.
 */
function requiredRow(key: string, value: string, target: RuleWriteTarget): string {
  const text = scalar(value)
  if (text === '') {
    throw new Error(target.label + ' 的「' + key + '」不能为空，否则这个档位写不进文件')
  }
  return key + ': ' + text
}

/**
 * One frontmatter value: every line trimmed, and the lines joined by a space.
 *
 * A frontmatter value has to stay on one line, so a title typed with a line
 * break becomes one value instead of splitting the fence in two.
 */
function scalar(value: string): string {
  return value
    .split(CARRIAGE_RETURN)
    .join('')
    .split(NEWLINE)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .join(' ')
}

/**
 * The file name the wizard would write, or the reason it refuses.
 *
 * The draft's own name is the default, normalized so it is one path component:
 * no separators, no parent-directory walk, no hidden file (the scan skips any
 * entry whose name starts with a dot, src/scan.ts:617, so a hidden rule would
 * be written and never read back), no Windows device name, and no more than one
 * path component's worth of characters. The extension is forced per target
 * (docs/work/new-rule-wizard/spec.md, "落点与文件名"): an extension the target would not
 * read is refused with a message instead of being rewritten behind the user's
 * back.
 */
export function fileNameFor(target: RuleWriteTarget, input: RuleDraft): RuleFileNameResult {
  const raw = scalar(input.fileName ?? input.name)
  if (raw === '') return invalid('empty', '文件名为空')
  if (raw.includes('/') || raw.includes(BACKSLASH)) {
    return invalid('separator', '文件名不能包含路径分隔符')
  }
  if (raw.includes('..')) return invalid('parent-directory', '文件名不能包含 ..')
  if (raw.startsWith('.')) {
    return invalid('hidden-name', '文件名不能以 . 开头，扫描会跳过隐藏文件')
  }
  const stem = raw.split('.')[0] ?? ''
  if (RESERVED_NAMES.has(stem.toUpperCase())) {
    return invalid('reserved-name', '「' + raw + '」是 Windows 保留设备名')
  }
  const lower = raw.toLowerCase()
  let fileName: string
  if (raw.lastIndexOf('.') > 0) {
    const accepted =
      target.extensions.some((extension) => lower.endsWith(extension)) &&
      (target.suffix === undefined || lower.endsWith(target.suffix))
    if (!accepted) {
      return invalid(
        'extension',
        '这个落点只接受 ' + (target.suffix ?? target.extensions.join(' / ')) + ' 结尾的文件名',
      )
    }
    fileName = raw
  } else {
    fileName = raw + target.extension
  }
  if (fileName.length > MAX_FILE_NAME) {
    return invalid('too-long', '文件名超过 ' + MAX_FILE_NAME + ' 个字符')
  }
  return { ok: true, fileName }
}

/** A refusal the panel can word, with the coded reason alongside the message. */
function invalid(code: RuleFileNameError, message: string): RuleFileNameResult {
  return { ok: false, code, message }
}

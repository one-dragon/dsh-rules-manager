/**
 * The override layer: the one place a user's "always / requested / off" pin is
 * resolved into the rule list the host injects, bills and shows.
 *
 * Three consumers need the same answer — the injection block, the cost model
 * and the panel row — and they used to answer "is this rule off?" separately.
 * Resolving here instead keeps them from disagreeing: a rule cannot be resident
 * in the injected text and still billed, or shown, as on demand.
 */
import type { ManagerState, RuleOverride, Scope } from './state.ts'
import { overrideKey, scopedKey } from './state.ts'
import type { Rule } from './types.ts'

export type { RuleOverride } from './state.ts'

/**
 * One tier's answer for one file, in both spellings: the normalized key this
 * build writes, then the exact path a file written by an earlier build holds.
 */
function pinnedIn(tier: Record<string, RuleOverride> | undefined, path: string): RuleOverride | null {
  if (tier === undefined) return null
  return tier[overrideKey(path)] ?? tier[path] ?? null
}

/**
 * The override in force for one rule, or null when the file decides.
 *
 * Scoped-then-bare, the same priority `isSourceEnabled` uses: a scoped map that
 * exists decides on its own, so one tier's overrides are its own and an empty
 * scoped map is not silently backfilled from the bare key. Only a tier with no
 * map of its own falls back to the key every pre-scoping state file holds.
 *
 * The path is matched through `overrideKey` first and by its exact spelling
 * second, so a state file written by an earlier build — or by hand — still
 * decides, whatever spelling of the same file it recorded.
 */
export function overrideFor(
  state: ManagerState,
  key: string,
  path: string,
  scope?: Scope,
): RuleOverride | null {
  if (scope !== undefined) {
    const tier = state.overrides[scopedKey(key, scope)]
    if (tier !== undefined) return pinnedIn(tier, path)
  }
  return pinnedIn(state.overrides[key], path)
}

/**
 * The rule as the override layer leaves it, or null when nothing applies.
 *
 * `off` removes the rule outright, which is why the return type carries null:
 * every caller already has to handle "no rule here", and folding the override
 * into the rule's own `enabled` flag would leave a rule that is off in state
 * and on in a later render step.
 *
 * `always` and `requested` rewrite `type` and force `enabled: true`. Forcing it
 * is deliberate: the frontmatter's `enabled: false` is exactly the case the
 * override exists to beat, and a rule the user pinned to always must not stay
 * hidden because the file says so. With no override the rule is returned
 * unchanged, so a file-disabled rule is still skipped by the renderer — the
 * override only ever adds a decision, never removes one.
 */
export function applyOverride(rule: Rule, state: ManagerState): Rule | null {
  const override = overrideFor(state, rule.sourceKey, rule.path, rule.scope)
  if (override === null) return rule
  if (override === 'off') return null
  return { ...rule, type: override, enabled: true }
}

/**
 * Set or clear one override, returning a new state.
 *
 * A new object rather than a mutation: the same state is read by several
 * consumers in one request, and a mutation mid-request would let the injection
 * block and the panel row see different worlds.
 *
 * Clearing `null` deletes the path but keeps the (possibly now empty) tier map.
 * That empty map is what tells {@link overrideFor} this tier has nothing of its
 * own, so clearing a scoped override does not resurrect a bare `off` left in the
 * file by an older version — which is the difference between "restore the file's
 * own state" and "turn the rule off again".
 */
export function withOverride(
  state: ManagerState,
  key: string,
  path: string,
  value: RuleOverride | null,
  scope?: Scope,
): ManagerState {
  const storeKey = scopedKey(key, scope)
  const tier: Record<string, RuleOverride> = { ...(state.overrides[storeKey] ?? {}) }
  const target = overrideKey(path)
  // One file, one entry: any other spelling of the same path is the same pin, so
  // it goes with the write. On a set that keeps an older spelling from shadowing
  // the new value; on a clear it is what stops a cleared pin from coming back
  // through the spelling the user never saw.
  for (const existing of Object.keys(tier)) {
    if (existing !== target && overrideKey(existing) === target) delete tier[existing]
  }
  if (value === null) delete tier[target]
  else tier[target] = value
  return { ...state, overrides: { ...state.overrides, [storeKey]: tier } }
}

/**
 * The paths in one scan that the user explicitly pinned to on-demand.
 *
 * Resolved from every scanned rule, not from the already-filtered list: the pin
 * is a decision about a file, and whether that file's source happens to be on is
 * a separate switch the user may flip later.
 */
export function demandedPaths(rules: readonly Rule[], state: ManagerState): ReadonlySet<string> {
  const demanded = new Set<string>()
  for (const rule of rules) {
    if (overrideFor(state, rule.sourceKey, rule.path, rule.scope) === 'requested') demanded.add(rule.path)
  }
  return demanded
}

/**
 * An attachment set with every explicitly on-demand rule removed.
 *
 * A user who pinned `requested` asked for the rule's index line, not its body;
 * letting the session's file touches promote it to resident would silently
 * reverse that choice on the first matching edit. Removing here, where both the
 * rendered block and the panel rows get their set, is what keeps the promise
 * from holding in one view and not the other.
 */
export function withoutDemanded(
  attached: ReadonlySet<string>,
  demanded: ReadonlySet<string>,
): ReadonlySet<string> {
  if (demanded.size === 0) return attached
  return new Set([...attached].filter((path) => !demanded.has(path)))
}

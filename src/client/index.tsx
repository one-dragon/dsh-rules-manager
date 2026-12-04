/**
 * Browser entry: the settings section, the sidebar entry, and the main panel.
 *
 * The client half must **return a plugin object**, not a bag of named exports:
 * DSH's own loader rejects anything else.
 * \`dsh-cordis-client-runner/src/client/evaluator.ts\` guards the closure's
 * return value with \`isDynamicCordisPlugin\` and throws
 * "client half must \`return\` a plugin: a function, or an object with an
 * \`apply(ctx)\` method" otherwise. Without an \`apply\` export every
 * registration below is dead code: no settings section, no sidebar entry.
 *
 * \`inject\` lists only \`slots\`. Cordis has no optional-dependency syntax
 * (\`docs/cordis-tutorial/03-services.zh.md\`): a missing injected service
 * unmounts the whole plugin, so \`locale\` — a nice-to-have — is probed at
 * use time through \`ctx.get('locale')\` instead.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import { installPanelStyles } from './styles.ts'
import { BRAND_ICONS } from './brand-icons.ts'
import { ENTRY_ROUTE, RULES_ROUTE, isRulesEntryLocation, resolveUrl, type RuleCreateRefusal, type RuleCreateRequest, type RuleCreatedFile, type RuleDiagnosticRow, type RuleDraft, type RuleDraftState, type RulePreviewRequest, type RulePreviewResult, type RuleRow, type RuleSourceRow, type RulesAction, type RulesEntryLocation, type RulesPayload, type RuleWriteSource, type RuleWriteTargetRow } from '../panel.ts'
import {
  choiceOf, costReport, disabledReasonKey, filterByScope, filterRules, format, groupBySource, noteKeyOf, optimistic,
  overrideOf, residentTokens, ruleCost, ruleSourceId, scopeIn, sortByCost, sourceId, sourceKeyOf, statusCounts, statusIn,
  statusOf, tabStep, totalResidentTokens, type SourceGroup, type ScopeTab, type StatusTab,
} from './group.ts'

// Re-exported so the existing tests and any consumer keep resolving them here.
export { filterRules, residentTokens, groupBySource, sortByCost, totalResidentTokens, statusOf, statusCounts, optimistic, scopeIn }

// Re-exported so a consumer of the browser entry finds the contract here too.
export { RULES_ROUTE }
export type { RuleRow, RuleSourceRow, RulesAction, RulesPayload }

const SECTION_ID = 'dsh-rules-manager'
const PANEL_ID = 'dsh-rules-manager'
const NS = 'dshRulesManager'

/** Every slot the entry can live in, in registration order. */
const FOUR_SLOTS: readonly string[] = ['settings.section', 'settings.section.icon', 'sidebar.panellist', 'main']

/** The layouts that exclude one of the two doors. */
const ENTRY_HIDES: Record<'settings' | 'sidebar', readonly string[]> = {
  settings: ['sidebar.panellist', 'main'],
  sidebar: ['settings.section', 'settings.section.icon'],
}

/** The three layouts the entry can take, in the order the control offers them. */
const ENTRY_LOCATIONS: readonly RulesEntryLocation[] = ['settings', 'sidebar', 'both']

/** The TEXT key each layout's label lives under. */
const ENTRY_LABEL: Record<RulesEntryLocation, string> = {
  settings: 'entry.settings', sidebar: 'entry.sidebar', both: 'entry.both',
}

/** DOM id of one tab, so a tablist's roving tab stop has a stable target. */
const tabId = (list: 'scope' | 'status', key: string): string => SECTION_ID + '-' + list + '-tab-' + key

/** The one region both tablists filter; every tab points at it via aria-controls. */
const PANEL_BODY_ID = SECTION_ID + '-panel-body'

/**
 * Move selection and focus inside one tablist, per the APG tabs pattern.
 *
 * Automatic activation: the arrow key selects the tab and moves focus to it,
 * which is what the packaged SegmentedTabs does too. Only the keys the pattern
 * defines are consumed, so typing or scrolling inside the panel is untouched.
 */
function onTabKey<T extends string>(keys: readonly T[], value: T, select: (next: T) => void) {
  return (event: KeyboardEvent<HTMLButtonElement>): void => {
    const next = tabStep(event.key, keys.indexOf(value), keys.length)
    if (next === null) return
    const target = keys[next]
    if (target === undefined) return
    event.preventDefault()
    select(target)
    event.currentTarget.parentElement
      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
  }
}

export interface RulesPanelProps {
  readonly ctx: Context
  readonly t: (key: string) => string
}

/**
 * The glyph inside one entry-location segment.
 *
 * Three short words on their own read as a loose row of chips and nothing on
 * screen says what they decide; a small picture of where the entry will live
 * gives each segment a shape to land on. Drawn with the panel is own stroke so
 * it follows the text colour of whichever segment is selected, and hidden from
 * assistive tech because the button label already carries the word.
 */
function EntryGlyph({ location }: { location: RulesEntryLocation }) {
  const frame = (rail: string) => (
    <svg
      className="dshrm-entry-ico"
      viewBox="0 0 16 16"
      width="13"
      height="13"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      aria-hidden="true"
    >
      <rect x="2" y="2.8" width="12" height="10.4" rx="2.2" />
      <path d={rail} fill="currentColor" stroke="none" />
    </svg>
  )
  // A rail on the left, on the right, or on both sides: the same picture the
  // setting itself describes, at the size of a word.
  if (location === "settings") return frame("M3.8 4.6h2.6v6.8H3.8z")
  if (location === "sidebar") return frame("M9.6 4.6h2.6v6.8H9.6z")
  return (
    <svg
      className="dshrm-entry-ico"
      viewBox="0 0 16 16"
      width="13"
      height="13"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      aria-hidden="true"
    >
      <rect x="2" y="2.8" width="12" height="10.4" rx="2.2" />
      <path d="M3.8 4.6h2.6v6.8H3.8z" fill="currentColor" stroke="none" />
      <path d="M9.6 4.6h2.6v6.8H9.6z" fill="currentColor" stroke="none" />
    </svg>
  )
}

/**
 * The panel body, laid out like the reference skills-manager.
 *
 * Information density is the point: a titled header, a stat bar, full-width
 * tabs, labelled filter fields, then one card per source whose header carries
 * the **real absolute directory** — the thing users most often cannot find.
 *
 * All capability is preserved from the earlier layout: scope and status tabs
 * (including Disabled), grouping by source, cost sorting with the explanatory
 * footnote, per-rule and per-source switches, optimistic writes, and the three
 * disabled reasons. A disabled rule is never hidden, because a row that
 * vanished could never be switched back on.
 */
/**
 * The mark that heads a source card: the vendor's own artwork where one is
 * vendored (`brand-icons.ts`), and the label's initials where none exists.
 *
 * The initials are not a placeholder for a missing icon — several conventions
 * (`.agents`, Junie, Copilot) have no mark to draw, and inventing one would
 * claim an identity that does not exist.
 */
function SourceBadge({ group }: { group: SourceGroup }) {
  // The family rides on the rules, not on the source row; a source whose rules
  // were all filtered out simply falls back to its initials.
  const family = group.rules[0]?.family
  const icon = family === undefined ? undefined : BRAND_ICONS[family]
  return (
    <span className={'dshrm-badge s-' + sourceKeyOf(group.key) + (icon === undefined ? '' : ' has-brand')}>
      {icon === undefined
        ? group.label.slice(0, 2).toUpperCase()
        : (
          <svg
            className="dshrm-brand"
            viewBox={icon.viewBox}
            role="img"
            aria-label={icon.title}
            dangerouslySetInnerHTML={{ __html: icon.body }}
          />
        )}
    </span>
  )
}

/**
 * Whether the read about to start is the one the Refresh button asked for.
 *
 * A refresh is an ascending tick plus the tick the last read served; they are
 * equal whenever an ordinary read is due. Extracted because this single
 * comparison is what decides both "keep the rows on screen" and "?refresh=1",
 * and it used to be unreachable for a test while it lived inside the effect.
 */
export function isForcedRead(tick: number, served: number): boolean {
  return tick !== served
}

/**
 * The receipt behind the cost line.
 *
 * The line states one number and the number is an aggregate: it does not say
 * which rule holds the tokens, or which of them are only paid for on demand.
 * A dialog rather than a hover card, because the figures have to stay on screen
 * while the reader compares them and a native title is neither selectable nor
 * reachable on a touch screen. It is a pure function of the rows, so the whole
 * table can be asserted without a DOM.
 */
export function TokenBreakdown({ rules, diagnostics, t, onClose }: {
  rules: readonly RuleRow[]
  /**
   * The scan's own diagnostics, which are not attached to any rule.
   *
   * They belong in this table because they are part of the same question —
   * where did the tokens go, and is this list the whole story — and because a
   * count that appears in the panel but nowhere in the receipt would leave the
   * two totals disagreeing.
   */
  diagnostics: readonly RuleDiagnosticRow[]
  t: (key: string) => string
  onClose: () => void
}) {
  // Heaviest first: the point of the table is where the tokens went.
  const rows = [...rules].sort((a, b) => ruleCost(b).resident - ruleCost(a).resident || a.name.localeCompare(b.name))
  // One report for the whole table. The per-rule figures come from the same
  // maths, and the two rows that belong to no rule — the requestable index's
  // scaffolding and the scan's own complaints — come from here too, so the
  // totals below are a sum of the rows *above* them rather than a second
  // arithmetic that could drift.
  const report = costReport(rules)
  // Only text that is really injected counts as resident: the scan's own
  // complaints are not tokens, so they are reported as a note rather than
  // quietly folded into the total.
  const resident = report.resident + report.catalog
  const onDemand = report.onDemand
  // Focus moves into the dialog and comes back afterwards. Without it a
  // keyboard user who opened the table was left behind it: Tab walked the panel
  // underneath, and Escape was not observed at all.
  const cardRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const restore = typeof document === 'undefined' ? null : document.activeElement as HTMLElement | null
    cardRef.current?.focus()
    // `KeyboardEvent` here is React's, which is not what a document listener
    // receives; the DOM one is what the handler is actually handed.
    const onKey = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      if (restore !== null && typeof restore.focus === 'function') restore.focus()
    }
  }, [onClose])
  return (
    <div className="dshrm-modal" role="dialog" aria-modal="true" aria-label={t('costDetails')} onClick={onClose}>
      <div className="dshrm-modal-card" ref={cardRef} tabIndex={-1} onClick={(event) => event.stopPropagation()}>
        <div className="dshrm-modal-head">
          <h2 className="dshrm-modal-title">{t('costDetails')}</h2>
          <button type="button" className="dshrm-btn" onClick={onClose}>{t('close')}</button>
        </div>
        <div className="dshrm-modal-body">
          <table className="dshrm-cost-table">
            <thead>
              <tr>
                <th className="dshrm-cost-th">{t('costRule')}</th>
                <th className="dshrm-cost-th">{t('costState')}</th>
                <th className="dshrm-cost-th">{t('costResident')}</th>
                <th className="dshrm-cost-th">{t('costOnDemand')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((rule) => {
                const cost = ruleCost(rule)
                // An inactive rule has no cost of either kind, so it is listed
                // by why it is out rather than by a type it is not paying for.
                const state = rule.active ? t('type.' + rule.type) : t('stat.disabled')
                return (
                  <tr key={rule.scope + ':' + rule.path + ':' + rule.name}>
                    <td className="dshrm-cost-td">{rule.name}</td>
                    <td className="dshrm-cost-td">{state}</td>
                    <td className="dshrm-cost-td">{cost.resident}</td>
                    <td className="dshrm-cost-td">{cost.onDemand}</td>
                  </tr>
                )
              })}
              {/* A row that belongs to no rule: the requestable index's own
                  tags, preamble and boilerplate. It is resident whenever any
                  rule is requestable, so leaving it out made the total an
                  under-count that no reader could see the shape of. */}
              {report.catalog > 0
                ? (
                  <tr className="dshrm-cost-fixed">
                    <td className="dshrm-cost-td">{t('costCatalog')}</td>
                    <td className="dshrm-cost-td">{t('costCatalogNote')}</td>
                    <td className="dshrm-cost-td">{report.catalog}</td>
                    <td className="dshrm-cost-td">0</td>
                  </tr>
                )
                : null}
              <tr className="dshrm-cost-total">
                <td className="dshrm-cost-td">{format(t('costTotal'), { n: rows.length })}</td>
                <td className="dshrm-cost-td" />
                <td className="dshrm-cost-td">{resident}</td>
                <td className="dshrm-cost-td">{onDemand}</td>
              </tr>
            </tbody>
          </table>
          {/* What the budget did to the rows above: a clipped body is charged
              less than its own length, and a dropped rule is charged nothing at
              all. Both make the table's numbers differ from the file sizes, so
              they are stated rather than left to be discovered. */}
          {report.truncated.length > 0
            ? <p className="dshrm-cost-note">{format(t('costTruncated'), { n: report.truncated.length })}</p>
            : null}
          {report.omitted.length > 0
            ? <p className="dshrm-cost-note">{format(t('costOmitted'), { n: report.omitted.length })}</p>
            : null}
          {/* The scan is the other half of "is this list the whole truth": the
              totals can be perfectly accurate for a walk that stopped early. */}
          {diagnostics.length > 0
            ? (
              <div className="dshrm-cost-note">
                <p className="dshrm-cost-note-p">{format(t('costScanNote'), { n: diagnostics.length })}</p>
                <ul className="dshrm-diag-list">
                  {diagnostics.map((d, index) => (
                    <ScanDiagnosticRow key={d.code + '-' + index} row={d} t={t} />
                  ))}
                </ul>
              </div>
            )
            : null}
          <p className="dshrm-cost-hint">{t('costHint')}</p>
        </div>
      </div>
    </div>
  )
}

/** How a copy attempt ended. */
export type CopyOutcome = 'copied' | 'fallback' | 'failed'

/** The clipboard seam: the real {@link copyText}, or a test's stand-in. */
export type CopyText = (text: string) => Promise<CopyOutcome>

/** The file-manager seam: resolves true when the directory was opened. */
export type RevealPath = (path: string) => Promise<boolean>

/**
 * Put text on the clipboard, falling back to the old selection trick.
 *
 * `navigator.clipboard` is the modern path and the only one that works without
 * touching the document, but it is absent on a plain-http page and rejects when
 * the permission is refused. The fallback is the pre-clipboard idiom - a
 * readonly textarea selected in place - which is exactly why the field is
 * readonly: a selectable editable box would also be a place the user could type
 * into by accident. Off-screen rather than hidden, because a `display:none` node
 * cannot be selected at all.
 *
 * The document and navigator are parameters so both branches can be driven
 * without a DOM library, and so a server render - where neither exists - answers
 * `failed` instead of throwing.
 */
export async function copyText(
  text: string,
  doc: Document | undefined = typeof document === 'undefined' ? undefined : document,
  nav: Navigator | undefined = typeof navigator === 'undefined' ? undefined : navigator,
): Promise<CopyOutcome> {
  const clipboard = nav === undefined ? undefined : (nav as { clipboard?: Clipboard }).clipboard
  if (clipboard !== undefined && typeof clipboard.writeText === 'function') {
    try {
      await clipboard.writeText(text)
      return 'copied'
    } catch {
      // A refused permission or a page without one: fall through to the
      // fallback rather than reporting a failure the user cannot act on.
    }
  }
  const body: HTMLElement | null = doc === undefined ? null : doc.body
  if (doc === undefined || body === null || typeof doc.execCommand !== 'function') return 'failed'
  const area = doc.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.top = '-1000px'
  body.appendChild(area)
  area.select()
  let ok = false
  try {
    ok = doc.execCommand('copy')
  } catch {
    ok = false
  }
  body.removeChild(area)
  return ok ? 'fallback' : 'failed'
}

/** The one host method the reveal action calls, as the gateway exposes it. */
interface SessionPathOpener {
  openWorkspacePath?: (request: { readonly path: string; readonly action: 'reveal' }) => Promise<unknown>
}

/**
 * The host's "show this directory in the file manager" API, when this host has one.
 *
 * The DSH client gateway mounts each Host service as `ctx.remote.<namespace>`
 * (docs/api-gateway.zh.md: "每个 namespace 都是注册为 remote.<namespace> 的可追踪
 * Cordis 子服务"), and the session namespace's `openWorkspacePath` takes the
 * absolute path plus `action: 'reveal'` to open the containing folder
 * (docs/subsystems/session.zh.md: "SessionOpenWorkspacePathRequest"). The packaged
 * ui-file-actions client calls it as `ctx.remote.session.openWorkspacePath(request,
 * signal)`, and its own guard is the request's `ok`; the Host schema answers
 * `{ opened: true }` (packages/api/session-controller/src/index.ts). Both shapes
 * are accepted here, and anything else - no service, a throw, a cancelled dialog,
 * a desktop with no file manager - reads as "did not open", which the wizard
 * words and answers by copying the path instead.
 *
 * Probed at call time and not declared through `inject`: a host built before this
 * API, or one without the gateway at all, must still load the panel. The whole
 * feature degrades to the copy button rather than failing the plugin.
 *
 * The probe is guarded as well as the call. Cordis refuses a property read for a
 * service the plugin never injected - it throws "cannot get property \"remote\"
 * without inject" - and it throws it during render, which on the shipped web
 * profile (reproduced 2026-12-04) took the whole panel down instead of one
 * button. `get` is the sanctioned probe, the same one the locale read uses and
 * it answers for any registered service; the property read stays as a fallback
 * for a host whose context exposes services only that way.
 */
export function remoteRevealOpener(ctx: unknown): RevealPath | null {
  try {
    const source = ctx as { remote?: unknown; get?: (name: string) => unknown } | null | undefined
    const remote = (source?.get?.('remote') ?? source?.remote) as { session?: SessionPathOpener } | undefined
    const session = remote?.session
    const opener = session?.openWorkspacePath
    if (session === undefined || typeof opener !== 'function') return null
    return async (path: string): Promise<boolean> => {
      try {
        const answer = await opener.call(session, { path, action: 'reveal' })
        if (typeof answer !== 'object' || answer === null) return false
        const result = answer as { ok?: unknown; opened?: unknown }
        return result.ok === true || result.opened === true
      } catch {
        return false
      }
    }
  } catch {
    // Reading a service the plugin never injected throws instead of answering
    // undefined, and it throws during render: without this arm the panel
    // unmounts (2026-12-04, shipped web profile).
    return null
  }
}

/** Whether a value is a preview answer; anything else is treated as no answer. */
export function isPreviewResult(value: unknown): value is RulePreviewResult {
  if (typeof value !== 'object' || value === null) return false
  const answer = value as { ok?: unknown; files?: unknown; code?: unknown }
  if (answer.ok === true) return Array.isArray(answer.files)
  return answer.ok === false && typeof answer.code === 'string'
}

/**
 * The host's answer to one create batch, as this half holds it.
 *
 * The wire carries the two halves as optional fields so an answer only has to
 * say which one it is; the panel keeps them apart locally as well, because
 * "something was created" and "nothing was created, and why" drive two
 * different renders.
 */
export type RuleCreation =
  | { readonly ok: true; readonly created: readonly RuleCreatedFile[] }
  | { readonly ok: false; readonly refusal: RuleCreateRefusal }

/** Whether a value off the wire is a refusal this panel can word. */
export function isCreateRefusal(value: unknown): value is RuleCreateRefusal {
  if (typeof value !== 'object' || value === null) return false
  const refusal = value as { code?: unknown; message?: unknown; path?: unknown }
  if (typeof refusal.code !== 'string' || typeof refusal.message !== 'string') return false
  return refusal.path === null || typeof refusal.path === 'string'
}

/** Whether a value off the wire is a list of created files. */
export function isCreatedFiles(value: unknown): value is readonly RuleCreatedFile[] {
  if (!Array.isArray(value)) return false
  return value.every((file: unknown) => {
    if (typeof file !== 'object' || file === null) return false
    const row = file as { path?: unknown; fileName?: unknown; bytes?: unknown }
    return typeof row.path === 'string' && typeof row.fileName === 'string' && typeof row.bytes === 'number'
  })
}

/** The convention the wizard opens on: the shared `.agents` root. */
const WIZARD_DEFAULT_SOURCE = 'agents'

/** The tier the wizard opens on; the ticket's default, and the one with rules. */
const WIZARD_DEFAULT_SCOPE = 'project'

/** One state's wording, keyed by the value the host accepts. */
const WIZARD_STATE_LABEL: Record<RuleDraftState, string> = {
  always: 'wizard.state.always',
  requested: 'wizard.state.requested',
  off: 'wizard.state.off',
}

/** The file-name refusals this panel words itself, keyed by the host's code. */
const WIZARD_ERROR_LABEL: Record<string, string | undefined> = {
  empty: 'wizard.err.empty',
  separator: 'wizard.err.separator',
  'hidden-name': 'wizard.err.hidden',
  'parent-directory': 'wizard.err.parent',
  'reserved-name': 'wizard.err.reserved',
  'too-long': 'wizard.err.tooLong',
  extension: 'wizard.err.extension',
}

/**
 * The create refusals this panel words itself, keyed by the host's code.
 *
 * A code with no entry here falls through to the file-name table and then to the
 * host's own message, so a code added on the host still renders as text rather
 * than as `undefined`.
 */
const WIZARD_CREATE_LABEL: Record<string, string | undefined> = {
  empty: 'wizard.createErr.empty',
  'no-project-root': 'wizard.createErr.noProjectRoot',
  'no-target': 'wizard.createErr.noTarget',
  exists: 'wizard.createErr.exists',
  'not-writable': 'wizard.createErr.notWritable',
  duplicate: 'wizard.createErr.duplicate',
  'too-many': 'wizard.createErr.tooMany',
  render: 'wizard.createErr.render',
  'write-failed': 'wizard.createErr.writeFailed',
}

/** What to say when a copy attempt ends in each of its three ways. */
const COPY_LABEL: Record<CopyOutcome, string> = {
  copied: 'wizard.copied',
  fallback: 'wizard.copiedFallback',
  failed: 'wizard.copyFailed',
}

/**
 * The wizard's wording for a refused preview.
 *
 * The coded refusals are worded here so they follow the panel's language; the
 * family renderer's own messages ("its description cannot be empty") are host
 * text with the target's label in them, so they are shown as they arrive rather
 * than flattened into a code the panel would have to re-explain.
 */
function refusalText(t: (key: string) => string, answer: Extract<RulePreviewResult, { ok: false }>): string {
  if (answer.code === 'no-target') return t('wizard.err.noTarget')
  const key = WIZARD_ERROR_LABEL[answer.code]
  return key === undefined ? answer.message : t(key)
}

/** A tier, spelled the way the wire spells it; kept local to the browser half. */
type WizardScope = 'user' | 'project'

/** One state as a control value; anything else falls back to the first state. */
const asDraftState = (value: string): RuleDraftState =>
  value === 'requested' || value === 'off' ? value : 'always'

/**
 * The wizard's wording for a refused batch.
 *
 * Same shape as the preview's: the panel words the codes it knows, and any code
 * it does not - a family renderer's own text, or a code a later host adds -
 * arrives as the host's message. Nothing here may render as `undefined`.
 */
function createRefusalText(t: (key: string) => string, refusal: RuleCreateRefusal): string {
  const known = WIZARD_CREATE_LABEL[refusal.code]
  if (known !== undefined) return t(known)
  const named = WIZARD_ERROR_LABEL[refusal.code]
  return named === undefined ? refusal.message : t(named)
}

/**
 * The states every directory of one convention can express, in the host's order.
 *
 * A batch sends one state per convention, so a state only some of its
 * directories understand would be refused by the renderer; the intersection is
 * what this row may offer. The order comes from the host's own list rather than
 * a table here, so the browser half still keeps no copy of the family table.
 */
export function sharedStates(rows: readonly RuleWriteTargetRow[]): readonly RuleDraftState[] {
  const first = rows[0]
  if (first === undefined) return []
  return first.states.filter((state) => rows.every((row) => row.states.includes(state)))
}

/** One convention the wizard could create for, in the tier it is looking at. */
export interface WizardCandidate {
  /** Identifies the row across renders: a source and a tier, never a path. */
  readonly key: string
  readonly source: RuleWriteSource
  readonly scope: WizardScope
  /** The states the batch may pick from; empty when the row is unavailable. */
  readonly states: readonly RuleDraftState[]
  /** The absolute directories a file would land in, host-resolved. */
  readonly directories: readonly string[]
  /** Why the row cannot be used, or null when it can. */
  readonly reason: string | null
}

/** The key one convention has in one tier; the wizard's rows are keyed by it. */
export function candidateKey(sourceKey: string, scope: WizardScope): string {
  return sourceKey + '\u0000' + scope
}

/**
 * Every convention in one tier, each with what it can do there.
 *
 * The whole table is derived from the payload's host-resolved rows, so a row is
 * greyed out with the same reasons the host would refuse it: no tier for this
 * convention, no project root to resolve a project path against, no directory
 * in this tier, or directories that share no state. Nothing here reads the
 * generation module - the browser half cannot.
 */
export function wizardCandidates(
  sources: readonly RuleWriteSource[],
  targets: readonly RuleWriteTargetRow[],
  scope: WizardScope,
  projectRoot: string | null,
): WizardCandidate[] {
  return sources.map((source) => {
    const directories = targets.filter((target) => target.sourceKey === source.key && target.scope === scope)
    const tier = scope === 'user' ? source.userScoped : source.projectScoped
    let reason: string | null = null
    if (!tier) reason = 'wizard.grey.tier'
    else if (scope === 'project' && projectRoot === null) reason = 'wizard.grey.root'
    else if (directories.length === 0) reason = 'wizard.grey.target'
    const expressible = reason === null ? sharedStates(directories) : []
    if (reason === null && expressible.length === 0) reason = 'wizard.grey.states'
    return {
      key: candidateKey(source.key, scope), source, scope,
      states: expressible, directories: directories.map((directory) => directory.path), reason,
    }
  })
}

/** The same rows, gathered under the generation family that renders them. */
export function candidatesByFamily(candidates: readonly WizardCandidate[]): readonly { family: string; rows: readonly WizardCandidate[] }[] {
  const groups: { family: string; rows: WizardCandidate[] }[] = []
  for (const candidate of candidates) {
    const group = groups.find((entry) => entry.family === candidate.source.family)
    if (group === undefined) groups.push({ family: candidate.source.family, rows: [candidate] })
    else group.rows.push(candidate)
  }
  return groups
}

export interface NewRuleWizardProps {
  readonly t: (key: string) => string
  /** The plugin context, asked for the reveal API unless one is passed in. */
  readonly ctx?: unknown
  readonly sources: readonly RuleWriteSource[]
  readonly targets: readonly RuleWriteTargetRow[]
  /** The project root the targets were resolved against; null means none. */
  readonly projectRoot?: string | null
  /** The last preview the host answered, or null before the first request. */
  readonly preview: RulePreviewResult | null
  readonly previewing: boolean
  readonly onPreview: (request: RulePreviewRequest) => void
  /**
   * The host's answer to the last create batch, or null before the first one.
   *
   * Held apart from the preview: a batch is a commit, and its answer replaces
   * the preview area's job with a list of files that now exist.
   */
  readonly creation: RuleCreation | null
  readonly creating: boolean
  /** Asks the host to create one file per checked convention. */
  readonly onCreate: (requests: readonly RuleCreateRequest[]) => void
  readonly onClose: () => void
  /** The clipboard seam; omitted, the real one is used. */
  readonly copy?: CopyText
  /** The reveal seam; omitted, it is probed from {@link NewRuleWizardProps.ctx}. */
  readonly reveal?: RevealPath | null
  /**
   * The tier to open on. The panel passes the scope tab on screen, so pressing
   * the door while looking at the global rules does not open a project form.
   */
  readonly initialScope?: WizardScope
}

/**
 * Compose a new rule, copy it out, or ask the host to create it.
 *
 * Everything factual about a destination comes from the payload: the directories,
 * their extensions, and the states each one can express were resolved on the host
 * from the same generation module the plugin's scan table uses, because this half
 * cannot import it. The form's jobs are to collect a draft, ask for a preview
 * whenever it changes, and offer the ways out: the bytes, the path, the file
 * manager, and - for the conventions ticked in the batch - a create.
 *
 * This half never writes a file and never names one: pressing create sends the
 * same drafts that were previewed, and the host's rule-create module decides
 * every destination, prechecks the whole batch and refuses as a whole. The
 * batch lists one row per convention in the tier on screen, grouped by family,
 * with the rows that cannot be used greyed out and the host-derived reason
 * beside them.
 *
 * A refusal is shown where it happened rather than swallowed: a file name the
 * target would not read back is an error beside the name field, a family whose
 * state needs a value it does not have is an error in the preview area, and a
 * batch that wrote nothing answers with its own reason under the create button.
 * The preview is requested on every change rather than on submit, so what is on
 * screen is always what the host just composed.
 */
export function NewRuleWizard(props: NewRuleWizardProps) {
  const { t, sources, targets, preview, previewing, onPreview, creation, creating, onCreate, onClose } = props
  const [sourceKey, setSourceKey] = useState<string>(() =>
    sources.some((source) => source.key === WIZARD_DEFAULT_SOURCE)
      ? WIZARD_DEFAULT_SOURCE
      : (sources[0]?.key ?? ''))
  const [scope, setScope] = useState<WizardScope>(props.initialScope ?? WIZARD_DEFAULT_SCOPE)
  const [draft, setDraft] = useState<RuleDraft>({ name: '', description: '', body: '', state: 'always' })
  const [note, setNote] = useState<string | null>(null)
  // The other conventions to create for, on top of the one being composed. The
  // composed one is always in the batch, so it never needs a checkbox; these are
  // the extra rows the user ticked. Keys rather than rows, because the tier can
  // change under them.
  const [extra, setExtra] = useState<readonly string[]>([])
  // Per-row state, when it differs from what the row would default to.
  const [rowStates, setRowStates] = useState<Record<string, RuleDraftState>>({})

  const targetsHere = targets.filter((target) => target.sourceKey === sourceKey && target.scope === scope)
  const states = targetsHere[0]?.states ?? []
  const extension = targetsHere[0]?.extension ?? ''
  // The batch table for the tier on screen, and the family groups it renders in.
  const candidates = wizardCandidates(sources, targets, scope, props.projectRoot ?? null)
  const families = candidatesByFamily(candidates)
  const focusedKey = candidateKey(sourceKey, scope)
  /** The state a row will send: the form's for the composed one, else its own. */
  const stateOf = (candidate: WizardCandidate): RuleDraftState =>
    candidate.key === focusedKey ? draft.state : (rowStates[candidate.key] ?? candidate.states[0] ?? draft.state)
  const picked = candidates.filter((candidate) =>
    candidate.reason === null && (candidate.key === focusedKey || extra.includes(candidate.key)))
  const requests: RuleCreateRequest[] = picked.map((candidate) => ({
    sourceKey: candidate.source.key, scope: candidate.scope, draft: { ...draft, state: stateOf(candidate) },
  }))
  // Clearing the field falls back to the title instead of asking the host to
  // validate an empty name: the ticket's default is the title, and an empty
  // input is how a user asks for it.
  const fileName = draft.fileName ?? draft.name

  const copy: CopyText = props.copy ?? copyText
  const reveal: RevealPath | null = props.reveal === undefined ? remoteRevealOpener(props.ctx) : props.reveal

  const ask = (next: RuleDraft, key: string, tier: WizardScope): void => {
    setDraft(next)
    onPreview({ sourceKey: key, scope: tier, draft: next })
  }

  /** The states another source or tier offers, so the draft's state stays legal. */
  const statesFor = (key: string, tier: WizardScope): readonly RuleDraftState[] =>
    targets.find((target) => target.sourceKey === key && target.scope === tier)?.states ?? []

  const pickSource = (key: string): void => {
    setSourceKey(key)
    const allowed = statesFor(key, scope)
    const state = allowed.includes(draft.state) ? draft.state : (allowed[0] ?? draft.state)
    ask({ ...draft, state }, key, scope)
  }

  const pickScope = (tier: WizardScope): void => {
    setScope(tier)
    // The batch lists one tier at a time, so its ticks do not carry across: the
    // same convention in the other tier is a different row with its own states.
    setExtra([])
    const allowed = statesFor(sourceKey, tier)
    const state = allowed.includes(draft.state) ? draft.state : (allowed[0] ?? draft.state)
    ask({ ...draft, state }, sourceKey, tier)
  }

  /** Sets one row's state without touching the composed draft's. */
  const setRowState = (key: string, state: RuleDraftState): void => {
    setRowStates((current) => ({ ...current, [key]: state }))
  }

  /** Ticks or unticks one extra convention in the batch. */
  const toggleExtra = (key: string): void => {
    setExtra((current) => current.includes(key) ? current.filter((entry) => entry !== key) : [...current, key])
  }

  const copyIt = (text: string): void => {
    void copy(text).then((outcome) => { setNote(t(COPY_LABEL[outcome])) })
  }

  const showIt = (directory: string): void => {
    // The button that calls this is rendered only when an opener was resolved
    // for this very render, so the assertion restates that branch.
    void (reveal as RevealPath)(directory).then((opened) => {
      if (opened) {
        setNote(t('wizard.revealed'))
        return
      }
      void copy(directory).then(() => { setNote(t('wizard.revealFailed')) })
    })
  }

  return (
    <section className="dshrm-wizard" aria-label={t('wizard.title')}>
      <div className="dshrm-wizard-head">
        <h2 className="dshrm-wizard-title">{t('wizard.title')}</h2>
        <button type="button" className="dshrm-btn" onClick={onClose}>{t('wizard.close')}</button>
      </div>
      <p className="dshrm-note">{t('wizard.intro')}</p>
      <div className="dshrm-wizard-grid">
        <label className="dshrm-wizard-field">
          <span className="dshrm-field-l">{t('wizard.source')}</span>
          <select className="dshrm-wizard-input" value={sourceKey} onChange={(event) => pickSource(event.currentTarget.value)}>
            {sources.map((source) => <option key={source.key} value={source.key}>{source.label}</option>)}
          </select>
        </label>
        <label className="dshrm-wizard-field">
          <span className="dshrm-field-l">{t('wizard.scope')}</span>
          <select className="dshrm-wizard-input" value={scope} onChange={(event) => pickScope(event.currentTarget.value === 'user' ? 'user' : 'project')}>
            <option value="project">{t('scope.project')}</option>
            <option value="user">{t('scope.user')}</option>
          </select>
        </label>
        <label className="dshrm-wizard-field">
          <span className="dshrm-field-l">{t('wizard.state')}</span>
          <select className="dshrm-wizard-input" value={draft.state} disabled={states.length === 0}
            onChange={(event) => ask({ ...draft, state: asDraftState(event.currentTarget.value) }, sourceKey, scope)}>
            {states.map((state) => <option key={state} value={state}>{t(WIZARD_STATE_LABEL[state])}</option>)}
          </select>
        </label>
      </div>
      {/* The project tier needs a directory to be a project: the host finds it
          by walking up for a .git, and with none there is no project root to
          hang a rules directory on. Saying so is better than an empty preview
          that looks like a bug. */}
      {scope === 'project' && (props.projectRoot ?? null) === null
        ? <p className="dshrm-note">{t('wizard.noProjectRoot')}</p>
        : null}
      <label className="dshrm-wizard-field">
        <span className="dshrm-field-l">{t('wizard.name')}</span>
        <input className="dshrm-wizard-input" value={draft.name}
          onChange={(event) => ask({ ...draft, name: event.currentTarget.value }, sourceKey, scope)} />
      </label>
      <label className="dshrm-wizard-field">
        <span className="dshrm-field-l">{t('wizard.fileName')}</span>
        <input className="dshrm-wizard-input" value={fileName}
          onChange={(event) => ask({ ...draft, fileName: event.currentTarget.value === '' ? undefined : event.currentTarget.value }, sourceKey, scope)} />
      </label>
      {extension === '' ? null : <p className="dshrm-note">{format(t('wizard.extension'), { ext: extension })}</p>}
      <label className="dshrm-wizard-field">
        <span className="dshrm-field-l">{t('wizard.description')}</span>
        <input className="dshrm-wizard-input" value={draft.description}
          onChange={(event) => ask({ ...draft, description: event.currentTarget.value }, sourceKey, scope)} />
      </label>
      <label className="dshrm-wizard-field">
        <span className="dshrm-field-l">{t('wizard.glob')}</span>
        <input className="dshrm-wizard-input" value={draft.glob ?? ''}
          onChange={(event) => ask({ ...draft, glob: event.currentTarget.value }, sourceKey, scope)} />
      </label>
      <label className="dshrm-wizard-field">
        <span className="dshrm-field-l">{t('wizard.body')}</span>
        <textarea className="dshrm-wizard-input dshrm-wizard-body" rows={6} value={draft.body}
          onChange={(event) => ask({ ...draft, body: event.currentTarget.value }, sourceKey, scope)} />
      </label>
      {states.length === 1 && states[0] === 'always' ? <p className="dshrm-note">{t('wizard.alwaysOnly')}</p> : null}
      <div className="dshrm-wizard-preview">
        {preview === null
          ? <p className="dshrm-note">{previewing ? t('wizard.composing') : t('wizard.idle')}</p>
          : preview.ok
            ? (
              <div className="dshrm-wizard-files">
                <p className="dshrm-note">{format(t('wizard.fileCount'), { n: preview.files.length })}</p>
                {preview.files.map((file) => (
                  <div className="dshrm-wizard-file" key={file.path}>
                    <div className="dshrm-wizard-file-head">
                      <code className="dshrm-wizard-path">{file.path}</code>
                      <div className="dshrm-wizard-tools">
                        <button type="button" className="dshrm-btn" onClick={() => copyIt(file.content)}>{t('wizard.copyContent')}</button>
                        <button type="button" className="dshrm-btn" onClick={() => copyIt(file.path)}>{t('wizard.copyPath')}</button>
                        {reveal === null
                          ? null
                          : <button type="button" className="dshrm-btn" onClick={() => showIt(file.directory)}>{t('wizard.reveal')}</button>}
                      </div>
                    </div>
                    <pre className="dshrm-wizard-bytes">{file.content}</pre>
                  </div>
                ))}
              </div>
            )
            : <p className="dshrm-error" role="alert">{refusalText(t, preview)}</p>}
        {note === null ? null : <p className="dshrm-note" role="status">{note}</p>}
      </div>
      <div className="dshrm-wizard-batch">
        <p className="dshrm-note">{t('wizard.batchIntro')}</p>
        {families.map((group) => (
          <div className="dshrm-wizard-family" key={group.family}>
            <p className="dshrm-wizard-family-l">{group.family}</p>
            {group.rows.map((candidate) => (
              <div className={candidate.reason === null ? 'dshrm-wizard-candidate' : 'dshrm-wizard-candidate dshrm-wizard-candidate-off'} key={candidate.key}>
                {candidate.key === focusedKey
                  ? <span className="dshrm-wizard-included">{t('wizard.included')}</span>
                  : (
                    <input
                      type="checkbox" className="dshrm-wizard-pick" aria-label={candidate.source.label}
                      disabled={candidate.reason !== null}
                      checked={candidate.reason === null && extra.includes(candidate.key)}
                      onChange={() => toggleExtra(candidate.key)} />
                  )}
                <span className="dshrm-wizard-candidate-name">{candidate.source.label}</span>
                {candidate.reason === null
                  ? (
                    <>
                      <select
                        className="dshrm-wizard-input dshrm-wizard-candidate-state" value={stateOf(candidate)}
                        onChange={(event) => setRowState(candidate.key, asDraftState(event.currentTarget.value))}>
                        {candidate.states.map((state) => <option key={state} value={state}>{t(WIZARD_STATE_LABEL[state])}</option>)}
                      </select>
                      <span className="dshrm-note dshrm-wizard-candidate-dir">{candidate.directories.join(' · ')}</span>
                    </>
                  )
                  : <span className="dshrm-note dshrm-wizard-candidate-why">{t(candidate.reason)}</span>}
              </div>
            ))}
          </div>
        ))}
        <button
          type="button" className="dshrm-btn dshrm-wizard-create" disabled={creating || picked.length === 0}
          onClick={() => onCreate(requests)}>
          {creating ? t('wizard.creating') : format(t('wizard.create'), { n: picked.length })}
        </button>
        {creation === null
          ? null
          : creation.ok
            ? (
              <div className="dshrm-wizard-created">
                <p className="dshrm-note" role="status">{format(t('wizard.created'), { n: creation.created.length })}</p>
                {creation.created.map((file) => (
                  <div className="dshrm-wizard-file dshrm-wizard-created-file" key={file.path}>
                    <div className="dshrm-wizard-file-head">
                      <code className="dshrm-wizard-path">{file.path}</code>
                      <div className="dshrm-wizard-tools">
                        <button type="button" className="dshrm-btn" onClick={() => copyIt(file.path)}>{t('wizard.copyPath')}</button>
                        {reveal === null
                          ? null
                          : <button type="button" className="dshrm-btn" onClick={() => showIt(file.path)}>{t('wizard.reveal')}</button>}
                      </div>
                    </div>
                    <p className="dshrm-note">{format(t('wizard.bytes'), { n: file.bytes })}</p>
                  </div>
                ))}
              </div>
            )
            : <p className="dshrm-error" role="alert">{createRefusalText(t, creation.refusal)}</p>}
      </div>
    </section>
  )
}
export function RulesPanel({ ctx, t, rules, sources, workspace, scannedAt = 0, selectedWorkspace = null, onSelectWorkspace, state, onRetry, refreshing = false, onRefresh, onSetRuleState, onToggleSource, pending, error, scanDiagnostics = [], truncated = false, entryLocation = 'both', onSetEntryLocation, entryPending = false, writeSources, writeTargets, projectRoot, preview, previewing, onPreview, creation, creating = false, onCreate }: RulesPanelProps & {
  rules: readonly RuleRow[]
  sources: readonly RuleSourceRow[]
  workspace: { readonly path: string | null; readonly source: string; readonly options?: readonly string[] }
  /** When the catalog behind this render was scanned, for the header's stamp. */
  readonly scannedAt?: number
  /** Which workspace the panel is showing; null means the host's own choice. */
  readonly selectedWorkspace?: string | null
  /** Switch to another workspace the host offered. */
  readonly onSelectWorkspace?: (path: string) => void
  state: 'loading' | 'ready' | 'failed'
  onRetry: () => void
  /** True while a forced read is in flight, so the button can say so. */
  readonly refreshing?: boolean
  /** Force a read past the host's caches; falls back to onRetry when absent. */
  readonly onRefresh?: () => void
  /** Write one rule's four-state choice; `null` restores the file's own state. */
  onSetRuleState: (rule: RuleRow, state: RuleRow['override']) => void
  onToggleSource: (group: SourceGroup, enabled: boolean) => void
  /** Paths/keys currently waiting on the host, so a row can disable itself. */
  pending: readonly string[]
  /** The last write failure, shown until the next successful write. */
  error: string | null
  /**
   * Problems the scan itself hit, which belong to no rule.
   *
   * Named apart from the `diagnostics` count below, which counts *rules* with
   * diagnostics. These are about the walk — a directory that could not be read,
   * or a cap that was reached — and they are the only thing that can say
   * whether the list underneath is the whole story.
   */
  readonly scanDiagnostics?: readonly RuleDiagnosticRow[]
  /** True when the walk stopped at one of its caps. */
  readonly truncated?: boolean
  /**
   * Where the entry appears, and how to move it.
   *
   * Both are optional: a render that passes neither - a test, or a host built
   * before the setting existed - shows no control, rather than one whose click
   * would go nowhere.
   */
  readonly entryLocation?: RulesEntryLocation
  readonly onSetEntryLocation?: (location: RulesEntryLocation) => void
  /** True while the move is in flight, so the control cannot be clicked twice. */
  readonly entryPending?: boolean
  /**
   * The new-rule wizard's contract, resolved on the host.
   *
   * Every one of these is optional together: a host built before the wizard
   * sends none of them, and the panel then offers no door rather than a form
   * with no destinations. The directories, their extensions and the states each
   * one can express all arrive here because the browser half cannot compute
   * them - it must not import the generation module, which reaches into
   * node:fs.
   */
  readonly writeSources?: readonly RuleWriteSource[]
  readonly writeTargets?: readonly RuleWriteTargetRow[]
  /** The project root the targets were resolved against; null means none. */
  readonly projectRoot?: string | null
  /** The last preview the host answered, or null before the first request. */
  readonly preview?: RulePreviewResult | null
  readonly previewing?: boolean
  readonly onPreview?: (request: RulePreviewRequest) => void
  /** The last create batch the host answered, or null before the first one. */
  readonly creation?: RuleCreation | null
  readonly creating?: boolean
  readonly onCreate?: (requests: readonly RuleCreateRequest[]) => void
}) {
  const [query, setQuery] = useState('')
  // The project tier, not "all": a host with no user-level sources would
  // otherwise open on a view that lists the same cards as Project does, with a
  // workspace picker that only ever changes the project half of it.
  const [scope, setScope] = useState<ScopeTab>('project')
  const [status, setStatus] = useState<StatusTab>('all')
  const [sourceFilter, setSourceFilter] = useState('all')
  const [collapsed, setCollapsed] = useState<readonly string[]>([])
  const [detailsOpen, setDetailsOpen] = useState(false)
  // The findings list is the long form of one number in the stat bar, so it
  // starts folded: a walk with a dozen skips must not push the rules off screen.
  const [scanDiagOpen, setScanDiagOpen] = useState(false)
  // The wizard is a fold under the header, not a route of its own: it is a
  // composing aid, and everything the panel already showed must stay in place
  // while it is open.
  const [wizardOpen, setWizardOpen] = useState(false)

  // A failed or empty read must still say something: a blank panel is
  // indistinguishable from a broken plugin.
  if (state !== 'ready') {
    const message = state === 'failed' ? t('loadFailed') : t('loading')
    return (
      <div className="dshrm-panel">
        <div className="dshrm-empty dshrm-full" role={state === 'failed' ? 'alert' : 'status'}>
          {message}
          {state === 'failed'
            ? <div style={{ marginTop: 10 }}><button type="button" className="dshrm-retry" onClick={onRetry}>{t('retry')}</button></div>
            : null}
        </div>
      </div>
    )
  }

  // Search, then scope. Both narrow the catalog *and* every number the panel
  // prints about it, so they run before the counts: the stat bar, the tab
  // labels and the source dropdown all describe the rows underneath the tabs.
  // Counting the unscoped catalog left "全局" showing an empty list next to an
  // "全部（14）" tab — a tab that looked like it did nothing at all.
  const inScope = scopeIn(filterRules(rules, query), scope)
  const counts = statusCounts(inScope)
  const enabled = inScope.filter((rule) => rule.active).length
  const diagnostics = inScope.filter((rule) => rule.diagnostics.length > 0).length
  // Cost is reported over the search result, so switching a status tab does not
  // change what the number means.
  const resident = totalResidentTokens(inScope)

  const byStatus = statusIn(inScope, status)
  // The source filter carries the scope: the same key exists in both tiers, so a
  // bare key would mix a project source into a user-scope view. The dropdown
  // also carries a diagnostics pseudo-source, so the warning colour in the stat
  // bar is not the end of the trail: clicking that number lands here.
  const bySource = sourceFilter === 'all'
    ? byStatus
    : sourceFilter === 'diag'
      ? byStatus.filter((rule) => rule.diagnostics.length > 0)
      : byStatus.filter((rule) => ruleSourceId(rule) === sourceFilter)
  // `'diag'` is the one source of truth for the diagnostics view. A second
  // boolean drifted out of step as soon as anything set the dropdown directly
  // (switching workspace, or picking "all sources"): the list was then filtered
  // by diagnostics twice, the count fell to zero, and the two controls that
  // could undo it — the stat button and the dropdown option — disappeared with
  // it. The panel sat on an empty list with no way back.
  const diagOnly = sourceFilter === 'diag'
  // Only the sources this tier can contribute from. Handing over the full list
  // kept every group card on screen after a tab switch — the other tier stayed
  // visible as an empty "0 rules" card, which reads as "the tab did nothing".
  const scopedSources = filterByScope(sources, scope)
  const groups = groupBySource(sortByCost(bySource), scopedSources)
  // What the *search* matched, before the tier narrows it. An empty tier is not
  // an empty search, and the panel used to word both as "no rule matches":
  // switching to 全局 in a project-only catalog said the filters had failed when
  // nothing had been filtered at all.
  const inQuery = filterRules(rules, query)
  const hasAnyRule = inQuery.length > 0
  // The region both tablists filter is named by both selected tabs.
  const panelLabel = tabId('scope', scope) + ' ' + tabId('status', status)

  const toggleCollapse = (key: string) => setCollapsed((current) =>
    current.includes(key) ? current.filter((k) => k !== key) : [...current, key],
  )

  // Picking a tier also drops the source filter: that filter names a scoped
  // source id, which the other tier never contains.
  const selectScope = (next: ScopeTab) => { setScope(next); setSourceFilter('all') }
  const setDiagnosticsView = (on: boolean): void => { setSourceFilter(on ? 'diag' : 'all') }

  // No "all" tab: it showed both tiers at once while the workspace picker under
  // it still only moved the project half, so it read as a second Project tab.
  // `scopeIn`/`filterByScope` keep the 'all' branch for callers that want it.
  const scopeTabs: ReadonlyArray<readonly [ScopeTab, string]> = [
    ['user', t('scope.user')],
    ['project', t('scope.project')],
  ]
  const statusTabs: ReadonlyArray<readonly [StatusTab, string]> = [
    ['all', format(t('tab.all'), { n: counts.always + counts.requested + counts.manual + counts.off })],
    ['always', format(t('tab.always'), { n: counts.always })],
    ['requested', format(t('tab.requested'), { n: counts.requested })],
    ['manual', format(t('tab.manual'), { n: counts.manual })],
    ['off', format(t('tab.off'), { n: counts.off })],
  ]
  // Distinct scope-qualified source ids the active tier can contribute from.
  const sourceChoices = [...new Set(scopedSources.map(sourceId))]
  // Workspaces the host offered, minus the one already on screen. A single-entry
  // list is the normal case and must not grow a control that does nothing.
  const workspaceOptions = (workspace.options ?? []).filter((option) => option !== workspace.path)

  // Built once per render, and only when the host sent the contract: a host
  // built before the wizard has no conventions to offer, and an empty form is
  // worse than no button. The narrowing here is also what lets the wizard's
  // onPreview be a required prop without an assertion.
  const wizard = onPreview === undefined || onCreate === undefined || (writeSources ?? []).length === 0
    ? null
    : (
      <NewRuleWizard
        t={t}
        ctx={ctx}
        sources={writeSources ?? []}
        targets={writeTargets ?? []}
        projectRoot={projectRoot ?? null}
        initialScope={scope === 'user' ? 'user' : 'project'}
        preview={preview ?? null}
        previewing={previewing ?? false}
        onPreview={onPreview}
        creation={creation ?? null}
        creating={creating ?? false}
        onCreate={onCreate}
        onClose={() => setWizardOpen(false)}
      />
    )

  return (
    <div className="dshrm-panel">
      <header className="dshrm-head">
        {/* The scan's own facts sit on the title line: when it last ran, and the
            button that forces another one. The refresh used to be the neighbour
            of the entry-location control below, drawn with the same outlined
            capsule as its three segments, so it read as a fourth segment of a
            setting that has exactly three values. A panel-level action belongs
            on the title line instead, next to what the scan knows about itself;
            spread across that one row it also stops the scan stamp from being
            pushed onto a third line at 360px. */}
        <div className="dshrm-head-top">
          <h1 className="dshrm-title">{t('title')}</h1>
          <div className="dshrm-head-tools">
            {scannedAt > 0
              ? (
                <span className="dshrm-cost-l" title={new Date(scannedAt).toLocaleString()}>
                  {format(t('scannedAt'), { time: new Date(scannedAt).toLocaleTimeString() })}
                </span>
              )
              : null}
            {/* A refresh that looks like nothing happened is worse than no
                button. The host answers a repeated read from its 30s cache, so
                the stamp beside this never moves on its own: this one forces a
                rescan and says so while it does. Drawn as a flat plate - no
                outline, a layer-2 wash, the caption colour - because an action
                that applies to the whole panel must not read as a fourth segment
                of the three-value setting lower down. .dshrm-refresh is that
                rule; it keeps .dshrm-btn so the modal's Close button stays the
                capsule rule's only outlined relative. */}
            <button type="button" className="dshrm-btn dshrm-refresh" disabled={refreshing} onClick={onRefresh ?? onRetry}>
              <span className="dshrm-refresh-ico" aria-hidden="true">⟳</span>
              {refreshing ? t('refreshing') : t('refresh')}
            </button>
          </div>
        </div>
        <p className="dshrm-sub">{t('subtitle')}</p>
        {onSetEntryLocation !== undefined
          ? (
            /* A named segmented control, not a third tablist: this picks a
               setting, and two real tablists already sit further down the same
               column. The name is on screen because three short words alone say
               nothing about what they decide, and each segment carries a glyph
               for where the entry will live. */
            <div className="dshrm-entry" role="group" aria-label={t('entryLocation')}>
              <span className="dshrm-entry-l" aria-hidden="true">{t('entryLocation')}</span>
              <div className="dshrm-entry-seg">
                {ENTRY_LOCATIONS.map((value) => (
                  <button
                    key={value}
                    type="button"
                    className={entryLocation === value ? 'dshrm-entry-btn on' : 'dshrm-entry-btn'}
                    aria-pressed={entryLocation === value}
                    disabled={entryPending}
                    onClick={() => onSetEntryLocation(value)}
                  >
                    <EntryGlyph location={value} />
                    {t(ENTRY_LABEL[value])}
                  </button>
                ))}
              </div>
            </div>
          )
          : null}
      </header>

      {wizardOpen ? wizard : null}

      <div className="dshrm-stats">
        <div className="dshrm-stat">
          <span className="dshrm-stat-n">{inScope.length}</span>
          <span className="dshrm-stat-l">{t('stat.total')}</span>
        </div>
        <div className="dshrm-stat on">
          <span className="dshrm-stat-n">{enabled}</span>
          <span className="dshrm-stat-l">{t('stat.enabled')}</span>
        </div>
        <div className="dshrm-stat off">
          <span className="dshrm-stat-n">{inScope.length - enabled}</span>
          <span className="dshrm-stat-l">{t('stat.disabled')}</span>
        </div>
        <div className={diagnostics > 0 ? 'dshrm-stat warn' : 'dshrm-stat'}>
          {diagnostics > 0 || diagOnly
            ? (
              <button
                type="button"
                className={'dshrm-stat-btn' + (diagOnly ? ' on' : '')}
                aria-pressed={diagOnly}
                title={t('statDiagnosticsHint')}
                onClick={() => setDiagnosticsView(!diagOnly)}
              >
                <span className="dshrm-stat-n">{diagnostics}</span>
                <span className="dshrm-stat-l">{t('stat.diagnostics')}</span>
              </button>
            )
            : (
              <>
                <span className="dshrm-stat-n">{diagnostics}</span>
                <span className="dshrm-stat-l">{t('stat.diagnostics')}</span>
              </>
            )}
        </div>
      </div>

      <p className="dshrm-cost">
        <span className="dshrm-cost-n">{format(t('costValue'), { n: resident })}</span>
        <span className="dshrm-cost-l">{t('costLabel')}</span>
        <button type="button" className="dshrm-link" onClick={() => setDetailsOpen(true)}>{t('costDetails')}</button>
      </p>
      <p className="dshrm-note">{t('tokenNote')}</p>
      {error !== null ? <p className="dshrm-error" role="alert">{format(t('writeFailed'), { message: error })}</p> : null}
      {detailsOpen
        ? <TokenBreakdown rules={inScope} diagnostics={scanDiagnostics} t={t} onClose={() => setDetailsOpen(false)} />
        : null}

      {/* Two tablists used to be the same shape and the same size, an inch
          apart, with their names visible only to a screen reader — which is why
          they were easy to confuse. Each group now shows its own label. */}
      <div className="dshrm-tabgroup">
        <span className="dshrm-field-l" aria-hidden="true">{t('tablist.scope')}</span>
          <div className="dshrm-tabline">
          <div className="dshrm-tabs dshrm-tabs-seg" role="tablist" aria-label={t('tablist.scope')}>
          {scopeTabs.map(([key, label]) => (
            <button
              key={key}
              id={tabId('scope', key)}
              type="button"
              role="tab"
              aria-selected={scope === key}
              aria-controls={PANEL_BODY_ID}
              tabIndex={scope === key ? 0 : -1}
              className={'dshrm-tab' + (scope === key ? ' on' : '')}
              onClick={() => selectScope(key)}
              onKeyDown={onTabKey(scopeTabs.map(([tabKey]) => tabKey), scope, selectScope)}
            >{label}</button>
          ))}
          </div>
        {/* The wizard's door sits with the tier it writes into, not on the title
            line. It was reported as hard to find up there (2026-12-04), and a
            form that writes into one tier belongs beside the tab that picks the
            tier. Same null check the wizard itself uses, so the door and the
            room cannot disagree. */}
        {wizard === null
          ? null
          : (
            <button type="button" className="dshrm-btn dshrm-newrule" aria-expanded={wizardOpen} onClick={() => setWizardOpen((open) => !open)}>
              {wizardOpen ? t('wizard.close') : t('wizard.open')}
            </button>
          )}
        </div>
      </div>
      <div className="dshrm-tabgroup">
        <span className="dshrm-field-l" aria-hidden="true">{t('tablist.status')}</span>
        <div className="dshrm-tabs" role="tablist" aria-label={t('tablist.status')}>
        {statusTabs.map(([key, label]) => (
          <button
            key={key}
            id={tabId('status', key)}
            type="button"
            role="tab"
            aria-selected={status === key}
            aria-controls={PANEL_BODY_ID}
            tabIndex={status === key ? 0 : -1}
            className={'dshrm-tab' + (status === key ? ' on' : '')}
            onClick={() => setStatus(key)}
            onKeyDown={onTabKey(statusTabs.map(([tabKey]) => tabKey), status, setStatus)}
          >{label}</button>
        ))}
        </div>
      </div>

      <div className="dshrm-filters">
        <label className="dshrm-field">
          <span className="dshrm-field-l">{t('filter.source')}</span>
          <select
            className="dshrm-select"
            value={sourceFilter}
            onChange={(event) => setSourceFilter(event.currentTarget.value)}
          >
            <option value="all">{format(t('filter.allSources'), { n: inScope.length })}</option>
            {/* Selected by clicking the diagnostics number; kept in the dropdown so
                the state is visible and can be left again. */}
            {diagnostics > 0 || diagOnly
              ? <option value="diag">{format(t('filter.diagnostics'), { n: diagnostics })}</option>
              : null}
            {sourceChoices.map((choice) => {
              const label = scopedSources.find((entry) => sourceId(entry) === choice)?.label ?? choice
              const n = inScope.filter((rule) => ruleSourceId(rule) === choice).length
              return <option key={choice} value={choice}>{label + ' (' + n + ')'}</option>
            })}
          </select>
        </label>
        <label className="dshrm-field">
          <span className="dshrm-field-l">{t('filter.search')}</span>
          <input
            className="dshrm-search"
            value={query}
            placeholder={t('search')}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
        </label>
        {/* A workspace only ever changes where the *project* tier is scanned
            from. In the global tier it is pure noise, and noise that contradicts
            the tab above it: the dropdown was offered while the list was showing
            user-level rules only. */}
        {onSelectWorkspace !== undefined && workspaceOptions.length > 0 && scope !== 'user'
          ? (
            <label className="dshrm-field">
              <span className="dshrm-field-l">{t('filter.workspace')}</span>
              <select
                className="dshrm-select"
                value={workspace.path ?? ''}
                title={t('selectWorkspace')}
                onChange={(event) => onSelectWorkspace(event.currentTarget.value)}
              >
                {workspace.path !== null ? <option value={workspace.path}>{workspace.path}</option> : null}
                {workspaceOptions.map((option) => <option key={option} value={option}>{option}</option>)}
              </select>
            </label>
          )
          : null}
      </div>

      {/* A walk that hit one of its caps still lists real rules — it just may
          not list all of them. Saying so above the list is the only place the
          user can learn it: a directory that was skipped leaves no row behind. */}
      {truncated || scanDiagnostics.length > 0
        ? (
          <p className="dshrm-note dshrm-scan-note" role="status">
            {truncated ? t('scanTruncated') + ' ' : ''}
            {scanDiagnostics.length > 0 ? format(t('scanDiagnostics'), { n: scanDiagnostics.length }) : ''}
          </p>
        )
        : null}

      {/* The note above says how many; it cannot say what. Each finding keeps
          its code, its line, the file it came from and the meaning of the code —
          the four things a count alone withholds. */}
      {scanDiagnostics.length > 0
        ? (
          <details className="dshrm-diag dshrm-scan-diag" open={scanDiagOpen} onToggle={(event) => setScanDiagOpen(event.currentTarget.open)}>
            <summary>{format(t('rowDiagnostics'), { n: scanDiagnostics.length })}</summary>
            <ul className="dshrm-diag-list">
              {scanDiagnostics.map((d, index) => (
                <ScanDiagnosticRow key={d.code + '-' + index} row={d} t={t} />
              ))}
            </ul>
          </details>
        )
        : null}

      {!hasAnyRule
        ? (
          <p className="dshrm-empty dshrm-full" role="tabpanel" id={PANEL_BODY_ID} aria-labelledby={panelLabel}>
            {workspace.source === 'none' ? t('noWorkspace') : t('empty')}
            {workspace.path !== null ? <span className="dshrm-group-path">{workspace.path}</span> : null}
          </p>
        )
        : inScope.length === 0
          ? <p className="dshrm-empty dshrm-full" role="tabpanel" id={PANEL_BODY_ID} aria-labelledby={panelLabel}>{t('tierEmpty')}</p>
          : bySource.length === 0
            ? <p className="dshrm-empty dshrm-full" role="tabpanel" id={PANEL_BODY_ID} aria-labelledby={panelLabel}>{t('noMatch')}</p>
          : (
            <div className="dshrm-groups" role="tabpanel" id={PANEL_BODY_ID} aria-labelledby={panelLabel}>
              {groups.map((group) => (
                <section key={group.key} className="dshrm-group">
                  <header className="dshrm-group-head">
                    <button
                      type="button"
                      className="dshrm-fold"
                      aria-expanded={!collapsed.includes(group.key)}
                      onClick={() => toggleCollapse(group.key)}
                    >
                      <span className="dshrm-caret">{collapsed.includes(group.key) ? '\u25B6' : '\u25BC'}</span>
                      <SourceBadge group={group} />
                      <span className="dshrm-group-label">{group.label}</span>
                      <span className="dshrm-scope-tag">{t('scope.' + group.scope)}</span>
                      <span className="dshrm-group-count">
                        {format(t('groupCount'), { total: group.rules.length })}
                      </span>
                    </button>
                    {/* A row of identical unlabelled checkboxes: each one needs
                        its own name, or a screen reader announces "checkbox"
                        once per source with no way to tell them apart. */}
                    <label className="dshrm-switch" title={t('toggleSource')}>
                      <input
                        type="checkbox"
                        role="switch"
                        aria-checked={group.enabled}
                        aria-label={format(t('switchSource'), { name: group.label })}
                        checked={group.enabled}
                        disabled={pending.includes(group.key)}
                        onChange={(event) => onToggleSource(group, event.currentTarget.checked)}
                      />
                      <span className="dshrm-track" />
                    </label>
                  </header>
                  {group.path !== ''
                    ? <p className="dshrm-group-path" title={group.path}>{group.path}</p>
                    : null}
                  {collapsed.includes(group.key) ? null : group.rules.length === 0 ? (
                    <p className="dshrm-empty dshrm-full">{t('groupEmpty')}</p>
                  ) : (
                    <ul className="dshrm-list">
                      {group.rules.map((rule) => (
                        <RuleItem
                          key={rule.path}
                          rule={rule}
                          t={t}
                          busy={pending.includes(rule.path)}
                          onSetState={onSetRuleState}
                        />
                      ))}
                    </ul>
                  )}
                </section>
              ))}
            </div>
          )}
    </div>
  )
}

/**
 * The plain-language meaning of one diagnostic code, or null when the table has
 * none.
 *
 * The table is keyed by the codes the scanner actually emits, so this reads
 * through `t` and treats "the key came back unchanged" as "no explanation for
 * this code" — a code added on the host side degrades to the bare diagnostic
 * instead of printing a locale key at the user.
 */
function diagHelp(t: (key: string) => string, code: string): string | null {
  const key = 'diag.' + code
  const text = t(key)
  return text === key ? null : text
}

/**
 * One scan-level finding: what the scanner said, where it said it, and what the
 * code means.
 *
 * These used to be flattened into a single sentence of explanations joined by
 * semicolons, which lost the one thing the scanner had already worked out — the
 * field, the line, the file. "the field was declared but has no entries" is
 * meaningless without the field's name.
 *
 * The path is printed only when the detail does not already carry it: the codes
 * raised per file end their detail with the path, and printing it twice would
 * read as two findings.
 */
export function ScanDiagnosticRow({ row, t }: {
  row: RuleDiagnosticRow
  t: (key: string) => string
}) {
  const help = diagHelp(t, row.code)
  const path = row.path !== undefined && !row.detail.includes(row.path) ? row.path : undefined
  return (
    <li>
      <span className="dshrm-diag-code">{row.code}</span>
      {row.line === undefined ? null : <span className="dshrm-diag-line">{format(t('diagLine'), { line: row.line })}</span>}
      {': ' + row.detail}
      {path === undefined ? null : <span className="dshrm-diag-path">{format(t('diagPath'), { path })}</span>}
      {help === null ? null : <span className="dshrm-diag-help">{help}</span>}
    </li>
  )
}

/** One rule row: name, badges, two-line description, reason, and its state. */
export function RuleItem({ rule, t, busy, onSetState, openDiagnostics, onToggleDiagnostics }: {
  rule: RuleRow
  t: (key: string) => string
  busy: boolean
  onSetState: (rule: RuleRow, state: RuleRow['override']) => void
  /** Controlled fold state; omit to let the row own it. */
  openDiagnostics?: boolean
  onToggleDiagnostics?: (open: boolean) => void
}) {
  // The host always sends `override`; the fallback only covers a hand-written
  // fixture that predates the field, and reads as "follow the file".
  const override = rule.override ?? null
  const bucket = statusOf(rule)
  const cost = ruleCost(rule)
  const reason = disabledReasonKey(rule)
  const note = t(noteKeyOf(rule))
  // The row owns the fold state unless a caller supplies one, so the static
  // markup tests and a consumer that wants the fold open both work.
  const [ownOpen, setOwnOpen] = useState(false)
  const open = openDiagnostics ?? ownOpen
  const setOpen = openDiagnostics === undefined ? setOwnOpen : onToggleDiagnostics ?? (() => {})
  return (
    <li className={'dshrm-row dshrm-' + bucket} data-rule={rule.path}>
      <div className="dshrm-row-main">
        <div className="dshrm-row-top">
          <span className="dshrm-name" title={rule.path}>{rule.name}</span>
          {/* The tag still names the file's own state ("on demand"); the extra
              class and title say why it is resident in this session anyway. */}
          <span
            className={'dshrm-type' + (rule.attached === true ? ' is-attached' : '')}
            title={rule.attached === true ? t('note.attached') : undefined}
          >
            {t('type.' + rule.type)}
          </span>
          <span className="dshrm-tokens">{format(t('tokens'), { n: cost.resident })}</span>
        </div>
        {rule.description !== ''
          ? <p className="dshrm-desc">{rule.description}</p>
          : null}
        <span className="dshrm-row-note">
          {reason === null ? note : format(t('offWith'), { reason: t(reason) })}
        </span>
        {/* The stat bar counts diagnostics; without this the number had no outlet.
            A fold rather than a tooltip: the text has to be readable and
            selectable, and a native title is neither of those on a touch screen. */}
        {rule.diagnostics.length > 0
          ? (
            <details className="dshrm-diag" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
              <summary>{format(t('rowDiagnostics'), { n: rule.diagnostics.length })}</summary>
              <ul className="dshrm-diag-list">
                {rule.diagnostics.map((d, index) => {
                  const help = diagHelp(t, d.code)
                  return (
                    <li key={d.code + '-' + index}>
                      <span className="dshrm-diag-code">{d.code}</span>
                      {d.line === undefined ? null : <span className="dshrm-diag-line">{format(t('diagLine'), { line: d.line })}</span>}
                      {': ' + d.detail}
                      {help === null ? null : <span className="dshrm-diag-help">{help}</span>}
                    </li>
                  )
                })}
              </ul>
            </details>
          )
          : null}
      </div>
      {/* The four-state control. A switch could only say on/off; the two states
          it could not express - "follow the file" and "the file wins" - are
          exactly what this panel is for, so the row carries a select. Its
          accessible name carries the tier too: the same rule can exist in both,
          and "a" twice over is the ambiguity this is here to remove. */}
      <div className="dshrm-state">
        <select
          className="dshrm-select dshrm-state-select"
          title={t('toggleRule')}
          value={choiceOf(override)}
          aria-label={format(t('switchRule'), { name: rule.name, scope: t('scope.' + rule.scope) })}
          disabled={busy || rule.disabledBy === 'source'}
          onChange={(event) => onSetState(rule, overrideOf(event.currentTarget.value))}
        >
          <option value="follow">{format(t('state.follow'), { type: t('type.' + rule.type) })}</option>
          <option value="always">{t('state.always')}</option>
          <option value="requested">{t('state.requested')}</option>
          <option value="off">{t('state.off')}</option>
        </select>
        {/* Reset is offered only where there is something to reset: a row already
            following its file needs no second control. The source-off row keeps
            its Reset visible but disabled, so the override it holds stays
            readable instead of disappearing with the control. */}
        {override === null
          ? null
          : (
            <button
              type="button"
              className="dshrm-reset"
              disabled={busy || rule.disabledBy === 'source'}
              aria-label={format(t('stateResetLabel'), { name: rule.name, scope: t('scope.' + rule.scope) })}
              onClick={() => onSetState(rule, null)}
            >
              {t('state.reset')}
            </button>
          )}
        {/* What the file itself declares, shown exactly when the two can differ:
            an overridden row, and a row whose source is off - the greyed-out
            control must still say which state it is holding. */}
        {override !== null || rule.disabledBy === 'source'
          ? <span className="dshrm-file-says">{format(t('state.fileSays'), { type: t('type.' + rule.type) })}</span>
          : null}
      </div>
    </li>
  )
}

/**
 * Carry the workspace the panel is looking at on the route itself.
 *
 * `route` already owns its query string (`RULES_ROUTE` has none today, but a
 * caller may pass one), so the parameter is appended with `&` when needed
 * rather than blindly with `?`.
 */
export function withWorkspace(route: string, workspace: string | null): string {
  if (workspace === null || workspace === '') return route
  const separator = route.includes('?') ? '&' : '?'
  return route + separator + 'workspace=' + encodeURIComponent(workspace)
}

/**
 * Ask the host to ignore its caches for one read.
 *
 * A repeated read is deliberately cheap — the host answers it from a 30-second
 * slot — which makes the Refresh button look broken: the timestamp it prints
 * does not move. The parameter is what makes the button mean what it says.
 */
export function withRefresh(route: string): string {
  const separator = route.includes('?') ? '&' : '?'
  return route + separator + 'refresh=1'
}

/**
 * Read the host's catalog. Throws on a failed request or a malformed body.
 *
 * Only `rules` is required: `sources`/`scannedAt` arrived later, and a host
 * built before them must still render its list rather than fail outright.
 */
export async function fetchRules(
  route: string = RULES_ROUTE,
  doFetch: typeof fetch | undefined = globalThis.fetch,
  workspacePath: string | null = null,
  refresh = false,
): Promise<RulesPayload> {
  if (typeof doFetch !== 'function') throw new Error('no fetch in this environment')
  const target = withWorkspace(route, workspacePath)
  const response = await doFetch(resolveUrl(refresh ? withRefresh(target) : target), { headers: { accept: 'application/json' } })
  if (!response.ok) throw new Error(`rules request failed: ${response.status}`)
  const body: unknown = await response.json()
  // The host is a different process boundary, so the shape is checked rather
  // than trusted; a bad payload must not render as a half-populated list.
  if (typeof body !== 'object' || body === null || !Array.isArray((body as { rules?: unknown }).rules)) {
    throw new Error('rules response is not a list')
  }
  const payload = body as Partial<RulesPayload>
  return {
    rules: payload.rules ?? [],
    sources: Array.isArray(payload.sources) ? payload.sources : [],
    scannedAt: typeof payload.scannedAt === 'number' ? payload.scannedAt : 0,
    // A host built before these fields sends neither, which reads as "the walk
    // was whole" — the same thing its silence used to mean.
    diagnostics: Array.isArray(payload.diagnostics) ? payload.diagnostics : [],
    truncated: payload.truncated === true,
    workspace: payload.workspace ?? { path: null, source: 'none' },
    // An unrecognized location falls back to the layout every earlier build
    // had, rather than to one that would hide the entry.
    entryLocation: isRulesEntryLocation(payload.entryLocation) ? payload.entryLocation : 'both',
    // The wizard's destinations ride with every document, including a plain
    // read. They are passed through rather than defaulted: a host that predates
    // the wizard must keep answering exactly the document it always did, and
    // the panel already reads an absent list as "no wizard".
    ...(Array.isArray(payload.writeSources) ? { writeSources: payload.writeSources } : {}),
    ...(Array.isArray(payload.writeTargets) ? { writeTargets: payload.writeTargets } : {}),
    ...(typeof payload.projectRoot === 'string' ? { projectRoot: payload.projectRoot } : {}),
  }
}

/** Send one write to the host and return the refreshed document. */
export async function postAction(
  action: RulesAction,
  route: string = RULES_ROUTE,
  doFetch: typeof fetch | undefined = globalThis.fetch,
  workspacePath: string | null = null,
): Promise<RulesPayload> {
  if (typeof doFetch !== 'function') throw new Error('no fetch in this environment')
  const response = await doFetch(resolveUrl(withWorkspace(route, workspacePath)), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(action),
  })
  if (!response.ok) throw new Error(`rules update failed: ${response.status}`)
  const body: unknown = await response.json()
  if (typeof body !== 'object' || body === null || !Array.isArray((body as { rules?: unknown }).rules)) {
    throw new Error('rules response is not a list')
  }
  const payload = body as Partial<RulesPayload>
  return {
    rules: payload.rules ?? [],
    sources: Array.isArray(payload.sources) ? payload.sources : [],
    scannedAt: typeof payload.scannedAt === 'number' ? payload.scannedAt : 0,
    diagnostics: Array.isArray(payload.diagnostics) ? payload.diagnostics : [],
    truncated: payload.truncated === true,
    workspace: payload.workspace ?? { path: null, source: 'none' },
    entryLocation: isRulesEntryLocation(payload.entryLocation) ? payload.entryLocation : 'both',
    ...(Array.isArray(payload.writeSources) ? { writeSources: payload.writeSources } : {}),
    ...(Array.isArray(payload.writeTargets) ? { writeTargets: payload.writeTargets } : {}),
    ...(typeof payload.projectRoot === 'string' ? { projectRoot: payload.projectRoot } : {}),
    // Only the host can compose the file, and it answers a preview request with
    // the composition beside the document; an older host simply has no such
    // field, which the panel reads as nothing composed yet.
    ...(isPreviewResult(payload.preview) ? { preview: payload.preview } : {}),
    // A create answer comes back on the same document: the files it made, or the
    // reason it made none. Absent on every other response, so nothing else has to
    // distinguish "no create happened" from "a create happened and refused".
    ...(isCreatedFiles(payload.created) ? { created: payload.created } : {}),
    ...(isCreateRefusal(payload.refusal) ? { refusal: payload.refusal } : {}),
  }
}

/**
 * Panel state: the catalog, how the read went, and the two write actions.
 *
 * A write is **optimistic then reconciled**: the row flips immediately so the
 * checkbox does not lag, the host's response replaces the payload, and a
 * failure rolls the flip back and surfaces the error. Nothing is left showing a
 * state the host did not confirm.
 */
export function useRules(route: string = RULES_ROUTE) {
  const [payload, setPayload] = useState<RulesPayload>({ rules: [], sources: [], scannedAt: 0, diagnostics: [], truncated: false, workspace: { path: null, source: 'none' }, entryLocation: 'both' })
  // Which directory the panel is showing. null is the host's own choice, which
  // is also what a panel that never had a choice keeps sending.
  const [workspacePath, setWorkspacePath] = useState<string | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [nonce, setNonce] = useState(0)
  const [pending, setPending] = useState<readonly string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  // A refresh is an ascending tick plus the tick the last read served. The
  // effect can only tell the two apart after the read settles: comparing them
  // anywhere earlier made a StrictMode double-invoke mark its own second run as
  // satisfied, and the forced flag then never reached the request.
  const [refreshTick, setRefreshTick] = useState(0)
  const servedRefresh = useRef(0)
  // The last composition the host answered, and a counter that decides which
  // answer may land. Every keystroke asks for a preview, and the host answers
  // in whatever order it finishes: an older answer on screen beside newer text
  // would show a file that is not the one being composed.
  const [preview, setPreview] = useState<RulePreviewResult | null>(null)
  const previewSeq = useRef(0)
  // The last create batch the host answered. Unlike the preview this is not
  // order-sensitive - only one batch is ever in flight, and its answer is a
  // record of files that now exist rather than a composition that can go stale.
  const [creation, setCreation] = useState<RuleCreation | null>(null)

  const EMPTY: RulesPayload = { rules: [], sources: [], scannedAt: 0, diagnostics: [], truncated: false, workspace: { path: null, source: 'none' }, entryLocation: 'both' }

  useEffect(() => {
    let cancelled = false
    const tick = refreshTick
    const forced = isForcedRead(tick, servedRefresh.current)
    // A forced read must not blank the panel: it already has rows, and swapping
    // them for the loading state is what made a refresh look like a reload.
    if (!forced) setState('loading')
    setRefreshing(forced)
    fetchRules(route, undefined, workspacePath, forced)
      .then((next) => { if (!cancelled) { setPayload(next); setState('ready') } })
      .catch(() => { if (!cancelled) { setPayload(EMPTY); setState('failed') } })
      .finally(() => {
        if (cancelled) return
        // Only the read that answered this tick may retire it, so two clicks in
        // a row stay two forced reads and neither blanks the list.
        servedRefresh.current = tick
        setRefreshing(false)
      })
    return () => { cancelled = true }
  }, [route, nonce, workspacePath, refreshTick])

  const retry = useCallback(() => setNonce((n) => n + 1), [])

  /**
   * The Refresh button: read again, past the host's caches.
   *
   * The tick only moves here; the effect decides whether the read it starts is
   * a forced one, and retires the tick from the read's own finally.
   */
  const refresh = useCallback(() => {
    setRefreshTick((n) => n + 1)
  }, [])

  // The callbacks below need the latest payload without re-creating themselves
  // on every read; a ref keeps 'send' stable for the memoized rows. Declared
  // before 'send' so the ref exists for the whole life of the callback.
  const payloadRef = useRef(payload)
  payloadRef.current = payload

  // A write that settles after the panel is gone must not touch its state: the
  // payload is discarded anyway. Reset on mount so a StrictMode remount - whose
  // cleanup runs before the effect runs again - cannot leave it false.
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  /**
   * Send one action, then reconcile or roll back.
   *
   * The refreshed document is returned as well as stored, so a caller that
   * needs something out of the answer - the preview, which is not part of the
   * document - does not have to read state that another send may have already
   * replaced. null means the write did not happen: it failed, or the panel was
   * gone by the time it settled.
   */
  const send = useCallback(async (action: RulesAction, toggling: string): Promise<RulesPayload | null> => {
    const before = payloadRef.current
    setPending((current) => [...current, toggling])
    setError(null)
    setPayload(optimistic(before, action))
    try {
      const next = await postAction(action, route, undefined, workspacePath)
      if (!alive.current) return null
      setPayload(next)
      return next
    } catch (cause) {
      if (!alive.current) return null
      // Roll back to exactly what the host last confirmed.
      setPayload(before)
      setError(cause instanceof Error ? cause.message : String(cause))
      return null
    } finally {
      if (alive.current) setPending((current) => current.filter((key) => key !== toggling))
    }
  }, [route, workspacePath])

  const setRuleState = useCallback((rule: RuleRow, state: RuleRow['override']) => {
    // The tier travels with the write, so a row in one tier cannot flip the
    // same-named rule in the other. `state: null` is the real payload: it is how
    // the panel asks the host to drop the override and follow the file again.
    void send({ action: 'setRuleState', key: rule.sourceKey, path: rule.path, state, scope: rule.scope }, rule.path)
  }, [send])

  const toggleSource = useCallback((group: SourceGroup, enabled: boolean) => {
    void send({ action: 'setSource', key: sourceKeyOf(group.key), enabled, scope: group.scope }, group.key)
  }, [send])

  const selectWorkspace = useCallback((path: string) => { setWorkspacePath(path) }, [])

  /**
   * Move the entry, optimistically then reconciled like the two switches.
   *
   * The write goes to the same route as every other action, and the response
   * carries the whole document back - the location included, so a rollback
   * restores the last location the host actually confirmed.
   */
  const setEntryLocation = useCallback((location: RulesEntryLocation) => {
    void send({ action: 'setEntry', location }, 'entry:' + location)
  }, [send])

  /**
   * Ask the host to compose the draft and say where it would go.
   *
   * A preview is not a write and is not optimistic: nothing on screen claims
   * the file exists, so there is nothing to reconcile until the host answers.
   * The answer is stored only when it is the newest request's, so typing fast
   * cannot leave an older composition under newer text.
   */
  const previewRule = useCallback((request: RulePreviewRequest) => {
    const seq = previewSeq.current + 1
    previewSeq.current = seq
    void send({ action: 'previewRule', sourceKey: request.sourceKey, scope: request.scope, draft: request.draft }, 'preview')
      .then((next) => {
        if (next === null || !alive.current || seq !== previewSeq.current) return
        setPreview(isPreviewResult(next.preview) ? next.preview : null)
      })
  }, [send])

  /**
   * Ask the host to create the batch.
   *
   * The batch is not optimistic either: no row claims a file exists until the
   * host says it wrote one. The answer is held whole - the files, or the reason
   * there are none - because a create is a commit, not a composition that later
   * keystrokes can invalidate. A dropped connection leaves the previous answer
   * in place rather than reporting success.
   */
  const createRules = useCallback((requests: readonly RuleCreateRequest[]) => {
    void send({ action: 'createRules', requests }, 'create').then((next) => {
      if (next === null || !alive.current) return
      if (isCreatedFiles(next.created)) setCreation({ ok: true, created: next.created })
      else if (isCreateRefusal(next.refusal)) setCreation({ ok: false, refusal: next.refusal })
    })
  }, [send])

  return {
    rules: payload.rules, sources: payload.sources, scannedAt: payload.scannedAt,
    scanDiagnostics: payload.diagnostics ?? [], truncated: payload.truncated === true,
    workspace: payload.workspace, entryLocation: payload.entryLocation,
    state, retry, refresh, refreshing, setPayload, pending, error, setRuleState, toggleSource,
    selectedWorkspace: workspacePath, selectWorkspace, setEntryLocation,
    writeSources: payload.writeSources ?? [], writeTargets: payload.writeTargets ?? [],
    projectRoot: payload.projectRoot ?? null, preview,
    // The form says a composition is on its way; it must not also look idle.
    previewing: pending.includes('preview'), previewRule,
    creation, creating: pending.includes('create'), createRules,
  }
}



function ListIcon({ size }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size ?? 16} height={size ?? 16} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden>
      <path d="M4 6h16M4 12h16M4 18h10" />
    </svg>
  )
}

/**
 * Register every entry point.
 *
 * Returns a disposer that removes all of them. Each \`inject\` callback hands
 * back the disposal function it received from \`register\`, so unloading the
 * plugin leaves no stale slot.
 */
export function register(ctx: Context, t: (key: string) => string): () => void {
  // Styles ride the first registration rather than a module side effect, so a
  // bundle that is loaded but never registered leaves no stray <style> behind.
  installPanelStyles()

  const disposers: Array<() => void> = []
  // One disposer per slot: `inject` re-runs its callback when its service
  // changes, and a second disposer for the same slot would be called twice.
  const kept = new Set<string>()
  const panel = () => {
    const {
      rules, sources, workspace, scannedAt, state, retry, refresh, refreshing, pending, error,
      setRuleState, toggleSource, selectedWorkspace, selectWorkspace, scanDiagnostics, truncated,
      entryLocation, setEntryLocation, writeSources, writeTargets, projectRoot, preview, previewing,
      previewRule, creation, creating, createRules,
    } = useRules()
    return (
      <RulesPanel
        ctx={ctx}
        t={t}
        rules={rules}
        sources={sources}
        workspace={workspace}
        scannedAt={scannedAt}
        selectedWorkspace={selectedWorkspace}
        onSelectWorkspace={selectWorkspace}
        state={state}
        onRetry={retry}
        refreshing={refreshing}
        onRefresh={refresh}
        scanDiagnostics={scanDiagnostics}
        truncated={truncated}
        onSetRuleState={setRuleState}
        onToggleSource={toggleSource}
        pending={pending}
        error={error}
        entryLocation={entryLocation}
        onSetEntryLocation={setEntryLocation}
        entryPending={pending.some((key) => key.startsWith('entry:'))}
        writeSources={writeSources}
        writeTargets={writeTargets}
        projectRoot={projectRoot}
        preview={preview}
        previewing={previewing}
        onPreview={previewRule}
        creation={creation}
        creating={creating}
        onCreate={createRules}
      />
    )
  }

  // The live registration per slot, addressed by name: the location gate retires
  // a slot long after keep() filed it, and it has to retire exactly the
  // registration that is live right now - not merely stop filing new ones.
  const bySlot = new Map<string, () => void>()

  // The slots the stored location excludes. Kept across re-registrations so a
  // slot whose inject callback runs again ends up excluded again.
  const hidden = new Set<string>()

  /**
   * Retire the live registration for each named slot, and remember the choice.
   *
   * Both halves matter. Calling the disposer removes the registration Cordis is
   * holding; remembering the name covers the other path, where an inject
   * callback runs again later and would otherwise put the entry back in a place
   * the user asked it not to be.
   */
  const retire = (slots: readonly string[]): void => {
    for (const slot of slots) {
      hidden.add(slot)
      kept.delete(slot)
      const dispose = bySlot.get(slot)
      if (dispose === undefined) continue
      bySlot.delete(slot)
      // Out of the list as well as called: the outer disposer must not call a
      // registration that is already gone a second time.
      const at = disposers.indexOf(dispose)
      if (at >= 0) disposers.splice(at, 1)
      dispose()
    }
  }

  const keep = (slot: string, result: unknown): void => {
    if (kept.has(slot)) return
    kept.add(slot)
    if (typeof result !== 'function') return
    const dispose = result as () => void
    bySlot.set(slot, dispose)
    disposers.push(dispose)
    // The read may have landed before this callback ran - inject order is not a
    // promise, and a re-registration can come long after. Whoever is second
    // still reaches the same end state.
    if (hidden.has(slot)) retire([slot])
    // The last registration arms the one read: all four are in place by now, so
    // nothing can be retired before it exists, and a slot re-registered later
    // is covered by the memory above rather than by a second request.
    keepStart()
  }

  let gateStarted = false

  /**
   * Arm the entry read once, after the fourth slot is registered.
   *
   * Deferred rather than run inline because the inject callbacks are the only
   * thing this function is allowed to rely on: with no slots at all it never
   * runs, so a context that cannot register has nothing to fetch for. Deferred
   * in time as well, because Cordis runs an inject callback synchronously and
   * `register` has to have returned before its disposer can mean anything.
   */
  const keepStart = (): void => {
    if (gateStarted || kept.size < FOUR_SLOTS.length) return
    gateStarted = true
    const arm = typeof setTimeout === 'function' ? setTimeout : undefined
    const run = (): void => { void gate() }
    if (arm === undefined) run()
    else arm(run, 0)
  }

  let live = true

  /**
   * Read the stored entry location and drop the slots it excludes.
   *
   * Every slot is registered first and pruned afterwards, in that order on
   * purpose: this read is asynchronous and may never answer at all - an older
   * host serves no entry route, and a page whose plugin was registered by a test
   * has neither fetch nor DOM. Waiting for the answer before registering would
   * mean an entry-less panel whenever it did not arrive; pruning only what the
   * answer excludes leaves the previous layout as the floor.
   */
  const gate = async (): Promise<void> => {
    try {
      const response = await (globalThis.fetch as typeof fetch)(resolveUrl(ENTRY_ROUTE), { headers: { accept: 'application/json' } })
      if (!response.ok) return
      const body: unknown = await response.json()
      const location = typeof body === 'object' && body !== null ? (body as { entryLocation?: unknown }).entryLocation : undefined
      // Anything unrecognized - an older host, a value a later build adds -
      // keeps every slot: silence must never be read as "hide the entry".
      if (!isRulesEntryLocation(location) || location === 'both' || !live) return
      retire(ENTRY_HIDES[location])
    } catch {
      // No host, no answer, every slot stays. This catch is the entire error
      // policy, so an unhandled rejection can never reach the page.
    }
  }

  // The section and its icon share one id; a mismatch means no icon renders.
  ctx.slots.inject('settings.section', () =>
    keep('settings.section', ctx.slots.register(
      { name: 'settings.section', id: SECTION_ID, order: 30, label: () => t('title'), locale: NS },
      panel,
    )))
  ctx.slots.inject('settings.section.icon', () =>
    keep('settings.section.icon', ctx.slots.register(
      { name: 'settings.section.icon', id: SECTION_ID, locale: NS },
      ListIcon,
    )))
  ctx.slots.inject('sidebar.panellist', () =>
    keep('sidebar.panellist', ctx.slots.register(
      { name: 'sidebar.panellist', id: PANEL_ID, order: 3, label: () => t('panel'), locale: NS },
      ListIcon,
    )))
  // Clicking the sidebar entry opens this panel: \`key\` must equal the
  // \`sidebar.panellist\` id or the click has nothing to render. The host's own
  // plugin manager pairs them the same way (\`main\` key \`plugins\` /
  // \`sidebar.panellist\` id \`plugins\`).
  ctx.slots.inject('main', () =>
    keep('main', ctx.slots.register(
      { name: 'main', key: PANEL_ID, locale: NS },
      panel,
    )))

  return () => {
    live = false
    for (const dispose of disposers) dispose()
  }
}

/** Panel strings; the locale files carry only the plugin's catalog metadata. */
export const TEXT: Record<'en' | 'zh', Record<string, string>> = {
  en: {
    title: 'Rules',
    panel: 'Rules',
    search: 'Search rules by name or description',
    tokens: '≈{n} tokens',
    empty: 'No rules found for this workspace.',
    subtitle: 'Rules from 22 conventions on disk (CodeBuddy, Cursor, Claude Code, Trae, Qoder and more) — always-on, on demand, or disabled. Read-only: no existing rule file is ever rewritten, and the wizard only ever adds a new one.',
    'stat.total': 'rules',
    'stat.enabled': 'active',
    'stat.disabled': 'disabled',
    'stat.diagnostics': 'diagnostics',
    'costValue': '≈{n}',
    'costLabel': 'tokens resident in every request',
  'costDetails': 'Details',
  'close': 'Close',
  'costRule': 'Rule',
  'costState': 'Loading',
  'costResident': 'Resident',
  'costOnDemand': 'On demand',
  'costTotal': '{n} rules',
  'costCatalog': 'On-demand index overhead',
  'costCatalogNote': 'The tags and instructions that wrap the on-demand lines — not a rule; resident whenever any rule is on demand',
  'costTruncated': '{n} rule(s) clipped by the 8000-character cap',
  'costOmitted': '{n} rule(s) dropped by a tier budget (6000 user / 12000 project)',
  // The panel above lists every finding with its file and its line; this table
  // only has to say that the same findings are counted here too.
  'costScanNote': 'The scan also reported {n} problem(s), itemised below:',
  // The injection model, stated once and correctly: an always-on rule injects
  // its body and nothing else, an on-demand rule injects one index line, and a
  // manual rule is not injected by any path at all.
  'costHint': "Always-on rules put their body in the prompt on every request; their description is not injected. On-demand rules keep one index line - path and description - in the prompt, and the body is passed in only when the model actually reads the rule. Manual rules are never injected by any path at all. The row above the total is the wrapper that text sits in, which is why it belongs to no single rule.",
  'scanTruncated': 'The scan stopped at one of its caps, so rules may be missing from this list.',
  'scanDiagnostics': '{n} scan problem(s), which belong to no single rule:',
  'tierEmpty': 'No rule of this catalog is in this scope.',
  'switchSource': 'Turn {name} rules on or off (writes state.json only)',
  // The four-state control's accessible name. The wording no longer says "on or
  // off": the choice is which of four states the rule is in, and only one of
  // them is "off".
  'switchRule': "Choose {name}'s state in {scope} (writes state.json only)",
  'state.follow': 'Follow file ({type})',
  'state.always': 'Always',
  'state.requested': 'On demand',
  'state.off': 'Disabled',
  'state.reset': 'Reset',
  'state.fileSays': 'the file says {type}',
  'stateResetLabel': "Reset {name} in {scope} to the file's own state",
    'filter.source': 'Source',
    'filter.allSources': 'All sources ({n})',
    'filter.diagnostics': 'Rules with diagnostics ({n})',
    'filter.workspace': 'Workspace',
    'selectWorkspace': 'Workspace shown by this panel',
    'statDiagnosticsHint': 'Show only the rules with diagnostics',
    // The panel shows a diagnostic's code and its line; these two say what the
    // code means, which is the part a bare code never conveyed.
    'diagLine': 'line {line}',
    'diagPath': 'in {path}',
    'diag.fm.malformed': 'not a key: value line, so it was ignored',
    'diag.fm.emptyList': 'the field was declared but has no entries',
    'diag.list.empty': 'declared as an empty list, so the rule matches no file',
    'diag.trigger.missing': 'this convention requires a trigger field',
    'diag.trigger.unknown': 'unrecognised trigger, handled by the fallback rule',
    'diag.type.unknown': 'unrecognised type, handled by the fallback rule',
    'diag.type.tierOverridden': 'this convention keeps user-level rules always on, so the file state is ignored',
    'diag.requested.noDescription': 'an on-demand rule is only discoverable through its description',
    'diag.scan.truncated': 'the depth or entry limit was reached; some rules may be missing',
    'diag.scan.unreadable': 'the directory could not be read, so it was skipped',
    'diag.read.failed': 'the file could not be read, so it was skipped',
    'diag.classify.skipped': 'not recognised as a rule file, so it was skipped',
    // src/attach.ts: file-scoped attachment of on-demand rules.
    'diag.attach.limit': 'more file-scoped rules declared patterns than can be compiled at once; the rest stay on demand',
    'diag.attach.pattern': 'this pattern was skipped as too risky to match against',
    'diag.attach.slow': 'the pattern exceeded the match time budget, so the rule stays on demand',
    'filter.search': 'Search',
    // The scan only creates a card for a directory it resolved, so "does not
    // exist" was never the reason this line appeared: the card is here because
    // the directory *does* exist and holds nothing (or nothing matching).
    'groupEmpty': 'This source directory exists, but has no rules yet.',
    noWorkspace: 'No workspace could be determined yet, so there is nothing to scan. Open a folder, or send one message, then reload.',
    loading: 'Loading rules…',
    loadFailed: 'Could not load rules from the host.',
    retry: 'Retry',
    refresh: 'Refresh',
    refreshing: 'Refreshing…',
    'scannedAt': 'Scanned {time}',
    'rowDiagnostics': '{n} diagnostics',
    'type.always': 'always',
    'type.requested': 'on demand',
    'type.manual': 'not injected',
      'scope.user': 'Global',
    'scope.project': 'Project',
    'tablist.scope': 'Scope',
    'tablist.status': 'Status',
    'tab.all': 'All ({n})',
    'tab.always': 'Always ({n})',
    'tab.requested': 'On demand ({n})',
    'tab.manual': 'Not injected ({n})',
    'tab.off': 'Disabled ({n})',
    'groupCount': '{total} rules',
    'toggleSource': 'Turn this source on or off (writes state.json only)',
    'toggleRule': "Change this rule's state (writes state.json only)",
    'tokenNote': 'Always-on rules keep their whole text in the prompt; on-demand rules keep only their description line, and the body loads when the model asks; manual rules are never injected at all.',
    'noMatch': 'No rule matches the current filters.',
    'writeFailed': 'Could not save: {message}',
    'offWith': 'Disabled — {reason}',
    'offReason.frontmatter': 'in the file (enabled: false)',
    'offReason.state': 'turned off here',
    'offReason.source': 'its source is off',
    'note.always': 'Full text resident',
    'note.requested': 'Description resident; body loads on demand',
    'note.manual': 'Never injected',
    'note.off': 'Disabled',
    // The fourth reason a body can be in the prompt, and the only one that is a
    // fact about this session rather than about the file.
    'note.attached': 'Body resident - this session touched a matching file',
    // The entry-location control: the group's own label, then one per layout.
    'entryLocation': 'Entry location',
    'entry.settings': 'Settings',
    'entry.sidebar': 'Sidebar',
    'entry.both': 'Both places',
    // The new-rule wizard. The form composes, previews and copies; the batch
    // below it asks the host to create the files, and the host's own module is
    // the only thing that ever opens one.
    'wizard.open': 'New rule',
    'wizard.close': 'Close',
    'wizard.title': 'New rule',
    'wizard.intro': 'Compose a rule here. Every destination below was resolved by the host, from the same table the scan uses. Create writes those new files and refuses a path that already exists; the copy buttons are there when you would rather place the text yourself.',
    'wizard.source': 'Convention',
    'wizard.scope': 'Scope',
    'wizard.state': 'State',
    'wizard.name': 'Title',
    'wizard.fileName': 'File name',
    'wizard.extension': 'This destination reads {ext} files; the extension is forced.',
    'wizard.description': 'Description',
    'wizard.glob': 'File pattern',
    'wizard.body': 'Body',
    'wizard.alwaysOnly': 'This convention has no frontmatter, so its file can only be always on. Once it exists you can set it to on demand or disabled from its own row - that writes state.json only.',
    'wizard.idle': 'Start typing: the destinations and their exact bytes appear here.',
    'wizard.composing': 'Composing…',
    'wizard.fileCount': 'One draft, {n} destination(s)',
    'wizard.copyContent': 'Copy contents',
    'wizard.copyPath': 'Copy path',
    'wizard.reveal': 'Show in file manager',
    'wizard.revealed': 'Opened the folder.',
    'wizard.revealFailed': 'No file manager here; the path went to the clipboard instead.',
    'wizard.copied': 'Copied.',
    'wizard.copiedFallback': 'Copied (the clipboard API was unavailable, so the fallback ran).',
    'wizard.copyFailed': 'Could not copy; select the text and copy it yourself.',
    'wizard.noProjectRoot': 'No project root was found (a project is the nearest directory holding a .git), so only the global scope can take a new file here.',
    'wizard.state.always': 'Always on',
    'wizard.state.requested': 'On demand',
    'wizard.state.off': 'Disabled (enabled: false)',
    'wizard.err.empty': 'The file name is empty.',
    'wizard.err.separator': 'The file name cannot contain a path separator.',
    'wizard.err.hidden': 'The file name cannot start with a dot; hidden files are not scanned.',
    'wizard.err.parent': 'The file name cannot contain "..".',
    'wizard.err.reserved': 'That is a Windows reserved device name.',
    'wizard.err.tooLong': 'The file name is too long.',
    'wizard.err.extension': 'This destination accepts only the extension shown above.',
    'wizard.err.noTarget': 'This convention has no directory of its own at this scope, so it cannot take a new file here.',
    'wizard.batchIntro': 'Tick every other convention that should get the same text. Each one gets its own file, written only when you press Create.',
    'wizard.included': 'being edited',
    'wizard.create': 'Create {n} file(s)',
    'wizard.creating': 'Creating…',
    'wizard.created': 'Created {n} file(s).',
    'wizard.bytes': '{n} bytes',
    'wizard.createErr.empty': 'No rule was asked for.',
    'wizard.createErr.noProjectRoot': 'No project root here, so the project scope cannot take a new file.',
    'wizard.createErr.noTarget': 'This convention has no directory at this scope.',
    'wizard.createErr.exists': 'A file with that name is already there. The plugin never overwrites one; pick another name.',
    'wizard.createErr.notWritable': 'The nearest existing folder is not writable.',
    'wizard.createErr.duplicate': 'Two conventions resolved to the same path.',
    'wizard.createErr.tooMany': 'Too many files in one batch.',
    'wizard.createErr.render': 'The draft could not be composed for this convention (a required field is empty).',
    'wizard.createErr.writeFailed': 'Writing failed; nothing from this batch was kept.',
    'wizard.grey.tier': 'This convention has no such scope.',
    'wizard.grey.root': 'No project root, so the project scope is unavailable.',
    'wizard.grey.target': 'No directory at this scope.',
    'wizard.grey.states': 'No state this convention can express.',
  },
  zh: {
    title: '规则',
    panel: '规则',
    search: '按名称或描述搜索规则',
    tokens: '≈{n} token',
    empty: '当前工作区没有规则。',
    subtitle: '汇集磁盘上 22 种约定的规则（CodeBuddy、Cursor、Claude Code、Trae、Qoder 等），支持全文常驻 / 按需加载 / 停用。只读：绝不改写已有规则文件，向导只新增。',
    'stat.total': '条规则',
    'stat.enabled': '生效中',
    // Matches the panel's other states: a diagnostic is a hint about a file,
    // not a failure of the catalog.
    'stat.disabled': '已停用',
    'stat.diagnostics': '诊断提示',
    'costValue': '≈{n}',
    'costLabel': '每次请求常驻的 token 约数',
  'costDetails': '详情',
  'close': '关闭',
  'costRule': '规则',
  'costState': '加载方式',
  'costResident': '常驻',
  'costOnDemand': '按需',
  'costTotal': '共 {n} 条',
  'costCatalog': '按需清单的固定开销',
  'costCatalogNote': '包裹按需索引行的标签与说明文字，不属于任何规则；只要存在按需规则就会常驻',
  'costTruncated': '有 {n} 条正文超过 8000 字符上限，已截断后计费',
  'costOmitted': '有 {n} 条因档位预算（全局 6000 / 项目 12000 字符）被整条丢弃',
  // 上面的面板会逐条列出每条问题的文件与行号，这里只需说明同一批问题在此处也计入了。
  'costScanNote': '扫描另有 {n} 条问题，明细如下：',
  // 注入模型只说一次、说对：全文常驻只注入正文，按需加载注入一行索引，
  // 不注入类没有任何路径会把它放进提示词。
  'costHint': '全文常驻类：每次请求都把正文放进提示词，描述不注入。按需加载类：只有一行索引（路径 + 描述）常驻，正文在模型真正读取这条规则时才传入。不注入类：任何路径都不会把它放进提示词。合计上方那一行就是包住这些索引行的固定文字，所以它不属于任何单条规则。',
  'scanTruncated': '扫描已达上限而中止，列表里可能缺规则。',
  'scanDiagnostics': '扫描发现 {n} 个问题，它们不属于任何单条规则：',
  'tierEmpty': '本档位没有规则。',
  'switchSource': '开关 {name} 来源的规则（只写 state.json）',
  // 四态控件的可访问名称：不再是「开关」，而是四选一。
  'switchRule': '选择 {name} 在{scope}的状态（只写 state.json）',
  'state.follow': '跟随文件（{type}）',
  'state.always': '常驻',
  'state.requested': '按需',
  'state.off': '停用',
  'state.reset': '还原',
  'state.fileSays': '文件里是 {type}',
  'stateResetLabel': '把 {name}（{scope}）还原为文件里的状态',
    'filter.source': '来源',
    'filter.allSources': '全部来源（{n}）',
    'filter.diagnostics': '有诊断的规则（{n}）',
    'filter.workspace': '工作区',
    'selectWorkspace': '本面板展示的工作区',
    'statDiagnosticsHint': '只看有诊断的规则',
    // 诊断原本只有代码与详情两段，看不懂。行号说明它在文件里的位置，
    // 解释一句说明它意味着什么、要不要处理。
    'diagLine': '第 {line} 行',
    'diagPath': '位于 {path}',
    'diag.fm.malformed': '不是 key: value 形式，已忽略该行',
    'diag.fm.emptyList': '字段已声明但没有填任何值',
    'diag.list.empty': '声明为空列表，任何文件都匹配不到',
    'diag.trigger.missing': '该约定要求提供 trigger 字段',
    'diag.trigger.unknown': 'trigger 取值不认识，已按推导规则处理',
    'diag.type.unknown': 'type 取值不认识，已按推导规则处理',
    'diag.type.tierOverridden': '该约定的用户级规则一律常驻，文件里写的状态会被忽略',
    'diag.requested.noDescription': '按需加载类只靠描述被发现，缺描述等于找不到',
    'diag.scan.truncated': '已达深度或条目上限，可能有规则没扫到',
    'diag.scan.unreadable': '该目录读不了，已跳过',
    'diag.read.failed': '该文件读不了，已跳过',
    'diag.classify.skipped': '不是可识别的规则文件，已跳过',
    // src/attach.ts：按文件自动附着。
    'diag.attach.limit': '声明匹配式的按需规则超出一次可编译的上限，其余仍按需加载',
    'diag.attach.pattern': '该匹配式回溯风险过高，已跳过',
    'diag.attach.slow': '匹配式超出耗时预算，该规则仍按需加载',
    'filter.search': '搜索',
    'groupEmpty': '该来源目录存在，但里面还没有规则。',
    noWorkspace: '尚未能确定工作区，因此无处可扫。请先打开一个目录，或发一条消息，然后重新加载。',
    loading: '正在加载规则…',
    loadFailed: '无法从宿主加载规则。',
    retry: '重试',
    refresh: '刷新',
    refreshing: '刷新中…',
    'scannedAt': '扫描于 {time}',
    'rowDiagnostics': '{n} 条诊断',
    'type.always': '全文常驻',
    'type.requested': '按需加载',
    'type.manual': '不注入',
      'scope.user': '全局',
    'scope.project': '项目',
    'tablist.scope': '范围',
    'tablist.status': '状态',
    'tab.all': '全部（{n}）',
    'tab.always': '全文常驻（{n}）',
    'tab.requested': '按需加载（{n}）',
    'tab.manual': '不注入（{n}）',
    'tab.off': '已停用（{n}）',
    'groupCount': '{total} 条',
    'toggleSource': '开关该来源（只写 state.json）',
    'toggleRule': '改变该规则的状态（只写 state.json）',
    'tokenNote': '全文常驻类的规则正文整体进入提示词；按需加载类只有描述一行常驻，正文在模型调用时才加载；不注入类从不进入提示词。',
    'noMatch': '当前筛选条件下没有匹配的规则。',
    'writeFailed': '保存失败：{message}',
    'offWith': '已停用 —— {reason}',
    'offReason.frontmatter': '文件里写了 enabled: false',
    'offReason.state': '在此处关闭',
    'offReason.source': '其来源已关闭',
    'note.always': '全文常驻',
    'note.requested': '仅描述常驻，正文按需加载',
    'note.manual': '从不注入',
    'note.off': '已停用',
    'note.attached': '正文常驻 - 本会话已触碰匹配的文件',
    'entryLocation': '入口位置',
    'entry.settings': '设置页',
    'entry.sidebar': '侧边栏',
    'entry.both': '两处都显示',
    'wizard.open': '新建规则',
    'wizard.close': '关闭',
    'wizard.title': '新建规则',
    'wizard.intro': '在这里起草规则。下面的每个落点都由宿主算好，和扫描用的是同一张表。按「新建」会建出这些新文件，已存在的路径一律拒绝；想自己放文本也可以用复制按钮。',
    'wizard.source': '约定',
    'wizard.scope': '作用域',
    'wizard.state': '档位',
    'wizard.name': '标题',
    'wizard.fileName': '文件名',
    'wizard.extension': '这个落点只读 {ext} 文件，扩展名会被强制。',
    'wizard.description': '描述',
    'wizard.glob': '匹配范围',
    'wizard.body': '正文',
    'wizard.alwaysOnly': '这个约定没有 frontmatter，文件只能常驻；建好之后可以在它那一行用四态控件改成按需或停用 —— 那只写 state.json。',
    'wizard.idle': '开始输入后，落点与逐字节内容会显示在这里。',
    'wizard.composing': '生成中…',
    'wizard.fileCount': '一份草稿，{n} 处落点',
    'wizard.copyContent': '复制内容',
    'wizard.copyPath': '复制路径',
    'wizard.reveal': '在文件管理器里显示',
    'wizard.revealed': '已打开该目录。',
    'wizard.revealFailed': '这里用不了文件管理器；路径已复制到剪贴板。',
    'wizard.copied': '已复制。',
    'wizard.copiedFallback': '已复制（剪贴板 API 不可用，走了降级通道）。',
    'wizard.copyFailed': '复制失败；请手动选中文本复制。',
    'wizard.noProjectRoot': '没有找到项目根（项目根是最近的含 .git 的目录），这里只有全局作用域能新建文件。',
    'wizard.state.always': '常驻',
    'wizard.state.requested': '按需',
    'wizard.state.off': '停用（enabled: false）',
    'wizard.err.empty': '文件名为空。',
    'wizard.err.separator': '文件名不能包含路径分隔符。',
    'wizard.err.hidden': '文件名不能以点开头，隐藏文件不会被扫描。',
    'wizard.err.parent': '文件名不能包含「..」。',
    'wizard.err.reserved': '这是 Windows 保留设备名。',
    'wizard.err.tooLong': '文件名太长。',
    'wizard.err.extension': '这个落点只接受上面显示的扩展名。',
    'wizard.err.noTarget': '这个约定在这一层没有可以新建文件的目录。',
    'wizard.batchIntro': '勾选其他也要写同一份正文的约定。每个约定各得一个文件，只有按下「新建」才会真的写。',
    'wizard.included': '正在编辑',
    'wizard.create': '新建 {n} 个文件',
    'wizard.creating': '新建中…',
    'wizard.created': '已新建 {n} 个文件。',
    'wizard.bytes': '{n} 字节',
    'wizard.createErr.empty': '没有指定任何规则。',
    'wizard.createErr.noProjectRoot': '这里没有项目根，项目级无法新建文件。',
    'wizard.createErr.noTarget': '这个约定在这一层没有目录。',
    'wizard.createErr.exists': '这个文件名已经存在。本插件绝不覆盖已有文件，请换一个名字。',
    'wizard.createErr.notWritable': '最近的已存在目录不可写。',
    'wizard.createErr.duplicate': '两个约定解析到了同一个路径。',
    'wizard.createErr.tooMany': '一批里的文件太多了。',
    'wizard.createErr.render': '这个约定无法生成本次草稿（有必填项为空）。',
    'wizard.createErr.writeFailed': '写入失败；这一批已建的文件都没有留下。',
    'wizard.grey.tier': '这个约定没有这一层。',
    'wizard.grey.root': '没有项目根，项目级不可用。',
    'wizard.grey.target': '这一层没有目录。',
    'wizard.grey.states': '这个约定没有可以表达的档位。',
  },
}

/**
 * The plugin object the loader mounts.
 *
 * \`inject\` names only the hard dependency. A locale service, when present,
 * supplies the panel catalog; otherwise the bundled {@link TEXT} is used.
 */
export const inject = ['slots']

export function apply(ctx: Context): () => void {
  const locale = localeOf(ctx)
  // The official pattern (dsh-client-ui-sidebar does the same): publish the
  // dictionaries once, under the namespace the slot definitions already name.
  // `register` throws on a duplicate (ns, locale), so this runs once per mount.
  if (typeof locale?.register === 'function' && typeof ctx.effect === 'function') {
    ctx.effect(() => locale.register?.(NS, { en: TEXT.en, zh: TEXT.zh }), 'rules-manager: locale dictionaries')
  }
  return register(ctx, (key) => resolveText(ctx, key))
}

/**
 * The locale service, as this plugin uses it.
 *
 * Read structurally rather than imported: `@deepseek-ai/dsh-client-locale` is a
 * host peer. The members are the real ones —
 * `dsh-client-locale/src/client/index.ts` declares
 * `getSnapshot(): LocaleSnapshot` where `LocaleSnapshot.active` is the locale id,
 * `register(ns, dicts): () => void`, and `bind(ns): Translate`.
 *
 * There is **no** `current` member; an earlier version of this file read one and
 * so always reported English.
 */
interface LocaleLike {
  register?(ns: string, dicts: Record<string, Record<string, string>>): unknown
  bind?(ns: string): (key: string) => string
  getSnapshot?(): { active?: string }
}

/** The locale service when one is loaded, else undefined. */
function localeOf(ctx: Context): LocaleLike | undefined {
  const locale = ctx.get?.('locale') as LocaleLike | undefined
  return locale !== undefined && locale !== null && typeof locale === 'object' ? locale : undefined
}

/**
 * Panel text.
 *
 * Preferred path: the text goes through the host's own translator, so it follows
 * the active locale exactly as every other plugin's copy does. The dictionary is
 * registered into {@link NS} by {@link apply}; `bind` returns a function that
 * reads the active locale at call time, so no snapshot needs to be watched here.
 *
 * Fallback path (no locale service, or an unexpected shape): the bundled table,
 * keyed by `LocaleSnapshot.active`. The service is optional, so a missing or
 * partially-shaped one must degrade to English rather than throw.
 */
export function resolveText(ctx: Context, key: string): string {
  const locale = localeOf(ctx)
  if (typeof locale?.bind === 'function') {
    try {
      const bound = locale.bind(NS)(key)
      // The host translator answers with the key itself when it misses (see
      // LocaleRuntime.translate: namespace, then the shared vocabulary, then
      // the key). Only a real answer may shadow the bundled table.
      if (typeof bound === 'string' && bound !== '' && bound !== key) return bound
    } catch {
      // An unexpected service shape falls through to the bundled table.
    }
  }
  const active = locale?.getSnapshot?.()?.active
  // The host reports ids like `zh-CN` / `zh-Hans`, so an exact match on `zh`
  // sent every Chinese locale to the English table.
  const lang = typeof active === 'string' && active.toLowerCase().startsWith('zh') ? 'zh' : 'en'
  return TEXT[lang][key] ?? TEXT.en[key] ?? key
}

/** Declare the slots this plugin contributes and its locale namespace. */
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    'settings.section': { kind: 'list'; scope: 'root'; owner: unknown }
    'settings.section.icon': { kind: 'list'; scope: 'root'; inline: true; owner: unknown }
    'sidebar.panellist': { kind: 'list'; scope: 'root'; owner: unknown }
    'main': { kind: 'keyed'; scope: 'root' }
  }
  interface LocaleNamespaceMap {
    dshRulesManager: string
  }
}

/**
 * The \`slots\` service is provided by the host at runtime and typed by the
 * slots package's own service registration, which a plugin declares here the
 * same way a working local plugin declares it. \`get\` is cordis's own
 * optional-service probe.
 */
declare module '@deepseek-ai/cordis' {
  interface Context {
    readonly slots: {
      register(definition: Record<string, unknown>, component: unknown): unknown
      inject(name: string, callback: () => void): void
    }
    get(name: string): unknown
    /** Registers a disposer tied to this plugin's lifetime. */
    effect(callback: () => unknown, label?: string): void
  }
}

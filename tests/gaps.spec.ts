import { afterEach, describe, expect, it, vi } from 'vitest'
import { groupBySource, outcomeOf, optimistic } from '../src/client/group.ts'
import { installPanelStyles } from '../src/client/styles.ts'
import { applyOverride, withOverride } from '../src/rule-state.ts'
import { defaultState } from '../src/state.ts'
import type { RuleRow, RuleSourceRow, RulesAction, RulesPayload } from '../src/panel.ts'
import type { Rule } from '../src/types.ts'

/**
 * The host-side states the client half has to survive.
 *
 * Each case here covers one arm the panel's own fixtures never take: a host
 * list that repeats a source key, a switch that must not revive what it does
 * not own, and a document with no head element.
 */

const rule = (over: Partial<RuleRow> = {}): RuleRow => ({
  path: 'D:/repo/.codebuddy/rules/a.mdc', name: 'a', type: 'always', override: null, effective: 'always', description: 'd',
  descriptionTokens: 1, bodyTokens: 2, bodyLength: 2, enabled: true, active: true, disabledBy: null,
  sourceKey: 'codebuddy', sourceLabel: 'CodeBuddy', scope: 'project',
  family: 'codebuddy', patterns: [], attached: false, diagnostics: [], ...over,
})

const source = (over: Partial<RuleSourceRow> = {}): RuleSourceRow => ({
  key: 'codebuddy', label: 'CodeBuddy', scope: 'project', path: 'D:/repo/.codebuddy/rules',
  enabled: true, ruleCount: 1, activeRuleCount: 1, ...over,
})

/**
 * A real `Rule`, as the host's `applyOverride` takes it.
 *
 * The row fixtures above are what the panel renders; the parity case below has
 * to hand the host the shape the host reads off disk, or it would be comparing
 * the client's copy against another copy.
 */
const fileRule = (over: Partial<Rule> = {}): Rule => ({
  path: 'D:/repo/.codebuddy/rules/a.mdc', name: 'a', type: 'always', enabled: true, description: 'd', body: 'B',
  family: 'codebuddy', sourceKey: 'codebuddy', scope: 'project', patterns: [],
  descriptionTokens: 1, bodyTokens: 1, diagnostics: [], ...over,
})

const payload = (rules: readonly RuleRow[], sources: readonly RuleSourceRow[]): RulesPayload => ({
  rules, sources, scannedAt: 1, workspace: { path: 'D:/repo', source: 'last-scan' }, entryLocation: 'both',
})

describe('groupBySource — a host list that repeats a key', () => {
  it('keeps one group per key and scope, not one per listed entry', () => {
    // The host may publish the same root twice; a second group with the same id
    // would render two switches for one source and let them disagree.
    const groups = groupBySource(
      [rule()],
      [source(), source({ path: 'D:/repo/.codebuddy/rules' }), source({ scope: 'user' })],
    )
    expect(groups.map((group) => group.key)).toEqual(['project:codebuddy', 'user:codebuddy'])
    expect(groups[0]?.rules).toHaveLength(1)
    expect(groups[1]?.rules).toHaveLength(0)
  })
})

describe('optimistic — switching a source back on', () => {
  const action: RulesAction = { action: 'setSource', key: 'codebuddy', enabled: true }

  it('keeps a rule this panel switched off switched off', () => {
    const next = optimistic(payload([rule({ active: false, disabledBy: 'state' })], [source()]), action)
    expect(next.rules[0]?.active).toBe(false)
    expect(next.rules[0]?.disabledBy).toBe('state')
  })

  it('treats a rule the file never enables as held off by the file', () => {
    // Switching the source back on reads only the three reasons it knows; a
    // rule that nothing enables falls back to the file's own switch.
    const next = optimistic(payload([rule({ active: false, enabled: false, disabledBy: 'source' })], [source()]), action)
    expect(next.rules[0]?.active).toBe(false)
    expect(next.rules[0]?.disabledBy).toBe('frontmatter')
  })

  it('marks the rules of a source that is switched off as held off by it', () => {
    const off: RulesAction = { action: 'setSource', key: 'codebuddy', enabled: false }
    const next = optimistic(payload([rule()], [source()]), off)
    expect(next.sources[0]?.enabled).toBe(false)
    expect(next.rules[0]?.active).toBe(false)
    expect(next.rules[0]?.disabledBy).toBe('source')
  })

  it('restores an enabled rule that nothing was holding off', () => {
    const next = optimistic(payload([rule({ active: false, disabledBy: null })], [source()]), action)
    expect(next.rules[0]?.active).toBe(true)
    expect(next.rules[0]?.disabledBy).toBe(null)
  })

  it('keeps a file that disables itself off', () => {
    const next = optimistic(payload([rule({ active: false, enabled: false, disabledBy: 'frontmatter' })], [source()]), action)
    expect(next.rules[0]?.active).toBe(false)
    expect(next.rules[0]?.disabledBy).toBe('frontmatter')
  })
})

describe('optimistic — switching a rule back on', () => {
  const action: RulesAction = { action: 'setRule', key: 'codebuddy', path: 'D:/repo/.codebuddy/rules/a.mdc', enabled: true }

  it('keeps a rule its source had switched off switched off', () => {
    const next = optimistic(payload([rule({ active: false, enabled: true, disabledBy: 'source' })], [source()]), action)
    expect(next.rules[0]?.active).toBe(false)
    expect(next.rules[0]?.disabledBy).toBe('source')
  })

  it('restores a rule nothing but this panel had switched off', () => {
    const next = optimistic(payload([rule({ active: false, enabled: true, disabledBy: 'state' })], [source()]), action)
    expect(next.rules[0]?.active).toBe(true)
    expect(next.rules[0]?.disabledBy).toBe(null)
  })

  it('keeps a rule the file itself disables off', () => {
    const next = optimistic(payload([rule({ active: false, enabled: false, disabledBy: null })], [source()]), action)
    expect(next.rules[0]?.active).toBe(false)
    expect(next.rules[0]?.disabledBy).toBe('frontmatter')
  })
})

describe('optimistic — the four-state action', () => {
  const path = 'D:/repo/.codebuddy/rules/a.mdc'
  const action = (state: RuleRow['override']): RulesAction => ({
    action: 'setRuleState', key: 'codebuddy', path, state,
  })

  it('shows the new pin at once, with the reason the row is off', () => {
    // The host's answer is a round trip away; until it lands the row has to show
    // what the user just picked, or the control looks broken.
    const off = optimistic(payload([rule()], [source()]), action('off'))
    expect(off.rules[0]).toMatchObject({ override: 'off', effective: 'off', active: false, disabledBy: 'state' })

    const always = optimistic(payload([rule({ type: 'manual' })], [source()]), action('always'))
    expect(always.rules[0]).toMatchObject({ override: 'always', effective: 'always', active: true, disabledBy: null })
  })

  it('clears the pin again when the state is null', () => {
    const before = payload([rule({ override: 'off', effective: 'off', active: false, disabledBy: 'state' })], [source()])
    const next = optimistic(before, action(null))
    expect(next.rules[0]).toMatchObject({ override: null, effective: 'always', active: true, disabledBy: null })
  })

  it('keeps a source that is switched off in charge of the row', () => {
    // Source-off outranks every pin, but the pin stays what the user chose and
    // has to remain visible underneath it.
    const next = optimistic(payload([rule()], [source({ enabled: false })]), action('always'))
    expect(next.rules[0]).toMatchObject({ override: 'always', effective: 'always', active: false, disabledBy: 'source' })
  })

  it('drops the attached flag for every pin, and keeps it only while following', () => {
    // A pinned rule leaves the host's attached set (`withoutDemanded`), a pin to
    // on-demand included, so a pin always leaves the row non-attached. Only
    // "follow the file" leaves the host's own attachment fact untouched.
    const attached = (state: RuleRow['override']) =>
      optimistic(payload([rule({ attached: true, type: 'requested' })], [source()]), action(state)).rules[0]
    expect(attached(null)?.attached).toBe(true)
    expect(attached('requested')?.attached).toBe(false)
    expect(attached('always')?.attached).toBe(false)
    expect(attached('off')?.attached).toBe(false)
  })

  it('leaves the same-named rule in the other tier alone', () => {
    const before = payload(
      [rule({ path: 'D:/home/.codebuddy/rules/a.mdc', scope: 'user', sourceKey: 'global' }), rule()],
      [source(), source({ key: 'global', scope: 'user' })],
    )
    const next = optimistic(before, action('off'))
    expect(next.rules[0]?.override).toBeNull()
    expect(next.rules[1]?.override).toBe('off')
  })

  it("resolves a rule whose source the host never listed against the file itself", () => {
    // `sourceOnIn` falls back to "on" for a source no entry describes, the same
    // fallback `groupBySource` uses to show the row at all.
    const next = optimistic(payload([rule()], []), action('off'))
    expect(next.rules[0]).toMatchObject({ override: 'off', active: false, disabledBy: 'state' })
  })

  it("agrees with the host's own resolution for every pin against every file state", () => {
    // The browser bundle must not import `src/rule-state.ts`: that chain reaches
    // node:fs through `src/state.ts`. The panel therefore re-derives the row
    // itself, and this case pins the copy to the host's real `applyOverride`
    // across 4 pins x 3 file types x 2 file switches x 2 source states.
    const types = ['always', 'requested', 'manual'] as const
    for (const type of types) {
      for (const enabled of [true, false]) {
        for (const override of [null, 'always', 'requested', 'off'] as const) {
          for (const sourceOn of [true, false]) {
            const label = type + '/enabled:' + String(enabled) + ' pin:' + String(override) + ' source:' + (sourceOn ? 'on' : 'off')
            const base = fileRule({ path: '/p/' + type + '-' + String(enabled) + '.mdc', type, enabled })
            const state = override === null
              ? defaultState()
              : withOverride(defaultState(), 'codebuddy', base.path, override)
            const applied = applyOverride(base, state)
            const disabledBy: RuleRow['disabledBy'] = !sourceOn
              ? 'source'
              : applied === null ? 'state' : applied.enabled ? null : 'frontmatter'
            expect(
              outcomeOf({ type: base.type, enabled: base.enabled }, override, sourceOn),
              label,
            ).toEqual({
              override,
              effective: applied === null ? 'off' : applied.type,
              disabledBy,
              active: disabledBy === null,
            })
          }
        }
      }
    }
  })
})

describe('installPanelStyles — a document without a head', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('appends the style element to the root element instead', () => {
    // A document stand-in with no head: the append has to fall back to
    // documentElement rather than throwing the stylesheet away, or a panel in
    // that document renders unstyled.
    const atRoot: Array<{ id?: string; textContent?: string }> = []
    const doc = {
      getElementById: () => null,
      createElement: () => ({ id: '', textContent: '' }),
      documentElement: { appendChild: (element: { id?: string; textContent?: string }) => { atRoot.push(element) } },
    }
    vi.stubGlobal('document', doc)

    installPanelStyles()

    expect(atRoot).toHaveLength(1)
    expect(atRoot[0]?.id).toBe('dsh-rules-manager-style')
  })
})

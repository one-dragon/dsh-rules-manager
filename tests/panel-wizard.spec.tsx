/**
 * The new-rule wizard: the two ways text reaches the clipboard and the fallback
 * between them, the reveal probe against the host gateway, the host's own
 * compose step, and the form that ties them together.
 *
 * The client half may not import the generation module (src/rule-spec.ts pulls
 * node builtins into a browser bundle), so these tests state the seam twice: the
 * browser half is driven with real fixtures for the destinations the host
 * publishes, and the host half is asked for real bytes here, where importing it
 * is safe.
 *
 * Like tests/panel-interactions.spec.tsx, the workspace ships no DOM library:
 * a minimal hook runtime is installed on React's dispatcher, the element tree is
 * walked, and handler props are called with synthetic events.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { join } from 'node:path'

import {
  NewRuleWizard, RulesPanel, candidatesByFamily, candidateKey, copyText, isCreateRefusal,
  isCreatedFiles, isPreviewResult, remoteRevealOpener, sharedStates, useRules, wizardCandidates, TEXT,
} from '../src/client/index.tsx'
import type { CopyOutcome, NewRuleWizardProps, RuleCreation } from '../src/client/index.tsx'
import { format } from '../src/client/group.ts'
import { previewRule, wizardSection } from '../src/index.ts'
import { writeSources } from '../src/rule-spec.ts'
import type {
  RuleCreateRefusal, RuleCreateRequest, RuleCreatedFile, RuleDraft, RulePreviewRequest, RulePreviewResult,
  RuleRow, RuleSourceRow, RuleWriteFamily, RuleWriteSource, RuleWriteTargetRow, RulesPayload,
} from '../src/panel.ts'

const NOOP = () => {}
const t = (key: string): string => TEXT.zh[key] ?? TEXT.en[key] ?? key

// --- hook runtime -----------------------------------------------------------
// The same shim tests/panel-interactions.spec.tsx uses, kept here because a
// spec file cannot export it without running its own tests again.

interface Slot {
  value: unknown
}

let slots: Array<Slot | undefined> = []
let cursor = 0
let recorded: Array<() => (() => void) | undefined> = []

const resolve = (next: unknown, previous: unknown): unknown =>
  typeof next === 'function' ? (next as (prev: unknown) => unknown)(previous) : next

const slotAt = (index: number): { slot: Slot; created: boolean } => {
  while (slots.length <= index) slots.push(undefined)
  const existing = slots[index]
  if (existing !== undefined) return { slot: existing, created: false }
  const created: Slot = { value: undefined }
  slots[index] = created
  return { slot: created, created: true }
}

const useStateHook = <T,>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] => {
  const index = cursor
  cursor += 1
  const { slot, created } = slotAt(index)
  if (created) slot.value = resolve(initial, undefined)
  const set = (next: unknown): void => { slot.value = resolve(next, slot.value) }
  return [slot.value as T, set as (next: T | ((prev: T) => T)) => void]
}

const useRefHook = <T,>(initial: T): { current: T } => {
  const index = cursor
  cursor += 1
  const { slot, created } = slotAt(index)
  if (created) slot.value = { current: initial }
  return slot.value as { current: T }
}

const useEffectHook = (run: () => (() => void) | undefined): void => {
  cursor += 1
  recorded.push(run)
}

const hooks = {
  useState: useStateHook,
  useRef: useRefHook,
  useEffect: useEffectHook,
  useLayoutEffect: useEffectHook,
  useCallback: (callback: unknown): unknown => { cursor += 1; return callback },
  useMemo: (factory: () => unknown): unknown => { cursor += 1; return factory() },
}

const internals = (React as unknown as {
  __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED: { ReactCurrentDispatcher: { current: unknown } }
}).__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED

interface Rendered {
  readonly element: React.ReactElement
  readonly effects: ReadonlyArray<() => (() => void) | undefined>
}

const renderComponent = <P,>(Component: (props: P) => React.ReactElement, props: P): Rendered => {
  cursor = 0
  recorded = []
  const dispatcher = internals.ReactCurrentDispatcher
  const previous = dispatcher.current
  dispatcher.current = hooks
  try {
    return { element: Component(props), effects: recorded }
  } finally {
    dispatcher.current = previous
  }
}

const runEffects = (effects: Rendered['effects']): Array<() => void> =>
  effects
    .map((effect) => effect())
    .filter((cleanup): cleanup is () => void => typeof cleanup === 'function')

// --- element tree walking ---------------------------------------------------

interface TreeNode {
  readonly type: unknown
  readonly props: Record<string, unknown>
}

const isTreeNode = (node: unknown): node is TreeNode =>
  typeof node === 'object' && node !== null && 'type' in node && 'props' in node

const walk = (node: unknown, visit: (element: TreeNode) => void): void => {
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit)
    return
  }
  if (!isTreeNode(node)) return
  visit(node)
  walk(node.props['children'], visit)
}

const findAll = (root: unknown, matches: (element: TreeNode) => boolean): TreeNode[] => {
  const found: TreeNode[] = []
  walk(root, (element) => { if (matches(element)) found.push(element) })
  return found
}

const find = (root: unknown, matches: (element: TreeNode) => boolean): TreeNode | undefined =>
  findAll(root, matches)[0]

const byClass = (className: string) => (element: TreeNode): boolean =>
  String(element.props['className'] ?? '').split(' ').includes(className)

const ofType = (root: unknown, type: string): TreeNode[] =>
  findAll(root, (element) => element.type === type)

const markup = (element: React.ReactElement): string => renderToStaticMarkup(element)

const call = (handler: unknown, event: unknown): void => {
  if (typeof handler === 'function') (handler as (argument: unknown) => void)(event)
}

const fireClick = (element: TreeNode): void =>
  call(element.props['onClick'], { preventDefault: NOOP, stopPropagation: NOOP })

const fireChange = (element: TreeNode, value: string): void =>
  call(element.props['onChange'], { currentTarget: { value }, preventDefault: NOOP })

const settle = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 5))
}

afterEach(() => {
  vi.unstubAllGlobals()
  slots = []
  cursor = 0
  recorded = []
})

// --- fixtures ---------------------------------------------------------------

const PROJECT = 'D:/repo'

const source = (key: string, label: string, family: RuleWriteFamily): RuleWriteSource => ({
  key, label, family, userScoped: true, projectScoped: true,
})

const target = (
  over: Partial<RuleWriteTargetRow> & Pick<RuleWriteTargetRow, 'sourceKey' | 'scope' | 'path'>,
): RuleWriteTargetRow => ({
  label: 'AGENTS.md',
  family: 'S2',
  extension: '.md',
  extensions: ['.md'],
  states: ['always', 'requested', 'off'],
  ...over,
})

const draftOf = (over: Partial<RuleDraft> = {}): RuleDraft =>
  ({ name: '', description: '', body: '', state: 'always', ...over })

const sources: RuleWriteSource[] = [
  source('agents', 'AGENTS.md', 'S2'),
  source('junie', 'Junie', 'S9'),
  source('copilot', 'Copilot', 'S5'),
  // A convention the host published with no destination in either tier: the
  // wizard still lists it, and picking it must not invent a state to show.
  source('ghost', 'Ghost', 'S1'),
]

const targets: RuleWriteTargetRow[] = [
  target({ sourceKey: 'agents', scope: 'project', path: PROJECT + '/.agents/rules' }),
  target({ sourceKey: 'agents', scope: 'user', path: 'D:/home/.agents/rules' }),
  target({ sourceKey: 'junie', scope: 'project', path: PROJECT + '/.junie/rules', label: 'Junie', family: 'S9', states: ['always'] }),
  target({ sourceKey: 'copilot', scope: 'project', path: PROJECT + '/.github/instructions', label: 'Copilot', family: 'S5', extension: '.instructions.md', states: ['requested', 'off'] }),
]

const preview: RulePreviewResult = {
  ok: true,
  fileName: 'Alpha.md',
  files: [
    { path: PROJECT + '/.agents/rules/Alpha.md', directory: PROJECT + '/.agents/rules', content: '---\ntrigger: always_on\n---\n# Alpha\n' },
    { path: PROJECT + '/.junie/rules/Alpha.md', directory: PROJECT + '/.junie/rules', content: '# Alpha\n' },
  ],
}

const wizardProps = (over: Partial<NewRuleWizardProps> = {}): NewRuleWizardProps => ({
  t,
  sources,
  targets,
  projectRoot: PROJECT,
  preview: null,
  previewing: false,
  onPreview: NOOP,
  creation: null,
  creating: false,
  onCreate: NOOP,
  onClose: NOOP,
  copy: async (): Promise<CopyOutcome> => 'copied',
  reveal: null,
  ...over,
})

interface WizardView {
  readonly props: NewRuleWizardProps
  readonly element: React.ReactElement
}

const renderWizard = (over: Partial<NewRuleWizardProps> = {}): WizardView => {
  const props = wizardProps(over)
  return { props, element: renderComponent(NewRuleWizard, props).element }
}

const again = (view: WizardView): React.ReactElement => renderComponent(NewRuleWizard, view.props).element

// The hook slots are module-level, so a second render keeps the state the first
// one built; only props that are not state may differ between the two.
const recreate = (view: WizardView, over: Partial<NewRuleWizardProps>): React.ReactElement =>
  renderComponent(NewRuleWizard, { ...view.props, ...over }).element

const selects = (root: unknown): TreeNode[] => ofType(root, 'select')
const inputs = (root: unknown): TreeNode[] => ofType(root, 'input')
const textareas = (root: unknown): TreeNode[] => ofType(root, 'textarea')

const statusText = (root: unknown): unknown =>
  find(root, (element) => element.props['role'] === 'status')?.props['children']

const alertText = (root: unknown): unknown =>
  find(root, (element) => element.props['role'] === 'alert')?.props['children']

// --- the clipboard ----------------------------------------------------------

describe('copyText: the clipboard, the fallback, and failure', () => {
  it('copies through the navigator clipboard when one is offered', async () => {
    const writeText = vi.fn(async (): Promise<void> => {})
    expect(await copyText('bytes', undefined, { clipboard: { writeText } } as unknown as Navigator)).toBe('copied')
    expect(writeText).toHaveBeenCalledWith('bytes')
  })

  it('falls back to a readonly textarea selected in place', async () => {
    const calls: string[] = []
    const attributes: Record<string, string> = {}
    const area = {
      value: '',
      style: {} as Record<string, string>,
      setAttribute: (name: string, value: string): void => { attributes[name] = value },
      select: (): void => { calls.push('select') },
    }
    const body = {
      appendChild: (): void => { calls.push('append') },
      removeChild: (): void => { calls.push('remove') },
    }
    const doc = {
      body,
      createElement: (tag: string): unknown => { calls.push('create:' + tag); return area },
      execCommand: (command: string): boolean => { calls.push('exec:' + command); return true },
    }
    // A navigator without a clipboard is the plain-http case: the modern path
    // is absent rather than refused.
    expect(await copyText('--- bytes ---', doc as never, { clipboard: {} } as never)).toBe('fallback')
    expect(area.value).toBe('--- bytes ---')
    expect(attributes['readonly']).toBe('')
    expect(area.style.position).toBe('fixed')
    expect(calls).toEqual(['create:textarea', 'append', 'select', 'exec:copy', 'remove'])
  })

  it('falls through to the textarea when the clipboard refuses', async () => {
    const doc = { body: { appendChild: NOOP, removeChild: NOOP }, createElement: () => ({ setAttribute: NOOP, select: NOOP, style: {} }), execCommand: () => true }
    const nav = { clipboard: { writeText: async (): Promise<void> => { throw new Error('permission denied') } } }
    expect(await copyText('bytes', doc as never, nav as never)).toBe('fallback')
  })

  it('answers failed when no copy path exists at all', async () => {
    expect(await copyText('bytes', undefined, undefined)).toBe('failed')
    expect(await copyText('bytes', { body: null, execCommand: () => true } as never, {} as never)).toBe('failed')
    expect(await copyText('bytes', { body: {} } as never, {} as never)).toBe('failed')
  })

  it('answers failed when the fallback command refuses or throws', async () => {
    const area = { setAttribute: NOOP, select: NOOP, style: {} }
    const body = { appendChild: NOOP, removeChild: NOOP }
    const refuses = { body, createElement: () => area, execCommand: () => false }
    expect(await copyText('bytes', refuses as never, {} as never)).toBe('failed')
    const throws = { body, createElement: () => area, execCommand: () => { throw new Error('blocked') } }
    expect(await copyText('bytes', throws as never, {} as never)).toBe('failed')
  })
})

// --- the reveal probe -------------------------------------------------------

describe('remoteRevealOpener: the host file-manager API', () => {
  it('returns null when the host exposes no session path API', () => {
    expect(remoteRevealOpener(undefined)).toBeNull()
    expect(remoteRevealOpener(null)).toBeNull()
    expect(remoteRevealOpener({})).toBeNull()
    expect(remoteRevealOpener({ remote: {} })).toBeNull()
    expect(remoteRevealOpener({ remote: { session: {} } })).toBeNull()
    expect(remoteRevealOpener({ get: (name: string) => (name === 'remote' ? { session: {} } : undefined) })).toBeNull()
  })

  it('keeps to null when reading a service off the context throws', () => {
    // A live cordis context throws on a read of a service this plugin did not
    // inject; it does not answer undefined. Measured on the shipped web profile
    // 2026-12-04, where that throw escaped the probe during render and took the
    // whole panel down with it - the user saw a blank page.
    const uninjected = (): never => { throw new Error('cannot get property "remote" without inject') }
    expect(remoteRevealOpener({ get: uninjected })).toBeNull()
    expect(remoteRevealOpener(new Proxy({}, { get: uninjected }))).toBeNull()
  })

  it('asks the session service to reveal the directory', async () => {
    const opener = vi.fn(async (): Promise<unknown> => ({ opened: true }))
    const reveal = remoteRevealOpener({ remote: { session: { openWorkspacePath: opener } } })
    expect(reveal).not.toBeNull()
    expect(await (reveal as (path: string) => Promise<boolean>)(PROJECT + '/.agents/rules')).toBe(true)
    expect(opener).toHaveBeenCalledWith({ path: PROJECT + '/.agents/rules', action: 'reveal' })
  })

  it('takes the gateway guard as well and reads every other answer as not opened', async () => {
    const guard = remoteRevealOpener({ get: () => ({ session: { openWorkspacePath: async () => ({ ok: true }) } }) })
    expect(await (guard as (path: string) => Promise<boolean>)('/p')).toBe(true)
    const empty = remoteRevealOpener({ remote: { session: { openWorkspacePath: async () => ({}) } } })
    expect(await (empty as (path: string) => Promise<boolean>)('/p')).toBe(false)
    const nulled = remoteRevealOpener({ remote: { session: { openWorkspacePath: async () => null } } })
    expect(await (nulled as (path: string) => Promise<boolean>)('/p')).toBe(false)
    const scalar = remoteRevealOpener({ remote: { session: { openWorkspacePath: async () => 42 } } })
    expect(await (scalar as (path: string) => Promise<boolean>)('/p')).toBe(false)
    const boom = remoteRevealOpener({ remote: { session: { openWorkspacePath: async () => { throw new Error('cancelled') } } } })
    expect(await (boom as (path: string) => Promise<boolean>)('/p')).toBe(false)
  })
})

describe('isPreviewResult: what counts as an answer', () => {
  it('accepts a composed file list and a coded refusal, and nothing else', () => {
    expect(isPreviewResult({ ok: true, files: [] })).toBe(true)
    expect(isPreviewResult({ ok: true })).toBe(false)
    expect(isPreviewResult({ ok: false, code: 'empty' })).toBe(true)
    expect(isPreviewResult({ ok: false, message: 'no' })).toBe(false)
    expect(isPreviewResult(null)).toBe(false)
    expect(isPreviewResult('preview')).toBe(false)
  })
})

// --- the host's compose step ------------------------------------------------

describe('previewRule: composing bytes without writing', () => {
  it('composes one file per destination, byte for byte', () => {
    const answer = previewRule(
      { sourceKey: 'agents', scope: 'project', draft: draftOf({ name: 'Alpha', body: '# Alpha\n' }) },
      PROJECT,
    )
    expect(answer.ok).toBe(true)
    if (!answer.ok) throw new Error('expected a composed preview')
    expect(answer.fileName).toBe('Alpha.md')
    expect(answer.files.map((file) => file.path)).toEqual([join(PROJECT, '.agents/rules', 'Alpha.md')])
    expect(answer.files[0]?.directory).toBe(join(PROJECT, '.agents/rules'))
    expect(answer.files[0]?.content).toBe('---\ntrigger: always_on\n---\n# Alpha\n')
  })

  it('lists every directory a convention owns, not just the first', () => {
    const answer = previewRule(
      { sourceKey: 'junie', scope: 'project', draft: draftOf({ name: 'Alpha', body: '# Alpha\n' }) },
      PROJECT,
    )
    if (!answer.ok) throw new Error('expected a composed preview')
    expect(answer.files.map((file) => file.path)).toEqual([
      join(PROJECT, '.junie/rules', 'Alpha.md'),
      join(PROJECT, '.junie/guidelines', 'Alpha.md'),
    ])
    // S9 has no frontmatter, so the body is the whole file.
    expect(answer.files.every((file) => file.content === '# Alpha\n')).toBe(true)
  })

  it('refuses a tier with no directory instead of guessing one', () => {
    const answer = previewRule({ sourceKey: 'agents', scope: 'project', draft: draftOf({ name: 'Alpha' }) }, null)
    expect(answer).toEqual({ ok: false, code: 'no-target', message: expect.any(String) })
    expect(answer.ok).toBe(false)
    const unknown = previewRule({ sourceKey: 'nope', scope: 'user', draft: draftOf({ name: 'Alpha' }) }, null)
    expect(unknown).toEqual({ ok: false, code: 'no-target', message: expect.any(String) })
  })

  it('hands back the file-name refusal the destination would raise', () => {
    expect(previewRule({ sourceKey: 'agents', scope: 'project', draft: draftOf() }, PROJECT))
      .toEqual({ ok: false, code: 'empty', message: expect.any(String) })
    expect(previewRule({ sourceKey: 'agents', scope: 'project', draft: draftOf({ name: '..' }) }, PROJECT))
      .toEqual({ ok: false, code: 'parent-directory', message: expect.any(String) })
    expect(previewRule({ sourceKey: 'agents', scope: 'project', draft: draftOf({ name: 'Alpha.txt' }) }, PROJECT))
      .toEqual({ ok: false, code: 'extension', message: expect.any(String) })
  })

  it('reports a family renderer refusal with the wording the family raised', () => {
    const answer = previewRule(
      { sourceKey: 'claude', scope: 'user', draft: draftOf({ name: 'Alpha', state: 'requested' }) },
      null,
    )
    expect(answer.ok).toBe(false)
    if (answer.ok) throw new Error('expected a refusal')
    expect(answer.code).toBe('render')
    expect(answer.message).toContain('paths')
  })
})

describe('wizardSection: the table the panel renders from', () => {
  it('publishes every convention with the states its directories can express', () => {
    const section = wizardSection(PROJECT)
    expect(section.projectRoot).toBe(PROJECT)
    expect(section.writeSources?.map((entry) => entry.key)).toEqual(writeSources().map((entry) => entry.key))
    expect(section.writeTargets?.every((entry) => entry.states.length > 0)).toBe(true)
    const junie = section.writeTargets?.filter((entry) => entry.sourceKey === 'junie' && entry.scope === 'project')
    expect(junie?.map((entry) => entry.states)).toEqual([['always'], ['always']])
    const copilot = section.writeTargets?.filter((entry) => entry.sourceKey === 'copilot' && entry.scope === 'project')
    expect(copilot?.map((entry) => entry.states)).toEqual([['requested', 'off']])
    expect(copilot?.map((entry) => entry.extension)).toEqual(['.instructions.md'])
  })

  it('leaves the project tier empty when the host found no project root', () => {
    const section = wizardSection(null)
    expect(section.projectRoot).toBeNull()
    expect(section.writeTargets?.some((entry) => entry.scope === 'project')).toBe(false)
    expect(section.writeTargets?.some((entry) => entry.scope === 'user')).toBe(true)
  })
})

// --- the form ---------------------------------------------------------------

describe('NewRuleWizard: the form', () => {
  it('opens on the shared .agents root at the project tier with its states', () => {
    const view = renderWizard()
    const [sourceSelect, scopeSelect, stateSelect] = selects(view.element)
    expect(sourceSelect?.props['value']).toBe('agents')
    expect(scopeSelect?.props['value']).toBe('project')
    expect(stateSelect?.props['value']).toBe('always')
    expect(stateSelect?.props['disabled']).toBe(false)
    expect(ofType(stateSelect, 'option').map((option) => option.props['value']))
      .toEqual(['always', 'requested', 'off'])
    expect(markup(view.element)).toContain(t('wizard.idle'))
  })

  it('falls back to the first convention, and to nothing when there are none', () => {
    const alone = renderWizard({
      sources: [source('junie', 'Junie', 'S9')],
      targets: [target({ sourceKey: 'junie', scope: 'project', path: PROJECT + '/.junie/rules', family: 'S9', states: ['always'] })],
    })
    expect(selects(alone.element)[0]?.props['value']).toBe('junie')
    // S9 carries no frontmatter, so the wizard says the file can only be
    // resident until the panel's own four-state control moves it.
    expect(markup(alone.element)).toContain(t('wizard.alwaysOnly'))
  })

  it('offers an empty form, with no state to pick, when there is nothing to create for', () => {
    // The hook slots are per render sequence, so a second prop set in the same
    // test would inherit the first one's state; a fresh test starts clean.
    const empty = renderWizard({ sources: [], targets: [] })
    expect(selects(empty.element)[0]?.props['value']).toBe('')
    expect(selects(empty.element)[2]?.props['disabled']).toBe(true)
  })

  it('asks the host for a preview on every change, with the draft as typed', () => {
    const seen: RulePreviewRequest[] = []
    const view = renderWizard({ onPreview: (request) => { seen.push(request) } })
    let tree = view.element
    fireChange(inputs(tree)[0]!, 'Alpha')
    tree = again(view)
    fireChange(inputs(tree)[2]!, 'why it exists')
    tree = again(view)
    fireChange(textareas(tree)[0]!, '# Alpha\n')
    tree = again(view)
    fireChange(inputs(tree)[3]!, 'src/**')
    tree = again(view)
    fireChange(selects(tree)[2]!, 'requested')
    expect(seen).toEqual([
      { sourceKey: 'agents', scope: 'project', draft: draftOf({ name: 'Alpha' }) },
      { sourceKey: 'agents', scope: 'project', draft: draftOf({ name: 'Alpha', description: 'why it exists' }) },
      { sourceKey: 'agents', scope: 'project', draft: draftOf({ name: 'Alpha', description: 'why it exists', body: '# Alpha\n' }) },
      { sourceKey: 'agents', scope: 'project', draft: draftOf({ name: 'Alpha', description: 'why it exists', body: '# Alpha\n', glob: 'src/**' }) },
      { sourceKey: 'agents', scope: 'project', draft: draftOf({ name: 'Alpha', description: 'why it exists', body: '# Alpha\n', glob: 'src/**', state: 'requested' }) },
    ])
  })

  it('keeps the draft state inside what the new destination can express', () => {
    const seen: RulePreviewRequest[] = []
    const view = renderWizard({ onPreview: (request) => { seen.push(request) } })
    let tree = view.element
    fireChange(selects(tree)[2]!, 'requested')
    tree = again(view)
    fireChange(selects(tree)[0]!, 'agents')
    expect(seen.at(-1)?.draft.state).toBe('requested')
    tree = again(view)
    // S9 cannot express on-demand, so the old choice gives way to its only one.
    fireChange(selects(tree)[0]!, 'junie')
    expect(seen.at(-1)).toEqual({
      sourceKey: 'junie', scope: 'project', draft: draftOf({ state: 'always' }),
    })
    tree = again(view)
    fireChange(selects(tree)[2]!, 'off')
    tree = again(view)
    // A convention with no destination keeps the state the user already chose
    // rather than silently clearing it.
    fireChange(selects(tree)[0]!, 'ghost')
    expect(seen.at(-1)).toEqual({ sourceKey: 'ghost', scope: 'project', draft: draftOf({ state: 'off' }) })
    tree = again(view)
    // The same rule one tier down: Junie has no user-level directory.
    fireChange(selects(tree)[0]!, 'junie')
    tree = again(view)
    fireChange(selects(tree)[1]!, 'user')
    expect(seen.at(-1)).toEqual({ sourceKey: 'junie', scope: 'user', draft: draftOf({ state: 'always' }) })
    tree = again(view)
    fireChange(selects(tree)[1]!, 'project')
    expect(seen.at(-1)?.scope).toBe('project')
  })

  it('defaults the file name to the title and clears back to it', () => {
    const seen: RulePreviewRequest[] = []
    const view = renderWizard({ onPreview: (request) => { seen.push(request) } })
    let tree = view.element
    expect(inputs(tree)[1]?.props['value']).toBe('')
    fireChange(inputs(tree)[0]!, 'Alpha')
    tree = again(view)
    expect(inputs(tree)[1]?.props['value']).toBe('Alpha')
    fireChange(inputs(tree)[1]!, 'custom.md')
    expect(seen.at(-1)?.draft.fileName).toBe('custom.md')
    tree = again(view)
    expect(inputs(tree)[1]?.props['value']).toBe('custom.md')
    fireChange(inputs(tree)[1]!, '')
    expect(seen.at(-1)?.draft.fileName).toBeUndefined()
    tree = again(view)
    expect(inputs(tree)[1]?.props['value']).toBe('Alpha')
  })

  it('says a project tier has nowhere to go when the host found no project root', () => {
    expect(markup(renderWizard({ projectRoot: null }).element)).toContain(t('wizard.noProjectRoot'))
    expect(markup(renderWizard().element)).not.toContain(t('wizard.noProjectRoot'))
  })

  it('notes the extension each destination will receive', () => {
    const copilot = renderWizard({
      sources: [source('copilot', 'Copilot', 'S5')],
      targets: [target({ sourceKey: 'copilot', scope: 'project', path: PROJECT + '/.github/instructions', family: 'S5', extension: '.instructions.md', states: ['requested', 'off'] })],
    })
    expect(markup(copilot.element)).toContain(format(t('wizard.extension'), { ext: '.instructions.md' }))
    // A destination with no extension says nothing rather than an empty note.
    expect(markup(renderWizard({ sources: [], targets: [] }).element)).not.toContain(format(t('wizard.extension'), { ext: '' }))
  })

  it('lists every destination with its absolute path and the host\'s exact bytes', () => {
    const tree = renderWizard({ preview, reveal: null }).element
    expect(findAll(tree, byClass('dshrm-wizard-path')).map((element) => element.props['children']))
      .toEqual(preview.files.map((file) => file.path))
    expect(findAll(tree, byClass('dshrm-wizard-bytes')).map((element) => element.props['children']))
      .toEqual(preview.files.map((file) => file.content))
    expect(markup(tree)).toContain(format(t('wizard.fileCount'), { n: 2 }))
    // With no reveal API the file row offers the two copies and nothing else.
    for (const row of findAll(tree, byClass('dshrm-wizard-file'))) {
      expect(ofType(row, 'button').map((button) => button.props['children']))
        .toEqual([t('wizard.copyContent'), t('wizard.copyPath')])
    }
    const withReveal = renderWizard({ preview, reveal: async () => true }).element
    expect(ofType(findAll(withReveal, byClass('dshrm-wizard-file'))[0]!, 'button'))
      .toHaveLength(3)
  })

  it('shows a refusal in place of the bytes', () => {
    const coded = renderWizard({ preview: { ok: false, code: 'extension', message: 'host text' } }).element
    expect(alertText(coded)).toBe(t('wizard.err.extension'))
    const noTarget = renderWizard({ preview: { ok: false, code: 'no-target', message: 'host text' } }).element
    expect(alertText(noTarget)).toBe(t('wizard.err.noTarget'))
    // The family's own message is host text with the target's label in it, so
    // the panel shows it as it arrived.
    const family = renderWizard({ preview: { ok: false, code: 'render', message: 'AGENTS.md 的「paths」不能为空' } }).element
    expect(alertText(family)).toBe('AGENTS.md 的「paths」不能为空')
  })

  it('says it is composing while the host is answering and idle before the first ask', () => {
    expect(markup(renderWizard({ previewing: true }).element)).toContain(t('wizard.composing'))
    expect(markup(renderWizard({ previewing: false }).element)).toContain(t('wizard.idle'))
  })

  it('copies the bytes and the path through the seam and reports how it went', async () => {
    const copied: string[] = []
    const outcomes: CopyOutcome[] = ['copied', 'fallback', 'failed']
    const view = renderWizard({
      preview,
      copy: async (text: string): Promise<CopyOutcome> => { copied.push(text); return outcomes[copied.length - 1] ?? 'copied' },
    })
    let tree = view.element
    fireClick(ofType(findAll(tree, byClass('dshrm-wizard-tools'))[0]!, 'button')[0]!)
    await settle()
    expect(copied[0]).toBe(preview.files[0]?.content)
    tree = again(view)
    expect(statusText(tree)).toBe(t('wizard.copied'))
    fireClick(ofType(findAll(tree, byClass('dshrm-wizard-tools'))[0]!, 'button')[1]!)
    await settle()
    expect(copied[1]).toBe(preview.files[0]?.path)
    tree = again(view)
    expect(statusText(tree)).toBe(t('wizard.copiedFallback'))
    fireClick(ofType(findAll(tree, byClass('dshrm-wizard-tools'))[0]!, 'button')[0]!)
    await settle()
    tree = again(view)
    expect(statusText(tree)).toBe(t('wizard.copyFailed'))
  })

  it('falls back to copying the path when the file manager cannot open it', async () => {
    const copied: string[] = []
    const copy = async (text: string): Promise<CopyOutcome> => { copied.push(text); return 'fallback' }
    const refused = renderWizard({ preview, copy, reveal: async () => false })
    fireClick(ofType(findAll(refused.element, byClass('dshrm-wizard-tools'))[0]!, 'button')[2]!)
    await settle()
    expect(copied).toEqual([preview.files[0]?.directory])
    expect(statusText(again(refused))).toBe(t('wizard.revealFailed'))

    const opened = vi.fn(async (): Promise<boolean> => true)
    const accepted = renderWizard({ preview, copy, reveal: opened })
    fireClick(ofType(findAll(accepted.element, byClass('dshrm-wizard-tools'))[0]!, 'button')[2]!)
    await settle()
    expect(opened).toHaveBeenCalledWith(preview.files[0]?.directory)
    expect(copied).toEqual([preview.files[0]?.directory])
    expect(statusText(again(accepted))).toBe(t('wizard.revealed'))
  })

  it('probes the plugin context for the reveal API when the panel passes none', async () => {
    const opener = vi.fn(async (): Promise<unknown> => ({ opened: true }))
    const view = renderWizard({
      preview,
      ctx: { remote: { session: { openWorkspacePath: opener } } },
      reveal: undefined,
    })
    fireClick(ofType(findAll(view.element, byClass('dshrm-wizard-tools'))[0]!, 'button')[2]!)
    await settle()
    expect(opener).toHaveBeenCalledWith({ path: preview.files[0]?.directory, action: 'reveal' })
    expect(statusText(again(view))).toBe(t('wizard.revealed'))
    // A host without the gateway keeps the two copy buttons.
    expect(ofType(findAll(renderWizard({ preview, ctx: {} }).element, byClass('dshrm-wizard-tools'))[0]!, 'button'))
      .toHaveLength(2)
  })

  it('asks to close from the head button', () => {
    const closes: number[] = []
    const view = renderWizard({ onClose: () => { closes.push(1) } })
    fireClick(find(view.element, (element) => element.type === 'button' && element.props['children'] === t('wizard.close'))!)
    expect(closes).toHaveLength(1)
  })
})

// --- the panel entry point --------------------------------------------------

const rule = (over: Partial<RuleRow> = {}): RuleRow => ({
  path: '/p/codebuddy/a.mdc',
  name: 'a',
  type: 'always',
  override: null,
  effective: 'always',
  description: 'd',
  descriptionTokens: 10,
  bodyTokens: 100,
  bodyLength: 100,
  enabled: true,
  active: true,
  disabledBy: null,
  sourceKey: 'codebuddy',
  sourceLabel: 'CodeBuddy',
  scope: 'project',
  family: 'codebuddy',
  patterns: [],
  attached: false,
  diagnostics: [],
  ...over,
})

const sourceRow = (over: Partial<RuleSourceRow> = {}): RuleSourceRow => ({
  key: 'codebuddy',
  label: 'CodeBuddy',
  scope: 'project',
  path: 'D:/repo/.codebuddy/rules',
  enabled: true,
  ruleCount: 1,
  activeRuleCount: 1,
  ...over,
})

type PanelProps = Parameters<typeof RulesPanel>[0]

const panelProps = (over: Partial<PanelProps> = {}): PanelProps => ({
  ctx: undefined as never,
  t,
  rules: [rule()],
  sources: [sourceRow()],
  workspace: { path: '/p', source: 'last-scan' },
  state: 'ready',
  onRetry: NOOP,
  onSetRuleState: NOOP,
  onToggleSource: NOOP,
  pending: [],
  error: null,
  scanDiagnostics: [],
  truncated: false,
  ...over,
})

const renderPanel = (over: Partial<PanelProps> = {}): { props: PanelProps; element: React.ReactElement } => {
  const props = panelProps(over)
  return { props, element: renderComponent(RulesPanel, props).element }
}

describe('the panel entry point', () => {
  it('opens and closes the wizard from the header button', () => {
    const view = renderPanel({ onPreview: NOOP, onCreate: NOOP, writeSources: sources, writeTargets: targets, projectRoot: PROJECT })
    const wizard = (root: unknown): TreeNode | undefined => find(root, (element) => element.type === NewRuleWizard)
    expect(wizard(view.element)).toBeUndefined()
    const toggle = find(view.element, byClass('dshrm-newrule'))!
    expect(toggle.props['aria-expanded']).toBe(false)
    fireClick(toggle)
    const opened = renderComponent(RulesPanel, view.props).element
    expect(wizard(opened)).toBeDefined()
    expect(find(opened, byClass('dshrm-newrule'))?.props['aria-expanded']).toBe(true)
    // The wizard's own close button routes back to the panel's state, so the
    // arrow the panel passes down has to be the one that flips it.
    call(wizard(opened)!.props['onClose'], {})
    expect(wizard(renderComponent(RulesPanel, view.props).element)).toBeUndefined()
    // ...and the header button toggles it back open from a closed state.
    const reopened = renderComponent(RulesPanel, view.props).element
    fireClick(find(reopened, byClass('dshrm-newrule'))!)
    expect(wizard(renderComponent(RulesPanel, view.props).element)).toBeDefined()
  })

  it('opens the wizard on a context whose service reads throw', () => {
    // The panel hands its own context down, and the wizard probes it during
    // render. With the probe unwrapped a throwing context unmounted the panel
    // instead of falling back to the copy buttons (2026-12-04, shipped web
    // profile, reported as "clicking New turns the whole panel blank").
    const uninjected = (): never => { throw new Error('cannot get property "remote" without inject') }
    const view = renderPanel({
      onPreview: NOOP, onCreate: NOOP, writeSources: sources, writeTargets: targets, projectRoot: PROJECT,
      ctx: { get: uninjected } as never,
    })
    fireClick(find(view.element, byClass('dshrm-newrule'))!)
    const opened = renderComponent(RulesPanel, view.props).element
    expect(find(opened, (element) => element.type === NewRuleWizard)).toBeDefined()
    expect(find(opened, (element) => element.type === 'button' && element.props['children'] === t('wizard.close')))
      .toBeDefined()
  })

  it('keeps the door on the scope row instead of the title line', () => {
    // The door used to sit beside the refresh on the title line, where it was
    // reported as hard to find (2026-12-04). It now shares a row with the tier
    // tabs, because the form writes into exactly one tier.
    const view = renderPanel({ onPreview: NOOP, onCreate: NOOP, writeSources: sources, writeTargets: targets, projectRoot: PROJECT })
    const tools_ = find(view.element, byClass('dshrm-head-tools'))!
    expect(find(tools_, byClass('dshrm-newrule'))).toBeUndefined()
    const row = find(view.element, byClass('dshrm-tabline'))!
    expect(find(row, byClass('dshrm-newrule'))).toBeDefined()
  })

  it('opens the wizard on the tier the reader is looking at', () => {
    // Reading the project rules and pressing New must not open a global form:
    // the panel hands its own scope tab down as the wizard's first state.
    const view = renderPanel({ onPreview: NOOP, onCreate: NOOP, writeSources: sources, writeTargets: targets, projectRoot: PROJECT })
    fireClick(find(view.element, (element) => element.type === 'button' && element.props['children'] === t('scope.user'))!)
    const onUser = renderComponent(RulesPanel, view.props).element
    fireClick(find(onUser, byClass('dshrm-newrule'))!)
    const wizard = find(renderComponent(RulesPanel, view.props).element, (element) => element.type === NewRuleWizard)!
    // Rendered through real React, so the select's own state is what a reader
    // would see: the panel's tab arrived as the wizard's first state.
    const html = markup(wizard as never)
    const after = html.slice(html.indexOf(t('wizard.scope')))
    const control = after.slice(after.indexOf('<select'), after.indexOf('</select>'))
    expect(control).toContain('value="user"')
    expect(control).toContain('selected')
  })

  it('offers no entry point to a caller that cannot preview', () => {
    expect(find(renderPanel().element, byClass('dshrm-newrule'))).toBeUndefined()
  })
})

// --- the hook's preview request ---------------------------------------------

it('offers no entry point when the host sent no conventions', () => {
  // A host built before the wizard answers with no writeSources at all. The
  // panel must not open an empty form just because it can call onPreview: the
  // absence of the host's table is what says there is nothing to offer.
  const view = renderPanel({ onPreview: NOOP })
  expect(find(view.element, byClass('dshrm-newrule'))).toBeUndefined()
  expect(find(view.element, (element) => element.type === NewRuleWizard)).toBeUndefined()
})

describe('useRules: the preview request', () => {
  const catalog = (over: Partial<RulesPayload> = {}): RulesPayload => ({
    rules: [],
    sources: [],
    scannedAt: 1,
    diagnostics: [],
    truncated: false,
    workspace: { path: null, source: 'none' },
    entryLocation: 'both',
    ...over,
  })

  it('posts the draft and keeps the newest answer', async () => {
    const bodies: unknown[] = []
    const fetchMock = vi.fn(async (url: string, init?: { body?: string }): Promise<unknown> => {
      if (init?.body !== undefined) bodies.push(JSON.parse(init.body))
      return { ok: true, status: 200, json: async () => catalog({ preview }) }
    })
    vi.stubGlobal('fetch', fetchMock)
    const holder: { hook?: ReturnType<typeof useRules> } = {}
    const Probe = (): React.ReactElement => {
      holder.hook = useRules('/x')
      return <span />
    }
    const view = renderComponent(Probe, {})
    const cleanups = runEffects(view.effects)
    await settle()
    const request: RulePreviewRequest = { sourceKey: 'agents', scope: 'project', draft: draftOf({ name: 'Alpha' }) }
    holder.hook?.previewRule(request)
    await settle()
    // The hook object is the one the last render returned; read it again.
    renderComponent(Probe, {})
    expect(bodies).toEqual([{ action: 'previewRule', ...request }])
    expect(holder.hook?.preview).toEqual(preview)
    expect(holder.hook?.previewing).toBe(false)
    // A host that predates the wizard answers without the table; the panel
    // reads that as "no destinations" rather than keeping a stale one.
    expect(holder.hook?.writeSources).toEqual([])
    expect(holder.hook?.writeTargets).toEqual([])
    expect(holder.hook?.projectRoot).toBeNull()
    for (const cleanup of cleanups) cleanup()
  })
})

// --- the create batch -------------------------------------------------------

const createdFiles: RuleCreatedFile[] = [
  { sourceKey: 'agents', scope: 'project', path: PROJECT + '/.agents/rules/Alpha.md', fileName: 'Alpha.md', bytes: 34 },
  { sourceKey: 'copilot', scope: 'project', path: PROJECT + '/.github/instructions/Alpha.instructions.md', fileName: 'Alpha.instructions.md', bytes: 34 },
]

const refusal = (code: string, message: string, path: string | null = null): RuleCreateRefusal =>
  ({ sourceKey: 'agents', scope: 'project', path, code, message })

describe('the create answer guards', () => {
  it('accepts a created-file list and a coded refusal, and nothing else', () => {
    expect(isCreatedFiles(createdFiles)).toBe(true)
    // A batch that wrote nothing is still a well-formed list...
    expect(isCreatedFiles([])).toBe(true)
    // ...but a row missing a field, a non-row, or a non-list is not.
    expect(isCreatedFiles([{ path: '/p/a.md', fileName: 'a.md' }])).toBe(false)
    expect(isCreatedFiles([{ path: '/p/a.md', fileName: 'a.md', bytes: '34' }])).toBe(false)
    expect(isCreatedFiles([null])).toBe(false)
    expect(isCreatedFiles({ created: [] })).toBe(false)
    expect(isCreateRefusal(refusal('exists', 'there'))).toBe(true)
    expect(isCreateRefusal(refusal('exists', 'there', '/p/a.md'))).toBe(true)
    expect(isCreateRefusal({ ...refusal('exists', 'there'), path: 7 })).toBe(false)
    expect(isCreateRefusal({ code: 'exists' })).toBe(false)
    expect(isCreateRefusal('exists')).toBe(false)
  })
})

describe('wizardCandidates: the batch table the browser derives', () => {
  it('offers only the states every directory of one convention can express', () => {
    expect(sharedStates([])).toEqual([])
    expect(sharedStates([
      target({ sourceKey: 'junie', scope: 'project', path: '/a', states: ['always'] }),
      target({ sourceKey: 'junie', scope: 'project', path: '/b', states: ['always', 'off'] }),
    ])).toEqual(['always'])
  })

  it('greys a convention out with the reason the host would refuse it for', () => {
    const rows = wizardCandidates(sources, targets, 'project', PROJECT)
    // One row per convention, keyed by source and tier - never by a path.
    expect(rows.map((row) => row.key)).toEqual(sources.map((entry) => candidateKey(entry.key, 'project')))
    expect(rows[0]!.reason).toBeNull()
    expect(rows[0]!.directories).toEqual([PROJECT + '/.agents/rules'])
    expect(rows[0]!.states).toEqual(['always', 'requested', 'off'])
    // No directory in this tier.
    expect(rows.find((row) => row.source.key === 'ghost')!.reason).toBe('wizard.grey.target')
    // No project root: the host resolves no project row at all, and every
    // convention is grey rather than pointing at a path nobody verified.
    const rootlessTargets = targets.filter((row) => row.scope === 'user')
    const rootless = wizardCandidates(sources, rootlessTargets, 'project', null)
    expect(rootless.every((row) => row.reason === 'wizard.grey.root')).toBe(true)
    expect(rootless.every((row) => row.directories.length === 0)).toBe(true)
    // A convention with no such tier is grey before the root is consulted.
    const solo = [{ ...source('solo', 'Solo', 'S1'), userScoped: false }]
    expect(wizardCandidates(solo, [], 'user', PROJECT)[0]!.reason).toBe('wizard.grey.tier')
    // Directories that share no state cannot take one state from the batch.
    const split = [
      target({ sourceKey: 'split', scope: 'project', path: '/a', states: ['always'] }),
      target({ sourceKey: 'split', scope: 'project', path: '/b', states: ['off'] }),
    ]
    expect(wizardCandidates([source('split', 'Split', 'S4')], split, 'project', PROJECT)[0]!.reason).toBe('wizard.grey.states')
  })

  it('gathers the rows under their generation family, in the order the host sent them', () => {
    // Two conventions of one family, so the gather has to add a row to a family
    // it already opened rather than only ever starting new ones.
    const twinned = [...sources, source('antigravity', 'Antigravity', 'S2')]
    const groups = candidatesByFamily(wizardCandidates(twinned, targets, 'project', PROJECT))
    expect(groups.map((group) => group.family)).toEqual(['S2', 'S9', 'S5', 'S1'])
    expect(groups.map((group) => group.rows.map((row) => row.source.key))).toEqual([['agents', 'antigravity'], ['junie'], ['copilot'], ['ghost']])
  })
})

describe('NewRuleWizard: the batch it will create', () => {
  it('lists every convention of the tier under its family, with the reason when it is unusable', () => {
    const view = renderWizard()
    const groups = findAll(view.element, byClass('dshrm-wizard-family'))
    expect(groups.map((group) => find(group, byClass('dshrm-wizard-family-l'))!.props['children'])).toEqual(['S2', 'S9', 'S5', 'S1'])
    // The convention being edited is always in the batch, so it gets no tick.
    expect(find(view.element, byClass('dshrm-wizard-included'))!.props['children']).toBe(t('wizard.included'))
    const picks = findAll(view.element, byClass('dshrm-wizard-pick'))
    expect(picks.map((pick) => pick.props['aria-label'])).toEqual(['Junie', 'Copilot', 'Ghost'])
    expect(picks.map((pick) => pick.props['disabled'])).toEqual([false, false, true])
    expect(findAll(view.element, byClass('dshrm-wizard-candidate-why')).map((note) => note.props['children'])).toEqual([t('wizard.grey.target')])
    expect(findAll(view.element, byClass('dshrm-wizard-candidate-dir')).map((note) => note.props['children'])).toEqual([
      PROJECT + '/.agents/rules', PROJECT + '/.junie/rules', PROJECT + '/.github/instructions',
    ])
  })

  it('sends one request per ticked convention, each carrying its own state', () => {
    const sent: Array<readonly RuleCreateRequest[]> = []
    const view = renderWizard({ onCreate: (requests) => { sent.push(requests) } })
    const create = find(view.element, byClass('dshrm-wizard-create'))!
    expect(create.props['children']).toBe(format(t('wizard.create'), { n: 1 }))
    fireClick(create)
    expect(sent[0]).toEqual([{ sourceKey: 'agents', scope: 'project', draft: draftOf() }])
    // Tick a second convention: the batch grows by exactly that one.
    fireChange(findAll(view.element, byClass('dshrm-wizard-pick'))[1]!, '')
    const two = again(view)
    expect(find(two, byClass('dshrm-wizard-create'))!.props['children']).toBe(format(t('wizard.create'), { n: 2 }))
    // Each row keeps a state of its own; copilot can only ask or disable. The
    // state selects cover every usable row, so copilot is the third.
    const copilotState = findAll(two, byClass('dshrm-wizard-candidate-state'))[2]!
    expect(copilotState.props['value']).toBe('requested')
    fireChange(copilotState, 'off')
    fireClick(find(again(view), byClass('dshrm-wizard-create'))!)
    expect(sent[1]).toEqual([
      { sourceKey: 'agents', scope: 'project', draft: draftOf() },
      { sourceKey: 'copilot', scope: 'project', draft: draftOf({ state: 'off' }) },
    ])
  })

  it('cannot be talked into a batch by a tick on a row the host greys out', () => {
    const sent: Array<readonly RuleCreateRequest[]> = []
    const view = renderWizard({ onCreate: (requests) => { sent.push(requests) } })
    // Reach the disabled control directly: the batch must still filter by the
    // host reason rather than trust whatever was ticked.
    fireChange(findAll(view.element, byClass('dshrm-wizard-pick'))[2]!, '')
    const after = again(view)
    expect(find(after, byClass('dshrm-wizard-create'))!.props['children']).toBe(format(t('wizard.create'), { n: 1 }))
    fireClick(find(after, byClass('dshrm-wizard-create'))!)
    expect(sent[0]).toEqual([{ sourceKey: 'agents', scope: 'project', draft: draftOf() }])
  })

  it('drops the ticks when the tier changes, because a batch is one tier only', () => {
    const sent: Array<readonly RuleCreateRequest[]> = []
    const view = renderWizard({ onCreate: (requests) => { sent.push(requests) } })
    fireChange(findAll(view.element, byClass('dshrm-wizard-pick'))[1]!, '')
    const project = again(view)
    expect(find(project, byClass('dshrm-wizard-create'))!.props['children']).toBe(format(t('wizard.create'), { n: 2 }))
    // The tier select is the second of the form's three.
    fireChange(selects(project)[1]!, 'user')
    const user = again(view)
    expect(find(user, byClass('dshrm-wizard-create'))!.props['children']).toBe(format(t('wizard.create'), { n: 1 }))
    fireClick(find(user, byClass('dshrm-wizard-create'))!)
    expect(sent[0]).toEqual([{ sourceKey: 'agents', scope: 'user', draft: draftOf() }])
  })

  it('disables the button while a batch is in flight, and when nothing is picked', () => {
    const busy = renderWizard({ creating: true })
    const create = find(busy.element, byClass('dshrm-wizard-create'))!
    expect(create.props['disabled']).toBe(true)
    expect(create.props['children']).toBe(t('wizard.creating'))
    const empty = renderWizard({ sources: [], targets: [] })
    const idle = find(empty.element, byClass('dshrm-wizard-create'))!
    expect(idle.props['disabled']).toBe(true)
    expect(idle.props['children']).toBe(format(t('wizard.create'), { n: 0 }))
  })

  it('words a refusal by its code, and falls back to the host wording for one it does not know', () => {
    const view = renderWizard({ creation: { ok: false, refusal: refusal('exists', 'the host said no') } })
    expect(alertText(view.element)).toBe(t('wizard.createErr.exists'))
    // A file-name code is worded by the file-name table.
    expect(alertText(recreate(view, { creation: { ok: false, refusal: refusal('separator', 'the host said no') } }))).toBe(t('wizard.err.separator'))
    // An unknown code is never rendered as undefined; the host message shows.
    expect(alertText(recreate(view, { creation: { ok: false, refusal: refusal('something-new', 'the host said no') } }))).toBe('the host said no')
  })

  it('shows each created file with its path, its bytes, and the copy and reveal seams', async () => {
    const copied: string[] = []
    const view = renderWizard({
      creation: { ok: true, created: createdFiles },
      copy: async (text) => { copied.push(text); return 'copied' },
      reveal: null,
    })
    expect(statusText(view.element)).toBe(format(t('wizard.created'), { n: 2 }))
    expect(findAll(view.element, byClass('dshrm-wizard-created-file')).length).toBe(2)
    expect(findAll(view.element, byClass('dshrm-wizard-path')).map((path) => path.props['children'])).toEqual([
      createdFiles[0]!.path, createdFiles[1]!.path,
    ])
    // One button per created file with no file manager, two when there is one.
    const rows = findAll(view.element, byClass('dshrm-wizard-created-file'))
    expect(rows.map((file) => ofType(file, 'button').length)).toEqual([1, 1])
    const opened = recreate(view, { reveal: async () => true })
    expect(findAll(opened, byClass('dshrm-wizard-created-file')).map((file) => ofType(file, 'button').length)).toEqual([2, 2])
    expect(findAll(view.element, (element) => element.props['children'] === format(t('wizard.bytes'), { n: 34 })).length).toBe(2)
    // Copying a created path goes through the same seam the preview uses.
    fireClick(ofType(rows[0]!, 'button')[0]!)
    await settle()
    expect(copied).toEqual([createdFiles[0]!.path])
    expect(statusText(again(view))).toBe(t('wizard.copied'))
    // The reveal on a created row opens the file the host just wrote, not the
    // folder that holds it: the note names what happened, and the seam is the one
    // the panel passed down.
    const openedPaths: string[] = []
    const withSeam = recreate(view, { reveal: async (path) => { openedPaths.push(path); return true } })
    fireClick(ofType(findAll(withSeam, byClass('dshrm-wizard-created-file'))[1]!, 'button')[1]!)
    await settle()
    expect(openedPaths).toEqual([createdFiles[1]!.path])
    expect(statusText(again(view))).toBe(t('wizard.revealed'))
  })
})

// --- the hook's create request ----------------------------------------------

describe('useRules: the create request', () => {
  const catalog = (over: Partial<RulesPayload> = {}): RulesPayload => ({
    rules: [], sources: [], scannedAt: 1, diagnostics: [], truncated: false,
    workspace: { path: null, source: 'none' }, entryLocation: 'both', ...over,
  })

  const request: RuleCreateRequest = { sourceKey: 'agents', scope: 'project', draft: draftOf({ name: 'Alpha' }) }

  it('posts the batch and keeps the files the host created', async () => {
    const bodies: unknown[] = []
    const fetchMock = vi.fn(async (url: string, init?: { body?: string }): Promise<unknown> => {
      if (init?.body !== undefined) bodies.push(JSON.parse(init.body))
      return { ok: true, status: 200, json: async () => catalog({ created: createdFiles }) }
    })
    vi.stubGlobal('fetch', fetchMock)
    const holder: { hook?: ReturnType<typeof useRules> } = {}
    const Probe = (): React.ReactElement => { holder.hook = useRules('/x'); return <span /> }
    const view = renderComponent(Probe, {})
    const cleanups = runEffects(view.effects)
    await settle()
    holder.hook?.createRules([request])
    await settle()
    // The hook object is the one the last render returned; read it again.
    renderComponent(Probe, {})
    expect(bodies).toEqual([{ action: 'createRules', requests: [request] }])
    expect(holder.hook?.creation).toEqual({ ok: true, created: createdFiles })
    expect(holder.hook?.creating).toBe(false)
    for (const cleanup of cleanups) cleanup()
  })

  it('keeps the refusal through an answer that never arrives', async () => {
    // The read draws a plain document; only writes take from this queue.
    const answers: RulesPayload[] = [catalog({ refusal: refusal('exists', 'there') }), catalog({})]
    const fetchMock = vi.fn(async (url: string, init?: { body?: string }): Promise<unknown> => {
      if (init?.body === undefined) return { ok: true, status: 200, json: async () => catalog({}) }
      return { ok: true, status: 200, json: async () => answers.shift() ?? catalog({}) }
    })
    vi.stubGlobal('fetch', fetchMock)
    const holder: { hook?: ReturnType<typeof useRules> } = {}
    const Probe = (): React.ReactElement => { holder.hook = useRules('/x'); return <span /> }
    const view = renderComponent(Probe, {})
    const cleanups = runEffects(view.effects)
    await settle()
    holder.hook?.createRules([request])
    await settle()
    renderComponent(Probe, {})
    expect(holder.hook?.creation).toEqual({ ok: false, refusal: refusal('exists', 'there') })
    // A payload with neither half - an older host, or a write that answered with
    // nothing - leaves the last real answer alone instead of claiming success.
    holder.hook?.createRules([request])
    await settle()
    renderComponent(Probe, {})
    expect(holder.hook?.creation).toEqual({ ok: false, refusal: refusal('exists', 'there') })
    // A dropped connection is not an answer either.
    fetchMock.mockImplementationOnce(async (): Promise<unknown> => { throw new Error('connection lost') })
    holder.hook?.createRules([request])
    await settle()
    renderComponent(Probe, {})
    expect(holder.hook?.creation).toEqual({ ok: false, refusal: refusal('exists', 'there') })
    for (const cleanup of cleanups) cleanup()
  })
})

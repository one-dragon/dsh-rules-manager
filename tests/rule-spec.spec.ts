/**
 * Golden and boundary tests for the new-rule wizard's generation side.
 *
 * Each location assertion compares against a literal built from the same
 * environment the call receives, so moving a path in src/scan.ts fails here
 * instead of silently moving the wizard's target. The family goldens pin the
 * exact bytes of every frontmatter header, which is what the panel's preview
 * and, later, the direct-write ticket both copy. The creation states are
 * always / requested / off; single-file roots are not targets at all, and one
 * test walks every convention to keep it that way
 * (docs/work/new-rule-wizard/spec.md, "为什么不支持单文件根").
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SOURCES } from '../src/scan.ts'
import {
  availableStates,
  fileNameFor,
  renderRuleFile,
  writeSources,
  writeTargets,
} from '../src/rule-spec.ts'
import type {
  RuleDraft,
  RuleWriteFamily,
  RuleWriteStates,
  RuleWriteTarget,
} from '../src/panel.ts'
import type { RuleDraftState } from '../src/panel.ts'

const NL = String.fromCharCode(10)
const BACKSLASH = String.fromCharCode(92)
const HOME = homedir()
const PROJECT = join(HOME, 'wizard-project')
const AGENTS_HOME = join(HOME, 'agents-home')
const COPILOT_HOME = join(HOME, 'copilot-home')
const CLINE_HOME = join(HOME, 'cline-home')
const KIRO_HOME = join(HOME, 'kiro-home')
const ENV: NodeJS.ProcessEnv = {
  DSH_AGENTS_HOME: AGENTS_HOME,
  COPILOT_HOME,
  CLINE_DIR: CLINE_HOME,
  KIRO_HOME,
}
const NAME = 'Review Rules'
const DESCRIPTION = 'How reviews are written'
const GLOB = '**/*.ts'
const BODY = 'Body line.'
const ALL: RuleWriteStates = ['always', 'requested', 'off']
const ONLY_ALWAYS: RuleWriteStates = ['always']
const ALWAYS_OFF: RuleWriteStates = ['always', 'off']
const REQUESTED_OFF: RuleWriteStates = ['requested', 'off']

const home = (...parts: string[]): string => join(HOME, ...parts)
const project = (...parts: string[]): string => join(PROJECT, ...parts)

const draft = (state: RuleDraftState, overrides: Partial<RuleDraft> = {}): RuleDraft => ({
  name: NAME,
  description: DESCRIPTION,
  body: BODY,
  state,
  glob: GLOB,
  ...overrides,
})

/** The bytes a fenced file must have: header rows, fence, blank line, body. */
const fenced = (...rows: string[]): string => ['---', ...rows, '---', ''].join(NL) + BODY

function directoryTarget(sourceKey: string): RuleWriteTarget {
  const target = writeTargets(sourceKey, 'project', PROJECT, ENV)[0]
  if (target === undefined) throw new Error('no project directory target for ' + sourceKey)
  return target
}

const FAMILY_SOURCE: Readonly<Record<RuleWriteFamily, string>> = {
  S1: 'cursor',
  S2: 'agents',
  S3: 'continue',
  S4: 'claude',
  S5: 'copilot',
  S6: 'kiro',
  S7: 'augment',
  S8: 'aiassistant',
  S9: 'roo',
}
const FAMILIES: readonly RuleWriteFamily[] = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9']

interface RenderCase {
  readonly state: RuleDraftState
  /** Frontmatter rows in order; an empty list means the file is body-only. */
  readonly rows: readonly string[]
}

/** The one row every family writes for 停用, so a created file says so itself. */
const OFF_ROW = 'enabled: false'

const RENDERS: Readonly<Record<RuleWriteFamily, readonly RenderCase[]>> = {
  S1: [
    { state: 'always', rows: ['description: ' + DESCRIPTION, 'alwaysApply: true'] },
    { state: 'requested', rows: ['description: ' + DESCRIPTION] },
    { state: 'off', rows: [OFF_ROW] },
  ],
  S2: [
    { state: 'always', rows: ['trigger: always_on'] },
    { state: 'requested', rows: ['trigger: model_decision', 'description: ' + DESCRIPTION] },
    { state: 'off', rows: [OFF_ROW] },
  ],
  S3: [
    {
      state: 'always',
      rows: ['name: ' + NAME, 'description: ' + DESCRIPTION, 'alwaysApply: true'],
    },
    { state: 'requested', rows: ['name: ' + NAME, 'description: ' + DESCRIPTION] },
    { state: 'off', rows: [OFF_ROW] },
  ],
  S4: [
    { state: 'always', rows: [] },
    { state: 'requested', rows: ['paths:', '  - "' + GLOB + '"'] },
    { state: 'off', rows: [OFF_ROW] },
  ],
  S5: [
    { state: 'requested', rows: ['applyTo: ' + GLOB] },
    { state: 'off', rows: [OFF_ROW] },
  ],
  S6: [
    { state: 'always', rows: ['inclusion: always'] },
    { state: 'requested', rows: ['inclusion: fileMatch', 'fileMatchPattern: ' + GLOB] },
    { state: 'off', rows: [OFF_ROW] },
  ],
  S7: [
    { state: 'always', rows: ['type: always_apply'] },
    { state: 'requested', rows: ['type: agent_requested'] },
    { state: 'off', rows: [OFF_ROW] },
  ],
  S8: [
    { state: 'always', rows: ['type: always on'] },
    { state: 'requested', rows: ['pattern: ' + GLOB, 'description: ' + DESCRIPTION] },
    { state: 'off', rows: [OFF_ROW] },
  ],
  S9: [{ state: 'always', rows: [] }],
}

interface ExpectedSource {
  readonly key: string
  readonly family: RuleWriteFamily
  readonly userDirs: readonly string[]
  readonly projectDirs: readonly string[]
  /** The extension appended when the draft's name carries none. */
  readonly extension: string
  /** The suffix the directory's files must additionally carry, when there is one. */
  readonly suffix?: string
  /** The states the project directory can express, in panel order. */
  readonly states: RuleWriteStates
}

/**
 * Every convention, its directory targets and its creation states.
 *
 * A family's states follow from its vocabulary: S9 (roo's directory, junie,
 * amazonq, tabnine, lingma) writes plain markdown and is always-on only; S5
 * (Copilot) has no always-on key, so it is requestable or off; Augment's user
 * tier is always_apply whatever the file says, so only the always/off pair
 * applies there. Everything else takes all three. Windsurf has no user-tier
 * directory at all — only `global_rules.md` — which is why its `userDirs` is
 * empty and `writeSources` must not call it user-scoped.
 */
const EXPECTED: readonly ExpectedSource[] = [
  { key: 'codebuddy', family: 'S1', userDirs: [home('.codebuddy', 'rules')], projectDirs: ['.codebuddy/rules'], extension: '.md', states: ALL },
  { key: 'cursor', family: 'S1', userDirs: [home('.cursor', 'rules')], projectDirs: ['.cursor/rules'], extension: '.mdc', states: ALL },
  { key: 'claude', family: 'S4', userDirs: [home('.claude', 'rules')], projectDirs: ['.claude/rules'], extension: '.md', states: ALL },
  { key: 'agents', family: 'S2', userDirs: [join(AGENTS_HOME, 'rules')], projectDirs: ['.agents/rules'], extension: '.md', states: ALL },
  { key: 'trae', family: 'S1', userDirs: [home('.trae', 'user_rules')], projectDirs: ['.trae/rules'], extension: '.md', states: ALL },
  { key: 'qoder', family: 'S2', userDirs: [home('.qoder', 'rules')], projectDirs: ['.qoder/rules'], extension: '.md', states: ALL },
  { key: 'cline', family: 'S4', userDirs: [join(CLINE_HOME, 'rules'), home('Cline', 'Rules')], projectDirs: ['.clinerules', '.cline/rules'], extension: '.md', states: ALL },
  { key: 'roo', family: 'S9', userDirs: [home('.roo', 'rules')], projectDirs: ['.roo/rules'], extension: '.md', states: ONLY_ALWAYS },
  { key: 'devin', family: 'S2', userDirs: [home('.devin', 'rules')], projectDirs: ['.devin/rules'], extension: '.md', states: ALL },
  { key: 'windsurf', family: 'S2', userDirs: [], projectDirs: ['.windsurf/rules'], extension: '.md', states: ALL },
  { key: 'copilot', family: 'S5', userDirs: [join(COPILOT_HOME, 'instructions')], projectDirs: ['.github/instructions'], extension: '.instructions.md', suffix: '.instructions.md', states: REQUESTED_OFF },
  { key: 'junie', family: 'S9', userDirs: [], projectDirs: ['.junie/rules', '.junie/guidelines'], extension: '.md', states: ONLY_ALWAYS },
  { key: 'amazonq', family: 'S9', userDirs: [], projectDirs: ['.amazonq/rules'], extension: '.md', states: ONLY_ALWAYS },
  { key: 'tabnine', family: 'S9', userDirs: [], projectDirs: ['.tabnine/guidelines'], extension: '.md', states: ONLY_ALWAYS },
  { key: 'continue', family: 'S3', userDirs: [], projectDirs: ['.continue/rules'], extension: '.md', states: ALL },
  { key: 'trae-cn', family: 'S1', userDirs: [home('.trae-cn', 'user_rules')], projectDirs: [], extension: '.md', states: ALL },
  { key: 'qoder-cn', family: 'S2', userDirs: [home('.qoder-cn', 'rules')], projectDirs: [], extension: '.md', states: ALL },
  { key: 'lingma', family: 'S9', userDirs: [], projectDirs: ['.lingma/rules'], extension: '.md', states: ONLY_ALWAYS },
  { key: 'aiassistant', family: 'S8', userDirs: [], projectDirs: ['.aiassistant/rules'], extension: '.md', states: ALL },
  { key: 'antigravity', family: 'S2', userDirs: [home('.gemini', 'config', 'rules')], projectDirs: [], extension: '.md', states: ALL },
  { key: 'kiro', family: 'S6', userDirs: [join(KIRO_HOME, 'steering')], projectDirs: ['.kiro/steering'], extension: '.md', states: ALL },
  { key: 'augment', family: 'S7', userDirs: [home('.augment', 'rules')], projectDirs: ['.augment/rules'], extension: '.md', states: ALL },
]

/**
 * The single-file roots this wizard refuses to write into.
 *
 * `SOURCES` still scans them — a rule the user already has there must stay
 * visible — but a new rule can only be appended to text every rule in that
 * convention shares, and the wizard creates independent rules instead.
 */
const SINGLE_FILE_ROOTS: readonly string[] = [
  project('.roorules'),
  project('.devin', 'global_rules.md'),
  project('.windsurf', 'global_rules.md'),
  project('.windsurfrules'),
  project('.github', 'copilot-instructions.md'),
  project('.augment-guidelines'),
  home('.devin', 'global_rules.md'),
  home('.codeium', 'windsurf', 'memories', 'global_rules.md'),
  join(COPILOT_HOME, 'copilot-instructions.md'),
  home('.augment', 'user-guidelines.md'),
]

describe('writeSources', () => {
  it('lists every convention in SOURCES with one of the nine families', () => {
    const sources = writeSources()
    expect(sources).toHaveLength(22)
    expect(sources.map((source) => source.key)).toEqual(SOURCES.map((source) => source.key))
    expect([...new Set(sources.map((source) => source.family))].sort()).toEqual([
      'S1',
      'S2',
      'S3',
      'S4',
      'S5',
      'S6',
      'S7',
      'S8',
      'S9',
    ])
    for (const source of sources) {
      expect(source.label.length).toBeGreaterThan(0)
      expect(source.userScoped || source.projectScoped).toBe(true)
    }
  })
})

describe('writeTargets', () => {
  for (const expected of EXPECTED) {
    it('derives ' + expected.key + ' locations, extension and states from SOURCES', () => {
      const source = writeSources().find((candidate) => candidate.key === expected.key)
      expect(source?.family).toBe(expected.family)
      expect(source?.userScoped).toBe(expected.userDirs.length > 0)
      expect(source?.projectScoped).toBe(expected.projectDirs.length > 0)

      const user = writeTargets(expected.key, 'user', PROJECT, ENV)
      expect(user.map((target) => target.path)).toEqual(expected.userDirs)

      const projectTargets = writeTargets(expected.key, 'project', PROJECT, ENV)
      expect(projectTargets.map((target) => target.path)).toEqual(
        expected.projectDirs.map((dir) => project(dir)),
      )

      const dir = projectTargets[0] ?? user[0]
      expect(dir?.extension).toBe(expected.extension)
      expect(dir?.suffix).toBe(expected.suffix)
      expect(availableStates(dir as RuleWriteTarget)).toEqual(expected.states)

      for (const target of [...user, ...projectTargets]) {
        expect(target.sourceKey).toBe(expected.key)
        expect(target.family).toBe(expected.family)
        expect(target.label.length).toBeGreaterThan(0)
        expect(target.extensions.length).toBeGreaterThan(0)
      }
    })
  }

  it('returns nothing for a key no convention uses', () => {
    expect(writeTargets('not-a-source', 'user', PROJECT, ENV)).toEqual([])
    expect(writeTargets('codebuddy-intranet', 'project', PROJECT, ENV)).toEqual([])
  })

  it('offers no project target when no project root was found', () => {
    expect(writeTargets('cursor', 'project', null, ENV)).toEqual([])
    expect(writeTargets('cursor', 'project')).toEqual([])
    expect(writeTargets('cursor', 'user', null, ENV)).toHaveLength(1)
  })
})

describe('renderRuleFile', () => {
  for (const family of FAMILIES) {
    it('renders family ' + family + ' byte-for-byte in every state it can express', () => {
      const target = directoryTarget(FAMILY_SOURCE[family])
      const cases = RENDERS[family]
      expect(availableStates(target)).toEqual(cases.map((entry) => entry.state))
      for (const entry of cases) {
        const expected = entry.rows.length === 0 ? BODY : fenced(...entry.rows)
        expect(renderRuleFile(target, draft(entry.state))).toBe(expected)
      }
    })
  }

  it('folds a multi-line title onto one frontmatter line', () => {
    const rendered = renderRuleFile(
      directoryTarget('cursor'),
      draft('always', { description: 'Line one' + NL + 'Line two' }),
    )
    expect(rendered).toBe(fenced('description: Line one Line two', 'alwaysApply: true'))
  })

  it('writes the paths list an S4 conditional rule is scoped to', () => {
    const rendered = renderRuleFile(
      directoryTarget('claude'),
      draft('requested', { glob: 'src/**/*.ts, src/**/*.tsx' }),
    )
    expect(rendered).toBe(fenced('paths:', '  - "src/**/*.ts"', '  - "src/**/*.tsx"'))
  })

  it('refuses an S4 conditional rule with no path to scope it to', () => {
    expect(() =>
      renderRuleFile(directoryTarget('claude'), draft('requested', { glob: undefined })),
    ).toThrow(/paths/)
    expect(() => renderRuleFile(directoryTarget('cline'), draft('requested', { glob: ' , ' }))).toThrow(
      /paths/,
    )
  })

  it('refuses a state the target cannot express instead of writing an ignored file', () => {
    expect(() => renderRuleFile(directoryTarget('copilot'), draft('always'))).toThrow(/always/)
    expect(() => renderRuleFile(directoryTarget('roo'), draft('requested'))).toThrow(/requested/)
    expect(() => renderRuleFile(directoryTarget('roo'), draft('off'))).toThrow(/off/)
    expect(() => renderRuleFile(directoryTarget('junie'), draft('off'))).toThrow(/off/)
    expect(() => renderRuleFile(directoryTarget('tabnine'), draft('requested'))).toThrow(/requested/)
  })

  it('gives Augment its user tier as plain markdown, always or off', () => {
    const user = writeTargets('augment', 'user', PROJECT, ENV)[0]
    expect(availableStates(user as RuleWriteTarget)).toEqual(ALWAYS_OFF)
    expect(renderRuleFile(user as RuleWriteTarget, draft('always'))).toBe(BODY)
    expect(renderRuleFile(user as RuleWriteTarget, draft('off'))).toBe(fenced(OFF_ROW))
  })

  it('refuses a requestable rule whose pattern or description is missing', () => {
    expect(() => renderRuleFile(directoryTarget('copilot'), draft('requested', { glob: '' }))).toThrow(
      /applyTo/,
    )
    expect(() =>
      renderRuleFile(directoryTarget('kiro'), draft('requested', { glob: undefined })),
    ).toThrow(/fileMatchPattern/)
    expect(() =>
      renderRuleFile(directoryTarget('aiassistant'), draft('requested', { glob: ' ' })),
    ).toThrow(/pattern/)
    expect(() => renderRuleFile(directoryTarget('continue'), draft('always', { name: '' }))).toThrow(
      /name/,
    )
    expect(() =>
      renderRuleFile(directoryTarget('continue'), draft('requested', { description: '' })),
    ).toThrow(/description/)
    expect(() =>
      renderRuleFile(directoryTarget('cursor'), draft('requested', { description: '' })),
    ).toThrow(/description/)
  })
})

describe('single-file roots', () => {
  it('offers no target of their own, in either tier', () => {
    const paths: string[] = []
    for (const source of SOURCES) {
      paths.push(
        ...writeTargets(source.key, 'user', PROJECT, ENV).map((target) => target.path),
        ...writeTargets(source.key, 'project', PROJECT, ENV).map((target) => target.path),
      )
    }
    expect(paths.length).toBeGreaterThan(0)
    for (const root of SINGLE_FILE_ROOTS) expect(paths).not.toContain(root)
  })

  it('still scans them, so a rule already written there stays visible', () => {
    const declared = SOURCES.flatMap((source) => [
      ...(source.userFiles ?? []),
      ...(source.projectFiles ?? []),
    ])
    expect(declared).toHaveLength(SINGLE_FILE_ROOTS.length)
  })

  it('keeps every scope a source reports backed by at least one target', () => {
    for (const source of writeSources()) {
      expect(writeTargets(source.key, 'user', PROJECT, ENV).length > 0).toBe(source.userScoped)
      expect(writeTargets(source.key, 'project', PROJECT, ENV).length > 0).toBe(
        source.projectScoped,
      )
    }
    expect(writeSources().find((source) => source.key === 'windsurf')?.userScoped).toBe(false)
  })

  it('writes the same one off row for every family that can express it', () => {
    const canBeOff = FAMILIES.filter((family) =>
      availableStates(directoryTarget(FAMILY_SOURCE[family])).includes('off'),
    )
    expect(canBeOff).toEqual(['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8'])
    for (const family of canBeOff) {
      expect(renderRuleFile(directoryTarget(FAMILY_SOURCE[family]), draft('off'))).toBe(
        fenced(OFF_ROW),
      )
    }
  })
})

describe('fileNameFor', () => {
  it('appends the extension each target forces', () => {
    expect(fileNameFor(directoryTarget('cursor'), draft('always', { fileName: 'My Rule' }))).toEqual({
      ok: true,
      fileName: 'My Rule.mdc',
    })
    expect(
      fileNameFor(directoryTarget('copilot'), draft('requested', { fileName: 'My Rule' })),
    ).toEqual({ ok: true, fileName: 'My Rule.instructions.md' })
    expect(fileNameFor(directoryTarget('claude'), draft('always', { fileName: 'My Rule' }))).toEqual({
      ok: true,
      fileName: 'My Rule.md',
    })
  })

  it('keeps an extension the target itself reads', () => {
    expect(
      fileNameFor(directoryTarget('codebuddy'), draft('always', { fileName: 'rule.mdc' })),
    ).toEqual({ ok: true, fileName: 'rule.mdc' })
    expect(fileNameFor(directoryTarget('roo'), draft('always', { fileName: 'notes.txt' }))).toEqual({
      ok: true,
      fileName: 'notes.txt',
    })
    expect(
      fileNameFor(directoryTarget('copilot'), draft('requested', { fileName: 'rule.instructions.md' })),
    ).toEqual({ ok: true, fileName: 'rule.instructions.md' })
  })

  it('normalizes the draft name when the user edited no file name', () => {
    expect(
      fileNameFor(directoryTarget('claude'), draft('always', { name: '  My' + NL + 'Rule  ' })),
    ).toEqual({ ok: true, fileName: 'My Rule.md' })
  })

  it('refuses a name that would leave the target directory', () => {
    expect(
      fileNameFor(directoryTarget('claude'), draft('always', { fileName: 'a/b.md' })),
    ).toMatchObject({ ok: false, code: 'separator' })
    expect(
      fileNameFor(directoryTarget('claude'), draft('always', { fileName: 'a' + BACKSLASH + 'b.md' })),
    ).toMatchObject({ ok: false, code: 'separator' })
    expect(fileNameFor(directoryTarget('claude'), draft('always', { fileName: '..' }))).toMatchObject({
      ok: false,
      code: 'parent-directory',
    })
    expect(
      fileNameFor(directoryTarget('claude'), draft('always', { fileName: 'a..b.md' })),
    ).toMatchObject({ ok: false, code: 'parent-directory' })
    expect(
      fileNameFor(directoryTarget('claude'), draft('always', { fileName: '.hidden.md' })),
    ).toMatchObject({ ok: false, code: 'hidden-name' })
  })

  it('refuses an empty name, a Windows device name and an over-long name', () => {
    expect(
      fileNameFor(directoryTarget('claude'), draft('always', { fileName: '   ' })),
    ).toMatchObject({ ok: false, code: 'empty' })
    expect(
      fileNameFor(directoryTarget('claude'), draft('always', { fileName: 'CON.md' })),
    ).toMatchObject({ ok: false, code: 'reserved-name' })
    expect(
      fileNameFor(directoryTarget('claude'), draft('always', { fileName: 'com1' })),
    ).toMatchObject({ ok: false, code: 'reserved-name' })
    expect(
      fileNameFor(
        directoryTarget('claude'),
        draft('always', { fileName: 'a'.repeat(256) + '.md' }),
      ),
    ).toMatchObject({ ok: false, code: 'too-long' })
  })

  it('refuses an extension the target would never read', () => {
    expect(
      fileNameFor(directoryTarget('cursor'), draft('always', { fileName: 'rule.md' })),
    ).toMatchObject({ ok: false, code: 'extension' })
    expect(
      fileNameFor(directoryTarget('copilot'), draft('requested', { fileName: 'rule.md' })),
    ).toMatchObject({ ok: false, code: 'extension' })
    expect(
      fileNameFor(directoryTarget('claude'), draft('always', { fileName: 'rule.txt' })),
    ).toMatchObject({ ok: false, code: 'extension' })
    expect(
      fileNameFor(directoryTarget('claude'), draft('always', { fileName: 'rule.' })),
    ).toMatchObject({ ok: false, code: 'extension' })
  })
})

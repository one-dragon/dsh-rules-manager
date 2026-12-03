/**
 * Golden and boundary tests for the new-rule wizard's generation side.
 *
 * Each location assertion compares against a literal built from the same
 * environment the call receives, so moving a path in src/scan.ts fails here
 * instead of silently moving the wizard's target. The family goldens pin the
 * exact bytes of every frontmatter header, which is what the panel's preview
 * and, later, the direct-write ticket both copy.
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
import type { RuleType } from '../src/types.ts'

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
const ALL: RuleWriteStates = ['always', 'requested', 'manual']
const ONLY_ALWAYS: RuleWriteStates = ['always']
const ALWAYS_REQUESTED: RuleWriteStates = ['always', 'requested']
const REQUESTED_MANUAL: RuleWriteStates = ['requested', 'manual']

const home = (...parts: string[]): string => join(HOME, ...parts)
const project = (...parts: string[]): string => join(PROJECT, ...parts)

const draft = (state: RuleType, overrides: Partial<RuleDraft> = {}): RuleDraft => ({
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
  const target = writeTargets(sourceKey, 'project', PROJECT, ENV).find(
    (candidate) => candidate.kind === 'directory',
  )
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
  readonly state: RuleType
  /** Frontmatter rows in order; an empty list means the file is body-only. */
  readonly rows: readonly string[]
}

const RENDERS: Readonly<Record<RuleWriteFamily, readonly RenderCase[]>> = {
  S1: [
    { state: 'always', rows: ['description: ' + DESCRIPTION, 'alwaysApply: true'] },
    { state: 'requested', rows: ['description: ' + DESCRIPTION] },
    { state: 'manual', rows: ['alwaysApply: false'] },
  ],
  S2: [
    { state: 'always', rows: ['trigger: always_on'] },
    { state: 'requested', rows: ['trigger: model_decision', 'description: ' + DESCRIPTION] },
    { state: 'manual', rows: ['trigger: manual'] },
  ],
  S3: [
    {
      state: 'always',
      rows: ['name: ' + NAME, 'description: ' + DESCRIPTION, 'alwaysApply: true'],
    },
    { state: 'requested', rows: ['name: ' + NAME, 'description: ' + DESCRIPTION] },
    { state: 'manual', rows: ['name: ' + NAME, 'alwaysApply: false'] },
  ],
  S4: [
    { state: 'always', rows: [] },
    { state: 'requested', rows: ['paths:', '  - "' + GLOB + '"'] },
  ],
  S5: [
    { state: 'requested', rows: ['applyTo: ' + GLOB] },
    { state: 'manual', rows: [] },
  ],
  S6: [
    { state: 'always', rows: ['inclusion: always'] },
    { state: 'requested', rows: ['inclusion: fileMatch', 'fileMatchPattern: ' + GLOB] },
    { state: 'manual', rows: ['inclusion: manual'] },
  ],
  S7: [
    { state: 'always', rows: ['type: always_apply'] },
    { state: 'requested', rows: ['type: agent_requested'] },
    { state: 'manual', rows: ['type: manual'] },
  ],
  S8: [
    { state: 'always', rows: ['type: always on'] },
    { state: 'requested', rows: ['pattern: ' + GLOB, 'description: ' + DESCRIPTION] },
  ],
  S9: [{ state: 'always', rows: [] }],
}

interface ExpectedSource {
  readonly key: string
  readonly family: RuleWriteFamily
  readonly userDirs: readonly string[]
  readonly userFiles: readonly string[]
  readonly projectDirs: readonly string[]
  readonly projectFiles: readonly string[]
  /** The extension appended when the draft's name carries none. */
  readonly extension: string
  /** The suffix the directory's files must additionally carry, when there is one. */
  readonly suffix?: string
  /** The states the project directory can express, in panel order. */
  readonly states: RuleWriteStates
}

const EXPECTED: readonly ExpectedSource[] = [
  { key: 'codebuddy', family: 'S1', userDirs: [home('.codebuddy', 'rules')], userFiles: [], projectDirs: ['.codebuddy/rules'], projectFiles: [], extension: '.md', states: ALL },
  { key: 'cursor', family: 'S1', userDirs: [home('.cursor', 'rules')], userFiles: [], projectDirs: ['.cursor/rules'], projectFiles: [], extension: '.mdc', states: ALL },
  { key: 'claude', family: 'S4', userDirs: [home('.claude', 'rules')], userFiles: [], projectDirs: ['.claude/rules'], projectFiles: [], extension: '.md', states: ALWAYS_REQUESTED },
  { key: 'agents', family: 'S2', userDirs: [join(AGENTS_HOME, 'rules')], userFiles: [], projectDirs: ['.agents/rules'], projectFiles: [], extension: '.md', states: ALL },
  { key: 'trae', family: 'S1', userDirs: [home('.trae', 'user_rules')], userFiles: [], projectDirs: ['.trae/rules'], projectFiles: [], extension: '.md', states: ALL },
  { key: 'qoder', family: 'S2', userDirs: [home('.qoder', 'rules')], userFiles: [], projectDirs: ['.qoder/rules'], projectFiles: [], extension: '.md', states: ALL },
  { key: 'cline', family: 'S4', userDirs: [join(CLINE_HOME, 'rules'), home('Cline', 'Rules')], userFiles: [], projectDirs: ['.clinerules', '.cline/rules'], projectFiles: [], extension: '.md', states: ALWAYS_REQUESTED },
  { key: 'roo', family: 'S9', userDirs: [home('.roo', 'rules')], userFiles: [], projectDirs: ['.roo/rules'], projectFiles: ['.roorules'], extension: '.md', states: ONLY_ALWAYS },
  { key: 'devin', family: 'S2', userDirs: [home('.devin', 'rules')], userFiles: [home('.devin', 'global_rules.md')], projectDirs: ['.devin/rules'], projectFiles: ['.devin/global_rules.md'], extension: '.md', states: ALL },
  { key: 'windsurf', family: 'S2', userDirs: [], userFiles: [home('.codeium', 'windsurf', 'memories', 'global_rules.md')], projectDirs: ['.windsurf/rules'], projectFiles: ['.windsurf/global_rules.md', '.windsurfrules'], extension: '.md', states: ALL },
  { key: 'copilot', family: 'S5', userDirs: [join(COPILOT_HOME, 'instructions')], userFiles: [join(COPILOT_HOME, 'copilot-instructions.md')], projectDirs: ['.github/instructions'], projectFiles: ['.github/copilot-instructions.md'], extension: '.instructions.md', suffix: '.instructions.md', states: REQUESTED_MANUAL },
  { key: 'junie', family: 'S9', userDirs: [], userFiles: [], projectDirs: ['.junie/rules', '.junie/guidelines'], projectFiles: [], extension: '.md', states: ONLY_ALWAYS },
  { key: 'amazonq', family: 'S9', userDirs: [], userFiles: [], projectDirs: ['.amazonq/rules'], projectFiles: [], extension: '.md', states: ONLY_ALWAYS },
  { key: 'tabnine', family: 'S9', userDirs: [], userFiles: [], projectDirs: ['.tabnine/guidelines'], projectFiles: [], extension: '.md', states: ONLY_ALWAYS },
  { key: 'continue', family: 'S3', userDirs: [], userFiles: [], projectDirs: ['.continue/rules'], projectFiles: [], extension: '.md', states: ALL },
  { key: 'trae-cn', family: 'S1', userDirs: [home('.trae-cn', 'user_rules')], userFiles: [], projectDirs: [], projectFiles: [], extension: '.md', states: ALL },
  { key: 'qoder-cn', family: 'S2', userDirs: [home('.qoder-cn', 'rules')], userFiles: [], projectDirs: [], projectFiles: [], extension: '.md', states: ALL },
  { key: 'lingma', family: 'S9', userDirs: [], userFiles: [], projectDirs: ['.lingma/rules'], projectFiles: [], extension: '.md', states: ONLY_ALWAYS },
  { key: 'aiassistant', family: 'S8', userDirs: [], userFiles: [], projectDirs: ['.aiassistant/rules'], projectFiles: [], extension: '.md', states: ALWAYS_REQUESTED },
  { key: 'antigravity', family: 'S2', userDirs: [home('.gemini', 'config', 'rules')], userFiles: [], projectDirs: [], projectFiles: [], extension: '.md', states: ALL },
  { key: 'kiro', family: 'S6', userDirs: [join(KIRO_HOME, 'steering')], userFiles: [], projectDirs: ['.kiro/steering'], projectFiles: [], extension: '.md', states: ALL },
  { key: 'augment', family: 'S7', userDirs: [home('.augment', 'rules')], userFiles: [home('.augment', 'user-guidelines.md')], projectDirs: ['.augment/rules'], projectFiles: ['.augment-guidelines'], extension: '.md', states: ALL },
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
      expect(source?.userScoped).toBe(expected.userDirs.length + expected.userFiles.length > 0)
      expect(source?.projectScoped).toBe(
        expected.projectDirs.length + expected.projectFiles.length > 0,
      )

      const user = writeTargets(expected.key, 'user', PROJECT, ENV)
      expect(user.filter((target) => target.kind === 'directory').map((target) => target.path)).toEqual(
        expected.userDirs,
      )
      expect(user.filter((target) => target.kind === 'file').map((target) => target.path)).toEqual(
        expected.userFiles,
      )

      const projectTargets = writeTargets(expected.key, 'project', PROJECT, ENV)
      expect(
        projectTargets
          .filter((target) => target.kind === 'directory')
          .map((target) => target.path),
      ).toEqual(expected.projectDirs.map((dir) => project(dir)))
      expect(
        projectTargets.filter((target) => target.kind === 'file').map((target) => target.path),
      ).toEqual(expected.projectFiles.map((file) => project(file)))

      const dir =
        projectTargets.find((target) => target.kind === 'directory') ??
        user.find((target) => target.kind === 'directory')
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
    expect(() => renderRuleFile(directoryTarget('roo'), draft('manual'))).toThrow(/manual/)
    expect(() => renderRuleFile(directoryTarget('aiassistant'), draft('manual'))).toThrow(/manual/)
    expect(() => renderRuleFile(directoryTarget('claude'), draft('manual'))).toThrow(/manual/)
  })

  it('gives Augment its user tier as plain markdown, with only one state', () => {
    const user = writeTargets('augment', 'user', PROJECT, ENV).find(
      (target) => target.kind === 'directory',
    )
    expect(availableStates(user as RuleWriteTarget)).toEqual(ONLY_ALWAYS)
    expect(renderRuleFile(user as RuleWriteTarget, draft('always'))).toBe(BODY)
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
  it('marks each one as not creatable, with a reason, and renders it body-only', () => {
    const files: RuleWriteTarget[] = []
    for (const source of SOURCES) {
      files.push(
        ...writeTargets(source.key, 'user', PROJECT, ENV).filter((target) => target.kind === 'file'),
        ...writeTargets(source.key, 'project', PROJECT, ENV).filter(
          (target) => target.kind === 'file',
        ),
      )
    }
    expect(files).toHaveLength(10)
    for (const file of files) {
      expect(file.canCreateStandalone).toBe(false)
      expect(file.reason).toContain('单文件根')
      expect(availableStates(file)).toEqual(ONLY_ALWAYS)
      expect(renderRuleFile(file, draft('always'))).toBe(BODY)
      expect(fileNameFor(file, draft('always', { fileName: 'anything.md' }))).toMatchObject({
        ok: false,
        code: 'read-only-root',
      })
    }
    expect(files.map((file) => file.path)).toEqual(
      expect.arrayContaining([
        project('.roorules'),
        project('.github', 'copilot-instructions.md'),
        project('.windsurfrules'),
        project('.augment-guidelines'),
        project('.devin', 'global_rules.md'),
        home('.devin', 'global_rules.md'),
        home('.codeium', 'windsurf', 'memories', 'global_rules.md'),
        home('.augment', 'user-guidelines.md'),
        join(COPILOT_HOME, 'copilot-instructions.md'),
      ]),
    )
  })

  it('exposes a directory beside every single-file root for the project tier', () => {
    expect(writeTargets('augment', 'project', PROJECT, ENV).map((target) => target.kind)).toEqual([
      'directory',
      'file',
    ])
    expect(writeTargets('windsurf', 'project', PROJECT, ENV).map((target) => target.kind)).toEqual([
      'directory',
      'file',
      'file',
    ])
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

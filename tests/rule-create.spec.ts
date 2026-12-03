/**
 * The create path: exhaustive over every convention, hostile about everything
 * else.
 *
 * These tests use real temporary directories and the real `SOURCES` table — no
 * mocks. Every convention is asked to create a file in a real project root, and
 * the bytes on disk are compared with `renderRuleFile` so a change in either
 * module fails here. The refusal tests then try to make the write path do
 * something it must not: overwrite, walk out of its target, duplicate itself,
 * flood a batch, or leave half a batch behind.
 *
 * The read-only promise is what these guard: the only files this module may
 * create are ones that did not exist, and a failed batch leaves the disk as it
 * found it (docs/adr/0002-rule-creation.md).
 */
import { chmod, mkdtemp, mkdir, readFile, readdir, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SOURCES } from '../src/scan.ts'
import { availableStates, renderRuleFile, writeTargets } from '../src/rule-spec.ts'
import { MAX_CREATE_FILES, createRules } from '../src/rule-create.ts'
import type { RuleCreateRequest } from '../src/rule-create.ts'
import type { RuleDraft, RuleDraftState } from '../src/panel.ts'

const HOME_ENV_KEYS = ['DSH_AGENTS_HOME', 'COPILOT_HOME', 'CLINE_DIR', 'KIRO_HOME'] as const

let root = ''
let env: NodeJS.ProcessEnv = {}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'dshrm-create-'))
  env = {}
  for (const key of HOME_ENV_KEYS) env[key] = join(root, 'home', key)
})

afterAll(async () => {
  const { rm } = await import('node:fs/promises')
  await rm(root, { recursive: true, force: true })
})

/** A project root unique to one case, so identical file names cannot collide. */
function projectRoot(caseName: string): string {
  return join(root, 'projects', caseName)
}

const NAME = 'Review Rules'
const DESCRIPTION = 'How reviews are written'
const BODY = 'Body line.'

function draft(state: RuleDraftState, overrides: Partial<RuleDraft> = {}): RuleDraft {
  return { name: NAME, description: DESCRIPTION, body: BODY, state, glob: '**/*.ts', ...overrides }
}

/** Every (source, project-root) pair the wizard can actually write into. */
function projectCases(): { key: string; projectRoot: string }[] {
  const cases: { key: string; projectRoot: string }[] = []
  for (const source of SOURCES) {
    const holder = projectRoot('probe-' + source.key)
    if (writeTargets(source.key, 'project', holder, env).length > 0) {
      cases.push({ key: source.key, projectRoot: holder })
    }
  }
  return cases
}

describe('createRules — every convention writes exactly what the preview showed', () => {
  it('creates a real file for every project-scoped convention, byte for byte', async () => {
    let written = 0
    for (const item of projectCases()) {
      const target = writeTargets(item.key, 'project', item.projectRoot, env)[0]!
      // Copilot's rules directory cannot express always, so the first state a
      // target advertises is what a user would see pre-selected.
      const state = availableStates(target)[0]!
      const content = renderRuleFile(target, draft(state))
      const result = await createRules(
        [{ sourceKey: item.key, scope: 'project', draft: draft(state) }],
        { projectRoot: item.projectRoot, env },
      )
      expect(result.ok, item.key).toBe(true)
      if (!result.ok) continue
      const created = result.created[0]!
      expect(created.sourceKey).toBe(item.key)
      expect(created.bytes).toBe(Buffer.byteLength(content, 'utf8'))
      expect(await readFile(created.path, 'utf8')).toBe(content)
      written += 1
    }
    // 22 conventions minus the three whose project tier belongs to a sibling.
    expect(written).toBe(19)
  })

  it('honours every state a target advertises, and never writes one it does not', async () => {
    for (const item of projectCases()) {
      const target = writeTargets(item.key, 'project', item.projectRoot, env)[0]!
      const states = availableStates(target)
      for (const state of ['always', 'requested', 'off'] as const) {
        const holder = projectRoot('states-' + item.key + '-' + state)
        const result = await createRules(
          [{ sourceKey: item.key, scope: 'project', draft: draft(state) }],
          { projectRoot: holder, env },
        )
        if (states.includes(state)) {
          expect(result.ok, item.key + ' / ' + state).toBe(true)
          if (result.ok) {
            const inner = writeTargets(item.key, 'project', holder, env)[0]!
            expect(await readFile(result.created[0]!.path, 'utf8')).toBe(renderRuleFile(inner, draft(state)))
          }
        } else {
          expect(result.ok, item.key + ' / ' + state).toBe(false)
          if (!result.ok) expect(result.refusal.code).toBe('render')
        }
      }
    }
  })

  it('creates a user-tier file where the convention has a home-directory root', async () => {
    const result = await createRules([{ sourceKey: 'agents', scope: 'user', draft: draft('always') }], {
      projectRoot: null,
      env,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.created[0]!.path.startsWith(join(env.DSH_AGENTS_HOME!, ''))).toBe(true)
    expect(await readFile(result.created[0]!.path, 'utf8')).toContain('trigger: always_on')
  })

  it('creates several rules in one call and reports each one', async () => {
    const holder = projectRoot('batch')
    const requests: RuleCreateRequest[] = [
      { sourceKey: 'agents', scope: 'project', draft: draft('always', { name: 'One' }) },
      { sourceKey: 'agents', scope: 'project', draft: draft('requested', { name: 'Two' }) },
      { sourceKey: 'cursor', scope: 'project', draft: draft('requested', { name: 'Three' }) },
    ]
    const result = await createRules(requests, { projectRoot: holder, env })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.created.map((file) => file.fileName).sort()).toEqual(['One.md', 'Three.mdc', 'Two.md'])
  })
})

describe('createRules — refusals, and the disk after them', () => {
  it('refuses an occupied destination and leaves every byte of it alone', async () => {
    const holder = projectRoot('occupied')
    const target = writeTargets('agents', 'project', holder, env)[0]!
    const path = join(target.path, NAME + '.md')
    await mkdir(target.path, { recursive: true })
    await writeFile(path, 'the user wrote this first', 'utf8')
    const before = await stat(path)
    const result = await createRules([{ sourceKey: 'agents', scope: 'project', draft: draft('always') }], {
      projectRoot: holder,
      env,
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('exists')
    expect(result.refusal.path).toBe(path)
    expect(await readFile(path, 'utf8')).toBe('the user wrote this first')
    expect((await stat(path)).mtimeMs).toBe(before.mtimeMs)
  })

  it('never overwrites through a second call, even for identical input', async () => {
    const holder = projectRoot('twice')
    const request: RuleCreateRequest = { sourceKey: 'cline', scope: 'project', draft: draft('requested') }
    const first = await createRules([request], { projectRoot: holder, env })
    expect(first.ok).toBe(true)
    if (!first.ok) return
    const bytes = await readFile(first.created[0]!.path, 'utf8')
    const second = await createRules([request], { projectRoot: holder, env })
    expect(second.ok).toBe(false)
    if (second.ok) return
    expect(second.refusal.code).toBe('exists')
    expect(await readFile(first.created[0]!.path, 'utf8')).toBe(bytes)
  })

  it('lets only one of two concurrent calls create the same file', async () => {
    // Preflight and the exclusive open are two steps, so two calls can both pass
    // the preflight for one path. 'wx' is what decides it: the loser gets EEXIST
    // and reports a refusal, and the file keeps exactly the winner's bytes. With
    // 'w' both calls succeed and the second silently owns a file it did not make.
    const holder = projectRoot('race')
    const mine = { sourceKey: 'agents', scope: 'project', draft: draft('always', { name: 'Race', body: 'First body.' }) } as const
    const theirs = { sourceKey: 'agents', scope: 'project', draft: draft('always', { name: 'Race', body: 'Second body.' }) } as const
    const results = await Promise.all([
      createRules([mine], { projectRoot: holder, env }),
      createRules([theirs], { projectRoot: holder, env }),
    ])
    expect(results.filter((result) => result.ok)).toHaveLength(1)
    const loser = results.filter((result) => !result.ok)[0]
    expect(loser).toBeDefined()
    if (loser === undefined || loser.ok) return
    // The refusal depends on how the two calls interleave: the preflight may see
    // the winner's file, or the open may hit it.
    expect(['exists', 'write-failed']).toContain(loser.refusal.code)
    const target = writeTargets('agents', 'project', holder, env)[0]
    expect(target).toBeDefined()
    if (target === undefined) return
    const written = await readFile(join(target.path, 'Race.md'), 'utf8')
    expect([renderRuleFile(target, mine.draft), renderRuleFile(target, theirs.draft)]).toContain(written)
  })

  it('writes nothing when any request in the batch is refused', async () => {
    const holder = projectRoot('atomic')
    const good = { sourceKey: 'agents', scope: 'project', draft: draft('always', { name: 'Good' }) } as const
    const bad = { sourceKey: 'agents', scope: 'project', draft: draft('always', { fileName: '../escape' }) } as const
    const result = await createRules([good, bad], { projectRoot: holder, env })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('separator')
    await expect(stat(join(holder, '.agents'))).rejects.toThrow()
  })

  it('rolls back the files it made when a later target cannot be created', async () => {
    const holder = projectRoot('rollback')
    // A regular file where the second request's directory must go: preflight
    // accepts the ancestor, the mkdir then fails.
    const blocked = join(holder, '.agents', 'rules')
    await mkdir(join(holder, '.agents'), { recursive: true })
    await writeFile(blocked, 'not a directory', 'utf8')
    const result = await createRules(
      [
        { sourceKey: 'cursor', scope: 'project', draft: draft('always', { name: 'Kept' }) },
        { sourceKey: 'agents', scope: 'project', draft: draft('always', { name: 'Blocked' }) },
      ],
      { projectRoot: holder, env },
    )
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('write-failed')
    // Whose failure it was, and that the first request's file is gone: a refusal
    // names one request, but the disk must show the whole batch was undone.
    expect(result.refusal.sourceKey).toBe('agents')
    await expect(stat(join(holder, '.cursor', 'rules', 'Kept.mdc'))).rejects.toThrow()
    // The directories this call created go too: "the whole batch was undone" is
    // a claim about the disk, not only about files.
    await expect(stat(join(holder, '.cursor'))).rejects.toThrow()
    expect(await readFile(blocked, 'utf8')).toBe('not a directory')
  })

  it('keeps a directory that was already there when it rolls back', async () => {
    const holder = projectRoot('rollback-preexisting')
    // The destination directory exists before the call, so it is not this
    // call's to remove, however empty it looks afterwards.
    await mkdir(join(holder, '.cursor', 'rules'), { recursive: true })
    await writeFile(join(holder, '.agents'), 'not a directory', 'utf8')
    const result = await createRules(
      [
        { sourceKey: 'cursor', scope: 'project', draft: draft('always', { name: 'Kept' }) },
        { sourceKey: 'agents', scope: 'project', draft: draft('always', { name: 'Blocked' }) },
      ],
      { projectRoot: holder, env },
    )
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect((await stat(join(holder, '.cursor', 'rules'))).isDirectory()).toBe(true)
    expect(await readdir(join(holder, '.cursor', 'rules'))).toEqual([])
  })

  it.runIf(process.getuid?.() !== 0)('refuses the batch when the nearest ancestor cannot be written', async () => {
    // A read-only *file* where the target's directory belongs: Windows (its
    // read-only attribute) and Linux (mode 444, non-root) both make access(W_OK)
    // fail, so preflight refuses before anything is opened. Root bypasses the
    // check, which is why this case is skipped for it.
    const holder = projectRoot('not-writable')
    await mkdir(holder, { recursive: true })
    const blocker = join(holder, '.cursor')
    await writeFile(blocker, 'read only', 'utf8')
    await chmod(blocker, 0o444)
    try {
      const result = await createRules(
        [{ sourceKey: 'cursor', scope: 'project', draft: draft('always') }],
        { projectRoot: holder, env },
      )
      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.refusal.code).toBe('not-writable')
      expect(result.refusal.path?.startsWith(join(holder, '.cursor'))).toBe(true)
      expect(await readFile(blocker, 'utf8')).toBe('read only')
    } finally {
      await chmod(blocker, 0o666)
    }
  })

  it('refuses a duplicate destination inside one batch', async () => {
    const holder = projectRoot('duplicate')
    const same = { sourceKey: 'agents', scope: 'project', draft: draft('always') } as const
    const result = await createRules([same, same], { projectRoot: holder, env })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('duplicate')
  })

  it('refuses a batch larger than the cap before writing anything', async () => {
    const holder = projectRoot('flood')
    const requests: RuleCreateRequest[] = []
    for (let index = 0; index <= MAX_CREATE_FILES; index += 1) {
      requests.push({ sourceKey: 'agents', scope: 'project', draft: draft('always', { name: 'Flood ' + index }) })
    }
    const result = await createRules(requests, { projectRoot: holder, env })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('too-many')
    await expect(stat(join(holder, '.agents'))).rejects.toThrow()
  })

  it('accepts exactly the cap and reads every file back', async () => {
    const holder = projectRoot('flood-edge')
    const requests: RuleCreateRequest[] = []
    for (let index = 0; index < MAX_CREATE_FILES; index += 1) {
      requests.push({ sourceKey: 'agents', scope: 'project', draft: draft('always', { name: 'Edge ' + index }) })
    }
    const result = await createRules(requests, { projectRoot: holder, env })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    // One name per request keeps every destination distinct, so this batch is
    // the exact-cap counterweight to the flood case above: an off-by-one at
    // the cap would move one of these two tests.
    expect(result.created).toHaveLength(MAX_CREATE_FILES)
    for (const file of result.created) {
      expect(await readFile(file.path, 'utf8')).toBe(renderRuleFile(writeTargets('agents', 'project', holder, env)[0]!, draft('always', { name: file.fileName.slice(0, -3) })))
    }
  })

  it('refuses an empty batch, an unknown convention and a missing project root', async () => {
    const empty = await createRules([], { projectRoot: root, env })
    expect(empty.ok).toBe(false)
    if (!empty.ok) expect(empty.refusal.code).toBe('empty')

    const unknown = await createRules([{ sourceKey: 'nope', scope: 'project', draft: draft('always') }], {
      projectRoot: projectRoot('unknown'),
      env,
    })
    expect(unknown.ok).toBe(false)
    if (!unknown.ok) expect(unknown.refusal.code).toBe('no-target')

    const noRoot = await createRules([{ sourceKey: 'agents', scope: 'project', draft: draft('always') }], {
      projectRoot: null,
      env,
    })
    expect(noRoot.ok).toBe(false)
    if (!noRoot.ok) expect(noRoot.refusal.code).toBe('no-project-root')

    const userless = await createRules([{ sourceKey: 'junie', scope: 'user', draft: draft('always') }], {
      projectRoot: null,
      env,
    })
    expect(userless.ok).toBe(false)
    if (!userless.ok) expect(userless.refusal.code).toBe('no-target')
  })

  it('passes every hostile file name through as the same coded refusal', async () => {
    const holder = projectRoot('hostile-names')
    const cases: [string, string][] = [
      ['has/separator', 'separator'],
      ['has\\separator', 'separator'],
      ['..', 'parent-directory'],
      ['.hidden', 'hidden-name'],
      ['CON', 'reserved-name'],
      ['name.txt', 'extension'],
      ['x'.repeat(300), 'too-long'],
      ['', 'empty'],
    ]
    for (const [fileName, code] of cases) {
      const result = await createRules(
        [{ sourceKey: 'agents', scope: 'project', draft: draft('always', { fileName }) }],
        { projectRoot: holder, env },
      )
      expect(result.ok, fileName).toBe(false)
      if (!result.ok) expect(result.refusal.code, fileName).toBe(code)
    }
    await expect(stat(join(holder, '.agents'))).rejects.toThrow()
  })

  it.runIf(process.platform !== 'win32')('refuses a symbolic link standing where the file would go', async () => {
    const holder = projectRoot('symlink')
    const target = writeTargets('agents', 'project', holder, env)[0]!
    await mkdir(target.path, { recursive: true })
    const outside = join(root, 'outside.md')
    await writeFile(outside, 'outside', 'utf8')
    await symlink(outside, join(target.path, NAME + '.md'))
    const result = await createRules([{ sourceKey: 'agents', scope: 'project', draft: draft('always') }], {
      projectRoot: holder,
      env,
    })
    expect(result.ok).toBe(false)
    expect(await readFile(outside, 'utf8')).toBe('outside')
  })
})

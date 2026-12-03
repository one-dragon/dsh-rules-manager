/**
 * The one place this plugin creates a rule file.
 *
 * The read-only promise is restated, not abandoned, when the wizard's second
 * half is in play (docs/adr/0002-rule-creation.md): nothing here ever opens an
 * existing file. Every destination is opened with the exclusive flag, so a file
 * that exists — by one byte or a thousand — is refused rather than touched. A
 * failed batch removes the files and the directories this call created, and
 * nothing else. If even that rollback fails the call rejects instead of
 * reporting a tidy refusal: a rejection must never be read as "nothing was
 * written".
 *
 * Destinations are recomputed from the source key and scope through
 * `writeTargets` (src/rule-spec.ts:220); the caller's path is never trusted as
 * a destination, and the file name is validated by the same function the preview
 * uses. The scan module keeps its own no-write rule.
 */
import { constants } from 'node:fs'
import { access, mkdir, open, rmdir, stat, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileNameFor, renderRuleFile, writeTargets } from './rule-spec.ts'
import type { RuleDraft, RuleWriteTarget } from './panel.ts'
import type { RuleScope } from './types.ts'

/** The most files one confirmation may create, well past the 22 conventions. */
export const MAX_CREATE_FILES = 32

/** One rule the user asked for: which convention, which tier, what content. */
export interface RuleCreateRequest {
  readonly sourceKey: string
  readonly scope: RuleScope
  readonly draft: RuleDraft
}

export interface RuleCreateOptions {
  /** The project root `findProjectRoot` returned, or null when there is none. */
  readonly projectRoot: string | null
  readonly env?: NodeJS.ProcessEnv
}

/** A file this call created; the panel reports these back to the user. */
export interface RuleCreatedFile {
  readonly sourceKey: string
  readonly scope: RuleScope
  readonly path: string
  readonly fileName: string
  readonly bytes: number
}

/** Nothing was written: one request could not be honoured. */
export interface RuleCreateRefusal {
  readonly sourceKey: string
  readonly scope: RuleScope
  readonly path: string | null
  readonly code: string
  readonly message: string
}

export type RuleCreateResult =
  | { readonly ok: true; readonly created: readonly RuleCreatedFile[] }
  | { readonly ok: false; readonly refusal: RuleCreateRefusal }

/** A destination, its bytes and the request they came from. */
interface Planned {
  readonly request: RuleCreateRequest
  readonly target: RuleWriteTarget
  readonly path: string
  readonly fileName: string
  readonly content: string
}

/** Refuse the whole batch, naming the request that could not be honoured. */
function refuse(request: RuleCreateRequest, code: string, message: string, path: string | null = null): RuleCreateResult {
  return { ok: false, refusal: { sourceKey: request.sourceKey, scope: request.scope, path, code, message } }
}

/**
 * Turn requests into destinations, or refuse the first one that cannot be met.
 *
 * Rendering happens here rather than during the write so a bad glob or a missing
 * required row refuses the batch before any directory is created.
 */
function plan(requests: readonly RuleCreateRequest[], options: RuleCreateOptions): RuleCreateResult | readonly Planned[] {
  if (requests.length === 0) {
    return { ok: false, refusal: { sourceKey: '', scope: 'user', path: null, code: 'empty', message: '没有要新建的规则' } }
  }
  const env = options.env ?? process.env
  const planned: Planned[] = []
  const seen = new Set<string>()
  for (const request of requests) {
    const targets = writeTargets(request.sourceKey, request.scope, options.projectRoot, env)
    if (targets.length === 0) {
      return request.scope === 'project' && options.projectRoot === null
        ? refuse(request, 'no-project-root', '没有找到项目根，不能新建在项目里')
        : refuse(request, 'no-target', '这个约定在' + (request.scope === 'user' ? '用户级' : '项目级') + '没有可新建的目录')
    }
    for (const target of targets) {
      const named = fileNameFor(target, request.draft)
      if (!named.ok) return refuse(request, named.code, named.message)
      const path = join(target.path, named.fileName)
      // No containment check here: the directory comes from writeTargets and the
      // name from fileNameFor, which rejects separators and '..' (src/rule-spec.ts),
      // so the destination is inside the target by construction. A guard that no
      // input can reach is a second source of truth, not a safety net.
      if (seen.has(path)) return refuse(request, 'duplicate', '同一次新建里有两个请求要写同一个文件', path)
      seen.add(path)
      if (planned.length >= MAX_CREATE_FILES) {
        return refuse(request, 'too-many', '一次最多新建 ' + MAX_CREATE_FILES + ' 个文件', path)
      }
      let content: string
      try {
        content = renderRuleFile(target, request.draft)
      } catch (error) {
        return refuse(request, 'render', error instanceof Error ? error.message : String(error), path)
      }
      planned.push({ request, target, path, fileName: named.fileName, content })
    }
  }
  return planned
}

/** Whether a path already exists, whatever kind of entry it is. */
async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

/**
 * The nearest ancestor that exists, which is the one a write would have to use.
 *
 * `mkdir -p` creates every missing directory under it, so the permission that
 * matters is this ancestor's.
 */
async function existingAncestor(path: string): Promise<string> {
  let current = path
  for (;;) {
    if (await exists(current)) return current
    const parent = dirname(current)
    if (parent === current) return current
    current = parent
  }
}

/**
 * Make the destination directory, and report the directories this call created.
 *
 * `mkdir -p` does not say what it made, so the missing chain is walked first:
 * those directories — deepest first, the order `rmdir` needs — are the only
 * ones a rollback may remove.
 */
async function makeDirectory(directory: string): Promise<string[]> {
  const made: string[] = []
  let current = directory
  while (!(await exists(current))) {
    made.push(current)
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  if (made.length > 0) await mkdir(directory, { recursive: true })
  return made
}

/**
 * Create every planned file, or none of them.
 *
 * Preflight first: an occupied destination or an unwritable ancestor refuses the
 * batch before the first byte. The write phase then uses `wx` (O_EXCL), so even
 * a file that appeared between the two phases is a refusal, not an overwrite. If
 * anything fails mid-batch, the files this call created are removed; files that
 * were already there are never candidates for removal because their creation
 * never succeeded.
 */
export async function createRules(
  requests: readonly RuleCreateRequest[],
  options: RuleCreateOptions,
): Promise<RuleCreateResult> {
  const planned = plan(requests, options)
  if (!Array.isArray(planned)) return planned as RuleCreateResult
  for (const item of planned) {
    if (await exists(item.path)) {
      return refuse(item.request, 'exists', '这个文件已经存在，插件不会覆盖它', item.path)
    }
    const ancestor = await existingAncestor(dirname(item.path))
    try {
      await access(ancestor, constants.W_OK)
    } catch {
      return refuse(item.request, 'not-writable', '目标目录不可写：' + ancestor, item.path)
    }
  }
  const created: RuleCreatedFile[] = []
  const made: string[] = []
  const madeDirectories: string[] = []
  try {
    for (const item of planned) {
      madeDirectories.push(...(await makeDirectory(dirname(item.path))))
      const handle = await open(item.path, 'wx')
      try {
        await handle.writeFile(item.content, 'utf8')
      } finally {
        await handle.close()
      }
      made.push(item.path)
      created.push({
        sourceKey: item.request.sourceKey,
        scope: item.request.scope,
        path: item.path,
        fileName: item.fileName,
        bytes: Buffer.byteLength(item.content, 'utf8'),
      })
    }
  } catch (error) {
    // Roll back only what this call made: a file that already existed was
    // refused in preflight, so it cannot be in `made`.
    // Reverse order, and no per-file catch: if an unlink fails this call rejects
    // rather than returning a refusal, so a half-rolled-back batch is never
    // reported as "nothing was written".
    await Promise.all(made.reverse().map((path) => unlink(path)))
    // Then the directories this call created, deepest first. A directory another
    // process has since put a file in stays: `rmdir` refuses a non-empty one and
    // that refusal is the correct outcome, not an error to report.
    for (const directory of madeDirectories) {
      try {
        await rmdir(directory)
      } catch {
        // Not ours to remove any more; the batch is still reported as nothing.
      }
    }
    const message = error instanceof Error ? error.message : String(error)
    return refuse(created.length < planned.length ? planned[created.length]!.request : planned[0]!.request, 'write-failed', message)
  }
  return { ok: true, created }
}

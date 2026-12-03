/**
 * 真实组合 e2e：让 0.2.0 的单条规则状态覆盖层在真实 DSH 无头会话里被执行一遍。
 *
 * 覆盖层的判定在 src/rule-state.ts，接线在 src/index.ts 的 buildEntry（约 548 行）
 * 与 agent/pre-step（约 1005 行）。单元测试证明得了函数的返回值，证明不了宿主真的
 * 按 state.json 的档位改写送进模型的 <rules>。这里补的就是那一段：本地 OpenAI 兼容
 * stub 只负责把请求体原样记下来，驱动会话的是真的 DSH 无头进程。
 *
 * 断言只看两处证据：stub 收到的请求原文（解码后的 message 文本）与 DSH 的 NDJSON
 * 事件流（@deepseek-ai/dsh-headless/src/json-stream.ts：开头一个 type=session 事件，
 * 结尾一个 type=final 事件），不看模型自述。
 *
 * launcher 全部从环境变量推导，零凭证、不写死任何机器路径；两个来源都拿不到可用
 * launcher 时打印 SKIPPED 并以 0 退出。helper 按 tests/e2e/smoke.mts 的模式复制，
 * 不为复用抽公共模块。
 *
 * 运行：node --experimental-strip-types tests/e2e/override-state.mts
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
// 唯一一处从生产代码 import：F 场景要断言「换一种拼法的键规范化后仍是同一个键」，
// 这条前提只能由 overrideKey 自己（src/state.ts:270）给出，不该在测试里重写一份。
import { overrideKey } from '../../src/state.ts'

const NL = String.fromCharCode(10)
const BS = String.fromCharCode(92)

let fails = 0
let checks = 0
const out = (line: string): void => { process.stdout.write(line + NL) }
const section = (title: string): void => { out(''); out('════ ' + title + ' ════') }
const note = (msg: string): void => { out('  --   ' + msg) }
const check = (label: string, cond: boolean, detail = ''): void => {
  checks++
  if (cond) out('  OK   ' + label)
  else { out('  BAD  ' + label + (detail ? '  → ' + detail : '')); fails++ }
}
const countOf = (hay: string, needle: string): number => hay.split(needle).length - 1
const tailLines = (text: string, n: number): string => text.split(NL).filter((l) => l.trim().length > 0).slice(-n).join(NL)

const REPO_ROOT = path.resolve(fileURLToPath(new URL('../../', import.meta.url)))
const FIXTURE_DIR = path.join(REPO_ROOT, 'tests', 'e2e', 'fixture')
const MODEL = 'probe-model'
const KEY_ENV = 'PROBE_KEY'
const KEY_VALUE = 'probe-key-local'
/** 与 smoke.mts 分开的 profile 名，避免两条链互相踩 $DSH_HOME/profiles。 */
const PROFILE = 'e2e-override'
/** 与 smoke.mts 的 18391 分开，避免并行跑时抢端口。 */
const STUB_BASE_PORT = 18411
const RULES_OPEN = '<rules>'
const RULES_CLOSE = '</rules>'

// 夹具标记与来源键，全部来自 tests/e2e/fixture/.codebuddy/rules/*.mdc 与 src/scan.ts:49。
const RESIDENT_FILE = 'resident.mdc'
const RESIDENT_DESC = '常驻夹具规则'
const RESIDENT_BODY = 'RESIDENT_MARKER_ALPHA'
const ONDEMAND_FILE = 'ondemand.mdc'
const ONDEMAND_DESC = 'ONDEMAND_DESCRIPTION_MARKER'
const ONDEMAND_BODY = 'ONDEMAND_BODY_MARKER_BETA'
/** codebuddy 的项目层来源；scopedKey 的形状见 src/state.ts:232。 */
const SOURCE_KEY = 'codebuddy'
const SCOPED_KEY = 'project:codebuddy'
/** 与绝对前缀无关的目录行形状：分隔符由插件自己的 path.join 产生。 */
const RES_PATH_TAIL = /\.codebuddy[\\/]rules[\\/]resident\.mdc/
const ON_PATH_TAIL = /\.codebuddy[\\/]rules[\\/]ondemand\.mdc/

// ---------------------------------------------------------------- launcher

interface Launcher { kind: 'exe' | 'command'; label: string; command: string; prefix: string[] }

/** DSH_CLI 若带路径分隔符，则必须真实存在；裸命令名交给 shell 解析。 */
function cliEnvUsable(raw: string): boolean {
  const first = raw.split(' ').filter(Boolean)[0] ?? ''
  if (first.length === 0) return false
  if (first.indexOf('/') >= 0 || first.indexOf(BS) >= 0) return fs.existsSync(first)
  return true
}

/**
 * 两个来源：显式 DSH_CLI；或 DSH 进程导出的 DSH_NODE_EXECUTABLE + DSH_INSTALL_DIR。
 * 后者拼出 Electron 内的 host cli：DSH_INSTALL_DIR/../dsh-desktop-host/lib/cli.js，
 * 以 ELECTRON_RUN_AS_NODE=1 让 Electron 二进制按 node 运行该脚本。
 */
function resolveLauncher(): Launcher | null {
  const cli = (process.env['DSH_CLI'] ?? '').trim()
  if (cli.length > 0 && cliEnvUsable(cli)) return { kind: 'command', label: 'DSH_CLI', command: cli, prefix: [] }
  const exe = (process.env['DSH_NODE_EXECUTABLE'] ?? '').trim()
  const installDir = (process.env['DSH_INSTALL_DIR'] ?? '').trim()
  if (exe.length > 0 && installDir.length > 0 && fs.existsSync(exe)) {
    const hostCli = path.join(installDir, '..', 'dsh-desktop-host', 'lib', 'cli.js')
    return { kind: 'exe', label: 'DSH_NODE_EXECUTABLE + DSH_INSTALL_DIR', command: exe, prefix: ['--expose-internals', hostCli] }
  }
  return null
}

interface RunOptions { cwd?: string; env: Record<string, string>; timeoutMs: number }

interface RunResult { status: number | null; signal: NodeJS.Signals | null; timedOut: boolean; stdout: string; stderr: string; spawnError: string }

/**
 * 必须异步 spawn：stub 与 DSH 子进程共享同一个事件循环，同步等待会把 stub 饿死
 * （tests/e2e/smoke.mts:76-80 记下的实测症状）。超时自己计时后 SIGKILL，才能区分
 * "跑完了"与"被杀了"。
 */
function runLauncher(l: Launcher, args: string[], opts: RunOptions): Promise<RunResult> {
  const env = { ...process.env, ...opts.env }
  const common = { cwd: opts.cwd, env, windowsHide: true }
  return new Promise<RunResult>((resolve) => {
    const first = l.command.split(' ').filter(Boolean)[0] ?? ''
    const line = [l.command].concat(args.map((a) => '"' + a + '"')).join(' ')
    const child = l.kind === 'exe'
      ? spawn(l.command, l.prefix.concat(args), common)
      : (first.endsWith('.sh') || first.endsWith('.bash') ? spawn('bash', ['-c', line], common) : spawn(line, { ...common, shell: true }))
    let stdout = ''
    let stderr = ''
    let spawnError = ''
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, opts.timeoutMs)
    child.stdout?.on('data', (c: Buffer) => { stdout += c.toString('utf8') })
    child.stderr?.on('data', (c: Buffer) => { stderr += c.toString('utf8') })
    child.on('error', (err: Error) => { spawnError = err.message })
    child.on('close', (status, signal) => {
      clearTimeout(timer)
      resolve({ status, signal, timedOut, stdout, stderr, spawnError })
    })
  })
}

// ------------------------------------------------------------------- stub

interface StubEntry { run: string; index: number; bytes: number; body: string }

interface Stub {
  port: number
  beginRun: (run: string) => void
  endRun: () => void
  requests: (run: string) => StubEntry[]
  close: () => Promise<void>
}

const sseChunk = (delta: Record<string, unknown>, finish: string | null): Record<string, unknown> => ({
  id: 'chatcmpl-override',
  object: 'chat.completion.chunk',
  created: 1,
  model: MODEL,
  choices: [{ index: 0, delta, finish_reason: finish }],
})

function listenOn(server: Server, startPort: number): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    let attempt = 0
    const attemptListen = (): void => {
      const port = startPort + attempt
      const onError = (err: NodeJS.ErrnoException): void => {
        server.removeListener('listening', onListening)
        if (err.code === 'EADDRINUSE' && attempt < 10) { attempt++; attemptListen(); return }
        reject(err)
      }
      const onListening = (): void => { server.removeListener('error', onError); resolve(port) }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(port, '127.0.0.1')
    }
    attemptListen()
  })
}

/**
 * OpenAI 兼容 stub：原样记录每个请求体，并直接给一句结束语。
 *
 * 不发工具调用是刻意的。这条链要考的是注入块随 state.json 换档，而不是文件附着：
 * 会话不触碰任何文件，attach.ts 的附着集合就是空的，"块长什么样"只剩覆盖档位一个
 * 变量（src/render.ts:81 的 partition 只按 type 与 attached 分流）。
 */
async function startStub(startPort: number): Promise<Stub> {
  const log: StubEntry[] = []
  let run = 'idle'
  let index = 0
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => { chunks.push(c) })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      const url = req.url ?? ''
      if (req.method === 'GET' && url.startsWith('/v1/models')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ object: 'list', data: [{ id: MODEL, object: 'model' }] }))
        return
      }
      if (req.method === 'POST' && url.indexOf('chat/completions') >= 0) {
        index++
        log.push({ run, index, bytes: Buffer.byteLength(raw, 'utf8'), body: raw })
        let parsed: Record<string, unknown> | null = null
        try { parsed = JSON.parse(raw) as Record<string, unknown> } catch { parsed = null }
        const stream = parsed?.['stream'] !== false
        if (stream) {
          res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
          const parts: Record<string, unknown>[] = [sseChunk({ role: 'assistant', content: 'OVERRIDE_PROBE_DONE' }, null), sseChunk({}, 'stop')]
          for (const part of parts) res.write('data: ' + JSON.stringify(part) + NL + NL)
          res.write('data: [DONE]' + NL + NL)
          res.end()
          return
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ id: 'chatcmpl-override', object: 'chat.completion', created: 1, model: MODEL, choices: [{ index: 0, message: { role: 'assistant', content: 'OVERRIDE_PROBE_DONE' }, finish_reason: 'stop' }] }))
        return
      }
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end('{"error":"not found"}')
    })
  })
  const port = await listenOn(server, startPort)
  return {
    port,
    beginRun: (name: string) => { run = name },
    endRun: () => { run = 'idle' },
    requests: (name: string) => log.filter((e) => e.run === name),
    close: () => new Promise<void>((resolve) => { server.close(() => resolve()) }),
  }
}

// -------------------------------------------------------------- 运行目录

/** 夹具目录的副本 + 一个 .git，让 findProjectRoot 把 run 目录认成项目根。 */
function makeRunDir(base: string, name: string): string {
  const dir = path.join(base, 'runs', name)
  fs.cpSync(FIXTURE_DIR, dir, { recursive: true })
  fs.mkdirSync(path.join(dir, '.git'), { recursive: true })
  // realpath 一次，保证写进 state.json 的键与子进程 cwd 派生的路径是同一个字符串。
  return fs.realpathSync(dir)
}

function stateDirFor(base: string, name: string): string {
  const dir = path.join(base, 'state', name)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/** 一份 v2 state.json，字段与 src/state.ts:71 的 defaultState 同形。 */
function writeStateFile(dir: string, overrides: Record<string, Record<string, string>>): void {
  const state = { version: 2, sources: {}, overrides, entryLocation: 'both', budgets: {} }
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(state, null, 2) + NL, 'utf8')
}

/** 一份旧版形状：没有 overrides，只有 v1 的 disabled 列表（src/state.ts:149-165 的迁移路径）。 */
function writeLegacyStateFile(dir: string, disabled: Record<string, string[]>): void {
  const state = { version: 1, sources: {}, disabled, entryLocation: 'both', budgets: {} }
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(state, null, 2) + NL, 'utf8')
}

/**
 * 覆盖层以规则文件的绝对路径作键（src/state.ts:29-46），所以键必须逐字节等于插件
 * walk 出来的那个字符串。
 *
 * 不能自己拼：测试进程拿到的临时目录可能还是 Windows 8.3 短名（路径里的用户名被压成
 * NAME~1 的形状），而 DSH 会把会话工作目录 realpath 成长名，两边前缀不同，
 * 覆盖就静默不命中。A 场景从目录行里读回插件自己的拼法，这里拿它当后续场景的前缀。
 */
let canonicalRunsRoot: string | null = null

function ruleKeyFor(base: string, name: string, file: string): string {
  const tail = path.join(name, '.codebuddy', 'rules', file)
  return canonicalRunsRoot === null ? path.join(base, 'runs', tail) : canonicalRunsRoot + tail
}

/**
 * 同一个文件的另一种拼法：正斜杠、双写分隔符、夹一段 `./`，Windows 上再把盘符压小写。
 *
 * 这些写法 `path.normalize` 都能折回原样，字符串却与插件 walk 出来的不同——正是旧实现
 * 按原样字符串查表会静默 miss 的那一类；overrideKey（src/state.ts:270）的注释写明了它
 * 折什么、不折什么：分隔符在所有平台都折，大小写只在 Windows 折。
 */
function aliasSpellingOf(p: string): string {
  const marker = '/.codebuddy/'
  const slashed = p.split(BS).join('/')
  const at = slashed.lastIndexOf(marker)
  const seeded = at < 0 ? slashed : slashed.slice(0, at) + '//./.codebuddy/' + slashed.slice(at + marker.length)
  return process.platform === 'win32' ? seeded.replace(/^[A-Za-z]:/, (d) => d.toLowerCase()) : seeded
}

function overlayYaml(port: number): string {
  return [
    '- id: llm-pi-ai',
    '  config:',
    '    providers:',
    '      localprobe:',
    '        apiKeyEnv: ' + KEY_ENV,
    '        api: openai-completions',
    '        baseURL: http://127.0.0.1:' + port + '/v1',
    '        models:',
    '          - id: ' + MODEL,
    '- id: agent-default-model',
    '  config:',
    '    provider: localprobe',
    '    model: ' + MODEL,
  ].join(NL) + NL
}

interface SessionResult { status: number | null; signal: string | null; timedOut: boolean; stdout: string; stderr: string; ms: number }

interface SessionSpec {
  run: string
  dir: string
  stateDir: string
  overlay: string
  baseEnv: Record<string, string>
  task: string
  sessionId?: string
  timeoutMs: number
}

/** 一次真实会话 = 一个 DSH 无头进程；state 目录由 DSH_RULES_MANAGER_HOME 指过去。 */
async function runSession(l: Launcher, stub: Stub, spec: SessionSpec): Promise<SessionResult> {
  stub.beginRun(spec.run)
  const args = ['--profile', PROFILE, '--patch', spec.overlay, '--json']
  if (spec.sessionId !== undefined) args.push('--session-id', spec.sessionId)
  args.push(spec.task)
  const started = Date.now()
  const r = await runLauncher(l, args, {
    cwd: spec.dir,
    env: { ...spec.baseEnv, DSH_RULES_MANAGER_HOME: spec.stateDir, ELECTRON_RUN_AS_NODE: '1', [KEY_ENV]: KEY_VALUE },
    timeoutMs: spec.timeoutMs,
  })
  const ms = Date.now() - started
  stub.endRun()
  const err = r.spawnError.length > 0 ? r.spawnError + NL + r.stderr : r.stderr
  return { status: r.status, signal: r.signal, timedOut: r.timedOut, stdout: r.stdout, stderr: err, ms }
}

// ---------------------------------------------------------------- 解码

/**
 * 请求体里 message 文本的拼接。
 *
 * 注入块在 JSON 里是转义过的（Windows 路径的反斜杠会变成两个），所以路径断言必须看
 * 解码后的文本，不能拿原始 body 直接 indexOf。
 */
function decodedTextOf(body: string): string {
  try {
    const parsed = JSON.parse(body) as { messages?: { content?: unknown }[] }
    if (Array.isArray(parsed.messages)) {
      return parsed.messages.map((m) => {
        const c = m.content
        if (typeof c === 'string') return c
        if (Array.isArray(c)) return c.map((part) => (typeof (part as { text?: unknown }).text === 'string' ? (part as { text: string }).text : '')).join('')
        return ''
      }).join(NL)
    }
  } catch {
    // 不是 JSON 时退回原文，至少让畸形请求也有可断言的文本。
  }
  return body
}

/** 第一个 <rules> 块。 */
function rulesBlockOf(body: string): string {
  const text = decodedTextOf(body)
  const i = text.indexOf(RULES_OPEN)
  const j = text.indexOf(RULES_CLOSE)
  if (i < 0 || j < i) return ''
  return text.slice(i, j + RULES_CLOSE.length)
}

/**
 * 最靠后的那个 <rules> 块。
 *
 * 第二进程接管同一会话时，历史消息里还留着第一轮的块；取第一个会读到旧档位，而这
 * 一轮新注入的块在消息列表末尾。
 */
function lastRulesBlockOf(body: string): string {
  const text = decodedTextOf(body)
  const j = text.lastIndexOf(RULES_CLOSE)
  if (j < 0) return ''
  const i = text.lastIndexOf(RULES_OPEN, j)
  if (i < 0) return ''
  return text.slice(i, j + RULES_CLOSE.length)
}

function firstWithRules(entries: StubEntry[]): StubEntry | null {
  for (const e of entries) if (rulesBlockOf(e.body).length > 0) return e
  return null
}

function lastEntryOf(entries: StubEntry[]): StubEntry | null {
  const e = entries[entries.length - 1]
  return e === undefined ? null : e
}

/**
 * 从目录行里读回插件实际使用的绝对路径。
 *
 * 目录行的形状是 '- <path>: <description>'（src/rule-layout.ts:46），所以从描述往
 * 回切到 '- ' 就能拿到插件自己的那个字符串——比自己拼路径可靠，不受大小写、短名或
 * realpath 差异影响。
 */
function catalogPathOf(block: string, description: string): string {
  const at = block.indexOf(description)
  if (at < 0) return ''
  const colon = block.lastIndexOf(': ', at)
  if (colon < 0) return ''
  const lineStart = block.lastIndexOf('- ', colon)
  if (lineStart < 0) return ''
  return block.slice(lineStart + 2, colon)
}

interface RunEvents { sessionId: string | null; finalText: string | null; types: string[] }

/** DSH --json 的事件流：开头 type=session，结尾 type=final。 */
function eventsOf(stdout: string): RunEvents {
  const types: string[] = []
  let sessionId: string | null = null
  let finalText: string | null = null
  for (const line of stdout.split(NL)) {
    const trimmed = line.trim()
    if (trimmed.length === 0 || trimmed.charAt(0) !== '{') continue
    let parsed: Record<string, unknown> | null = null
    try { parsed = JSON.parse(trimmed) as Record<string, unknown> } catch { continue }
    const type = typeof parsed['type'] === 'string' ? (parsed['type'] as string) : ''
    if (type.length === 0) continue
    types.push(type)
    if (type === 'session' && typeof parsed['sessionId'] === 'string') sessionId = parsed['sessionId'] as string
    if (type === 'final' && typeof parsed['text'] === 'string') finalText = parsed['text'] as string
  }
  return { sessionId, finalText, types }
}

function reportRequests(label: string, entries: StubEntry[]): void {
  note(label + ': ' + entries.length + ' 个请求')
  for (const e of entries) {
    const block = rulesBlockOf(e.body)
    note('  request[' + e.index + '] ' + e.bytes + ' bytes' + (block.length > 0 ? '  [rules ' + block.length + ' chars]' : '  [no rules]'))
  }
}

function failureDetail(r: SessionResult): string {
  const bits: string[] = []
  bits.push('status=' + String(r.status))
  if (r.signal !== null) bits.push('signal=' + r.signal)
  if (r.timedOut) bits.push('timedOut')
  if (r.stderr.trim().length > 0) bits.push('stderr=' + tailLines(r.stderr, 3))
  return bits.join(' | ')
}

/** 目录树的字节摘要，用来验证"插件绝不写规则文件"这条只读承诺。 */
function treeDigest(root: string): string {
  const h = createHash('sha256')
  const rels = (fs.readdirSync(root, { recursive: true }) as string[]).map((r) => String(r)).sort()
  for (const rel of rels) {
    const abs = path.join(root, rel)
    if (!fs.statSync(abs).isFile()) continue
    h.update(rel)
    h.update(fs.readFileSync(abs))
  }
  return h.digest('hex')
}

// ------------------------------------------------------------------- main

async function main(): Promise<void> {
  section('launcher')
  const launcher = resolveLauncher()
  if (launcher === null) {
    out('SKIPPED: 未找到可用 launcher（DSH_CLI 与 DSH_NODE_EXECUTABLE+DSH_INSTALL_DIR 都不可用）')
    return
  }
  note('source: ' + launcher.label)
  note('command: ' + launcher.command + (launcher.prefix.length > 0 ? ' [electron-as-node]' : ''))

  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-rules-override-e2e-'))
  const home = path.join(base, 'dshhome')
  const tempHome = path.join(base, 'home')
  fs.mkdirSync(home, { recursive: true })
  fs.mkdirSync(tempHome, { recursive: true })
  const installEnv: Record<string, string> = { DSH_HOME: home, ELECTRON_RUN_AS_NODE: '1' }
  const sessionEnv: Record<string, string> = { DSH_HOME: home, HOME: tempHome, USERPROFILE: tempHome }
  let stub: Stub | null = null
  try {
    section('profile / plugin 装配（一次性 DSH_HOME）')
    note('temp DSH_HOME: ' + home)
    const created = await runLauncher(launcher, ['--profile', PROFILE, '--from-default-profile', 'headless', '--dump-config'], { env: installEnv, timeoutMs: 300000 })
    check('profile 首次使用创建成功（rc=0）', created.status === 0, 'status=' + String(created.status) + ' stderr=' + tailLines(created.stderr ?? '', 3))
    const added = await runLauncher(launcher, ['plugin', '--profile', PROFILE, 'add', REPO_ROOT], { env: installEnv, timeoutMs: 420000 })
    check('plugin add 本仓库成功（rc=0）', added.status === 0, 'status=' + String(added.status) + ' stderr=' + tailLines(added.stderr ?? '', 3))
    const dumped = await runLauncher(launcher, ['--profile', PROFILE, '--dump-config'], { env: installEnv, timeoutMs: 300000 })
    const dumpText = (dumped.stdout ?? '') + (dumped.stderr ?? '')
    check('dump-config 里出现 dsh-rules-manager 两次', countOf(dumpText, 'dsh-rules-manager') >= 2, 'count=' + String(countOf(dumpText, 'dsh-rules-manager')))

    section('无头应用的开关（决定 E 场景走哪条 lane）')
    const help = await runLauncher(launcher, ['--profile', PROFILE, '--help'], { env: installEnv, timeoutMs: 180000 })
    const helpText = (help.stdout ?? '') + (help.stderr ?? '')
    for (const line of helpText.split(NL)) {
      if (/--session-id|--json|--resume|one task/i.test(line)) note('help: ' + line.trim().slice(0, 170))
    }
    check('无头应用帮助可读（rc=0）', help.status === 0, 'status=' + String(help.status) + ' stderr=' + tailLines(help.stderr ?? '', 3))
    check('帮助列出 --session-id：第二个进程可以接管同一会话', helpText.indexOf('--session-id') >= 0)
    // 无头应用的语义是"回答一个任务然后退出"（@deepseek-ai/dsh-headless/src/index.ts 文件头
    // 与 startup.ts 的用法示例），没有 stdin NDJSON 之类的同进程多轮循环；--resume 是 tui 应用
    // 的开关。这条断言若翻车，说明上游补上了同进程多轮能力，E 的 lane 选择必须重评。
    check('无头应用没有同进程多轮开关（帮助里没有 --resume）→ E 走"第二进程接管同一会话"', helpText.indexOf('--resume') < 0)

    stub = await startStub(STUB_BASE_PORT)
    out('  stub port: ' + stub.port)
    const overlay = path.join(base, 'overlay.yml')
    fs.writeFileSync(overlay, overlayYaml(stub.port))

    // ---------------------------------------------------------------- A 基线
    section('A 基线：不写 state.json，按需规则按文件声明出现在注入块')
    const dirA = makeRunDir(base, 'baseline')
    const stateA = stateDirFor(base, 'baseline')
    const digestBefore = treeDigest(path.join(dirA, '.codebuddy'))
    const runA = await runSession(launcher, stub, { run: 'baseline', dir: dirA, stateDir: stateA, overlay, baseEnv: sessionEnv, task: 'say OVERRIDE_A', timeoutMs: 180000 })
    const reqsA = stub.requests('baseline')
    reportRequests('baseline', reqsA)
    note('baseline: ' + runA.ms + ' ms, status=' + String(runA.status))
    const evA = eventsOf(runA.stdout)
    const entryA = firstWithRules(reqsA)
    const textA = entryA === null ? '' : decodedTextOf(entryA.body)
    const blockA = textA.length === 0 ? '' : rulesBlockOf(entryA!.body)
    check('A 会话真的跑起来了：NDJSON 带 type=session 与 type=final', evA.sessionId !== null && evA.types.indexOf('final') >= 0, 'types=' + evA.types.slice(0, 6).join(','))
    check('A 会话正常收尾（rc=0）', runA.status === 0, failureDetail(runA))
    check('A 注入块出现，且整份请求里只注入了一次', blockA.length > 0 && countOf(textA, RULES_OPEN) === 1 && countOf(textA, RULES_CLOSE) === 1, 'len=' + String(blockA.length))
    check('A 按需规则以目录行出现：描述在注入块里', blockA.indexOf(ONDEMAND_DESC) >= 0)
    check('A 目录行带该规则的路径', ON_PATH_TAIL.test(blockA))
    check('A 按需规则正文没有进入注入块', blockA.indexOf(ONDEMAND_BODY) < 0)
    check('A 常驻规则正文进入注入块（对照）', blockA.indexOf(RESIDENT_BODY) >= 0)
    const ondemandA = catalogPathOf(blockA, ONDEMAND_DESC)
    const aTail = path.join('baseline', '.codebuddy', 'rules', ONDEMAND_FILE)
    check('A 目录行读回的路径形状可用作 state.json 键，且在磁盘上真实存在（真夹具，不是 mock）', ondemandA.endsWith(aTail) && fs.existsSync(ondemandA), 'plugin=' + ondemandA)
    if (ondemandA.endsWith(aTail)) canonicalRunsRoot = ondemandA.slice(0, ondemandA.length - aTail.length)
    check('A 后续场景的 state.json 键取自插件自己的路径拼法', canonicalRunsRoot !== null, 'canonicalRunsRoot=' + String(canonicalRunsRoot))
    note('A 路径拼法对照（测试进程的 run 目录）: ' + dirA)
    note('A 路径拼法对照（插件 walk 出来的）: ' + ondemandA)
    check('A 无头会话不替用户发明 state.json', !fs.existsSync(path.join(stateA, 'state.json')))
    check('A 只读承诺：会话结束后夹具规则目录字节不变', treeDigest(path.join(dirA, '.codebuddy')) === digestBefore)

    // ------------------------------------------------- B 覆盖成 requested
    section('B 覆盖成 requested：文件声明为常驻的规则改走目录行')
    const dirB = makeRunDir(base, 'override-requested')
    const stateB = stateDirFor(base, 'override-requested')
    writeStateFile(stateB, { [SCOPED_KEY]: { [ruleKeyFor(base, 'override-requested', RESIDENT_FILE)]: 'requested' } })
    const runB = await runSession(launcher, stub, { run: 'override-requested', dir: dirB, stateDir: stateB, overlay, baseEnv: sessionEnv, task: 'say OVERRIDE_B', timeoutMs: 180000 })
    const reqsB = stub.requests('override-requested')
    reportRequests('override-requested', reqsB)
    const entryB = firstWithRules(reqsB)
    const blockB = entryB === null ? '' : rulesBlockOf(entryB.body)
    check('B 会话正常收尾（rc=0）', runB.status === 0, failureDetail(runB))
    check('B 覆盖成 requested：文件声明为常驻的规则正文不再常驻', blockB.indexOf(RESIDENT_BODY) < 0)
    check('B 覆盖成 requested：该规则改以目录行出现（带路径）', RES_PATH_TAIL.test(blockB))
    check('B 覆盖成 requested：目录行落在 workspace 的 requestable 段', blockB.indexOf('<agent_requestable_workspace_rules') >= 0)
    check('B 覆盖成 requested：描述随目录行出现', blockB.indexOf(RESIDENT_DESC) >= 0)
    check('B 未被覆盖的按需规则不受影响（对照）', blockB.indexOf(ONDEMAND_DESC) >= 0 && blockB.indexOf(ONDEMAND_BODY) < 0)

    // ---------------------------------------------------- C 覆盖成 off
    section('C 覆盖成 off：该规则从注入块里彻底消失')
    const dirC = makeRunDir(base, 'override-off')
    const stateC = stateDirFor(base, 'override-off')
    // 裸键 codebuddy：这是 0.2.0 之前 state.json 的形状，也是 overrideFor 的回退路径（src/rule-state.ts:24-35）。
    writeStateFile(stateC, { [SOURCE_KEY]: { [ruleKeyFor(base, 'override-off', ONDEMAND_FILE)]: 'off' } })
    const runC = await runSession(launcher, stub, { run: 'override-off', dir: dirC, stateDir: stateC, overlay, baseEnv: sessionEnv, task: 'say OVERRIDE_C', timeoutMs: 180000 })
    const reqsC = stub.requests('override-off')
    reportRequests('override-off', reqsC)
    const entryC = firstWithRules(reqsC)
    const textC = entryC === null ? '' : decodedTextOf(entryC.body)
    const blockC = textC.length === 0 ? '' : rulesBlockOf(entryC!.body)
    check('C 会话正常收尾（rc=0）', runC.status === 0, failureDetail(runC))
    check('C 覆盖成 off：该规则的文件名不出现在注入块任何位置', blockC.indexOf(ONDEMAND_FILE) < 0)
    check('C 覆盖成 off：描述与正文也都不出现', blockC.indexOf(ONDEMAND_DESC) < 0 && blockC.indexOf(ONDEMAND_BODY) < 0)
    check('C 覆盖成 off：整份请求原文（解码后）都不出现该路径', textC.indexOf(ONDEMAND_FILE) < 0)
    check('C 覆盖成 off：其它规则照常注入（对照）', blockC.indexOf(RESIDENT_BODY) >= 0)

    section('C2 旧版 state.json：v1 的 disabled 列表在读取时迁移成 off')
    const dirC2 = makeRunDir(base, 'legacy-disabled')
    const stateC2 = stateDirFor(base, 'legacy-disabled')
    writeLegacyStateFile(stateC2, { [SOURCE_KEY]: [ruleKeyFor(base, 'legacy-disabled', ONDEMAND_FILE)] })
    const runC2 = await runSession(launcher, stub, { run: 'legacy-disabled', dir: dirC2, stateDir: stateC2, overlay, baseEnv: sessionEnv, task: 'say OVERRIDE_C2', timeoutMs: 180000 })
    const reqsC2 = stub.requests('legacy-disabled')
    reportRequests('legacy-disabled', reqsC2)
    const entryC2 = firstWithRules(reqsC2)
    const textC2 = entryC2 === null ? '' : decodedTextOf(entryC2.body)
    const blockC2 = textC2.length === 0 ? '' : rulesBlockOf(entryC2!.body)
    check('C2 会话正常收尾（rc=0）', runC2.status === 0, failureDetail(runC2))
    check('C2 v1 disabled 迁移后的 off 生效：文件名不出现', textC2.indexOf(ONDEMAND_FILE) < 0)
    check('C2 描述与正文也都不出现', blockC2.indexOf(ONDEMAND_DESC) < 0 && blockC2.indexOf(ONDEMAND_BODY) < 0)
    check('C2 其它规则照常注入（对照）', blockC2.indexOf(RESIDENT_BODY) >= 0)

    // -------------------------------------------------- D 覆盖成 always
    section('D 覆盖成 always：文件声明为按需的规则正文常驻')
    const dirD = makeRunDir(base, 'override-always')
    const stateD = stateDirFor(base, 'override-always')
    writeStateFile(stateD, { [SCOPED_KEY]: { [ruleKeyFor(base, 'override-always', ONDEMAND_FILE)]: 'always' } })
    const runD = await runSession(launcher, stub, { run: 'override-always', dir: dirD, stateDir: stateD, overlay, baseEnv: sessionEnv, task: 'say OVERRIDE_D', timeoutMs: 180000 })
    const reqsD = stub.requests('override-always')
    reportRequests('override-always', reqsD)
    const entryD = firstWithRules(reqsD)
    const blockD = entryD === null ? '' : rulesBlockOf(entryD.body)
    check('D 会话正常收尾（rc=0）', runD.status === 0, failureDetail(runD))
    check('D 覆盖成 always：按需规则的正文进入注入块', blockD.indexOf(ONDEMAND_BODY) >= 0)
    check('D 覆盖成 always：该规则不再以目录行出现', blockD.indexOf(ONDEMAND_DESC) < 0)
    check('D 覆盖成 always：workspace 的 requestable 段随之消失（没有按需规则了）', blockD.indexOf('<agent_requestable_workspace_rules') < 0)
    check('D 常驻规则仍在（对照）', blockD.indexOf(RESIDENT_BODY) >= 0)

    // ------------------------------------------------------------- E 多轮
    section('E 中途改 state.json：第 1 轮 requested，第 2 轮接管同一会话后必须是新档位')
    const dirE = makeRunDir(base, 'turns')
    const stateE = stateDirFor(base, 'turns')
    const residentE = ruleKeyFor(base, 'turns', RESIDENT_FILE)
    writeStateFile(stateE, { [SCOPED_KEY]: { [residentE]: 'requested' } })
    const runE1 = await runSession(launcher, stub, { run: 'turn1', dir: dirE, stateDir: stateE, overlay, baseEnv: sessionEnv, task: 'say OVERRIDE_TURN1', timeoutMs: 180000 })
    const reqsE1 = stub.requests('turn1')
    reportRequests('turn1', reqsE1)
    const evE1 = eventsOf(runE1.stdout)
    const entryE1 = firstWithRules(reqsE1)
    const blockE1 = entryE1 === null ? '' : rulesBlockOf(entryE1.body)
    check('E 第 1 轮：会话跑起来（type=session 与 type=final）', evE1.sessionId !== null && evE1.types.indexOf('final') >= 0, 'types=' + evE1.types.slice(0, 6).join(','))
    check('E 第 1 轮正常收尾（rc=0）', runE1.status === 0, failureDetail(runE1))
    check('E 第 1 轮 requested 覆盖生效：常驻规则正文不在注入块', blockE1.indexOf(RESIDENT_BODY) < 0)
    check('E 第 1 轮 requested 覆盖生效：该规则以目录行出现（否则是没扫到，不是覆盖）', RES_PATH_TAIL.test(blockE1))
    note('E 第 1 轮 sessionId: ' + String(evE1.sessionId))
    writeStateFile(stateE, { [SCOPED_KEY]: { [residentE]: 'always' } })
    note('E 中途把 state.json 改成 always: ' + path.join(stateE, 'state.json'))
    if (evE1.sessionId === null) {
      check('E 第 2 轮：第 1 轮给出了可用于接管的 sessionId', false, 'stdout 里没有 type=session 事件')
    } else {
      const runE2 = await runSession(launcher, stub, { run: 'turn2', dir: dirE, stateDir: stateE, overlay, baseEnv: sessionEnv, task: 'say OVERRIDE_TURN2', sessionId: evE1.sessionId, timeoutMs: 180000 })
      const reqsE2 = stub.requests('turn2')
      reportRequests('turn2', reqsE2)
      const evE2 = eventsOf(runE2.stdout)
      const lastE2 = lastEntryOf(reqsE2)
      const textE2 = lastE2 === null ? '' : decodedTextOf(lastE2.body)
      const blockE2 = textE2.length === 0 ? '' : lastRulesBlockOf(lastE2!.body)
      check('E 第 2 轮正常收尾（rc=0）', runE2.status === 0, failureDetail(runE2))
      check('E 第 2 轮接管的是同一个会话（NDJSON 里的 sessionId 相同）', evE2.sessionId === evE1.sessionId, 'turn1=' + evE1.sessionId + ' | turn2=' + String(evE2.sessionId))
      check('E 第 2 轮：新注入了块（与第 1 轮的块不同），说明这一轮重新读了 state.json', blockE2.length > 0 && blockE2 !== blockE1, 'len1=' + String(blockE1.length) + ' len2=' + String(blockE2.length))
      check('E 第 2 轮：中途改成的 always 已生效——常驻规则正文进入注入块', blockE2.indexOf(RESIDENT_BODY) >= 0)
      const blockE2First = textE2.length === 0 ? '' : rulesBlockOf(lastE2!.body)
      check('E 第 2 轮请求里同时有历史旧块与本轮新块', countOf(textE2, RULES_OPEN) >= 2 && countOf(textE2, RULES_CLOSE) >= 2, 'blocks=' + String(countOf(textE2, RULES_OPEN)))
      check('E 对照：历史旧块保持 requested 形状，本轮新块才是 always', blockE2First.length > 0 && blockE2First.indexOf(RESIDENT_BODY) < 0 && blockE2.indexOf(RESIDENT_BODY) >= 0)
    }
    note('E lane 说明：无头应用一次只回答一个任务然后退出，同进程多轮不可达；')
    note('E lane 说明：同一会话的多轮靠第二个进程 --session-id 接管，上面证明的就是这条路径。')

    // ------------------------------------- F 覆盖键的另一种拼法
    section('F 覆盖键换一种拼法写：字符串不同、规范化后同键，覆盖照样生效')
    // 旧实现按原样字符串查表，键换了拼法就静默 miss；现在 overrideFor 先过 overrideKey
    // 再查（src/rule-state.ts:22）。这里证明那条修复在真会话里有效：state.json 里写的是
    // 另一种拼法，注入块照样按档位改。
    const dirF = makeRunDir(base, 'override-key-spelling')
    const stateF = stateDirFor(base, 'override-key-spelling')
    const digestF = treeDigest(path.join(dirF, '.codebuddy'))
    const canonicalF = ruleKeyFor(base, 'override-key-spelling', ONDEMAND_FILE)
    const aliasedF = aliasSpellingOf(canonicalF)
    note('F 写进 state.json 的键（另一种拼法）: ' + aliasedF)
    note('F 插件自己 walk 出来的键（规范化后同一个）: ' + canonicalF)
    check('F 前提：别名与插件自己的拼法不是同一个字符串（否则这条场景证明不了任何事）', aliasedF !== canonicalF, 'alias=' + aliasedF)
    check('F 前提：两者规范化后是同一个键，旧实现按原样查表必然 miss', overrideKey(aliasedF) === overrideKey(canonicalF), 'key=' + overrideKey(canonicalF))
    writeStateFile(stateF, { [SCOPED_KEY]: { [aliasedF]: 'always' } })
    const runF = await runSession(launcher, stub, { run: 'key-spelling', dir: dirF, stateDir: stateF, overlay, baseEnv: sessionEnv, task: 'say OVERRIDE_F', timeoutMs: 180000 })
    const reqsF = stub.requests('key-spelling')
    reportRequests('key-spelling', reqsF)
    const evF = eventsOf(runF.stdout)
    const entryF = firstWithRules(reqsF)
    const textF = entryF === null ? '' : decodedTextOf(entryF.body)
    const blockF = textF.length === 0 ? '' : rulesBlockOf(entryF!.body)
    check('F 会话真的跑起来了：NDJSON 带 type=session 与 type=final', evF.sessionId !== null && evF.types.indexOf('final') >= 0, 'types=' + evF.types.slice(0, 6).join(','))
    check('F 会话正常收尾（rc=0）', runF.status === 0, failureDetail(runF))
    check('F 用别名拼法写的 always 生效：文件声明为按需的规则正文进入注入块', blockF.indexOf(ONDEMAND_BODY) >= 0)
    check('F 该档位被当作 always 解读：目录行（描述）随之消失', blockF.indexOf(ONDEMAND_DESC) < 0)
    check('F 常驻规则仍在（对照）', blockF.indexOf(RESIDENT_BODY) >= 0)
    check('F 只读承诺：会话结束后夹具规则目录字节不变', treeDigest(path.join(dirF, '.codebuddy')) === digestF)
    // 这轮只折分隔符与大小写，解析到不同字符串的别名（8.3 短名、symlink、subst 盘）仍是
    // 两个键。这条不修，只把它变成可复现的对照：短名与长名是不同键。
    const shortLikeF = path.join(dirA, '.codebuddy', 'rules', ONDEMAND_FILE)
    const longLikeF = ruleKeyFor(base, 'baseline', ONDEMAND_FILE)
    if (shortLikeF !== longLikeF) {
      check('F 边界（这轮不修）：8.3 短名与 realpath 长名指向同一个文件却是两个键，overrideKey 折不掉', overrideKey(shortLikeF) !== overrideKey(longLikeF), 'short-key=' + overrideKey(shortLikeF) + ' | long-key=' + overrideKey(longLikeF))
    } else {
      note('F 边界（这轮不修）：本机测试进程与插件对同一目录拿到同一拼法；8.3 短名/symlink/subst 盘这类解析型别名 overrideKey 折不掉，仍是两个键。')
    }
  } finally {
    if (stub !== null) await stub.close()
    if (process.env['E2E_KEEP'] === '1') out('  kept temp dir: ' + base)
    else {
      try { fs.rmSync(base, { recursive: true, force: true, maxRetries: 3 }) } catch (err) { note('cleanup warning: ' + String(err)) }
    }
  }
}

main().then(() => {
  out('')
  out('checks: ' + String(checks) + ' 项，通过 ' + String(checks - fails) + ' 项')
  process.exitCode = fails ? 1 : 0
}).catch((err: unknown) => {
  out('FATAL: ' + (err instanceof Error ? err.stack ?? err.message : String(err)))
  process.exitCode = 1
})

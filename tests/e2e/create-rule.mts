/**
 * 真机组合 e2e：向导新建出来的规则文件，真实 DSH 无头会话读不读得到。
 *
 * 单元层（tests/rule-create.spec.ts，14 例）证明的是「createRules 往磁盘上写了什么字节」；
 * 它证明不了这些字节后来会不会被插件自己的扫描读回来、注入块形状对不对、新建出来的文件
 * 是不是和已有文件走同一套四态覆盖。这条车道补的就是那一段：createRules 真的在一次性夹具
 * 项目里落盘，驱动会话的是真的 DSH 无头进程，模型由本机 OpenAI 兼容 stub 顶替（零凭据）。
 *
 * 断言只看两处证据：stub 收到的请求原文（解码后的 message 文本）与 DSH 的 NDJSON 事件流
 * （@deepseek-ai/dsh-headless/src/json-stream.ts：开头一个 type=session 事件，结尾一个
 * type=final 事件），返回值只当线索，不当证据。
 *
 * 只读承诺的证法是字节：每个真会话前后对夹具目录做 treeDigest，只有显式调用 createRules
 * 的那几次允许磁盘变化（docs/adr/0002-rule-creation.md 写明唯一的写路径是向导点下的新建，
 * 且以 'wx' 打开）。
 *
 * launcher 全部从环境变量推导，不写死任何机器路径；两个来源都拿不到可用 launcher 时打印
 * SKIPPED 并以 0 退出（CI 上不会跑这条车道）。helper 按 tests/e2e/override-state.mts 的模式
 * 复制，不为复用抽公共模块。
 *
 * 运行：node --experimental-strip-types tests/e2e/create-rule.mts
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
// 只从生产代码 import 三个名字：落点（writeTargets）、渲染（renderRuleFile）、新建
// （createRules）。「磁盘上的字节 === renderRuleFile 的输出」这条断言必须有 renderRuleFile
// 本人参与，在测试里重写一份渲染就只是把同一个错误抄了两遍。
import { createRules } from '../../src/rule-create.ts'
import { renderRuleFile, writeTargets } from '../../src/rule-spec.ts'
import type { RuleCreateRequest } from '../../src/rule-create.ts'
import type { RuleDraft } from '../../src/panel.ts'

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
/** 与 smoke.mts、override-state.mts 分开的 profile 名，避免几条链互相踩 $DSH_HOME/profiles。 */
const PROFILE = 'e2e-create'
const RULES_OPEN = '<rules>'
const RULES_CLOSE = '</rules>'
/** 注入块里两段的标签，来自 src/render.ts:109-123。 */
const ALWAYS_WORKSPACE = '<always_applied_workspace_rules'
const REQUESTABLE_WORKSPACE = '<agent_requestable_workspace_rules'

/**
 * 三个来源与它们在项目层的落点（src/scan.ts:49-106）。
 *
 * cursor 的 .mdc 与 codebuddy 同属写入家族 S1（src/rule-spec.ts 的 FAMILY_OF_SOURCE），
 * 常驻档位写成 `alwaysApply: true`（https://cursor.com/docs/rules：项目规则必须是 .mdc，
 * 纯 .md 因为没有 frontmatter 会被 Cursor 忽略）；claude 属 S4，它的 requested 档位只有
 * `paths` 一种写法（https://docs.claude.com/en/docs/claude-code/memory：「Rules without
 * paths frontmatter are loaded at launch」）。
 */
const CURSOR = { key: 'cursor', dir: '.cursor/rules', ext: '.mdc' }
const CLAUDE = { key: 'claude', dir: '.claude/rules', ext: '.md' }
/** codebuddy 同时读 .mdc 与 .md，向导的默认扩展名是 .md（src/rule-spec.ts:195）。 */
const CODEBUDDY = { key: 'codebuddy', dir: '.codebuddy/rules', ext: '.md' }

const RES_FILE = 'wizard-resident'
const RES_DESC = 'WIZARD_RESIDENT_DESCRIPTION'
const RES_BODY = 'WIZARD_RESIDENT_BODY_MARKER: 一段中文正文，真实会话必须整段注入。'
const ON_FILE = 'wizard-ondemand'
const ON_DESC = 'WIZARD_ONDEMAND_DESCRIPTION'
const ON_BODY = 'WIZARD_ONDEMAND_BODY_MARKER: 只有 read_rules 被调用时才该出现。'
const ON_GLOB = 'src/**/*.ts'
const THIRD_FILE = 'wizard-third'
const THIRD_BODY = 'WIZARD_THIRD_BODY_MARKER: 第一个会话结束后才新建的一条。'

/**
 * 三份草稿。name 是人读的标题，fileName 是用户能在向导里改的文件名；
 * fileNameFor 在没有 fileName 时拿 name 当默认值（src/rule-spec.ts:467），
 * 这里显式钉住，让断言里的路径不随标题措辞变化。
 */
const residentDraft: RuleDraft = { name: 'Wizard resident', fileName: RES_FILE, description: RES_DESC, body: RES_BODY, state: 'always' }
const onDemandDraft: RuleDraft = { name: 'Wizard on demand', fileName: ON_FILE, description: ON_DESC, body: ON_BODY, state: 'requested', glob: ON_GLOB }
const thirdDraft: RuleDraft = { name: 'Wizard third', fileName: THIRD_FILE, description: 'WIZARD_THIRD_DESCRIPTION', body: THIRD_BODY, state: 'always' }

/** 与绝对前缀无关的路径尾巴：分隔符由插件自己的 path.join 产生。 */
const RES_TAIL = /\.cursor[\\/]rules[\\/]wizard-resident\.mdc/
const ON_TAIL = /\.claude[\\/]rules[\\/]wizard-ondemand\.md/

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
 * 「跑完了」与「被杀了」。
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
  id: 'chatcmpl-create',
  object: 'chat.completion.chunk',
  created: 1,
  model: MODEL,
  choices: [{ index: 0, delta, finish_reason: finish }],
})

/**
 * 端口交给内核分配（listen(0)），不写死：这条链要能和别的 e2e 并行跑，而固定端口会在
 * 并行时撞车；拿到的端口再从 server.address() 读回来，overlay 里写的就是真端口。
 */
function listenOn(server: Server): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    server.once('error', (err: Error) => { reject(err) })
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (address === null || typeof address === 'string') { reject(new Error('stub 没有拿到监听端口')); return }
      resolve(address.port)
    })
  })
}

/**
 * OpenAI 兼容 stub：原样记录每个请求体，并直接给一句结束语。
 *
 * 不发工具调用是刻意的。这条链要考的是「新建出来的文件被读成了什么」，而不是文件附着：
 * 会话不触碰任何文件，attach.ts 的附着集合就是空的，注入块只剩扫描结果一个变量
 * （src/render.ts:81 的 partition 只按 type 与 attached 分流）。
 */
async function startStub(): Promise<Stub> {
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
          const parts: Record<string, unknown>[] = [sseChunk({ role: 'assistant', content: 'CREATE_PROBE_DONE' }, null), sseChunk({}, 'stop')]
          for (const part of parts) res.write('data: ' + JSON.stringify(part) + NL + NL)
          res.write('data: [DONE]' + NL + NL)
          res.end()
          return
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ id: 'chatcmpl-create', object: 'chat.completion', created: 1, model: MODEL, choices: [{ index: 0, message: { role: 'assistant', content: 'CREATE_PROBE_DONE' }, finish_reason: 'stop' }] }))
        return
      }
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end('{"error":"not found"}')
    })
  })
  const port = await listenOn(server)
  return {
    port,
    beginRun: (name: string) => { run = name },
    endRun: () => { run = 'idle' },
    requests: (name: string) => log.filter((e) => e.run === name),
    close: () => new Promise<void>((resolve) => { server.close(() => resolve()) }),
  }
}

// -------------------------------------------------------------- 运行目录

/**
 * 夹具项目的一份副本：源码照抄，但规则文件全部清掉。
 *
 * 夹具里那份 `.codebuddy/rules` 是给别的车道用的；这条车道要考「新建出来的文件能不能被
 * 读到」，目录里若本来就有规则，断言分不清读到的是新建的哪一条。再放一个空的 `.git`，
 * 让 findProjectRoot 把 run 目录认成项目根（src/scan.ts:722），否则 project 层是空的。
 */
function makeFixtureDir(base: string, name: string): string {
  const dir = path.join(base, 'runs', name)
  fs.cpSync(FIXTURE_DIR, dir, { recursive: true })
  fs.rmSync(path.join(dir, '.codebuddy'), { recursive: true, force: true })
  fs.mkdirSync(path.join(dir, '.git'), { recursive: true })
  // realpath 一次，保证写进 state.json 的键与子进程 cwd 派生的路径是同一个字符串。
  return fs.realpathSync(dir)
}

/** 夹具项目里现存的规则目录，用来证明「本来一个规则文件都没有」。 */
function ruleDirsOf(dir: string): string[] {
  return ['.codebuddy', '.cursor', '.claude', '.trae'].filter((d) => fs.existsSync(path.join(dir, d)))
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

/**
 * 覆盖层以规则文件的绝对路径作键（src/state.ts:29-46），所以键必须逐字节等于插件
 * walk 出来的那个字符串。
 *
 * 不能自己拼：测试进程拿到的临时目录可能还是 Windows 8.3 短名（路径里的用户名被压成
 * NAME~1 的形状），而 DSH 会把会话工作目录 realpath 成长名，两边前缀不同，覆盖就静默
 * 不命中。A 场景从目录行里读回插件自己的拼法，这里拿它当后续场景的前缀。
 */
let canonicalRunsRoot: string | null = null

function ruleKeyFor(base: string, runName: string, ...parts: string[]): string {
  const tail = path.join(runName, ...parts)
  return canonicalRunsRoot === null ? path.join(base, 'runs', tail) : canonicalRunsRoot + tail
}

/**
 * 这个落点按预览规则应该写出的字节。
 *
 * 走的是向导自己那两步（writeTargets 定落点、renderRuleFile 定字节），所以断言比较的是
 * 「磁盘上的字节」与「同一套生产代码算出来的字节」——其中任何一环改了，这里就红。
 */
function expectedBytesOf(sourceKey: string, projectRoot: string, draft: RuleDraft): string {
  const target = writeTargets(sourceKey, 'project', projectRoot, process.env)[0]
  if (target === undefined) throw new Error(sourceKey + ' 在项目层没有落点，夹具前提就不成立')
  return renderRuleFile(target, draft)
}

/**
 * 从目录行里读回插件实际使用的绝对路径。
 *
 * 目录行的形状是 `- <path>: <description>`（src/rule-layout.ts:46）。这里不像
 * override-state.mts 那样从描述锚回去，因为 S4 的 requested 档位根本不写 description，
 * 描述段是空的；改成「按路径尾巴认行、切到第一个 ': '」对两种情形都成立——Windows 的盘符
 * 后面跟的是反斜杠，不会和 ': ' 撞上。
 */
function catalogPathByTail(block: string, tail: RegExp): string {
  for (const line of block.split(NL)) {
    if (!line.startsWith('- ') || !tail.test(line)) continue
    const colon = line.indexOf(': ')
    if (colon < 0) continue
    return line.slice(2, colon)
  }
  return ''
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

function firstWithRules(entries: StubEntry[]): StubEntry | null {
  for (const e of entries) if (rulesBlockOf(e.body).length > 0) return e
  return null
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

/**
 * 目录树的文件字节摘要，用来验证「插件绝不写已存在的规则文件」这条只读承诺。
 *
 * 只把文件算进来，空目录的增删不进摘要。这一点在 D 场景被显式记下：失败批次回滚时
 * createRules 只 unlink 它建过的文件，mkdir 出来的目录会留下（D 里有两条对应的断言）。
 */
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

// ---------------------------------------------------------------- 会话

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
  timeoutMs: number
}

/** 一次真实会话 = 一个 DSH 无头进程；state 目录由 DSH_RULES_MANAGER_HOME 指过去。 */
async function runSession(l: Launcher, stub: Stub, spec: SessionSpec): Promise<SessionResult> {
  stub.beginRun(spec.run)
  const args = ['--profile', PROFILE, '--patch', spec.overlay, '--json', spec.task]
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

/** 每个真会话前后都要对夹具目录做一次字节比对；这段收口成一个 helper。 */
function checkReadOnly(label: string, dir: string, before: string): void {
  check(label + ' 只读承诺：会话前后夹具目录里所有文件的字节不变', treeDigest(dir) === before)
}

// ------------------------------------------------------------------- main

async function main(): Promise<void> {
  section('launcher')
  const launcher = resolveLauncher()
  if (launcher === null) {
    // 同步写、随即退出：CI 上没有 DSH 时这条车道只是没跑，不算失败，所以退出码必须是 0。
    fs.writeSync(1, 'SKIPPED: 未找到可用 launcher（DSH_CLI 与 DSH_NODE_EXECUTABLE+DSH_INSTALL_DIR 都不可用）' + NL)
    process.exit(0)
  }
  note('source: ' + launcher.label)
  note('command: ' + launcher.command + (launcher.prefix.length > 0 ? ' [electron-as-node]' : ''))

  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-rules-create-e2e-'))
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

    stub = await startStub()
    out('  stub port: ' + stub.port)
    const overlay = path.join(base, 'overlay.yml')
    fs.writeFileSync(overlay, overlayYaml(stub.port))

    // ------------------------------------------------------------------ A
    section('A 写出的文件真的被读到：常驻正文进注入块，按需只出目录行')
    const dirA = makeFixtureDir(base, 'wizard-baseline')
    const stateA = stateDirFor(base, 'wizard-baseline')
    check('A 前提：夹具项目里本来一个规则目录都没有', ruleDirsOf(dirA).length === 0, ruleDirsOf(dirA).join(', '))

    const batch: RuleCreateRequest[] = [
      { sourceKey: CURSOR.key, scope: 'project', draft: residentDraft },
      { sourceKey: CLAUDE.key, scope: 'project', draft: onDemandDraft },
    ]
    const madeA = await createRules(batch, { projectRoot: dirA })
    check('A createRules 返回 ok', madeA.ok === true, madeA.ok ? '' : madeA.refusal.code + ': ' + madeA.refusal.message)
    const resPath = path.join(dirA, CURSOR.dir, RES_FILE + CURSOR.ext)
    const onPath = path.join(dirA, CLAUDE.dir, ON_FILE + CLAUDE.ext)
    const madePaths = madeA.ok ? madeA.created.map((c) => path.resolve(c.path)) : []
    check('A 两个落点就是 writeTargets 定的那两个目录', madeA.ok
      && madePaths.length === 2
      && madePaths.includes(path.resolve(resPath))
      && madePaths.includes(path.resolve(onPath)), madePaths.join(' | '))
    const resBytes = expectedBytesOf(CURSOR.key, dirA, residentDraft)
    const onBytes = expectedBytesOf(CLAUDE.key, dirA, onDemandDraft)
    check('A 常驻文件在磁盘上的字节与 renderRuleFile 的输出逐字一致', fs.readFileSync(resPath, 'utf8') === resBytes)
    check('A 按需文件在磁盘上的字节与 renderRuleFile 的输出逐字一致', fs.readFileSync(onPath, 'utf8') === onBytes)
    check('A 常驻文件的落盘内容带 alwaysApply: true（S1 的常驻拼法）', resBytes.indexOf('alwaysApply: true') >= 0, JSON.stringify(resBytes.split(NL).slice(0, 5)))
    check('A 按需文件的落盘内容带 paths 清单（S4 的 requested 拼法）', onBytes.indexOf('paths:') >= 0 && onBytes.indexOf('"src/**/*.ts"') >= 0, JSON.stringify(onBytes.split(NL).slice(0, 5)))
    if (madeA.ok) check('A 返回的 bytes 与实际字节数相同', madeA.created.every((c) => c.bytes === Buffer.byteLength(fs.readFileSync(c.path, 'utf8'), 'utf8')))

    const digestA = treeDigest(dirA)
    const runA = await runSession(launcher, stub, { run: 'A', dir: dirA, stateDir: stateA, overlay, baseEnv: sessionEnv, task: 'say CREATE_A', timeoutMs: 180000 })
    const reqsA = stub.requests('A')
    reportRequests('A', reqsA)
    note('A: ' + runA.ms + ' ms, status=' + String(runA.status))
    const evA = eventsOf(runA.stdout)
    const entryA = firstWithRules(reqsA)
    const textA = entryA === null ? '' : decodedTextOf(entryA.body)
    const blockA = textA.length === 0 ? '' : rulesBlockOf(entryA!.body)
    check('A 会话真的跑起来了：NDJSON 带 type=session 与 type=final', evA.sessionId !== null && evA.types.indexOf('final') >= 0, 'types=' + evA.types.slice(0, 6).join(','))
    check('A 会话正常收尾（rc=0）', runA.status === 0, failureDetail(runA))
    check('A 注入块出现，且整份请求里只注入了一次', blockA.length > 0 && countOf(textA, RULES_OPEN) === 1 && countOf(textA, RULES_CLOSE) === 1, 'len=' + String(blockA.length))
    check('A 常驻规则正文整段进入注入块', blockA.indexOf(RES_BODY) >= 0)
    check('A 正文里的中文没有在 文件→扫描→prompt 这条链路上损坏', blockA.indexOf('一段中文正文') >= 0)
    check('A 常驻规则落在常驻工作区段', blockA.indexOf(ALWAYS_WORKSPACE) >= 0 && blockA.indexOf(ALWAYS_WORKSPACE) < blockA.indexOf(RES_BODY))
    check('A 常驻规则的前言（frontmatter description）不进正文', blockA.indexOf(RES_DESC) < 0)
    check('A 按需规则只出现目录行：正文没有进入注入块', blockA.indexOf(ON_BODY) < 0)
    check('A 按需规则的目录行落在可请求工作区段', blockA.indexOf(REQUESTABLE_WORKSPACE) >= 0)
    check('A 目录行带该规则的路径', ON_TAIL.test(blockA))
    const onPathInBlock = catalogPathByTail(blockA, ON_TAIL)
    const onTail = path.join('wizard-baseline', CLAUDE.dir, ON_FILE + CLAUDE.ext)
    check('A 目录行读回的路径指向磁盘上的真实文件（真夹具，不是 mock）', onPathInBlock.endsWith(onTail) && fs.existsSync(onPathInBlock), 'plugin=' + onPathInBlock)
    // S4 的 requested 档位只写 paths（src/rule-spec.ts:362-364），草稿里的 description 不进文件，
    // 目录行的描述段因此是空的。这条同时证明了「目录行文本来自文件本身，不是来自草稿」。
    check('A 目录行的描述段为空：S4 的 requested 档位不写 description', onPathInBlock.length > 0 && blockA.indexOf(ON_DESC) < 0)
    if (onPathInBlock.endsWith(onTail)) canonicalRunsRoot = onPathInBlock.slice(0, onPathInBlock.length - onTail.length)
    check('A 后续场景的 state.json 键取自插件自己的路径拼法', canonicalRunsRoot !== null, 'canonicalRunsRoot=' + String(canonicalRunsRoot))
    note('A 路径拼法对照（测试进程的 run 目录）: ' + dirA)
    note('A 路径拼法对照（插件 walk 出来的）: ' + onPathInBlock)
    check('A 无头会话不替用户发明 state.json', !fs.existsSync(path.join(stateA, 'state.json')))
    checkReadOnly('A', dirA, digestA)

    // ------------------------------------------------------------------ B
    section('B 跨会话：第一个会话结束后新建第三条，下一个会话三条都在')
    const madeB = await createRules([{ sourceKey: CODEBUDDY.key, scope: 'project', draft: thirdDraft }], { projectRoot: dirA })
    check('B 第二个会话之前新建第三条返回 ok', madeB.ok === true, madeB.ok ? '' : madeB.refusal.code + ': ' + madeB.refusal.message)
    const thirdPath = path.join(dirA, CODEBUDDY.dir, THIRD_FILE + CODEBUDDY.ext)
    check('B 第三条的字节与 renderRuleFile 的输出逐字一致', fs.readFileSync(thirdPath, 'utf8') === expectedBytesOf(CODEBUDDY.key, dirA, thirdDraft))
    const digestB = treeDigest(dirA)
    const runB = await runSession(launcher, stub, { run: 'B', dir: dirA, stateDir: stateA, overlay, baseEnv: sessionEnv, task: 'say CREATE_B', timeoutMs: 180000 })
    const reqsB = stub.requests('B')
    reportRequests('B', reqsB)
    note('B: ' + runB.ms + ' ms, status=' + String(runB.status))
    const evB = eventsOf(runB.stdout)
    const entryB = firstWithRules(reqsB)
    const textB = entryB === null ? '' : decodedTextOf(entryB.body)
    const blockB = textB.length === 0 ? '' : rulesBlockOf(entryB!.body)
    check('B 第二个会话是新进程，NDJSON 带 type=session 与 type=final', evB.sessionId !== null && evB.types.indexOf('final') >= 0, 'types=' + evB.types.slice(0, 6).join(','))
    check('B 会话正常收尾（rc=0）', runB.status === 0, failureDetail(runB))
    check('B 第二个会话是新会话（sessionId 与 A 不同）', evB.sessionId !== null && evB.sessionId !== evA.sessionId, 'A=' + String(evA.sessionId) + ' B=' + String(evB.sessionId))
    check('B 第一条（A 里新建的常驻规则）仍在注入块里', blockB.indexOf(RES_BODY) >= 0)
    check('B 第二条（A 里新建的按需规则）仍只以目录行出现', ON_TAIL.test(blockB) && blockB.indexOf(ON_BODY) < 0)
    check('B 第三条（第一个会话之后新建的）立刻对下一个会话生效：正文进入注入块', blockB.indexOf(THIRD_BODY) >= 0)
    check('B 三条都在一份请求里被读到（不需要重启 DSH）', blockB.indexOf(RES_BODY) >= 0 && blockB.indexOf(THIRD_BODY) >= 0 && ON_TAIL.test(blockB))
    checkReadOnly('B', dirA, digestB)

    // ------------------------------------------------------------------ C
    section('C 破坏：目标已存在 —— 整条请求被拒，已存在文件的字节逐字未变')
    const digestC = treeDigest(dirA)
    const existsBytes = fs.readFileSync(resPath, 'utf8')
    const again = await createRules([{ sourceKey: CURSOR.key, scope: 'project', draft: residentDraft }], { projectRoot: dirA })
    check('C 同一个请求再跑一次返回 ok === false', again.ok === false)
    if (!again.ok) {
      check("C 拒绝码是 'exists'", again.refusal.code === 'exists', again.refusal.code)
      check('C 拒绝时点名了那个路径', again.refusal.path !== null && path.resolve(again.refusal.path) === path.resolve(resPath), String(again.refusal.path))
      note('C 拒绝消息: ' + again.refusal.message)
    } else {
      check("C 拒绝码是 'exists'", false, 'ok === true')
      check('C 拒绝时点名了那个路径', false, 'ok === true')
    }
    check('C 已存在文件的字节与调用前逐字一致', fs.readFileSync(resPath, 'utf8') === existsBytes && existsBytes === resBytes)
    check('C 只读承诺：夹具目录里所有文件的字节摘要与调用前一致', treeDigest(dirA) === digestC)

    // ------------------------------------------------------------------ D
    section('D 破坏：整批回滚 —— 第二个落点的目录位置被一个普通文件占住')
    const dirD = makeFixtureDir(base, 'wizard-rollback')
    const occupied = path.join(dirD, '.claude')
    const occupiedBytes = '这里本该是目录，被一个普通文件占住' + NL
    fs.writeFileSync(occupied, occupiedBytes, 'utf8')
    const digestD = treeDigest(dirD)
    const rolled = await createRules(batch, { projectRoot: dirD })
    check('D 整批返回 ok === false', rolled.ok === false)
    if (!rolled.ok) {
      check("D 拒绝码是 'write-failed'", rolled.refusal.code === 'write-failed', rolled.refusal.code)
      check('D 拒绝点名的是第二个请求（claude）', rolled.refusal.sourceKey === CLAUDE.key, rolled.refusal.sourceKey)
      note('D 拒绝消息: ' + rolled.refusal.message)
    } else {
      check("D 拒绝码是 'write-failed'", false, 'ok === true')
      check('D 拒绝点名的是第二个请求（claude）', false, 'ok === true')
    }
    check('D 第一个请求的文件没有留在磁盘上', !fs.existsSync(path.join(dirD, CURSOR.dir, RES_FILE + CURSOR.ext)))
    // 这次实测曾发现回滚只 unlink 文件、把 mkdir 出来的空目录留在盘上（本机 2026-12-03 首跑）。
    // 修完之后「回到调用前」在目录层面也成立：这次调用创建的目录会一起收掉，它没建过的目录才留下。
    check('D 回滚后连它创建的 .cursor/rules 目录也不在了', !fs.existsSync(path.join(dirD, CURSOR.dir)))
    note('D 回滚后夹具目录里的条目: ' + JSON.stringify(fs.readdirSync(dirD, { recursive: true }).map(String).filter((p) => !p.startsWith('.git')).sort()))
    check('D 只读承诺：夹具目录里所有文件的字节摘要回到调用前', treeDigest(dirD) === digestD)
    check('D 占位用那个普通文件本身也没被动过', fs.readFileSync(occupied, 'utf8') === occupiedBytes)

    // ------------------------------------------------------------------ E
    section('E 新建出来的文件与四态覆盖共存：只写 state.json，规则文件字节不变')
    const stateE = stateDirFor(base, 'wizard-override')
    const cursorKey = ruleKeyFor(base, 'wizard-baseline', CURSOR.dir, RES_FILE + CURSOR.ext)
    const scopedCursor = 'project:' + CURSOR.key
    writeStateFile(stateE, { [scopedCursor]: { [cursorKey]: 'off' } })
    note('E 覆盖键: ' + scopedCursor + ' / ' + cursorKey)
    const digestE1 = treeDigest(dirA)
    const runE1 = await runSession(launcher, stub, { run: 'E1', dir: dirA, stateDir: stateE, overlay, baseEnv: sessionEnv, task: 'say CREATE_E1', timeoutMs: 180000 })
    const reqsE1 = stub.requests('E1')
    reportRequests('E1', reqsE1)
    note('E1: ' + runE1.ms + ' ms, status=' + String(runE1.status))
    const evE1 = eventsOf(runE1.stdout)
    const entryE1 = firstWithRules(reqsE1)
    const textE1 = entryE1 === null ? '' : decodedTextOf(entryE1.body)
    const blockE1 = textE1.length === 0 ? '' : rulesBlockOf(entryE1!.body)
    check('E1 会话真的跑起来了：NDJSON 带 type=session 与 type=final', evE1.sessionId !== null && evE1.types.indexOf('final') >= 0, 'types=' + evE1.types.slice(0, 6).join(','))
    check('E1 会话正常收尾（rc=0）', runE1.status === 0, failureDetail(runE1))
    check("E1 覆盖成 off 生效：新建出来的常驻规则正文不再出现", blockE1.indexOf(RES_BODY) < 0)
    check("E1 覆盖成 off 生效：它也不再以目录行出现（否则是没扫到，不是覆盖）", blockE1.indexOf('.cursor') < 0 && !RES_TAIL.test(blockE1))
    check('E1 对照：另一个新建出来的按需规则照常在目录行里', ON_TAIL.test(blockE1) && blockE1.indexOf(ON_BODY) < 0)
    checkReadOnly('E1', dirA, digestE1)

    writeStateFile(stateE, { [scopedCursor]: { [cursorKey]: 'always' } })
    const digestE2 = treeDigest(dirA)
    const runE2 = await runSession(launcher, stub, { run: 'E2', dir: dirA, stateDir: stateE, overlay, baseEnv: sessionEnv, task: 'say CREATE_E2', timeoutMs: 180000 })
    const reqsE2 = stub.requests('E2')
    reportRequests('E2', reqsE2)
    note('E2: ' + runE2.ms + ' ms, status=' + String(runE2.status))
    const evE2 = eventsOf(runE2.stdout)
    const entryE2 = firstWithRules(reqsE2)
    const blockE2 = entryE2 === null ? '' : rulesBlockOf(entryE2.body)
    check('E2 会话正常收尾（rc=0）', runE2.status === 0, failureDetail(runE2))
    check('E2 新会话（sessionId 与 E1 不同）', evE2.sessionId !== null && evE2.sessionId !== evE1.sessionId)
    check('E2 覆盖回 always：正文又出现在注入块里', blockE2.indexOf(RES_BODY) >= 0)
    check('E2 覆盖回 always 后，第三条（B 新建的）照常还在', blockE2.indexOf(THIRD_BODY) >= 0)
    check('E2 规则文件字节仍是 createRules 写下的那一份（覆盖只改 state.json）', fs.readFileSync(resPath, 'utf8') === resBytes)
    checkReadOnly('E2', dirA, digestE2)

    section('这条车道没覆盖的地方（如实记下）')
    note('宿主接线：src/index.ts 的 POST 现在认 previewRule 与 createRules（2026-12-03 接上），')
    note('那一层由 tests/entry.spec.ts 覆盖（成功新建、已存在拒绝、畸形请求 400，以及遍历')
    note('writeSources × writeTargets 的逐字节预览穷举），所以这里驱动的是 createRules 这个函数，')
    note('不是「面板按钮 → 宿主路由 → createRules」那一段；面板那一段有 tests/panel-wizard.spec.tsx。')
    note('previewRule 与面板不在这条车道里，它们各有自己的单元测试。')
    note('用户级落点（scope=user）没在这里跑真机：它写进 HOME 下的目录，与本车道的空 HOME 前提相冲。')
    note('四态里的 manual 档位不参与：新建只能写 always / requested / off（src/panel.ts:489）。')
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

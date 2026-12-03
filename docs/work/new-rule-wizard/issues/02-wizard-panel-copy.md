# 02 —— 面板里的新建规则向导（生成 + 复制）

- **Status:** ready-for-agent
- **Type:** task
- **Spec:** `docs/work/new-rule-wizard/spec.md`
- **Blocked by:** 01

## 要做的

面板里加「新建规则」入口，纯客户端、**不落盘**：

- 选约定（默认 `.agents`，可用列表来自 01 的契约），按该约定的家族渲染表单：名称 / 用途 / 正文 / 档位 / 可选 glob（档位选项由 `availableStates` 决定）。
- 实时预览**每个目标**的落点绝对路径与逐字节内容；多选时逐个列出。
- 三个动作：复制内容、复制路径、在文件管理器里显示目标目录。
- 「显示目录」先做 spike：`SessionOpenWorkspacePathRequest` 的 `action: 'reveal'`（`docs/subsystems/session.zh.md:843`）——**先确认插件客户端拿得到这个 API**；拿不到就退化成只给「复制路径」，并把探测结论写进本 ticket 的 Comments。
- 复制走 `navigator.clipboard.writeText`，失败时退回 `<textarea readonly>` + `document.execCommand('copy')`。

## 验收

- 面板测试：表单输入 → 预览内容与 01 的 `renderRuleFile` 输出逐字节一致；默认约定是 `.agents`，默认作用域是项目级。
- 剪贴板不可用时仍有可用的复制路径（退化分支被测到）。
- 界面有变化则重跑 `npm run panel:shot` 并提交 `docs/panel.png` 与 `docs/panel-dark.png`，并重录浏览器逐字节快照。
- `npm run verify` 0 处问题。

## 范围

`src/client/**`、`locale/*.json`（如需）、`tests/panel-*.spec.tsx`、`tests/browser/**`、`scripts/panel-shot.mts`、`docs/panel.png`、`docs/panel-dark.png`。**不要碰** `src/rule-spec.ts`（01 的范围，缺什么报给 lead）、`src/state.ts`、`scripts/delivery-check.mts`、两份 README。

## Comments

- 2026-12-03 lead 定契约（实现前先读）：**向导数据一律由宿主侧算好、随面板 payload 下发，客户端只渲染。** 原因：`src/rule-spec.ts` 要从 `src/scan.ts` 的 `SOURCES` 派生落点，而 `src/scan.ts` 顶层 import `node:fs/promises`、`node:path`、`node:os`；客户端产物 `lib/client.js` 是 platform browser，一旦 import `rule-spec.ts` 就会把 node 内置模块拖进去。所以：`writeSources()` / `writeTargets()` / `availableStates()` / `renderRuleFile()` / `fileNameFor()` 的**调用与结果都在宿主**（`src/index.ts` 的 `toRow`/`applyAction` 那条通道），payload 里给出「可写的来源、每个落点的绝对路径与扩展名、可用档位」；预览与文件名校验走一个新动作（形如 `previewRule`，宿主回传逐字节内容或 `RuleFileNameError`），沿用现有 send/applyAction，不要新开 IPC。
- 落点、扩展名、档位这三样必须来自 01 的模块，客户端不得再抄一份表——面板与宿主不一致时会生成读不到的文件。
- `action: 'reveal'` 的 spike 结论写回本文件：拿不到 `SessionOpenWorkspacePathRequest` 就只保留「复制路径」，别用 `file://` 之类的旁路。
- 界面文案走 `src/client/index.tsx` 里的 `TEXT`，与四态控件同源；不要新增 locale 条目（`locale/*.json` 只有 title/description/detail 三个 catalog 字段）。
- 2026-12-03 lead 补充契约（用户 m02676 决定后）：档位选项是 `'always' | 'requested' | 'off'`（常驻 / 按需 / 停用），来自 01 的 `availableStates(target)`；**没有「手动」这个可新建的档位**，S9 的五个纯 markdown 约定只能选常驻。停用在生成的文件里就是一行 `enabled: false`，界面要同时说明「建好之后可以在这一行的四态控件里改成按需或停用，那只写 state.json」。落点列表只有目录型：单文件根不出现、不置灰、不追加。`RuleWriteTarget` 的 `kind` / `canCreateStandalone` / `reason` 三个字段已经删掉，不要再用。
- 2026-12-03 wizard-panel：`action: 'reveal'` 的 spike 结论 —— **插件客户端拿得到这个 API**，所以「显示目录」按原样实现，不退化。
  - 官方文档（本机镜像 `D:/UGIT/fe/docs/dsh-official/`）：`docs/subsystems/session.zh.md:843`（英文 `session.md:839`）说明 `SessionOpenWorkspacePathRequest` 带绝对/已解析 `path`，可选 `action: 'reveal'` 选文件管理器导航；`:955`（`session.md:951`）是 `@Remote('openWorkspacePath')`；`:940` 有 `@Remote canOpenWorkspacePath(): boolean`；`:946` 的 `workspaceDesktop()` 报 `fileManager: 'finder' | 'explorer' | 'directory' | null`；`:882` 写明它是 `ctx.remote.session` 命名空间的 Host 服务；`:953` 列出 RemoteError 的四种失败。调用形态见 `docs/api-gateway.zh.md:64`（客户端用 `ctx.remote.<namespace>` 上的普通函数，不用 Proxy）、`:72`（`export const inject = ['remote', 'remote.goals']`）、`:128`（POST `/api/<namespace>/<method>`，payload 只有一个具名 args 对象）。
  - 安装包实测：`D:/DeepSeek Harness/resources/app.asar`（209MB；`app.asar.unpacked/dsh` 只有 node_modules，源码读不到）里能搜到 Host 侧 `session/openWorkspacePath` 描述符（源码位置 `packages/api/session-controller/src/index.ts:587`，参数 schema 含 `action: z.literal('reveal')`，结果 `{ opened: literal(true) }`）；内置 `ui-file-actions` 客户端插件调用的是 `ctx.remote.session.openWorkspacePath({ path, action: 'reveal' }, lifetime.signal)`，另一处对结果取 `(await ...).ok`——两处对结果字段的预期不一致，所以 `src/client/index.tsx` 的 `remoteRevealOpener` 两个字段都认（`opened === true || ok === true`）。
  - 实现：`remoteRevealOpener(ctx)` 从 `ctx.remote ?? ctx.get('remote')` 取 `session.openWorkspacePath`；取不到返回 `null`，面板因此只画「复制内容 / 复制路径」两个按钮（该退化分支有测试）。调用返回 false 或抛错时不把异常抛给界面，而是复制目标目录并提示。没有使用 `file://` 旁路。
- 需要的 01 接口形态（已由 lead 在最终版落实，无需再改）：`writeTargets()` 只返回目录型落点（`kind`/`canCreateStandalone`/`reason` 已删）；`availableStates(target)` 返回 `'always' | 'requested' | 'off'`；`renderRuleFile` 在档位不可表达或必填项为空时 throw；`fileNameFor` 返回 `{ ok: false, code, message }` 八码。宿主把每个落点补上 `states` 后随 payload 下发（`src/panel.ts` 的 `RuleWriteTargetRow`），客户端不抄任何表。
- 2026-12-03 自测（工作区，未提交）：`npx tsc --noEmit` 干净；`npx vitest run` 29 文件 1073 passed / 1 skipped；`npx vitest run --coverage` 门禁通过（per-file 100% 语句/行/函数，`src/index.ts` 与 `src/client/index.tsx` 无 ERROR）；`npm run test:browser` 36 checks 0 failures（`tests/browser/panel.snapshot.html` 已按新界面重录）；`npm run panel:shot` 重出 `docs/panel.png` / `docs/panel-dark.png`（880x1787 css px @1.5x）；`npm run check` 终检 0 处问题。新增 `tests/panel-wizard.spec.tsx`（35 例）与 `tests/entry.spec.ts` 三条宿主路由用例（previewRule 逐字节且不写 state.json / 畸形 draft 一律 400 / 渲染器拒绝走 200 的 `preview.code`）。
- 与 spec 的偏差：①`spec.md` 把「显示目录」列为待定 spike，结论是可用，已实现；②spec 的 Testing Decisions 要求「每家族一条 golden 逐字节断言」，本 ticket 覆盖 S2/S9 的预览逐字节与 S1/S4/S5/S8 的档位表，九家族完整矩阵目前分散在 01 的 `tests/rule-spec.spec.ts` 与本 ticket 的宿主 `previewRule` 用例之间；若要一条总表请 lead 定补进 01 还是 03。
- 没做/需 lead 定：①「显示目录」只有 asar 静态探测 + 单测，没有真机车道；②向导的「新建」按钮与 `createRules` 接线属 ticket 03（我接着做），本 ticket 的按钮只预览、不落盘；③`tests/client.spec.tsx` 不在允许写范围内，`fetchRules`/`postAction` 对向导字段用条件透传保持老宿主 payload 逐字节不变，若要改成补默认值需先允许改那个文件。
- 2026-12-03 wizard-panel（lead 复核后补）：**「显示目录」不做真机车道**（lead 决定：headless 会话里没有客户端，真跑还会弹文件管理器），静态探测 + 单测即为验收。退化分支的单测有三处：向导 props `reveal: null` → 每个落点只画「复制内容 / 复制路径」两个按钮；只给 `ctx: {}`（探不到 remote）→ 同样两个按钮；`remoteRevealOpener` 对 `undefined` / `null` / `{}` / `remote: {}` / `remote: { session: {} }` / 非函数 opener 一律返回 `null`。
- 2026-12-03 wizard-panel（兼容性门禁改向）：**「新建规则」入口只在宿主确实下发了向导表时出现**（`writeSources` 非空）。原来按 `onPreview !== undefined` 门禁是错的——注册时永远会传这个回调，老宿主因此会开出一个空表单。现在老宿主 payload（没有 `writeSources` / `writeTargets` / `projectRoot` / `preview`）渲染出的面板与从前逐字节相同，由两条用例守着：`tests/client.spec.tsx`「draws no wizard door over a panel whose host predates the wizard contract」（走真 `fetchRules` 归一化 + `renderToStaticMarkup`，断言有 `dshrm-head`、没有 `dshrm-newrule`）与 `tests/panel-wizard.spec.tsx`「offers no entry point when the host sent no conventions」。`fetchRules` / `postAction` 仍然不做默认值补齐：向导字段走条件透传，老宿主的输出逐字节不变。
- 2026-12-03 wizard-panel（lead 复核发现，已修）：宿主 `previewRule` 原来只对 `targets[0]` 调一次 `fileNameFor`，把同一个文件名用在同层所有落点上；`src/rule-create.ts` 是逐落点调。今天每个 (来源, 层) 只有一个落点所以看不出差别，但一旦同层出现扩展名不同的两个目录，预览的文件名就会与真新建分叉。现在 `previewRule` 逐落点调 `fileNameFor`（任一落点被拒 → 整体返回那个拒绝码），`files[]` 里每个落点用自己解析出的名字，顶层 `fileName` 取第一个落点的（单落点是常态，多落点时它是「这一层的文件名」的代表；每个文件自己的名字在 `files[].path` 上）。`tests/entry.spec.ts` 的穷举用例逐落点重算 `fileNameFor` + `renderRuleFile` 并断言逐字节相等，这条分叉从此被守住。
- 2026-12-03 wizard-panel（宿主路由级穷举，lead 要求补）：`tests/entry.spec.ts` 新增「previews every convention and tier of the host table, byte for byte」——遍历宿主下发文档里的 `writeSources()` × 每个 (来源, 层)：断言 `writeSources` 与 `writeTargets` 逐字段等于 `writeSources()` / `writeTargets(source.key, scope, project)` + `states: availableStates(target)`，并对每个落点 POST `previewRule`（档位取该落点 `states[0]`、glob 给 `**/*.ts`）断言 `preview` 的 `fileName` 与每个文件的 `path`/`directory`/`content` 逐字节等于宿主侧 `fileNameFor` + `renderRuleFile` 的结果；同一来源在同一层没有落点的 (来源, 层) 则断言 200 + `{ ok: false, code: 'no-target' }`。这条用例不手写任何来源清单：来源或落点增加会自动进入。
- 2026-12-03 自测（第二轮，工作区仍未提交）：`npx tsc --noEmit` 干净；`npx vitest run tests/client.spec.tsx tests/panel-wizard.spec.tsx tests/entry.spec.ts` → 3 文件 157 passed（client 50 / wizard 35 / entry 72）。
- 2026-12-03 wizard-panel（最终自测，接完 ticket 03 的宿主/客户端接线后重跑；工作区未提交）：`npx tsc --noEmit` 干净；`npx vitest run --coverage` → 29 文件 **1093 passed / 1 skipped**，per-file 100% 语句/行/函数全绿（`src/index.ts`、`src/client/index.tsx`、`src/client/group.ts` 无 ERROR）；`npm run test:browser` → 36 checks / 0 failures，`tests/browser/panel.snapshot.html` 已按新界面重录（82798 bytes）并与磁盘逐字节一致；`npm run panel:shot` → `docs/panel.png` 325929 bytes、`docs/panel-dark.png` 325533 bytes（均 880x1787 css px @1.5x）；`npm run check` → 终检 0 处问题。用例增量：`tests/panel-wizard.spec.tsx` 48 例（含预览/复制/reveal 退化 + 批次多选 + 已建列表回执），`tests/entry.spec.ts` 75 例（新增「creates the previewed rule on disk with wx…」「refuses the whole batch when a destination exists…」「answers an empty batch by code and a malformed one as a route error」三条宿主路由用例：真写入并与 `renderRuleFile` 逐字节一致、`state.json` 前后逐字节不变、随后 GET 已列出新规则；目标已存在时整批拒绝且旧文件 mtime/内容不变）。向导的「新建」按钮、`createRules` 动作与批次多选属 ticket 03，其证据与契约记在给 lead 的回报里（03 的 issue 文件归 lead 维护）。


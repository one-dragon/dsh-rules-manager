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

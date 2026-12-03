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

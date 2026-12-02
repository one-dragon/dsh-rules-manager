# 02 —— 面板的四态控件

- **Status:** ready-for-agent
- **Type:** task
- **Spec:** `docs/work/rule-state-override/spec.md`
- **Blocked by:** 01

## 要做的

每行的开关换成四态下拉（跟随文件 / 常驻 / 按需 / 停用），显示生效状态与「文件里是 X」，有覆盖时给「还原」；来源关闭时置灰；发 `setRuleState` 动作。文案进 `locale/en.json` 与 `locale/zh.json`。

## 验收

- spec 的 Testing Decisions 第四条全绿，覆盖率门禁通过。
- 面板截图重新生成：`npm run panel:shot`，并把 `docs/panel.png`、`docs/panel-dark.png` 一起提交（README 展示的就是这两张，不刷新就与界面不符）。
- 浏览器逐字节快照按仓库既有方式刷新，并在 `## Comments` 里列出改了哪些快照文件。

## 范围

`src/client/index.tsx`、`src/client/styles.ts`、`src/client/group.ts`（若需要）、`locale/*.json`、`tests/panel-ui.spec.tsx`、`tests/panel-interactions.spec.tsx`、`tests/browser/**`、`docs/panel*.png`。**不要碰** `src/panel.ts`、`src/index.ts`、`src/state.ts`（01 的范围）。

## 契约补充（lead 追加）

- 两份 README 已由 ticket 03 写进四态说明，英文标签是 **Follow file / Always / On demand / Disabled**，清除覆盖的按钮是 **Reset**，「文件里是 X」写作 *the file says …*。`locale/en.json` 请与它们对齐；若换词，必须同时改 `README.md:190-198`、`247-253` 与 `README.zh-CN.md:188-193`、`240-244`。中文标签固定为「跟随文件 / 常驻 / 按需 / 停用」「还原」。
- 置灰的那一行仍要显示当前覆盖值与「文件里是 X」，只禁用控件，不要把信息藏起来。
- `src/client/group.ts` 的 `optimistic()`（约 :370-408）里由 lead 批准了一处占位分支：`setRuleState` 直接返回载荷不动（ticket 01 的 typecheck 需要它）。**这一条属于你的范围**：把它换成真正的四态乐观更新（覆盖成 off→`active:false, disabledBy:'state'`；常驻/按需→按生效状态改写 `type`/`effective`/`active`），并把那条「占位行为」的测试改名成保护真实行为的用例。

## Comments

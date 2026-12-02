# 01 —— 文件级作用域规则的自动附着

- **Status:** resolved
- **Type:** task
- **Spec:** `docs/work/file-scoped-attachment/spec.md`

## 要做的

`paths` / `globs` 从第一版起就被解析并挂在每条规则上，但没有任何东西去匹配它们：作用域写成 `src/**/*.ts` 的规则永远只是一行目录。让会话触碰（读 / 写 / 编辑）到匹配文件之后，这条按需规则在下一个请求里以正文常驻的形式出现，并且**不改写规则文件本身**。

## 验收

以 spec 的 User Stories 与 Testing Decisions 为准：附着判定纯模块穷举、视图层三处映射、端到端宿主接缝断言；只读承诺不破 —— 开关只写 `state.json`。

## Comments

- 实现在提交 `4584842` 落地，其后五个提交补齐测试层与文档。
- spec 的 Implementation Decisions 第 5 条已按实现同步为三种降级（上限 / 模式风险 / 耗时）；「编译失败跳过」在实现时删除，因为 picomatch 4.0.7 对畸形模式不抛错，见 `src/globs.ts` 中带 URL 的实测注释。
- 端到端一条尚未覆盖：真机无头模板只答一个任务就退出，所以「触碰后下一轮转为常驻」在真机层只能断言到宿主把空声明批次交给续跑步骤；多轮粘性仍由假宿主套件覆盖。
- 2026-12-02 复核（机器证据补齐，状态仍归人）：`npx vitest run tests/attach.spec.ts tests/panel-ui.spec.tsx` → 2 文件 / 214 tests passed（attach 104 + panel-ui 110）；`npm run test:browser` → 32 checks / 0 failures，六份快照与存档逐字节相同。所以「常驻」的界面状态是被断言钉住的，不只是人眼看过：`tests/browser/panel.browser.mts:126` 的夹具 `beta`（Cursor，`attached: true`）出现在初次渲染快照里，`docs/testing.md` 第 56 行写明这条车道断言 `attached` 标记；文案在 `src/client/index.tsx:855`（取 `note.attached`）、`:1422`（英文）、`:1527`（中文）。剩下的是验收本身：`Status:` 落哪个值由人定（`docs/agents/triage-labels.md` 的五个取值里没有完成态，`docs/agents/issue-tracker.md` 第 35 与 39 行给 wayfinding 子票的是 `claimed` / `resolved`），以及上面那条真机端到端缺口保留为已知限制还是继续投入。
- 2026-12-02 验收通过：`Status:` 由 `ready-for-human` 落为 `resolved`（triage 词表的五个取值里没有完成态，本仓库唯一的完成词来自 `docs/agents/issue-tracker.md` 的 wayfinding 一节）。真机端到端那条仍按上面记着，作为已知限制。

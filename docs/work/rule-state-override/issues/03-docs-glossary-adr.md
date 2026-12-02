# 03 —— 文档、术语表与 ADR

- **Status:** ready-for-agent
- **Type:** task
- **Spec:** `docs/work/rule-state-override/spec.md`

## 要做的

1. 两份 README 的设置与面板章节补上四态覆盖的说明；`README.zh-CN.md` 第 40 行那张对比表保留「没有编辑器也没有斜杠命令」（仍然成立），补一句覆盖只写 `state.json`。
2. 新建仓库根 `GLOSSARY.md`：定义常驻 / 按需 / 手动 / 停用 / 覆盖 / 跟随文件 / 附着这些术语，与 spec 用词一致。`AGENTS.md` 的「Domain docs」声称它有，之前实际缺失。
3. 新建 `docs/adr/0001-rule-state-overrides.md`：记录「用 state 覆盖层而不是改写规则文件」这个决策，以及被否掉的选项（直接改写规则文件、把覆盖写进规则文件旁的伴生文件、维持只有开关）。格式参考 `docs/agents/domain.md`。

## 验收

- `npm run verify` 绿（它断言 README 的只读承诺与台账那行）。
- GLOSSARY 与 ADR 的用词和 spec 完全一致；ADR 里写明后果（例如覆盖的键是绝对路径，工程搬家后失效，见 spec 之外的下一条待办）。

## 范围

`README.md`、`README.zh-CN.md`、`GLOSSARY.md`（新）、`docs/adr/**`（新）。**不要碰** `src/**`、`tests/**`、`docs/work/**`。

## Comments

- 2026-12-02 docs：文档、术语表与 ADR 写完，改动留在工作区（未 commit / push）。
- README.md：Configuration 末段补四态覆盖（Follow file / Always / On demand / Disabled）、优先级与「文件里是 X + Reset」；The rules panel 章节新增「四态控件」条目，「keeps its switch」改为「keeps its control」，「writes only `state.json`」那句扩到四态控件。
- README.zh-CN.md：对比表下补「规则状态的覆盖也只写 `~/.dsh/rules-manager/state.json`」（原两行保留）；配置末段与规则面板同步补四态、置灰说明与还原；「保留开关」改为「保留控件」；「每个开关只写 `state.json`」同样扩容。
- 新建 GLOSSARY.md：来源 / 规则 / 常驻 / 按需 / 手动 / 停用 / 覆盖 / 跟随文件 / 文件作用域附着，用词对照 spec 与 README 既有叫法。
- 新建 docs/adr/0001-rule-state-overrides.md：决策、处境、三个被否选项（直接改写规则文件 / 规则文件旁写伴生文件 / 维持只有开关）与后果（覆盖键是绝对路径、工程搬家后失效；不跨机器同步）。
- npm run verify：14 节仅剩 1 条 BAD —— 每个文件以换行结尾 → docs/work/rule-state-override/spec.md；该文件不在本 ticket 许可范围内，未改动，补一个结尾换行即可转绿。

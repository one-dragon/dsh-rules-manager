# 03 —— 插件直接新建规则文件（改只读承诺）

- **Status:** needs-triage
- **Type:** task
- **Spec:** `docs/work/new-rule-wizard/spec.md`
- **Blocked by:** 01, 02

## 背景

用户设想里包含「直接写入到该工具的目录下，全局或当前项目，并可按同类规格分组多选」。这会动到仓库的只读承诺，**等用户点头**后才开工；在此之前不要写任何代码。

## 要做的（获准后）

- 新建写入模块，只能以 `flag: 'wx'` 打开目标；目标已存在 → 拒绝；不删不移不覆盖。
- 预检全部目标，任一不可写就整体不写；写后回报创建的文件，并给出「在文件管理器里显示」。
- 项目级只写进 `findProjectRoot` 找到的根；找不到就不给项目级选项。
- 按生成家族分组多选；缺档位或缺落点的成员置灰并写原因。
- 单文件根（`global_rules.md`、`.windsurfrules`、`copilot-instructions.md`、`.augment-guidelines`、`.roorules`）不进候选列表：它们只能追加进共享文件，整类不做（2026-12-03 用户决定，连「置灰 + 复制」的次等入口也不要；见 spec 的「单文件根是什么，为什么不做」）。
- 档位只有常驻 / 按需 / 停用（停用 = 文件里一行 `enabled: false`），「手动」不是可新建的档位。

## 必须同时改的

- 新 ADR（`docs/adr/0002-*.md`）取代 `0001` 里被否的「直接改写规则文件」选项，写清「新建 ≠ 改写」。
- `scripts/delivery-check.mts`：`:586` 的写规则文件正则、`:204` 的 `mutable: false` 计数、`:205-207` 的 `scan.ts` 无写调用、`:579-584` 的写操作只走 `writeState` —— 换成 spec「对只读承诺的影响」里那四条可测的新闸门。
- 五处 `source.mutable === false` 断言与 `README.md:42-46`、`README.zh-CN.md:39-48,254`、`AGENTS.md` 的承诺文案。
- `docs/work/release-and-outreach/map.md` 的「不写任何规则文件」决策行。

## 验收

- spec 的 Testing Decisions 后三条全绿（越界拒绝、预检原子性、真机新建后新会话能读到它）。
- 只读承诺的回归：交付检查仍拒绝「写已有规则文件」的任何形状。
- 这是一次面向用户的改动 → 触发发版（按 `map.md` 的发版步骤）。

## 范围

`src/**` 的写入模块与面板接线、`tests/**`、`docs/adr/**`、`docs/work/**`、两份 README、`AGENTS.md`、`scripts/delivery-check.mts`。

## Comments

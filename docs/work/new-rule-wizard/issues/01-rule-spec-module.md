# 01 —— 规则写入规格模块（生成侧）

- **Status:** ready-for-agent
- **Type:** task
- **Spec:** `docs/work/new-rule-wizard/spec.md`

## 要做的

新增 `src/rule-spec.ts`，把 22 种约定的「怎么写」变成数据与纯函数，**不写盘**：

- `writeTargets(sourceKey, scope)`：该来源在该作用域下可写的落点（绝对目录、扩展名与后缀、能否新建独立文件、不能时的原因），数据必须从 `SOURCES` 派生，不得另抄一份路径表。
- `availableStates(target)`：这个落点能表达哪几档（S9 只有常驻、S5 无常驻、单文件根不可新建……）。
- `renderRuleFile(target, input)`：逐字节内容（frontmatter + 正文），族内一致，族间按 spec 的表。
- `slugFileName(title, target)`：文件名清洗（路径分隔符、`..`、Windows 保留名、长度上限）。
- `src/panel.ts` 只新增类型与契约字段（家族、落点、可用档位），供客户端使用。

## 验收

- spec 的 Testing Decisions 前三条全绿：每族一条 golden、22 个来源的落点/后缀/档位断言、文件名越界拒绝。
- `npm run typecheck` 与 `npm run test` 通过；覆盖率门禁（每文件 100% 语句/行/函数）通过。
- 只读承诺原样：本 ticket 不新增任何写规则文件的路径，`scripts/delivery-check.mts` 不动，`npm run verify` 保持 0 处问题。

## 范围

`src/rule-spec.ts`（新）、`src/panel.ts`（仅类型与契约）、`tests/rule-spec.spec.ts`（新）。**不要碰** `src/client/**`、`locale/**`、两份 README、`docs/adr/**`、`scripts/delivery-check.mts`、`docs/work/release-and-outreach/map.md`。需要改别处时先报给 lead。

## Comments

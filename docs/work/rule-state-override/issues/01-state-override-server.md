# 01 —— state v2 与生效状态的宿主侧接线

- **Status:** ready-for-agent
- **Type:** task
- **Spec:** `docs/work/rule-state-override/spec.md`

## 要做的

按 spec 的 Implementation Decisions 1–5 落地：`state` 升到 v2 并把 v1 的 `disabled` 迁移成 `overrides`；新增 `src/rule-state.ts`；`src/index.ts` 的注入列表、成本列表、行数据与动作处理改为走 `applyOverride`；`src/panel.ts` 的 `RuleRow` 与 `RulesAction` 按第 4、5 条扩字段。

## 验收

- spec 的 Testing Decisions 前三条全绿，覆盖率门禁（每文件 100%）通过。
- `npm run typecheck` 通过。
- 只读承诺不破：不新增任何写规则文件的路径，`scripts/delivery-check.mts` 不动。

## 范围

`src/state.ts`、`src/rule-state.ts`（新）、`src/index.ts`、`src/panel.ts`、`tests/state.spec.ts`、`tests/rule-state.spec.ts`（新）以及宿主侧既有套件。**不要碰** `src/client/**`、`locale/**`、两份 README、`docs/work/rule-state-override/spec.md`、`docs/work/release-and-outreach/map.md`（分别是 02、03 与 lead 的范围）。需要改别处时先报给 lead。

## Comments
### 简报（server，ticket 01 完成）

**状态**：完成。测试、覆盖率门禁、typecheck 全绿；只读承诺未破——全仓库唯一写文件的路径仍是 `src/state.ts` 的 `writeState`，没有新增任何写规则文件的代码。

**改动**
- `src/state.ts`：`version` 升 2、新增 `overrides`（`ManagerState:29`、`defaultState:71`）；`readState:149` 在 `:158` 把 v1 的 `disabled[K]` 逐 path 迁成 `overrides[K][path] = 'off'`（显式 v2 值优先），损坏/超限/异常仍回 `defaultState`；`writeState:212` 只写 v2，`disabled` 只存在于读取类型 `StoredState:94` 与 `readDisabled:109`。
- `src/rule-state.ts`（新）：`overrideFor:24`（scoped-then-bare；scoped map 存在即由它单独决定，空 map 不回落 bare，清除覆盖因此不会复活旧 bare `off`）、`applyOverride:52`（`off`→`null`；`always|requested`→改写 `type` 且 `enabled: true`；无覆盖原样返回）、`withOverride:72`、`demandedPaths:93`、`withoutDemanded:110`。
- `src/index.ts`：`parseAction:180`（`:193` 新增 setRuleState，与旧动作同处校验）、`toRow:230`（`:240`/`:282` 用 `applyOverride` 与 `attachedNow(effective, …)` 填 `override`/`effective`/`disabledBy`/`attached`）、`isActive:299`、`buildEntry:560`（`:567` 收集 `demanded`）、`applyAction:858`（新动作走 `withOverride`，旧 `setRule` 仍是 off/null 两态）、`snapshot:812` 与 pre-step `:1036` 传 `withoutDemanded(...)`：注入、计费、行数据三处口径一致。
- `src/panel.ts`：`RuleRow:136` 紧跟 `type` 增 `override: RuleOverride | null` 与 `effective: RuleType | 'off'`；`RulesAction:363` 在 `setRule` 与 `setEntry` 之间增 `setRuleState:369`。
- 测试：新增 `tests/rule-state.spec.ts`（29 条：四态 × 文件三态矩阵、scoped-then-bare、附着与 `off` 压制、demanded/withoutDemanded、withOverride）；`tests/state.spec.ts` 全面改 v2 并加迁移 describe；`tests/entry.spec.ts` 加两条宿主接缝用例（显式按需不被附着升级、frontmatter 停用可被覆盖成常驻）并更新行字段集与写入断言；`tests/integration/real-project.mts` 改走 `applyOverride`。

**验证**：`npx vitest run` → 26 files / 934 passed；`npx vitest run --coverage` → 每文件 statements/lines/functions 100%（无 threshold 报错，branch 97.88% 不在门禁内）；`npx tsc --noEmit` 干净。`npm run check` / `build` / `scripts/delivery-check.mts` 按分工留给 lead。

**取舍与越界（lead 已批准 m00132）**
- `src/client/group.ts:397` 加一行 `if (action.action === 'setRuleState') return payload`（四态乐观更新归 ticket 02），并在 `tests/gaps.spec.ts` 加一条直通用例；另给四个既有 `RuleRow` 工厂补 TS 必填字段 `override`/`effective`（机械改动，行为断言未动）。这是本 ticket 的全部越界。
- 未改面板 UI，因此未刷新 `docs/panel.png`、`docs/panel-dark.png` 与浏览器快照（界面属 ticket 02）。
- `always|requested` 覆盖会强制 `enabled: true`：frontmatter 停用的规则被覆盖成常驻后 `active` 为真、`disabledBy` 为 null，而 `RuleRow.enabled` 仍如实报告文件的 `enabled: false`（`type` 也不改写，面板可显示「文件里是 X」）。

**给 ticket 02 的精确契约**
- 动作：`{ action: 'setRuleState'; key: string; path: string; state: RuleOverride | null; scope?: 'user' | 'project' }`；`state: null` 表示还原（清除覆盖），`key` 是 sourceKey，`path` 是规则文件绝对路径，`scope` 给定时按该 tier 写入。旧 `setRule` 仍被接受但面板不要再发。
- 行数据：`override` 取 `'always'|'requested'|'off'|null`（null = 无覆盖，跟随文件）；`effective` 取 `'always'|'requested'|'manual'|'off'`（`manual` 只来自文件本身；覆盖生效时 `effective` 等于覆盖值）。来源关闭时 `disabledBy` 仍是 `'source'`；文件停用且无覆盖时 `'frontmatter'`；被面板关掉时 `'state'`。
- `RuleRow.attached` 已按生效后的 type 计算，显式覆盖成按需的路径不会出现在传给 render/cost 的 attached 集合里，前端不会把它当常驻计费或显示「已附着」。


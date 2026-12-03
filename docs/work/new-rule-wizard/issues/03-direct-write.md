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

### 2026-12-03 lead —— 预检与回滚落地时的两处措辞修正

- 拒绝码 `outside-target` 已退役：`writeTargets` 重算落点、`fileNameFor` 拒绝分隔符与 `..`，构造上写不出落点之外的路径，那段守卫没有任何输入能到达，按覆盖率门禁的哲学删除（`src/rule-create.ts`，见 vitest.config.ts 的注释）。拒绝码集合里不再有 `outside-target`。
- 回滚失败不再返回拒绝对象：`createRules` 回收失败会让整个调用 reject（`await Promise.all(made.reverse().map((path) => unlink(path)))`）。返回 `{ ok: false }` 会被读成「什么都没写」，而那时磁盘上可能留着半批文件。宿主动作接线按异常处理，不要当作 refusal。
- 新增用例：`tests/rule-create.spec.ts` 的 `refuses the batch when the nearest ancestor cannot be written`（只读祖先：Windows 的只读属性与 Linux 的 444 都让 `access(W_OK)` 失败，root 用 `it.runIf` 跳过）；回滚用例补了 `refusal.sourceKey === 'agents'`。
- 回滚现在也收目录：真机车道（`tests/e2e/create-rule.mts` 的 D 场景）首跑时发现整批回滚只 `unlink` 文件，把本次 `mkdir` 出来的空目录留在盘上（`.cursor`、`.cursor/rules`），与「回到调用前」不符。`src/rule-create.ts` 新增 `makeDirectory()`：先沿 `dirname` 向上把每个尚不存在的目录按 deepest-first 记下来，再 `mkdir -p`；回滚时逐层 `rmdir`，非空就吞掉失败（别人往里放了东西时它已经不归本次调用回收了）。两侧各有一条具名用例（`rolls back the files it made…` 断言 `.cursor` 也不在了、`keeps a directory that was already there when it rolls back` 断言预先存在的空目录一个不动）与一次变异实验把着（docs/plugin-testing.md 6.3 的第 23、24 次）。
- 真机新建车道已就位：`npm run test:e2e:create`（`tests/e2e/create-rule.mts`，同一套 launcher 推导与本地 stub）真会话 4 次、checks 60/60、EXIT=0；场景 A 新建后真会话读到常驻正文与按需目录行、B 跨会话多轮、C 目标已存在 → `exists` 且字节未变、D 整批回滚、E 新建的文件被四态覆盖接管（覆盖成 off 后不出现，回 always 又出现，规则文件字节不变）。
- **宿主侧 createRules 动作仍未接线**：`src/index.ts` 的写路由目前只认 `previewRule` / `setEntry` / `setSource` / `setRuleState`，所以车道驱动的是 `createRules()` 函数本身。接线完成前，这条车道证明的是模块行为，不是面板按钮。
- 计数已收尾重算（2026-12-03）：29 个 spec 文件 / 1094 个用例（1093 passed + 1 skipped 符号链接用例），`tests/panel-wizard.spec.tsx` 48 例、`tests/entry.spec.ts` 75 例；全量残留分支 2090/2161（96.71%），语句/行/函数 per-file 100%。

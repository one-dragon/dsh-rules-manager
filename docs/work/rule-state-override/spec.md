# Spec: 规则状态的用户覆盖层

Slug: `rule-state-override`

## Problem Statement

插件把每条规则判成常驻 / 按需 / 停用，判定依据**只有规则文件里写了什么**。面板每行只有一个开关：要么完全按文件声明的样子生效，要么整条关掉（写进 `state.json` 的 `disabled`）。用户想把一条「按需」的规则改成「常驻」（或反过来），今天只能去改规则文件的 frontmatter —— 而那个文件往往属于别的工具（CodeBuddy / Cursor / Claude Code…），改完之后两个工具看到的东西就不一样了。

症状：一个只用 DSH 开发的项目，想让某条规则常驻，既不知道该改哪个字段，也不愿意动别的工具写的文件；反过来，想临时把一条常驻规则降级成按需，面板上无处可点。

## Solution

面板里给每条规则一个四态选择：**跟随文件 / 常驻 / 按需 / 停用**。覆盖值只写 `state.json`，任何规则文件的字节都不变（只读承诺不变）。四态的生效规则：

- **跟随文件**（无覆盖）：按文件声明，行为与今天完全一致，文件作用域附着照旧。
- **常驻**：正文整段进注入块，成本按常驻计。
- **按需**：只进索引行，正文靠 `read_rules`；**显式按需覆盖压过文件作用域附着**（用户明说按需，就不因触碰文件而升级）。
- **停用**：哪都不去，等价于今天的开关关闭，面板显示「你在面板上停用」。

优先级从高到低：来源开关关闭（整源不生效，控件置灰）> 显式覆盖 > 文件声明 + 附着。

## User Stories

1. 作为用户，我想把一条按需规则改成常驻，以便不必等 agent 猜到要调 `read_rules`。
2. 作为用户，我想把一条常驻规则降成按需，以便省下每次请求的正文成本。
3. 作为用户，我想停用一条规则，同时规则文件保持原样。
4. 作为用户，我想看到「文件里写的是 X，你覆盖成 Y」，并能一键还原成跟随文件。
5. 作为用户，我不想改别的工具写的规则文件，也不想让两个工具看到不一致的内容。
6. 作为用户，我想让覆盖在重启与换会话后仍然生效。
7. 作为用户，我想在面板上看出是谁定的：来源关的 / 文件里关的 / 我关的。

## Implementation Decisions

1. **State v2**：`ManagerState.version` 由 1 升到 2，新增 `overrides: Record<string, Record<string, RuleOverride>>`。外层键沿用 `scopedKey(sourceKey, scope)`（保留现有 scoped-then-bare 优先级），内层键是规则文件的绝对路径（与今天 `disabled` 的键一致），取值 `'always' | 'requested' | 'off'`。`disabled` 只保留在**读取**路径上用于迁移 v1 文件：读出后把 `disabled[K]` 的每个 path 转成 `overrides[K][path] = 'off'`；写回只写 v2。
2. **唯一生效函数**：新模块 `src/rule-state.ts` 导出 `RuleOverride` 与 `overrideFor(state, key, path, scope)`（scoped-then-bare，无覆盖给 `null`）、`applyOverride(rule, state): Rule | null`（`off` → `null`；`always`/`requested` → 返回改写 `type` 且 `enabled: true` 的副本；无覆盖 → 原样返回，frontmatter 停用的规则仍由 render 跳过）。
3. **注入与计费**：`src/index.ts` 组装注入列表与成本列表时统一走 `applyOverride`，替掉今天分散的 `isRuleDisabled` 过滤（`:257`、`:514`）。被显式覆盖成按需的规则，其路径要从传给 render 的 `attached` 集合里剔除，附着不得升级它。
4. **面板数据**：`RuleRow` 保留 `type`（文件声明，用于展示「文件里是 X」）与 `disabledBy`，新增 `override: RuleOverride | null`、`effective: RuleType | 'off'`。
5. **动作**：`RulesAction` 新增 `{ action: 'setRuleState'; key: string; path: string; state: RuleOverride | null; scope?: 'user' | 'project' }`，`null` 清除覆盖。旧动作 `setRule` 保留以兼容旧客户端，但面板不再发它。
6. **界面**：每行的开关换成四态下拉（复用 `.dshrm-select`），显示当前生效状态；有覆盖时给出「文件里是 X」与「还原」；来源关闭时置灰。frontmatter 停用的规则**可以**被覆盖成常驻（这正是覆盖层的意义），来源关闭的不行。
7. **只读承诺**：本 spec 不新增任何写规则文件的代码路径，`scripts/delivery-check.mts` 的只读断言不变。
8. **文档**：两份 README 的设置/面板章节补四态说明；`README.zh-CN.md:40` 的对比行保留「没有编辑器」（仍然成立），补一句「规则状态的覆盖只写 `state.json`」。新建 `GLOSSARY.md` 与 `docs/adr/0001-rule-state-overrides.md`。
10. **覆盖键按规范化拼法存储与查找**：`src/state.ts` 导出 `overrideKey(path)`（`normalize()` 之后把分隔符折成 `/`，Windows 上折平大小写，空字符串保持空），读入 `state.json` 时用它重写键；`overrideFor` 先查规范化键、再查原样写法（兼容 0.2.0 写出的文件）；`withOverride` 写规范化键，并删除同一文件的其它等价拼法（消除时同样），免得被清掉的覆盖从另一种拼法复活。解析成不同字符串的别名（8.3 短名、symlink、subst 盘）仍是两个键，本轮不处理。
9. **读路径只认纯对象**：`overrides` 本身与它下面的每个 tier 都必须是非数组的对象，数组即使 `typeof [] === 'object'` 也一律丢弃（`readOverrides` 与 `readDisabled` 的守卫一致）。放任数组会有两种后果：空数组被当成「本 tier 无自有覆盖」这个**已存储的决定**，从而挡掉同路径的 legacy bare 键；含合法档位的数组则按下标造出一条键为 `"0"`、永远匹配不到绝对路径的覆盖。

## Testing Decisions

- 纯模块穷举（`tests/rule-state.spec.ts`）：scoped-then-bare、四态 × 文件三态 × 附着组合、`off` 压过附着、`always` 压过 frontmatter 停用。
- state 迁移（`tests/state.spec.ts`）：v1 文件（含 `disabled`）读成 v2 `overrides`；损坏与超限回退不变；写回只写 v2。
- 宿主接缝（宿主侧既有套件）：注入列表与成本列表按覆盖走；`attached` 集合被正确剔除。
- 面板（`tests/panel-ui.spec.tsx`、`tests/panel-interactions.spec.tsx`）：四态下拉渲染、发 action 的载荷、置灰条件、还原。
- 畸形 state（`tests/state.spec.ts` 的 `hostile state.json on the v2 read path`）：非法档位值（`banana`/`true`/`null`/`{}`）、非对象与数组 tier、数组 `overrides`、非绝对路径键、未知 scope 前缀、恰好 1 MiB、5,000 条覆盖、v1 迁移含 scoped 键、空 tier 落盘往返。
- 路径拼法（`tests/rule-state.spec.ts` 的 `overrideKey — one file, several spellings`）：折分隔符与点段且幂等、空键保持空、大小写只在 Windows 折平（`process.platform === 'win32'`）、跨拼法命中、旧拼法兼容、写入规范化并丢弃被替换的拼法、清除两种拼法；`tests/state.spec.ts` 断言读入时规范化，但仍然不校验路径是否可用。
- 真机（`tests/e2e/override-state.mts`，`npm run test:e2e:override`）：真无头会话加本地 OpenAI 兼容 stub，逐档断言模型收到的注入块，另有一条中途改 `state.json` 后由 `--session-id` 接管、注入块随之变化的用例。
- 覆盖率门禁是**每文件 100%**，新分支必须有测试。
- 面板截图（`docs/panel.png`、`docs/panel-dark.png`）由 `npm run panel:shot` 重新生成；浏览器逐字节快照按仓库既有方式刷新，并在 ticket 的 `## Comments` 里记下改了哪些文件。

## 已知不做

- 不改写任何规则文件。新建或编辑规则文件留给后续 spec（`issues/04-new-rule-wizard.md`），且是否放弃只读承诺要用户明确决定。

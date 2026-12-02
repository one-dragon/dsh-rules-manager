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

实现（面板半边：只发动作，绝不写规则文件）：

- `src/client/index.tsx`：行级 iOS 开关换成四态 `<select class="dshrm-select dshrm-state-select">`（跟随文件 / 常驻 / 按需 / 停用），带 `aria-label`（含规则名与档位）与 `title`；有覆盖时给「还原」按钮（`.dshrm-reset`，只发 `state: null`）；覆盖存在或来源关闭时显示「文件里是 X」（`.dshrm-file-says`）。`toggleRule` 改名 `setRuleState`，发 `{ action: 'setRuleState', key, path, state, scope }`，不再发 `setRule`。来源级开关保持原样（`role="switch"` + `switchSource`）。
- `src/client/styles.ts`：新增 `.dshrm-state` / `.dshrm-state-select` / `.dshrm-reset` / `.dshrm-file-says`，沿用既有 CSS 变量与 `.dshrm-select` 的语言，未引新依赖。
- `src/client/group.ts`：`optimistic()` 的 `setRuleState` 分支换成真的四态更新（替掉 ticket 01 留下的那条空转分支）；新增纯函数 `outcomeOf(file, override, sourceOn)`，复刻宿主 `toRow` 的 `effective/disabledBy/active` 优先级（来源关闭 > 覆盖 > 文件声明），外加 `choiceOf` / `overrideOf` 两个「控件值 ↔ 覆盖」的映射。`statusOf` / `noteKeyOf` 改读 `effective`：有覆盖的行必须落进覆盖后的桶，说明文案也要跟着换。
- 测试：`tests/panel-ui.spec.tsx`（静态标记：四态与跟随文案、置灰条件、覆盖显示、还原按钮）、`tests/panel-interactions.spec.tsx`（交互：四个选项各发什么、还原发 null、置灰只在「该行正在写」与「来源关闭」时）、`tests/gaps.spec.ts`（乐观更新语义，以及 `outcomeOf` 对宿主 `applyOverride` 的全组合一致性）。
- 快照：`tests/browser/panel.snapshot.html`（唯一改动的快照文件；82333 bytes，六张快照 23896 / 13375 / 13548 / 3681 / 13548 / 13548 bytes）。`tests/browser/harness.html` 与 `tests/browser/panel.browser.mts` 随之驱动新控件：用原生 value setter + `change` 事件（React 的 value tracker 会吞掉直接赋值），并加了一条「把 select 的当前值读回来」的断言——序列化出的 innerHTML 不带 `selected` 属性，只有读回属性值才能证明控件真的停在 pin 上。
- 截图：`docs/panel.png`、`docs/panel-dark.png` 由 `npm run panel:shot` 重新生成（880x1787 css px @1.5x）。图里 14 行都带四态控件；来源关闭的两行控件置灰、但仍显示覆盖值与「文件里是 按需加载」。

与票据正文的偏差（都记在这里）：

1. **文案没进 `locale/*.json`。** 两份 locale 文件在交付检查里被限定为 catalog 元数据：`scripts/delivery-check.mts` 要求 `meta` 只有 `title`/`description`/`detail` 三个键，且两份文件的 meta 键集合必须相等。四态标签与「还原 / 文件里是 X」实际生效的字典是 `src/client/index.tsx` 的 `TEXT.en` / `TEXT.zh`（该文件 :1317 的注释也写明 locale 文件只放 catalog 元数据），那里才是 `resolveText` 会去取的地方。英文用词与 README 对齐：Follow file / Always / On demand / Disabled / Reset / the file says …；中文固定「跟随文件 / 常驻 / 按需 / 停用」「还原」。
2. **frontmatter 停用的行现在可以改。** 旧行级开关把 `disabledBy === 'frontmatter'` 也一并禁用；spec 的 Implementation Decisions 第 6 条要求「文件里写了 `enabled: false` 的行可以被覆盖成常驻，只有来源关闭不行」。现在只有「该行正在写」与 `disabledBy === 'source'` 会禁用控件。原来断言 frontmatter 行置灰的用例已换成保护新行为的用例。
3. **`scripts/panel-shot.mts` 的夹具字段**（lead 批准的两处机械改动）：`shotRule()` 加 `override: null`，并在夹具没写 `effective` 时按该夹具自己的 `type` 补齐（不是一律 `always`）；`large-file-optimization` 与 `project-conventions` 加 `override: 'off', effective: 'off'`，与它们 `disabledBy: 'state'` 的语义一致。截图逻辑、主题与断言未动。
4. **`scripts/delivery-check.mts:650` 是过期的回归断言**：它原本要求 `src/client/index.tsx` 里出现 `action: 'setRule'`，与本票据「面板不再发 setRule」直接冲突，`npm run verify` 因此一度报 `BAD [文本检查] 行级开关调用 setRule`。该行不在本票据写范围，已由 lead 改成 `setRuleState`（并在旁边注明旧动作仍被宿主接受、但客户端不许发）。没有为了绕开文本检查而塞进不会被执行的旧动作字符串。
5. 观察到的 1 次不可复现 flake：`tests/state.spec.ts > state v2 migration > turns every v1 disabled path into an off override and leaves the rest alone` 在某一轮全量跑里失败且未打印断言文本；随后 3 次单文件跑 + 1 次全量跑都通过。该文件属宿主侧、不在本票据范围。
6. **一处诚实的重复**：`tests/gaps.spec.ts` 的全组合一致性用例里，`effective` / `active` 是与宿主真 `applyOverride` 对拍的，但 `disabledBy` 的优先级表达式是 `src/index.ts` `toRow`（:245-249）的第三份拷贝（客户端 `outcomeOf` 里那份）——用例自己在测试里按同一优先级算出期望值，而没有调用宿主自己的那段逻辑。所以宿主若改了优先级而客户端不改，这条用例不会红。宿主侧的优先级目前由既有用例钉住（`tests/panel-ui.spec.tsx` 的三种 disabledBy 文案、`tests/entry.spec.ts`）。本轮接受这份重复，不为此新增导出。

# 01 —— 规则写入规格模块（生成侧）

- **Status:** ready-for-agent
- **Type:** task
- **Spec:** `docs/work/new-rule-wizard/spec.md`

## 要做的

新增 `src/rule-spec.ts`，把 22 种约定的「怎么写」变成数据与纯函数，**不写盘**：

- `writeTargets(sourceKey, scope)`：该来源在该作用域下可写的落点（**绝对目录**、扩展名与后缀），数据必须从 `SOURCES` 派生，不得另抄一份路径表。只出目录型落点：十处单文件根不进候选（2026-12-03 用户决定整类不做，见 spec），某个来源若只有 file 型落点就整个不进 `writeSources()`（实测没有这种来源）。
- `availableStates(target)`：这个落点能表达哪几档，取值是 `'always' | 'requested' | 'off'`（S9 只有常驻、S5 没有常驻、augment 用户级只有常驻与停用……）。
- `renderRuleFile(target, input)`：逐字节内容（frontmatter + 正文），族内一致，族间按 spec 的表。
- `fileNameFor(target, input)`：文件名**由用户在界面上可改**（默认取标题），函数负责规范化与校验（路径分隔符、`..`、Windows 保留名、长度上限），并按落点强制扩展名（Cursor `.mdc`、Copilot 的 instructions 目录 `.instructions.md`、其余 `.md`）；用户改名导致扩展名不被该落点接受时返回可展示的错误，不静默生成。
- `src/panel.ts` 只新增类型与契约字段（家族、落点、可用档位），供客户端使用。

## 验收

- spec 的 Testing Decisions 前三条全绿：每族一条 golden、22 个来源的落点/后缀/档位断言、文件名越界拒绝。
- 文件名可改：默认来自标题；非法名（分隔符 / `..` / Windows 保留名 / 超长）与不被落点接受的扩展名都返回错误，不生成。
- `npm run typecheck` 与 `npm run test` 通过；覆盖率门禁（每文件 100% 语句/行/函数）通过。
- 只读承诺原样：本 ticket 不新增任何写规则文件的路径，`scripts/delivery-check.mts` 不动，`npm run verify` 保持 0 处问题。

## 范围

`src/rule-spec.ts`（新）、`src/panel.ts`（仅类型与契约）、`tests/rule-spec.spec.ts`（新）。**不要碰** `src/client/**`、`locale/**`、两份 README、`docs/adr/**`、`scripts/delivery-check.mts`、`docs/work/release-and-outreach/map.md`。需要改别处时先报给 lead。

## Comments

- 2026-12-03 实现回报（wizard-spec-module）：`src/rule-spec.ts` 499 行 / `tests/rule-spec.spec.ts` 47 例落地；范围例外一处——`docs/testing.md:49` 与 `docs/plugin-testing.md:119` 的 spec 文件数 26→27、用例 971→1018，是 `scripts/delivery-check.mts:154`、`:158` 自己要求的同步（不 bump 就红），已报 lead 认可。
- 2026-12-03 lead 裁决（对实现者报上来的五处 spec 矛盾）：① **aiassistant（S8）保留**。`src/classify.ts:53-67` 把 `'always on'` 收进 `KNOWN_TYPES`，原文写的是该厂商文档**链接的那份示例规则文件**带 `type: always on` 与 `pattern`；`src/parse.ts:368-374` 同样认这几个词。之前 `src/scan.ts` 里「the page documents no frontmatter vocabulary」那句与它冲突，已改成「页面正文只讲 IDE 控件，示例文件带这两个字段」。S8 的渲染因此不动。② **S4 改掉了**：claude 与 cline 只文档化 `paths` 这个 YAML 列表，没有 `alwaysApply`，也没有「手动」这种文件状态；原先 S4 的 `manual = alwaysApply: false` 会写出一个厂商忽略、开新会话照样常驻的文件。现在 S4 = 常驻（无 frontmatter）/ 按需（`paths:` + 每行一个 glob，必填），`availableStates` 拒绝第三档。③ **S2 的 devin / windsurf 保留**：家族词表从 `SOURCES` 推不出来是已知的，`FAMILY_OF_SOURCE` 手写本就是这个模块的设计；已把厂商页 URL 写进注释。④ **后缀**：默认 `.md`（Cursor `.mdc`、Copilot instructions 目录 `.instructions.md`），用户自带后缀时按 `SOURCES.extensions` 校验，接受实现者的裁决。⑤ **`writeTargets(sourceKey, scope, projectRoot = null, env = process.env)`** 两个默认参数接受，签名比 ticket 宽是有必要的。
- 2026-12-03 lead 改建（用户 m02676 决定后）：档位由 `RuleType`（always/requested/manual）改成新建专用三态 `'always' | 'requested' | 'off'` —— 常驻 / 按需 / 停用，「手动」不再是可新建的档位。停用统一写文件里的一行 `enabled: false`（各族一致，不再用 `alwaysApply: false` / `trigger: manual` / `inclusion: manual` / `type: manual`）；S9 的五个纯 markdown 约定只能常驻（写围栏会被厂商当正文读），界面要写明建好之后可以用行上的四态控件改成按需或停用。`RuleWriteTarget` 去掉 `kind` / `canCreateStandalone` / `reason`，`path` 现在就是绝对目录；`fileTarget()` 删除；`writeSources()` 的 `userScoped`/`projectScoped` 改由只数目录字段的函数算出（windsurf 的用户级因此变成 `false`，它用户级只有 `global_rules.md`）。测试跟着改：逐族 golden 的第三态改成 off、22 行表跟着改，新增「十处单文件根不出现在任何来源任何作用域的落点列表」与「来源报的 scope 必须有落点支撑」两组断言。实测 `npx tsc --noEmit` exit 0、全量 27 文件 / 1021 例通过。
- 2026-12-03 lead 复核后改动：`src/rule-spec.ts` 新增 `pathsRows()` 并重写 S4 分支与 `availableStates`；`src/scan.ts` 的 aiassistant 注释；`tests/rule-spec.spec.ts` 的 S4 golden、claude/cline 档位、两条 `paths` 用例。复核结果：`npx tsc --noEmit` exit 0、`tests/rule-spec.spec.ts` 48 例通过、全量 27 文件 / 1019 例通过。

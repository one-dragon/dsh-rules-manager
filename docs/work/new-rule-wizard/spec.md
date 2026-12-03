# Spec: 新建规则向导

Slug: `new-rule-wizard`

状态：可行性分析完成，四条决定已由用户拍板（2026-12-03，见「用户已定」）。**第一段（生成 + 复制）在做；第二段（插件直接新建）已获准，按 ticket 顺序排在生成侧之后。单文件根整体不做**（第二批决定：向导里不出现、不置灰、不追加）。

## Problem Statement

用户想新建一条规则时的现状（原话见 m02537）：得自己找到那个工具的项目目录或用户目录，自己想文件名，自己写 frontmatter —— 而 22 种 agent 约定的字段名和三态取值几乎每三家就不一样（`alwaysApply` / `trigger` / `inclusion` / `type` / `applyTo` / 有些约定干脆没有词）。写错不报错，只是静默不生效：`.agents/rules` 少了 `trigger` 直接被判为非规则（`src/classify.ts:147-156`），Cursor 目录里放 `.md` 被忽略（`src/scan.ts:56-59`），Copilot 的 `.github/instructions/` 里文件名不以 `.instructions.md` 结尾同样被忽略（`src/types.ts:137-143`、`README.md:74`）。

用户还要求写入时能**按同类规格分组多选**：同一条规则想同时落到几个字段词相同的工具目录下，不该重复填表。

## Solution

分两段，承诺边界不同。

**第一段：生成 + 复制（不改承诺，可先做）**
面板里给一个「新建规则」入口：先选约定（默认 `.agents`），按该约定的词表渲染表单（名称 / 用途 / 正文 / 档位 / 可选 glob），实时预览**将生成的完整文件**（落点绝对路径 + 逐字节内容），再给三个动作：复制内容、复制路径、在文件管理器里显示目标目录。用户自己粘贴保存。这一段的承诺一个字都不用改 —— 插件仍然不写任何规则文件。

档位只有三个：**常驻 / 按需 / 停用**（`always` / `requested` / `off`）。停用写成文件里的 `enabled: false` —— 那是本仓库解析器认的键（`src/parse.ts:311`），也是 CodeBuddy 自己的 `.mdc` 已经在用的键。它不再多写一个状态键：同一份草稿选常驻与选停用，只差这一行。厂商若不认这个键、仍会在自己的 IDE 里加载该文件，面板在选项旁直说（本插件注入 DSH 的这一侧，停用是确定的）。

候选落点只有**目录型**：一个目录里一个新文件一条规则。单文件根（下节的十处）不在列表里，整个来源也不会因为「只有单文件根」而被删掉 —— 实测 22 个来源没有一个只有单文件根。

**第二段：插件直接新建（改承诺，等用户定）**
在第一段的表单上多两个选择：落点（当前项目 / 全局）与多选（按生成家族分组）；确认后由宿主新建文件。硬约束（不可配置）：只新建、**绝不覆盖**（目标已存在一律拒绝，用 `wx` 打开）、**绝不修改**任何已有文件的字节、不删不移、写前把全部目标预检一遍，任一不可写就整体不写。

**为什么第二段不等于「毁掉只读承诺」**：`docs/adr/0001-rule-state-overrides.md:26` 否掉的是「直接改写规则文件」——每次开关都替你重写已有文件并留备份的那条路。用户设想的是另一件事：他明确点了「新建」，插件才写一个**新的**文件，且永不回头动它。承诺该据此重述，而不是继续写「绝不写入任何第三方目录」（`README.zh-CN.md:48`）——那句话在第二段落地后就是假的。

## 可行性结论（逐条回答 m02537）

1. **先选工具、默认推荐 `.agents`** —— 可行，默认也站得住。`.agents` 是 22 种里唯一的非厂商标准（DSH 共享 agents 根，`src/scan.ts:86-94`、`README.md:54`），不绑定任何一家 IDE。两条硬约束：它的扫描是**平坦**的（`flat: true`，`src/scan.ts:94`），写进 `.agents/rules/<子目录>/` 的文件永远不会被读到，必须落在根级；它是**严格来源**（`requiresTrigger`），生成内容必须带 `trigger:`，否则整条被丢弃。好消息：它与 antigravity / devin / windsurf / qoder 同属一个生成家族（S2），同一份内容能直接落到这几家。
2. **按该工具规格渲染表单** —— 可行。数据就是一张 22 行表，按「同一份输入生成的 frontmatter 逐字节相同」归成 **9 个家族 + 1 个内网变体**（见下表）。表单字段由家族决定，落点由来源决定。
3. **直接写入（全局 / 当前项目）** —— 技术上没有拦路虎（宿主已有 `writeState` 那样的原子写与 symlink 守卫可照搬），成本全在承诺与闸门上（见「对只读承诺的影响」）。
4. **复制，让用户自己去建** —— 可行，且**完全不碰承诺**。仓库今天没有任何剪贴板实现（全仓只有两处无关的 `navigator.` 命中），需要新写：`navigator.clipboard.writeText` 为主，`<textarea readonly>` + `document.execCommand('copy')` 兜底。「在文件管理器里显示」有官方 seam：`SessionOpenWorkspacePathRequest` 支持 `action: 'reveal'`（`docs/subsystems/session.zh.md:843`），另有 `workspacePathApplications({ path })`（:845）。这套 API 在官方文档里成立，但**本插件客户端能否调用还没验证** —— ticket 02 先用一个 spike 探明，探不到就退化成「复制路径」。
5. **分组多选** —— 可行，但多选要被两道筛子过滤，否则会给出点不动的选项：**档位**（S9 的五个纯 markdown 约定只能常驻；S5 Copilot 没有文档化的常驻键）与**落点**（junie / amazonq / tabnine / continue / lingma / aiassistant 没有用户级；trae-cn / qoder-cn / antigravity 没有项目级，它们的项目级目录属于 trae / qoder / agents；windsurf 的用户级只有 `global_rules.md`，所以它在用户级无落点）。UI 上按家族分组勾选，缺档位或缺落点的成员置灰并写原因。

## 逐来源的写入规格

| 家族 | 词表 | 常驻 | 按需 | 停用 | 成员 |
| --- | --- | --- | --- | --- | --- |
| S1 | `description` + `alwaysApply` | `alwaysApply: true` + `description` | `description` | `enabled: false` | codebuddy、cursor、trae、trae-cn |
| S2 | `trigger` + `description` | `trigger: always_on` | `trigger: model_decision` | `enabled: false` | agents、antigravity、devin、windsurf、qoder、qoder-cn |
| S3 | `name` + `description` + `alwaysApply` | `name` + `description` + `alwaysApply: true` | `name` + `description` | `enabled: false` | continue |
| S4 | `paths`（YAML 列表） | 无 frontmatter | `paths:` + 每行一个带引号的 glob（必填） | `enabled: false` | claude、cline |
| S5 | `applyTo` | 没有文档化的键 | `applyTo: <glob>` | `enabled: false` | copilot |
| S6 | `inclusion` | `inclusion: always` | `inclusion: fileMatch` + `fileMatchPattern` | `enabled: false` | kiro |
| S7 | `type`（Augment 拼写） | `type: always_apply` | `type: agent_requested` | `enabled: false`（用户级唯一的一行） | augment（用户级恒常驻） |
| S8 | `type: always on` + `pattern` | `type: always on` | `pattern: <glob>`（+ description） | `enabled: false` | aiassistant |
| S9 | 无词表（纯 markdown） | 整篇正文即规则，无 `---` 围栏 | 不可表达 | 不可表达（写围栏会被厂商当正文读） | roo、junie、amazonq、tabnine、lingma |
| S10 | `type: always \| requested \| manual` | 变体 | 变体 | `enabled: false` | 不是独立来源：`.codebuddy/rules` 里的内网版 family |

依据：`README.md:48-74`、`src/parse.ts:286-400`、`src/classify.ts:38-170`、`src/scan.ts:44-371`。有争议或有坑的几行单独核过厂商页面：S2 的 devin / windsurf 有 `trigger: always_on | glob | model_decision | manual`（https://docs.devin.ai/desktop/devin-local/customizations）；S4 的 claude 与 cline 只文档化 `paths` 这个 YAML 列表、没有 `alwaysApply`（https://docs.claude.com/en/docs/claude-code/memory、https://docs.cline.bot/features/cline-rules）——写一个厂商不认的状态键会得到一个「看着像按需、其实开新会话就常驻」的文件，所以 S4 的常驻就是「没有 frontmatter」；S5 的 copilot 用 `applyTo`（https://docs.github.com/en/copilot/how-tos/configure-custom-instructions/add-repository-instructions）；S8 的 aiassistant 页面的正文只讲 IDE 的 Rule type 控件，但该页发布的示例规则文件带 `type: always on` 与 `pattern`（`src/classify.ts:53-67`、`src/parse.ts:368-374`），本仓库按示例文件读，向导也按示例文件写。

**停用与 Kiro 的 `inclusion: manual`**：S6 的厂商词表里确实有一个 `inclusion: manual`，但那是「只有用户显式点名才用」，在本插件里读作**手动**档（进 `read_rules`，不进注入块），不等于停用。向导的停用一律写 `enabled: false`，各族一致。

**单文件根（十处）不进向导**：devin `~/.devin/global_rules.md` 与 `<project>/.devin/global_rules.md`、windsurf `~/.codeium/windsurf/memories/global_rules.md` / `.windsurf/global_rules.md` / `.windsurfrules`、copilot 的 `copilot-instructions.md`（用户级与项目级）、augment `user-guidelines.md` / `.augment-guidelines`、roo `.roorules`。文件根本身就是一个整条约定，扫到即整文件读、恒定常驻（`src/types.ts:123-134`、`src/scan.ts:651-659`）——「新增一条」在这里只能往共享文件里追加，性质与新建不同。用户 2026-12-03 决定整类不做（见下节）。

**其他落点限制**：
- 项目级需要 `.git`：`findProjectRoot` 向上找最近含 `.git` 的祖先，找不到返回 null，项目根全部不参与扫描（`src/scan.ts:714-732`、`:485-488`）→ 只能给用户级，或让用户挑目录。
- `resolveRoots` 只保留磁盘上**已存在**的根（`src/scan.ts:474-481`）→ 新建目录后要等下一次扫描才在面板里出现（会话内扫描缓存 5 秒，`RESCAN_INTERVAL_MS`）。
- `roo` 的按模式目录 `.roo/rules-{modeSlug}` 没建模、slug 不可枚举 → 不提供（`src/scan.ts:150-154`）。
- `codebuddy-intranet` 不是来源；`antigravity` / `trae-cn` / `qoder-cn` 的项目级归 `agents` / `trae` / `qoder`（`src/types.ts:59-61`、`src/scan.ts:275-286`、`:314-323`）。
- copilot 的目录还要过后缀筛（`*.instructions.md`）；cursor 只收 `.mdc`。

## 对只读承诺的影响（第二段落地前必须改完）

- `scripts/delivery-check.mts:586` 用正则断言宿主里不出现「写规则文件」的形状；`:204` 要求 `scan.ts` 里至少四处 `mutable: false`；`:205-207` 要求 `scan.ts` 不出现 `writeFile`/`mkdir`/`rm`/`unlink`/`rename`；`:579-584` 要求写操作只走 `writeState`。
- 五处 `source.mutable === false` 断言：`tests/agents-standard.spec.ts:86`、`:99`、`tests/rules-sources.spec.ts:272`、`tests/scan.spec.ts:166`、`:383`。
- 文案：`README.zh-CN.md:39`（对比表「是否改写规则文件：从不」）、`:42`、`:48`（「始终只读，绝不写入任何第三方目录」）、`:254`；`README.md:42`、`:46`（Read-only, always）、`:190-198`；`AGENTS.md` 硬性约定第一条；`docs/adr/0001-rule-state-overrides.md:26` 与 `:42`。
- 需要一份新 ADR（`docs/adr/0002-*.md`）显式取代 0001 里被否的那条选项，并把「新建 ≠ 改写」的理由写下来。
- 建议的新闸门（比口号可测）：① `scan.ts` 仍不得有任何写调用（原样保留）；② 规则文件的写路径只允许出现在新的写入模块里，且必须以 `flag: 'wx'`（O_EXCL）打开；③ 交付检查断言该模块里没有 `'w'` / `'a'` 打开规则文件、没有 `unlink` / `rename` / `rm`；④ 测试断言「目标已存在 → 拒绝且字节不变」。

## 用户已定（2026-12-03）

1. **第二段做，承诺按建议重述**（用户原话：「第一点我认同」）。措辞照用：「从不改写你已有的规则文件；只有你在向导里点下新建时，插件才会在你选定的目录创建一个新文件，重名即拒绝。」—— ADR 0002、两份 README、AGENTS.md 与交付检查都按这句改。
2. **单文件根整体不做**（用户原话：「对 第二点不做  这种不要 就是那种可以创建多个规则 并且能设置是否全局常驻 或者按需 或者永不这种的 不要像AGENTS.md 那种的」）。向导里不出现、不置灰、不追加，也不给「复制进共享文件」的次等入口；那几个来源的**其他**落点照常可用。已存在的这类文件仍然照常被扫描、照常在面板里设四态。
3. **默认值采纳，但文件名可在插件里改**（用户原话：「可以在插件里改规则文件命吧」）。表单给一个可编辑的文件名输入框，默认取标题；插件负责规范化与校验，扩展名按落点强制（`.agents` / Claude 等 `.md`、Cursor 强制 `.mdc`、Copilot 的 instructions 目录强制 `.instructions.md`），用户改名后若扩展名不被该落点接受，就地报错，而不是静默生成一个读不到的文件。
4. **档位是常驻 / 按需 / 停用**（同一句原话里的「全局常驻 或者按需 或者永不」）。停用写文件里的 `enabled: false`，「手动」不再是新建时的选项；S9 的五个纯 markdown 约定只能常驻，界面写明「建好之后可以在这一行用四态控件改成按需或停用（那只写 state.json）」。

### 单文件根是什么，为什么不做（回答「第二点我没看到这个是啥」→「这种不要」）

22 种约定里多数是「一个目录，目录里一个文件一条规则」。有 6 家不是：它们把某条约定固定成**一个具名文件**，文件名本身就是声明的一部分 ——

- Devin / Windsurf 前身：`~/.devin/global_rules.md`、`<project>/.devin/global_rules.md`（永远生效）
- Windsurf (legacy)：`~/.codeium/windsurf/memories/global_rules.md`、`<project>/.windsurf/global_rules.md`、`<project>/.windsurfrules`
- GitHub Copilot：用户级与 `<project>/.github/copilot-instructions.md`
- Augment Code：`~/.augment/user-guidelines.md`、`<project>/.augment-guidelines`
- Roo Code：`<project>/.roorules`（`.roo/rules` 目录的后备）

这类文件被扫描时是**整文件当一条规则**读、恒定常驻。所以在它们身上「新建一条规则」不是一个动作：新内容只能**追加进那个已有内容的文件**。追加 = 修改你已有的文件（还可能改坏别人写进去的字），与「新建一个属于你的新文件」不是一回事。用户 2026-12-03 决定整类不做：连「置灰 + 复制」这种次等入口也不要，向导只列能独立新建文件的目录。已存在的这类文件照常扫描、照常在面板里设四态。

实测（`writeTargets` 遍历 22 个来源）：**没有任何来源只有单文件根** —— 18 个来源只有目录，5 个是混合型（roo / devin / windsurf / copilot / augment），剔掉 file 型落点后每个来源都还有目录可用。所以来源列表仍是 22 个，只是 windsurf 在用户级没有目录（它的用户级只有 `global_rules.md`），面板不能把它标成有用户级落点。

## Testing Decisions

- 规格模块：每个家族一条 golden（同一份输入逐字节断言生成的头，含各族的停用行）；22 个来源逐个断言落点、扩展名/后缀与档位可得性（S9 只给常驻、S5 无常驻、六个来源无用户级、每个来源报的 userScoped/projectScoped 必须有落点支撑——windsurf 的用户级就是被这一条挡住的）。
- 单文件根：十处单文件根的路径在**任何**来源、任何作用域的落点列表里都不出现；同时断言行数仍是 10，证明它们还在被扫描（扫描与新建是两件事）。
- 冲突与越界：目标已存在 → 拒绝；文件名含路径分隔符 / `..` / Windows 保留名 / 超长 → 拒绝；项目根为 null 时不给项目级。
- 预检原子性：多目标里有一个不可写 → 全部不写，磁盘字节不变。
- 真机：复用 `tests/e2e/override-state.mts` 那套无头会话 + stub，新建一条规则 → 开一个新会话 → 断言注入块里出现它（这是唯一能证明「向导写的东西真会被 agent 读到」的方式）。
- 只读承诺的回归：第二段落地后，交付检查必须仍然拒绝「写已有规则文件」的任何形状。

## 不做

- 编辑 / 删除已有规则文件；单文件根（十处）任何形式的写入或追加；读写 `.agents/rules.json` 注册表（`src/scan.ts:82-83` 明说不读它）；`roo` 的 mode 目录；让用户任意指定落点（只在我们能证明会被扫描的根里写）。

## 依据

- 逐来源表格：`src/scan.ts:44-371`（`SOURCES`）、`README.md:48-74`、`src/parse.ts:286-400`、`src/classify.ts:38-170`、`src/types.ts:118-197`。
- 能力：`docs/subsystems/session.zh.md:843-845`（`SessionOpenWorkspacePathRequest` 的 `action: 'reveal'`）。
- 承诺：`docs/adr/0001-rule-state-overrides.md:26,42`、`README.md:42-46`、`README.zh-CN.md:39-48,254`、`AGENTS.md`、`scripts/delivery-check.mts:204,579-586`。

# Release 与收录台账

最后核对：2026-12-03（Asia/Shanghai）。数字与链接都是当场实测的响应，不是回忆。

这个文件回答三件事：发布进行到哪一步、还剩哪些对外动作、下一版什么时候发。它记录**状态**，不是 spec；一旦某个条目变成要动代码的工作，就按 `docs/agents/issue-tracker.md` 拆成 `issues/NN-<slug>.md`，这里只留指针。

## 当前状态

| 事项 | 状态 | 证据 |
| --- | --- | --- |
| npm 发布 0.2.0 | 2026-12-02 18:54（Asia/Shanghai）上线 | https://www.npmjs.com/package/@one-dragon/dsh-rules-manager ，`dist-tags.latest` = 0.2.0（0.1.0 于 2026-12-01 首发） |
| git tag v0.2.0 | 已推 | `git push origin v0.2.0`；上一版 v0.1.0 |
| GitHub Release v0.2.0 | 已建 | https://github.com/one-dragon/dsh-rules-manager/releases/tag/v0.2.0 |
| npm 发布 0.2.1 | 2026-12-03 11:22（Asia/Shanghai）上线 | https://www.npmjs.com/package/@one-dragon/dsh-rules-manager ，`dist-tags.latest` = 0.2.1；两条修复与真机车道见本表最后一行 |
| git tag v0.2.1 | 已推 | `git push origin v0.2.1`；上一版 v0.2.0 |
| GitHub Release v0.2.1 | 已建 | https://github.com/one-dragon/dsh-rules-manager/releases/tag/v0.2.1 |
| npm 发布 0.3.0 | 2026-12-03 20:38（Asia/Shanghai）上线 | https://www.npmjs.com/package/@one-dragon/dsh-rules-manager ，`dist-tags.latest` = 0.3.0；tarball shasum `4b399434499a1c5aa9c06ea8f3440a95ef8bf6ef`、770.3 kB / 16 files |
| git tag v0.3.0 | 已推 | `git push origin v0.3.0`；上一版 v0.2.1 |
| GitHub Release v0.3.0 | 已建 | https://github.com/one-dragon/dsh-rules-manager/releases/tag/v0.3.0 （body 4,261 字符，取 `CHANGELOG.md` 的 0.3.0 段；`make-release.py` 已参数化，传版本号即可） |
| npm 发布 0.3.1 | 2026-12-04 12:41（Asia/Shanghai）上线 | https://www.npmjs.com/package/@one-dragon/dsh-rules-manager ，`dist-tags.latest` = 0.3.1；tarball shasum `fcac9c98022a0baef7da5e45bfb06c555a634022`、777.5 kB / 16 files；发布提交 `613eb31`（修复 `4281985`），CI run 47267752980 success；两条修复与入口搬迁见本表「向导入口与两个真机缺陷」行 |
| git tag v0.3.1 | 已推 | `git push origin v0.3.1`；上一版 v0.3.0 |
| GitHub Release v0.3.1 | 已建 | https://github.com/one-dragon/dsh-rules-manager/releases/tag/v0.3.1 （body 取 `CHANGELOG.md` 的 0.3.1 段：`python D:/tmp-dshrm/make-release.py 0.3.1`） |
| 收录：awesome-dsh-plugin（26k★） | 已合并 | PR #20392 squash 为 `d8aa362b`，条目在 README 第 8153 行 |
| 收录：同一列表的卡片图标 | 等 check 与合并 | https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/20450 ，+1 行 |
| 收录：beancookie/awesome-dsh-plugin | 等 review | https://github.com/beancookie/awesome-dsh-plugin/pull/328 |
| 收录：freehul/awesome-dsh-plugin | 等 review | https://github.com/freehul/awesome-dsh-plugin/pull/1 |
| 收录：TimeMachineLab/awesome-deepseek-harness-zh | 等 review | https://github.com/TimeMachineLab/awesome-deepseek-harness-zh/pull/8 |
| 收录：Herdeny/awesome-dsh-plugins-2026 | 阻塞 | 自荐要一条独立热度证据，目前没有，见下表第 3 行 |
| 仓库自身 | 干净 | main 已推送、工作区无改动、stash 0 条、CI 绿、stars 0 / forks 0 |
| 本地 tracker | rule-state-override：01、02、03 已完成，04 已交给 new-rule-wizard 的 spec；new-rule-wizard：spec 与 01/02/03 已建，01 已实现并改建完（`141b54e`）、02 面板与宿主接缝已提交（`0d7e7a5`）、03 宿主写路由已接线并提交（`d64c5a8`）；真机新建车道已就位（`npm run test:e2e:create`，60/60） | file-scoped-attachment 的 01 已于 2026-12-02 验收为 `resolved`；本特性宿主 `a55d4a3`、面板 `8c5a354`、文档随 0.2.0 发布 |
| 对外稿件 | 首发帖已按 0.3.0 重写成 v4，等用户过目（发帖动作在用户账号） | `D:/tmp-dshrm/promo/draft-dsh-discussion.v4.md`（1,496 汉字）、发帖包 `POST-dsh-discussion.v4.md`（含发帖前检查）、改动说明与证据 `draft-dsh-discussion.v4.notes.md`；v4 相对 v3 加了「面板里还能新建一份规则」一节并把只读承诺改写成「绝不改写/改名/删除已有文件，唯一会创建文件的地方是向导里那次新建」；v3 的 `draft-dsh-discussion.v3.md` 与更早的 `v2`/`POST-dsh-discussion.md` 已被取代；掘金长文已按 0.2.0 重写为 `draft-juejin.v2.md`（2,238 汉字、4 张 raw 图、文末 AIGC 声明；43 处 `文件:行` 引用已逐条回仓库核对）；四张图走 raw 链接，面板图取 `docs/panel*.png`；v3 与 0.2.1 不冲突（0.2.1 只修覆盖键拼法与数组 tier 的边缘行为，91% 与四态控件都没变），过目后即可发 |
| 发布物可用性 | 已实测（0.2.0 于 2026-12-02，0.2.1 复测于 2026-12-03） | 全新 `DSH_HOME` + 全新 profile 里 `dsh plugin --profile regtest2 add @one-dragon/dsh-rules-manager` rc=0（装前先探 tarball 到 2xx，见第 8 步）；`dsh plugin --profile regtest2 why <pkg>` 回 `0.2.0`，profile 的 `package.json` 里 `dependencies` 与 `dsh.profile.bundles` 都含该插件，装出的 `lib/{client.js,index.js,index.d.ts}` 与 `cordis.patch.yml` 齐全。注意 `--dump-config` 不是 `dsh plugin` 的选项（参数会被转发给 pnpm），要看组好的 profile 树得放在顶层：`dsh --profile <name> --dump-config`。2026-12-03 复测 0.2.1：同样 rc=0（profile `regtest3`、全新 `DSH_HOME`），`why` 回 `0.2.1`，且装出的 `lib/index.js` 里 `overrideKey` 命中 7 次 —— 修复确实进了发布物。2026-12-03 复测 0.3.0（profile `regtest4`、另一个全新 `DSH_HOME`）：装前 tarball 探到 200，`add` rc=0（pnpm v10.28.2，2.6s，+2 packages），`why` 回 `0.3.0`，profile 的 `dependencies` = `^0.3.0` 且 `dsh.profile.bundles` 含该插件，装出的 `lib/index.js` 里 `createRules` 命中 5 次、`'wx'` 命中 2 次（新建路径确实进了发布物），registry 的 `dist.shasum` = 本地发布时的 `4b399434499a1c5aa9c06ea8f3440a95ef8bf6ef`。2026-12-04 复测 0.3.1（profile `regtest5`、全新 `DSH_HOME` = `D:/tmp-dshrm/stranger/dshhome032`）：tarball 到第 16 次探测（约 5 分钟）才 200（777,480 bytes），`add` rc=0（pnpm v10.28.2，1.3s，+2 packages），`why` 回 `0.3.1`，装出的 `lib/index.js` 里 `requestBody: "buffered"` 命中 2 次（ENTRY_ROUTE 与 RULES_ROUTE 都声明了 body 模式）、`lib/client.js` 命中 `source?.get?.("remote") ?? source?.remote`（守住的探测确实进了发布物），registry 的 `dist.shasum` = 本地发布时的 `fcac9c98022a0baef7da5e45bfb06c555a634022` |
| 新建规则文件（向导第二段） | 已发布（`141b54e` 生成侧、`d64c5a8` 写入模块与真机车道、`0d7e7a5` 面板与宿主、`ab050a0` 承诺与闸门、`52f3507` 发版）；npm latest = 0.3.0 | `src/rule-create.ts` 只以 `'wx'` 创建新文件（整批预检、回滚只回收本次调用创建的产物且连空目录一起收、回收失败整体 reject）；`tests/rule-create.spec.ts` 17 例穷举 22 来源 × 三档并用真实临时目录做破坏性输入（已存在 / 重复 / 32 与 33 条的上下界 / 不可写 / 中途失败回滚 / 反向的「预先存在的目录一个不动」）；真机车道 `tests/e2e/create-rule.mts` 4 个真会话 60/60（它的 D 场景首跑发现「回滚留着空目录」这个差异，修完把两侧钉住）；向导在真浏览器里也有一张逐字节快照（第七张，`tests/browser/panel.snapshot.html` 现 100,113 bytes、车道 41/41，预览字节由宿主 `previewRule` 现算）；只读承诺已重述进两份 README、`AGENTS.md` 与 `scripts/delivery-check.mts` 的三条新闸门；随下一个 minor 发布 |
| CHANGELOG 0.3.0 | 已定稿（2026-12-03） | Added：新建规则向导（按所选约定生成一份新规则文件，可直接新建）、三档可写档位（常驻 / 按需 / 停用，停用 = 文件里 `enabled: false`）、新建后可在文件管理器里显示结果；Changed：只读承诺重述为「绝不改写、改名或删除已有文件；唯一的新建路径是向导里的新建」；失败批次的回滚连本次创建的目录一起收（真机车道发现的差异已修）。已写进 `CHANGELOG.md` 的 `## [0.3.0]` 段；`package.json` 同步为 0.3.0 |
| 向导入口与两个真机缺陷（0.3.1） | 已修，空白与 400 已真机复验（2026-12-04） | ①点「新建」整页空白：Cordis 对未 inject 的服务做属性读即抛，`remoteRevealOpener` 的探测在渲染期把异常抛穿插槽、React 卸载整块面板；真机复现环境 = profile `repro-web`（`link:D:/github/dsh-rules-manager`）+ 工作区 `D:/tmp-dshrm/repro/ws`，token 只能从 `web.log` 首行读（`.credentials.yaml` 里的 browser-session secret 不是 launch token）；修法 = 探测先走 `ctx.get('remote')` 且整段进 `try`，回归用例两条在 `tests/panel-wizard.spec.tsx`（`{ get: 抛 }` 与 Proxy 两种 ctx 都回 null、点门后面板仍在）②`/api/rules-manager/entry.json` 恒 400：`ENTRY_ROUTE` 漏 `requestBody: 'buffered'`（`dsh-client-connection/src/rpc-host.ts:411-413` 把缺失读作 streaming → `http-bridge.ts:59-96` 用 GET 带 body 直接抛），修后真机 `[200] OK`；`src/types.ts` 的 route 声明收紧为必填 `requestBody`，`tests/routes.spec.ts` 新增「每条注册路由都声明 body 模式」③门从标题行搬到作用域 tab 行并带 `initialScope`（面板的 `ScopeTab` 含 `'all'`，传下去要收窄），单测两条 + 真浏览器车道 42/42（新检查「门开在屏幕上那一层」），`tests/browser/panel.snapshot.html` 与两张面板图已重录④真机复验（2026-12-04，端口 52886）：门的父链是 `dshrm-newrule → dshrm-tabline → dshrm-tabgroup → dshrm-panel`（`inHead=false`、`inTabline=true`），点门后面板存活（60 → 129 个向导节点）、console Errors 0；切到「全局」页签再按门，向导的作用域 select = `user`；`entry.json` 与 `rules.json` 都是 `[200] OK` |
| 规则状态覆盖层 | 已实现并发布（宿主 `a55d4a3`、面板 `8c5a354`、发布 `3fd22a4`）；2026-12-03 补测与数组 tier 加固 | `docs/work/rule-state-override/spec.md` 与 tickets 01–04；四态覆盖只写 state.json，不动规则文件；npm latest 已为 0.2.0。2026-12-03 用户追问「多轮 + 穷举 + 破坏 + 真机是否都测过」，核查后补齐：破坏性输入（`tests/state.spec.ts` 的 hostile 段）与七次覆盖层变异实验（`docs/plugin-testing.md` 6.3）进仓库；`readOverrides`/`readDisabled` 现在只认纯对象，数组 tier 一律丢弃；路径键改为按规范化拼法存储与查找（真机跨拼法写入仍生效）。两条修复与真机车道随 0.2.1 发布，文案已写进 `CHANGELOG.md`。


## 待办与「什么时候做」

| # | 待办 | 现在能不能做 | 时机 / 触发条件 | 完成标志 |
| --- | --- | --- | --- | --- |
| 1 | 市场卡片图标 | 不能，动作在对方维护者那边 | PR #20450 的 `check` workflow 走完（同仓库近期一次投稿约 1 小时 45 分从开到合） | PR 显示 merged，且该条目带 `icon:` 行 |
| 2 | 三份列表投稿 | 不能，等 reviewer | 每周一核对一次；满 7 天无任何回应，就在 PR 下礼貌 ping 一次 | 任一 PR merged，或 reviewer 给出修改要求 |
| 3 | Herdeny 投稿 | 不能 | npm 周下载量出现非零数（`api.npmjs.org/downloads/point/last-week/@one-dragon/dsh-rules-manager` 现在返回 not found），或出现第三方采用案例、被引用记录 | 满足其 contributing 里的一条独立热度证据后再提 |
| 4 | 下一次发版 | 有条件 | 出现面向用户的改动（修复或功能）。**收录与文档改动不触发发版** | 「发版步骤」七步全绿 |
| 5 | 自建插件索引 | 未定 | 等有人问，或社区列表不够用 | 见「迷雾」 |
| 6 | 中文首发稿（DSH 官方社区插件专区） | 能，但发帖动作在用户账号；**稿已按 0.2.0 重写（v3），等用户过目** | 过目后粘 `D:/tmp-dshrm/promo/POST-dsh-discussion.v3.md` 的标题与正文 | Discussions 插件专区里出现该主题 |
| 7 | 规则状态覆盖层进 0.2.0 | 已完成（2026-12-02） | — | 面板能改四态且规则文件零改写；npm latest = 0.2.0，tag 与 Release 齐 |
| 8 | 覆盖层的补测与一处加固 | 已完成（2026-12-03，随 0.2.1 发布） | — | 真机会话（56/56）、破坏性输入与七次变异实验进 `docs/plugin-testing.md`；0.2.1 的 CHANGELOG 记入两条 Fixed 与真机车道；`npm run check` 全绿 |
| 9 | 新建规则向导 | 已完成（2026-12-03 随 0.3.0 发布）：生成侧（ticket 01）已实现并改建完、已提交（`141b54e`）；新建模块 `src/rule-create.ts`（只以 `'wx'` 创建新文件）、ADR `docs/adr/0002-rule-creation.md`、只读承诺重述与交付检查三条新闸门已落盘；破坏性单测已补（`tests/rule-create.spec.ts` 17 例，含 32/33 条上下界与回滚目录的两侧守卫）；真机新建车道已就位（`npm run test:e2e:create`，4 个真会话 60/60）；面板侧（ticket 02）与宿主写路由（ticket 03）已提交，见本表第 27 行 | —（已随 0.3.0 发布） | 面板里能按所选约定的词表生成规则文件并复制；能按家族分组多选直接新建（只新建、绝不覆盖）。用户已定：单文件根整类不进向导（不出现、不置灰、不追加）；可新建的档位只有常驻 / 按需 / 停用（停用 = 文件里 `enabled: false`），「手动」不再是可新建的档位 |

下一次核对：2026-12-09。

## 发版步骤（0.1.0 实测走通的路径）

1. `git status` 干净，`npm run check` 绿（typecheck + 测试 + build + 终检）。**提交前先做内容比对审计**：`git ls-files -s | while read -r mode hash stage path; do [ "$(git hash-object -- "$path")" = "$hash" ] || echo "$path"; done` —— 本机的文件工具会保留 mtime，改动前后字节数相同的文件 git 会当它没变（2026-12-02 踩过：`25 个` → `26 个` 没进 `a55d4a3`，本地绿而 CI 红）。
2. 更新 `CHANGELOG.md`：加版本标题与日期，不要留 `[Unreleased]`；`npm run verify` 会断言当前版本有条目。
3. `npm whoami` 应回 `one-dragon`。本机 `~/.npmrc` 里是 bypass-2FA granular token（有有效期，过期就重新生成；token 本体不进仓库、不进任何文档）。
4. `npm publish --no-audit --no-fund`。registry 回 **202** 是先受理，约 5 分钟内才可见；马上 `npm view` 可能仍是 404，别当失败。2026-12-02 实测：版本文档 `https://registry.npmjs.org/@one-dragon%2Fdsh-rules-manager/0.2.0` 发布后立刻 200，而 packument 的 `dist-tags` 约 5 分钟后才从 0.1.0 翻到 0.2.0——**想立刻确认就看版本文档，或 `npm view @one-dragon/dsh-rules-manager@0.2.0 version --prefer-online`**，别用本地 npm 缓存的 `npm view <pkg> version`。2026-12-03 实测 0.2.1：版本文档与 `dist-tags.latest` 大约 1 分半后一起翻牌，tarball 再晚约 4 分钟才 200（第 11 次探测，累计约 5 分半）——第 8 步的探针仍是唯一可靠的放行信号。2026-12-03 实测 0.3.0：版本文档约 1 分钟后 200，tarball 到第 15 次探测（约 5 分钟）才 200。2026-12-04 实测 0.3.1：tarball 到第 16 次探测（约 5 分钟）才 200，期间版本文档与 packument 已经可读。
5. `git tag -a vX.Y.Z -m "..."` 加上 `git push origin main vX.Y.Z`。
6. 建 GitHub Release：用已存的 GitHub 凭据打 REST `POST /repos/one-dragon/dsh-rules-manager/releases`。本机没有 `gh`，也不需要装。
7. 复核：`npm view @one-dragon/dsh-rules-manager version --prefer-online` 与 `dist-tags`，再确认 Release 页面与 tag 对得上。
8. 验一遍「陌生人的第一条命令」：临时 `npm install --prefix <temp> --no-audit --no-fund @deepseek-ai/dsh@0.2.2-rc.5`；**先探 tarball** `curl -s -o /dev/null -w '%{http_code}' https://registry.npmjs.org/@one-dragon/dsh-rules-manager/-/dsh-rules-manager-<version>.tgz`，404 说明还在复制（见第 4、7 步），等到 2xx 再装；然后让 `DSH_HOME=<temp>/dshhome` 跑 `dsh plugin --profile <临时名> add @one-dragon/dsh-rules-manager`（该命令会自己初始化这个 profile），再用 `dsh plugin --profile <临时名> why @one-dragon/dsh-rules-manager` 确认回版本号，并检查 profile 的 `package.json` 里 `dependencies` 与 `dsh.profile.bundles` 都含该插件。**别用 `dsh plugin --dump-config`**：`dsh plugin` 把参数原样转发给 pnpm，会报 `ERROR Unknown option: 'dump-config'`；要看组好的 profile 树得用顶层 flag `dsh --profile <name> --dump-config`（另有 `--dump-config-schema` / `--dump-default-config`）。CLI 的 `--from-default-profile` 只认 `acp` / `headless` / `sdk` / `sdk-minimal` / `web`，没有 `desktop`（desktop profile 由桌面端自己创建）。**`DSH_HOME` 必须是 Windows 风格路径**：在本机 MSYS bash 里写 `DSH_HOME=/d/tmp-dshrm/...` 时原生 node 不翻译这个前缀，profile 会被建到 `D:\d\tmp-dshrm\...`（2026-12-04 踩过一次，`dshhome031` 就是这么跑偏的；写成 `D:/tmp-dshrm/...` 才对）。

## 已定的决策（含理由）

- **走 npm 分发，不从 GitHub 安装**：官方 publish 文档（https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/master/docs/user/develop/basic/publish.md）写明从 GitHub 安装只拉源码、不跑 build，TypeScript 包会缺 `lib` 而加载失败；npm 路线用已提交的 `lib`，用户不需要给 pnpm `allowBuilds` 授权（那等于允许本机安装期执行代码）。
- **`assets/icon.png` 不进 `package.json` 的 `files`**：列表从 raw.githubusercontent 取图，npm 包不需要商店图标，tarball 因此不变。
- **发布用 bypass-2FA granular token**：账号只登记了安全密钥，而这台机器连不上 Google 密码管理工具，桌面 WebAuthn 一律失败；恢复码会触发 72 小时安全冻结且不可提前解除（https://docs.npmjs.com/recovering-your-2fa-enabled-account），所以恢复码不当口令用。
- **对外稿件走项目级 skill**：`.dsh/skills/zh-outreach-writing/SKILL.md` 管中文投稿的去 AI 味、平台适配与证据门禁，里面记着 DSH 官方社区的发帖格式（Discussion #2004 原文）。只在写稿时加载，不进 npm 包。
- **英文侧（dev.to / Show HN）先不做**：等中文首发落地、拿到反馈再定，避免两种语言同时铺开、两份稿都要改。
- **不改写任何已有的规则文件**：插件的只读承诺，2026-12-03 随新建向导收窄为「绝不改写、改名或删除任何已存在的规则文件；唯一的新建路径是用户在向导里点下的新建（`src/rule-create.ts` 以 `'wx'` 打开，目标已存在一律拒绝）」。文案已落在两份 README、`AGENTS.md`，闸门落在 `scripts/delivery-check.mts`（wx 打开、不追加/不改名/不删除、src 下只有 `state.ts` 与 `rule-create.ts` 会写盘）。与同名的 `jilian-dsh/dsh-rules-manager` 的区别写在两份 README 的「这是哪一个包？」。

## 迷雾

- 官方没有收录申请入口，只有社区列表加自建索引（索引是 format 1 的 UTF-8 JSON，放任意静态主机，用户还要打开实验性的「自定义插件索引」）。做不做，等真实需求。
- Herdeny 的热度门槛是否会放宽未知，它自己的 contributing 写着第三方推荐优先。
- 三份列表 reviewer 的节奏未知，只能按「每周一核对」跟。

## 维护规则

- 只维护这一个文件：状态变了改表格，不要新增第二份台账。
- 头部「最后核对」必须跟着改；`npm run verify` 会断言这一行还在。
- 条目升级成要动代码的工作时，从 `docs/agents/issue-tracker.md` 的流程拆出 `issues/NN-<slug>.md`。

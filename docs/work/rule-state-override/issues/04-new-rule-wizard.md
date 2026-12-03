# 04 —— 新建规则向导（尚未定形）

- **Status:** needs-triage
- **Type:** task
- **Spec:** `docs/work/rule-state-override/spec.md`（本 ticket 属于后续 spec）
- **Blocked by:** 01, 02

## 背景

用户的原话诉求有两半：一是「想关闭或者改成常驻或者按需，我自己也不会改」，由 01/02 的覆盖层解决；二是「想创建 rules，得手动去文件夹建，建完也不知道该怎么写」。这半还没定形。

## 两个方向（需要用户决定）

1. **不落盘**：面板出表单（名称 / 用途 / 正文 / 默认状态），生成 frontmatter 正确的内容，配「复制」与「打开目标目录」，用户自己粘贴。承诺不动。默认落点 `.agents/rules/*.md`（22 种里唯一的非厂商标准），注意该来源 `requiresTrigger` 且平坦扫描（`src/types.ts:163`、`:196`），生成内容必须带 `trigger:`。
2. **落盘**：插件直接新建文件（只新建、绝不覆盖、写前备份、默认关闭）。这会动到仓库的只读承诺：`scripts/delivery-check.mts:204/578/579`、五处 `mutable === false` 断言、`README.zh-CN.md:39-46` 的对比表、`AGENTS.md` 的硬性约定，并且需要一份 ADR。

## 后续（2026-12-03）

可行性分析已落在 `docs/work/new-rule-wizard/spec.md`：上面的方向 1 与方向 2 在那里成为 ticket 02 与 03，另有 01（生成侧的规格模块）。本 ticket 保留为当时的 triage 记录。

## Comments

# GeoGebra 动态演示子页面化设计

日期：2026-12-12
状态：已确认

## 意图与背景

现状：GeoGebra 动态演示是错误详情页的内嵌区块，录入校对页也有内嵌版；AI 一步到位（判断适合 → 直接生成命令），数据模型只有 `geogebraCommands` 字段。

目标：改为独立子页面，引入"先解析、后绘图"的两步流程，让用户在生成 GGB 命令前能审阅并修改构造步骤。

## 需求（用户已确认）

1. 详情页点击进入子页面 `/error-items/[id]/geogebra`
2. 第一步：AI 基于题目做"题目解析"，用户可输入文字追加针对题目的具体问题（单轮追加，不保留对话线程）；AI 判断是否为数学/物理题、能否用 GeoGebra 动态演示——不行则拒绝后续生成；能则生成构造步骤（每行一步，可直接修改）
3. 第二步：基于修改后的构造步骤生成 GGB 命令并在绘图区渲染；确认后把构造步骤 + GGB 命令保存到该题目
4. 子页面三个区域：题目区、构造步骤区、绘图区

## 已确认的决策

- **绘图结果保存形态**：只存 GGB 命令 + 构造步骤，不存 PNG 截图（绘图可由命令随时重建）
- **追问交互**：单轮追加（输入问题 → 点解析 → 覆盖显示新解析结果）
- **录入校对页**：移除内嵌 GeoGebra 生成，统一走子页面（题目保存后才能演示）

## 方案（唯一合理路线，其余已被上述决策排除）

### 页面与组件

- 详情页 `src/app/error-items/[id]/page.tsx`：内嵌 GeoGebra 区块替换为入口卡片，链接到子页面；已保存步骤/命令时展示摘要
- 子页面 `src/app/error-items/[id]/geogebra/page.tsx`（新建，页面文件保持简洁，区域拆为小组件）：
  - 题目区：题面 + 答案 + 解析 + 追问输入框
  - 构造步骤区：解析结果 + 可编辑步骤文本框（每行一步）
  - 绘图区：复用 `GeogebraDemo` 组件（保留"重新生成"错误修正机制）

### AI 层（src/lib/ai/）

- `analyzeForGeogebra` 拆为两个方法：
  - `analyzeQuestionForGeogebra(question, answer, analysis, extraQuestion)` → `{ isMathPhysics, suitable, reason, analysisText, steps[] }`
  - `generateCommandsFromSteps(question, steps)` → `{ commands[] }`
- 沿用 XML 标签输出格式 + Zod 校验（`schema.ts`）；提示词在现有 `getGeogebraPrompt` 基础上拆分改造（`prompts.ts`）
- 三 Provider（Gemini/OpenAI/Azure）同步实现新接口

### API（src/app/api/）

- `POST /api/error-items/[id]/geogebra/analyze`：第一步（解析 + 判断 + 步骤）
- `POST /api/error-items/[id]/geogebra/generate`：第二步（步骤 → 命令），带 previousErrors 修正
- 现有 `/api/error-items/[id]/geogebra`（一步到位版）删除
- `/api/geogebra-analyze`（录入页用）删除

### 数据模型（prisma/schema.prisma）

- `ErrorItem` 新增 `geogebraSteps String?`（换行分隔的构造步骤），新增迁移

### 清理

- `correction-editor.tsx` 移除 GeogebraDemo 引用、geogebra 相关状态与调用
- 相关单元测试同步更新（`src/__tests__/unit/geogebra.test.ts` 等）

## 目标 / 非目标

- 目标：两步演示流程、步骤可人工修正、按题目持久化
- 非目标：多轮对话、PNG 截图存储、录入页内嵌演示、GeoGebra 命令语法校验器（维持现有运行时容错）

## 留给实现者

- 子页面组件拆分粒度（遵循单文件 ≤ 800 行）
- i18n 文案（`translations.ts` 中补充子页面文案，中英双语）
- 迁移命名与验证（勿手改 dev.db）

---

## 增补：多小问支持（2026-12-12 第二轮确认）

**需求**：一道题可能包含多个小问，每个小问的图形可能不同或互为变形；子页面需支持按小问分别构造和绘图。

**已确认决策**：
- **存储**：`ErrorItem.geogebraParts String?` 存 JSON 数组，每项 `{ label, question, steps, commands }`（label 小问标识、question 小问文本、steps 换行分隔步骤、commands JSON 命令串）；旧 `geogebraSteps`/`geogebraCommands` 字段保留，仅作旧数据回退读取
- **解析粒度**：逐个小问解析——用户手动添加小问（填小问文本），每个小问独立点「解析」（AI 调用签名不变，questionText 传小问文本，题面/答案/解析作为上下文）
- **UI**：小问用标签页切换，仅渲染当前激活小问的绘图区（避免多个 applet 同时加载）；顶部小问状态点标识（未解析/有步骤/已生成）
- **生成命令**：每个小问单独「生成」+「一键生成全部」（顺序调用，跳过无步骤的小问）

**实现要点**：
- `src/lib/geogebra-utils.ts` 增加 `GeogebraPart` 类型与 `parseGeogebraParts` / `serializeGeogebraParts`（含结构校验）
- analyze / generate 路由接受 `questionText` 覆盖（小问文本），未传时用题面全文
- PUT 接受 `geogebraParts`（JSON 字符串，服务端轻校验结构）
- 旧数据兼容：无 parts 时若有旧 `geogebraCommands`/`geogebraSteps`，加载为单个小问 "(1)"

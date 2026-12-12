# GeoGebra 动态演示子页面化 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 GeoGebra 动态演示从详情页内嵌区块改为独立子页面，实现"解析+判断+构造步骤 → 生成 GGB 命令+绘图 → 保存"的两步流程。

**Architecture:** AI 层将现有一步到位的 `analyzeForGeogebra` 拆为两个方法（题目解析/判断/步骤、步骤→命令），API 拆为 `analyze` / `generate` 两个子路由，`ErrorItem` 新增 `geogebraSteps` 字段；子页面三区域布局复用现有 `GeogebraDemo` 组件；录入校对页移除内嵌生成。

**Tech Stack:** Next.js 16 App Router + React 19 + TypeScript strict、Prisma 5.22 (SQLite)、Vitest。

**Spec:** `discuss/2026-12-12-geogebra-subpage-design.md`

## Global Constraints

- 所有注释、commit message、UI 文案默认简体中文；commit message 格式 `<type>: <中文描述>`，禁止 AI 署名
- 🚫 **严禁自动提交**：每个任务的提交步骤必须先展示 `git status` 和 `git diff`，经用户确认后才执行 `git add/commit`
- 🚫 **禁止自动 `npm run build`**
- 每次代码变更完成后运行 `npm run test:unit && npm run test:integration`，失败自动修复重跑
- 单文件 ≤ 800 行；不用 `any`（GeoGebra applet API 交互处维持现有 `any` 用法，不新增扩散）；`import type` 优先
- 错误响应用 `@/lib/api-errors`；日志用 `createLogger('api:...')` / `'ai:...'` 命名
- 新增 UI 文案走 `src/lib/translations.ts`（zh/en 双语）
- 数据库变更走 Prisma 迁移，勿手改 `prisma/dev.db`
- AI 输出沿用现有 GeoGebra 提示词的**纯 JSON 格式**（与 XML 标签格式的 analyze 提示词不同，不要混用）

## Review Focus

1. **AI 返回内容不是合法 JSON**（模型输出多余文字/代码块）→ `extractJsonObject` 应稳健提取，失败时按现有 AI_ 错误链路抛错，子页面显示错误而非静默空白 → Task 2 单测覆盖
2. **构造步骤为空/全空行时仍点"生成命令"** → 路由返回 400，前端按钮禁用 → Task 3 单测 + Task 4 前端禁用
3. **非数学/物理科目（英语、语文等）进入子页面点解析** → 路由层科目预检直接返回 `suitable=false`，不调 AI → Task 3 单测（`isMathPhysicsSubject`）
4. **旧数据 `geogebraSteps` 为 null、`geogebraCommands` 为 JSON 字符串的题目** → 子页面正常打开，可从第一步重新开始；`GeogebraDemo` 仍能解析旧命令格式 → Task 2 既有测试守护 + Task 4 手动验证
5. **追问输入含换行/特殊字符** → 作为普通文本拼入提示词，不破坏 JSON 输出结构 → Task 2 单测覆盖占位符替换

---

### Task 1: Prisma 新增 `geogebraSteps` 字段

**Files:**
- Modify: `prisma/schema.prisma`（`ErrorItem` 模型，`geogebraCommands` 行之后）
- Create: `prisma/migrations/<timestamp>_add_geogebra_steps/`（由命令生成）

**Interfaces:**
- Produces: `ErrorItem.geogebraSteps: string | null`（换行分隔的构造步骤文本），后续 Task 3/4 依赖

- [ ] **Step 1: 修改 schema**

在 `prisma/schema.prisma` 的 `geogebraCommands String?` 行后新增：

```prisma
  geogebraSteps    String? // GeoGebra 构造步骤（换行分隔），AI 第一步生成、用户可编辑
```

- [ ] **Step 2: 生成迁移**

Run: `npx prisma migrate dev --name add_geogebra_steps`
Expected: 迁移成功，`prisma/dev.db` 出现 `geogebraSteps` 列

- [ ] **Step 3: 验证**

Run: `npx prisma validate && npm run test:integration`
Expected: validate 通过，集成测试无回归

- [ ] **Step 4: 提交（经用户确认）**

展示 `git status` 与 `git diff`，用户确认后：

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat: 错题模型新增 GeoGebra 构造步骤字段"
```

---

### Task 2: AI 层拆分（类型 + 提示词 + JSON 提取 + 三 Provider）

**Files:**
- Modify: `src/lib/ai/types.ts`
- Modify: `src/lib/ai/prompts.ts`
- Create: `src/lib/ai/json-extract.ts`
- Modify: `src/lib/ai/gemini-provider.ts`、`src/lib/ai/openai-provider.ts`、`src/lib/ai/azure-provider.ts`（各替换 `analyzeForGeogebra` 方法）
- Test: `src/__tests__/unit/ai/geogebra-ai.test.ts`

**Interfaces:**
- Consumes: 现有各 Provider 的 `retryOperation` / `handleError` / `generateContent` 等私有方法（保持不动）
- Produces:
  - `src/lib/ai/json-extract.ts` → `extractJsonObject(text: string): Record<string, unknown> | null`（剥离 markdown 代码块、截取首尾大括号、`JSON.parse`，失败返回 null）
  - `types.ts` → 新结果类型与接口方法：

```ts
export interface GeogebraStepAnalysisResult {
    isMathPhysics: boolean;  // 是否为数学/物理题
    suitable: boolean;      // 是否适合 GeoGebra 动态演示
    reason: string;         // 判断理由（不适合时为拒绝原因）
    analysisText: string;   // 题目解析文本
    steps: string[];        // 构造步骤，每步一项
}
```

  - `AIService` 接口：删除 `analyzeForGeogebra`，新增：

```ts
analyzeQuestionForGeogebra(questionText: string, answerText: string, analysis: string, extraQuestion?: string): Promise<GeogebraStepAnalysisResult>;
generateCommandsFromSteps(questionText: string, steps: string[], previousErrors?: string): Promise<GeogebraAnalysisResult>;
```

  - `prompts.ts` → 保留现有 `DEFAULT_GEOGEBRA_PROMPT` 中的【判断标准】【命令规范】【关键约束】文本，重组为两个导出函数：

```ts
export function generateGeogebraAnalyzePrompt(questionText: string, answerText: string, analysis: string, extraQuestion?: string): string;
export function generateGeogebraCommandsPrompt(questionText: string, steps: string[], previousErrors?: string): string;
```

    - Analyze 提示词占位符：`{{question_text}}`、`{{answer_text}}`、`{{analysis}}`、`{{extra_question}}`（为空时替换为空串）、角色设定改为"数学/物理题目解析与 GeoGebra 可行性评估专家"
    - Analyze 输出 JSON：`{"isMathPhysics": true, "suitable": true, "reason": "...", "analysisText": "...", "steps": ["步骤1", "步骤2"]}`；不适合时 `steps` 为空数组
    - Commands 提示词占位符：`{{question_text}}`、`{{steps}}`（逐行列出）、`{{error_feedback}}`（沿用现有修正要求文案）；输出 JSON：`{"suitable": true, "commands": [...], "description": "..."}`

- [ ] **Step 1: 写失败测试** `src/__tests__/unit/ai/geogebra-ai.test.ts`

覆盖三类断言：
1. `extractJsonObject`：纯 JSON、markdown 代码块包裹、前后多余文字、非法 JSON 返回 null
2. `generateGeogebraAnalyzePrompt`：四个占位符全部被替换（结果中不含 `{{`）、`extraQuestion` 有值时包含追问内容
3. `generateGeogebraCommandsPrompt`：`steps` 数组逐行出现、`previousErrors` 有值时包含错误修正要求

```ts
import { describe, it, expect } from 'vitest';
import { extractJsonObject } from '@/lib/ai/json-extract';
import { generateGeogebraAnalyzePrompt, generateGeogebraCommandsPrompt } from '@/lib/ai/prompts';
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run src/__tests__/unit/ai/geogebra-ai.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现**

1. 新建 `src/lib/ai/json-extract.ts`：实现 `extractJsonObject`（逻辑取自现有 gemini-provider.ts:389-403 的提取代码）
2. 改 `prompts.ts`：新增两个提示词函数（旧的 `DEFAULT_GEOGEBRA_PROMPT`/`generateGeogebraPrompt` 删除）
3. 改 `types.ts`：按上述 Interfaces 修改
4. 三个 Provider：把 `analyzeForGeogebra` 方法体替换为两个新方法，JSON 解析统一改用 `extractJsonObject`，字段映射按结果类型；三个文件的提取/解析重复代码随之消除

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run src/__tests__/unit/ai/geogebra-ai.test.ts && npm run test:unit`
Expected: PASS，无回归

- [ ] **Step 5: 提交（经用户确认）**

```bash
git add src/lib/ai src/__tests__/unit/ai/geogebra-ai.test.ts
git commit -m "refactor: GeoGebra AI 分析拆分为解析与命令生成两阶段"
```

---

### Task 3: API 路由（analyze / generate 子路由 + 保存字段）

**Files:**
- Create: `src/app/api/error-items/[id]/geogebra/analyze/route.ts`
- Create: `src/app/api/error-items/[id]/geogebra/generate/route.ts`
- Create: `src/app/api/error-items/[id]/geogebra/item-access.ts`（两个路由共用的鉴权+取题逻辑）
- Modify: `src/lib/geogebra-utils.ts`（新建，科目判断纯函数）
- Modify: `src/app/api/error-items/[id]/route.ts:78,118`（PUT 接受 `geogebraSteps`）
- Delete: `src/app/api/error-items/[id]/geogebra/route.ts`
- Delete: `src/app/api/geogebra-analyze/route.ts`
- Test: `src/__tests__/unit/geogebra-utils.test.ts`

**Interfaces:**
- Consumes: Task 2 的 `aiService.analyzeQuestionForGeogebra` / `generateCommandsFromSteps`
- Produces（HTTP 契约，Task 4 依赖）:
  - `POST /api/error-items/[id]/geogebra/analyze`，body `{ extraQuestion?: string }` → `200 GeogebraStepAnalysisResult`；科目预检失败 → `200 { isMathPhysics: false, suitable: false, reason: "仅数学和物理题目支持 GeoGebra 动态演示", analysisText: "", steps: [] }`；题目不存在/无权限 → `404`/`403`；AI 错误 → `502 { message }`
  - `POST /api/error-items/[id]/geogebra/generate`，body `{ steps: string[], previousErrors?: string }` → `200 GeogebraAnalysisResult`；`steps` 非字符串数组或全空 → `400 { message: "构造步骤为空" }`；**不写库**（保存由 PUT 完成）
  - `PUT /api/error-items/[id]` 新增接受 `geogebraSteps`（与 `geogebraCommands` 同模式：`undefined` 不更新，空串置 null）

- [ ] **Step 1: 写失败测试** `src/__tests__/unit/geogebra-utils.test.ts`

```ts
import { isMathPhysicsSubject } from '@/lib/geogebra-utils';
// 断言：'数学' true、'Math' true、'math' true、'物理' true、'Physics' true、'英语' false、'' false、'数学思维' true
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run src/__tests__/unit/geogebra-utils.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现**

1. `src/lib/geogebra-utils.ts`：`isMathPhysicsSubject(subjectName: string): boolean`（逻辑取自现 route.ts:44-49）
2. `item-access.ts`：`loadOwnedErrorItem(id: string, sessionEmail: string | null | undefined)` → 返回 `{ item } | { error: NextResponse }` 模式或抛带状态的对象，实现者按现有 api-errors 风格定夺；内含现 route.ts:20-41 的鉴权与归属逻辑
3. `analyze/route.ts`：鉴权 → 取题（questionText/answerText/analysis 以库内为准）→ `isMathPhysicsSubject` 预检 → 调 `analyzeQuestionForGeogebra` → 返回结果（不写库）；logger 名 `api:error-items:geogebra:analyze`
4. `generate/route.ts`：鉴权 → 取题 → 校验 `steps` → 调 `generateCommandsFromSteps(questionText, steps, previousErrors)` → 返回（不写库）；logger 名 `api:error-items:geogebra:generate`
5. 删除两个旧路由文件
6. PUT 路由：`body` 解构与 `updateData` 各加一行 `geogebraSteps`

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run src/__tests__/unit/geogebra-utils.test.ts && npm run test:unit && npm run test:integration`
Expected: PASS

- [ ] **Step 5: 提交（经用户确认）**

```bash
git add src/app/api src/lib/geogebra-utils.ts src/__tests__/unit/geogebra-utils.test.ts
git commit -m "feat: GeoGebra 分析与命令生成拆分为独立 API 子路由"
```

---

### Task 4: 子页面 UI（三区域 + 两步流程）

**Files:**
- Create: `src/app/error-items/[id]/geogebra/page.tsx`（数据获取 + 状态编排 + 题目区，目标 ≤ 500 行）
- Create: `src/components/geogebra/steps-editor.tsx`（构造步骤编辑区）
- Modify: `src/lib/translations.ts`（zh/en 各加 `geogebra` 段）
- Modify: `src/app/error-items/[id]/page.tsx:644-647` 一带的接口类型（若子页面共用其 item 类型，抽到 `src/types/` 或在本页内重定义，实现者按现有模式定夺）

**Interfaces:**
- Consumes: Task 3 的两个 API、Task 2 的结果类型（`import type { GeogebraStepAnalysisResult } from '@/lib/ai/types'`）、现有 `GeogebraDemo` 组件（props: `commands, height, showToolBar, onRegenerate`）、现有 `apiClient` 前端请求封装（详情页同款）
- Produces: 页面路由 `/error-items/[id]/geogebra`

**页面行为规格：**
1. 进入时用 `GET /api/error-items/[id]` 取题目；`geogebraCommands` 已有值时绘图区直接渲染（旧数据兼容），`geogebraSteps` 有值时填入步骤编辑框
2. 题目区：题面/答案/解析（Markdown 渲染复用现有 `MarkdownRenderer`）+ 追问输入框 + "解析题目"按钮（调 analyze 接口，body 带追问文本）
3. 分析结果 `suitable=false` 或 `isMathPhysics=false`：显示 `reason` 拒绝提示，"生成 GGB 命令"按钮不出现
4. 构造步骤区：解析文本 + 可编辑 textarea（每行一步，`steps-editor.tsx` 负责行拆分/合并）
5. "生成 GGB 命令"按钮：`steps` 非空才可用；调 generate 接口 → 结果命令交给 `GeogebraDemo` 渲染；命令执行报错时经 `onRegenerate` 带上 `previousErrors` 重新生成（沿用详情页现有机制）
6. "确认保存"按钮：`PUT /api/error-items/[id]` body `{ geogebraSteps: 步骤文本, geogebraCommands: JSON.stringify(commands) }`，成功后提示并返回详情页
7. 布局：移动端三区域纵向堆叠，PC 端题目区+步骤区并排、绘图区通栏（沿用详情页 `md:` 断点风格）

**translations 新增（zh 示例，en 对应翻译）：**
```ts
geogebra: {
    title: "GeoGebra 动态演示",
    backToDetail: "返回详情",
    analyze: "解析题目",
    analyzing: "AI 解析中...",
    extraQuestionPlaceholder: "输入针对本题的追问（可选）",
    stepsPanelTitle: "构造步骤（每行一步，可编辑）",
    generate: "生成 GGB 命令",
    generating: "命令生成中...",
    save: "确认保存",
    saving: "保存中...",
    rejected: "本题不适合 GeoGebra 动态演示",
    notMathPhysics: "本题不是数学或物理题目",
    stepsEmpty: "请先生成或填写构造步骤",
    saveSuccess: "已保存到本题",
}
```

- [ ] **Step 1: 实现 `steps-editor.tsx`**（受控组件：`value: string`、`onChange: (v: string) => void`、显示有效步骤行数）
- [ ] **Step 2: 实现 `page.tsx`**（按上述规格 1-7；加载脚本与绘图全部交给 `GeogebraDemo`，不重写）
- [ ] **Step 3: 添加 translations 双语文案**
- [ ] **Step 4: 验证**

Run: `npm run lint && npm run test:unit && npm run test:integration`
Expected: lint 无错误，测试无回归

- [ ] **Step 5: 手动验证**（启动 dev 服务器，验证：旧数据题目打开、解析→拒绝路径、解析→改步骤→生成→绘图、保存后详情页可见）

- [ ] **Step 6: 提交（经用户确认）**

```bash
git add src/app/error-items src/components/geogebra src/lib/translations.ts
git commit -m "feat: 新增 GeoGebra 动态演示子页面（解析+构造步骤+绘图三区域）"
```

---

### Task 5: 详情页入口 + 录入页清理

**Files:**
- Modify: `src/app/error-items/[id]/page.tsx`（替换 644-647 一带内嵌区块；删除 `handleAnalyzeGeogebra`/`handleSaveGeogebraCommands`/`geogebraError` 状态/`GeogebraDemo` import，约 23、53、79、156-181、644-647 行）
- Modify: `src/components/correction-editor.tsx`（删除 24、30、65、170-190、417-418、445-446 行一带的 GeoGebra 相关代码）
- Modify: `src/lib/translations.ts`（入口卡片文案）

**Interfaces:**
- Consumes: Task 4 的子页面路由
- Produces: 详情页入口卡片（无 `geogebraCommands` 时：入口按钮+说明文字；有值时：展示步骤摘要 + "打开演示"链接）

- [ ] **Step 1: 详情页替换**：内嵌 `GeogebraDemo` 区块换成 `Link`（`href={/error-items/${item.id}/geogebra}`）入口卡片；清理已无引用的状态/函数/import
- [ ] **Step 2: 录入页清理**：删除 correction-editor 中 GeoGebra 相关 import、props、状态、`handleAnalyzeGeogebra`、展示区块（保留其余校对功能不动）
- [ ] **Step 3: 文案入 translations**
- [ ] **Step 4: 验证**

Run: `npm run lint && npm run test:unit && npm run test:integration`
Expected: 全部通过，无未使用变量告警

- [ ] **Step 5: 手动验证**：详情页点击入口进入子页面、录入校对页不再出现 GeoGebra 区块

- [ ] **Step 6: 提交（经用户确认）**

```bash
git add src/app/error-items src/components/correction-editor.tsx src/lib/translations.ts
git commit -m "refactor: 详情页改为 GeoGebra 子页面入口，录入页移除内嵌生成"
```

---

### Task 6: 收尾回归

- [ ] **Step 1:** Run: `npm run test:unit && npm run test:integration` — Expected: 全绿
- [ ] **Step 2:** 检查全仓库无 `analyzeForGeogebra`、`geogebra-analyze` 残留引用：

Run: `grep -rn "analyzeForGeogebra\|geogebra-analyze" src/`
Expected: 无输出

- [ ] **Step 3:** 若有残留修复后重跑测试（本任务无独立提交，随最后一处修复一并提交）

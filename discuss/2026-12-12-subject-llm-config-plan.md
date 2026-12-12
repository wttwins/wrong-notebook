# 按错题本选择 LLM 模型 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用户可在自己的错题本上选择不同的 LLM 模型（候选列表来自 `.env` 的 `LLM_MODELS`），地址/密钥全局共享不变，默认取列表第一个（未配置时用 provider 默认模型）。

**Architecture:** 候选模型列表由纯函数模块从 `.env` 解析；选择结果持久化在 `Subject.llmModel`（Prisma 迁移）；`getAIService(subjectId?)` 改为 async，命中覆盖时仅替换 provider 配置的 `model` 字段；候选列表经 `/api/runtime-config` 的 allowlist 暴露给前端；错题本卡片上加模型下拉。

**Tech Stack:** Next.js App Router + TypeScript strict + Prisma 5.22 (SQLite) + Shadcn UI + Vitest

**Spec:** `discuss/2026-12-12-subject-llm-config-design.md`（已批准）

## Global Constraints

- TS strict，禁止 `any`；优先 `import type`。
- 所有 UI 文案走 `@/lib/translations.ts`（zh/en 双语，fallback 英文）。
- 日志用 `@/lib/logger`（`createLogger('ai:...')` / `'api:notebooks'` 命名规范）；错误响应用 `@/lib/api-errors`。
- 配置优先级 `app-config.json > .env > DEFAULT_CONFIG` 不破坏。
- **严禁自动提交 git**：每个任务结束时展示 `git status` 与 `git diff --stat`，经用户确认后才执行 `git add/commit`（提交格式 `<type>: <中文描述>`，无 AI 署名）。
- 每个任务代码完成后运行 `npm run test:unit && npm run test:integration`，失败自动修复重跑；禁止 `npm run build`。
- 测试 mock 模式：单元测试 `vi.mock('@/lib/config')` / `vi.mock('@/lib/prisma')`；集成测试用 `vi.hoisted` + `vi.mock`（参照 `src/__tests__/integration/practice.test.ts` 头部）。

## Review Focus

- `LLM_MODELS` 含空格、空项、重复项 → `parseLlmModels` 必须规范化（trim/过滤空串/去重），Task 1 测试钉住。
- `.env` 改动候选列表后，残留的 `Subject.llmModel` 不在列表中 → 工厂忽略该值并记 warn 日志、回退默认模型，不得报错，Task 3 测试钉住。
- `LLM_MODELS` 未配置 → 所有错题本走 provider 默认模型（openai: active 实例 model；gemini: `GEMINI_MODEL`），Task 1/3 测试钉住。
- reanswer 旧调用方不带 `subjectId` → 走默认模型且不报错，Task 4 测试钉住。
- 用户操作他人错题本的模型选择 → `PUT /api/notebooks/[id]` 归属校验返回 403（现有逻辑），Task 5 加断言钉住。

---

### Task 1: LLM_MODELS 解析模块（纯函数）

**Files:**
- Create: `src/lib/ai/model-list.ts`
- Test: `src/__tests__/unit/ai/model-list.test.ts`

**Interfaces:**
- Consumes: `AppConfig`、`OpenAIInstance`（`@/lib/config`）、`process.env.LLM_MODELS`
- Produces（后续任务依赖，签名精确）:
  - `parseLlmModels(raw: string | undefined): string[]` — 逗号分隔 → trim → 过滤空串 → 去重（保持首次出现顺序）
  - `resolveCandidateModels(provider: 'gemini' | 'openai' | 'azure', config: AppConfig): { models: string[]; defaultModel: string | null }` — `LLM_MODELS`（经 `parseLlmModels`）非空时 `defaultModel = models[0]`；为空时 openai 返回 `{ models: [active 实例 model], defaultModel: 同值 }`，gemini 返回 `{ models: [config.gemini.model], defaultModel: 同值 }`，azure 返回 `{ models: [], defaultModel: null }`（不支持按错题本换模型）。openai 无 active 实例时同 azure 返回空。

- [ ] **Step 1: 写失败测试** `src/__tests__/unit/ai/model-list.test.ts`，用例：
  - `parseLlmModels("a, b,,c,a")` → `["a","b","c"]`；`parseLlmModels(undefined)` → `[]`；`parseLlmModels("")` → `[]`
  - `resolveCandidateModels('openai', cfg)` 且 `LLM_MODELS="m1,m2"` → `{ models:["m1","m2"], defaultModel:"m1" }`
  - `resolveCandidateModels('gemini', cfg)` 且 `LLM_MODELS` 未设置 → `{ models:["gemini-2.5-flash"], defaultModel:"gemini-2.5-flash" }`（cfg.gemini.model 即该值）
  - `resolveCandidateModels('azure', ...)` → `{ models:[], defaultModel:null }`
  - 测试内通过 `vi.stubEnv('LLM_MODELS', ...)` 控制环境变量，`config` 用内联构造的 `AppConfig` 对象
- [ ] **Step 2: 运行确认失败**：`npx vitest run src/__tests__/unit/ai/model-list.test.ts`，预期 FAIL（模块不存在）
- [ ] **Step 3: 实现** `src/lib/ai/model-list.ts`（导出上述两个函数；`LLM_MODELS` 直接读 `process.env.LLM_MODELS`）
- [ ] **Step 4: 运行确认通过**：同 Step 2 命令，预期 PASS
- [ ] **Step 5: 展示 `git status` + `git diff --stat`，经用户确认后提交** `feat: 新增 LLM_MODELS 候选模型列表解析模块`

### Task 2: Prisma 迁移 Subject.llmModel

**Files:**
- Modify: `prisma/schema.prisma:68-80`（Subject 模型）

**Interfaces:**
- Produces: `Subject.llmModel: string | null`（Prisma 客户端类型随之更新，Task 3/5/6 依赖）

- [ ] **Step 1:** 在 `model Subject` 的 `name` 行后加一行 `llmModel String?`，行尾注释 `// 该错题本使用的 LLM 模型名；null = 系统默认`
- [ ] **Step 2:** `npx prisma migrate dev --name subject_llm_model`，预期生成迁移文件且 `prisma/dev.db` 结构更新
- [ ] **Step 3: 验证**：`npx prisma migrate status` 显示 up to date；`grep llmModel prisma/schema.prisma` 存在
- [ ] **Step 4: 展示变更并经用户确认后提交** `feat: Subject 表新增 llmModel 字段`

### Task 3: AI 工厂按 subjectId 覆盖 model + 调用点接入

**Files:**
- Modify: `src/lib/ai/index.ts`（整个文件重写为 async 工厂）
- Modify: `src/app/api/analyze/route.ts`（`getAIService()` → `await getAIService(subjectId)`，变量已在作用域）
- Modify: `src/app/api/practice/generate/route.ts:54`（→ `await getAIService(errorItemWithSubject.subjectId ?? undefined)`）
- Modify: `src/app/api/error-items/[id]/geogebra/generate/route.ts:54`（→ `await getAIService(item.subjectId ?? undefined)`，item 来自 `loadOwnedErrorItem`）
- Test: `src/__tests__/unit/ai/providers.test.ts`（现有工厂用例适配 async）

**Interfaces:**
- Consumes: Task 1 `resolveCandidateModels`；Task 2 `Subject.llmModel`
- Produces: `getAIService(subjectId?: string): Promise<AIService>` —— 所有调用方必须 `await`

- [ ] **Step 1: 写失败测试** 在 `src/__tests__/unit/ai/providers.test.ts` 新增 describe（沿用该文件现有 `vi.mock('@/lib/config')` / `vi.mock('@/lib/logger')` 模式，另加 `vi.mock('@/lib/prisma', () => ({ prisma: { subject: { findUnique: vi.fn() } } }))`，并 stub `LLM_MODELS`）：
  - openai + 映射命中：`prisma.subject.findUnique` 返回 `{ llmModel: "m2" }`，`LLM_MODELS="m1,m2"`，active 实例 model 为 `m1` → 返回的 service 由 `OpenAIProvider` 构造且实例化配置 `model === "m2"`、`apiKey`/`baseUrl` 与 active 实例相同（可通过 mock 的 `openai` 构造函数捕获参数断言）
  - `llmModel` 不在候选列表（`LLM_MODELS="m1"`、`llmModel: "gone"`）→ 回退 active 实例 model，且 mock logger 记过 warn
  - `llmModel: null` → 走默认
  - gemini + 命中 → 覆盖后的 `model` 传入 `GoogleGenAI` 相关配置
  - azure → 不查库、行为与原一致
  - 未传 `subjectId` → 不查库、走默认
- [ ] **Step 2: 运行确认失败**：`npx vitest run src/__tests__/unit/ai/providers.test.ts`，预期新用例 FAIL
- [ ] **Step 3: 实现** `src/lib/ai/index.ts`：
  - 签名改 `export async function getAIService(subjectId?: string): Promise<AIService>`
  - `provider === 'azure'` 或 `!subjectId` → 原逻辑直接返回
  - 否则 `prisma.subject.findUnique({ where: { id: subjectId }, select: { llmModel: true } })` 取 `llmModel`
  - `resolveCandidateModels(provider, config)` 校验：命中且非空才覆盖——openai `new OpenAIProvider({ ...activeConfig, model: llmModel })`；gemini `new GeminiProvider({ ...config.gemini, model: llmModel })`；不在列表 → `logger.warn({ subjectId, llmModel }, 'llmModel not in candidate list, fallback to default')` 后走原逻辑
  - 本任务内同步把 `src/app/api/analyze`、`practice/generate`、`geogebra/generate` 三个调用点改为 `await getAIService(...)`（reanswer 下一任务处理；其调用点改为 `await getAIService()` 即可编译）
- [ ] **Step 4: 运行确认通过**：`npx vitest run src/__tests__/unit/ai/providers.test.ts` PASS；再跑 `npm run test:unit && npm run test:integration`——预期 `analyze.test.ts`、`practice.test.ts`、`reanswer.test.ts` 中 `getAIService` 的 mock 需改为 `vi.fn(async () => mocks.mockAIService)`，逐个修复至全绿
- [ ] **Step 5: 展示变更并经用户确认后提交** `feat: AI 工厂支持按错题本覆盖模型`

### Task 4: reanswer 链路传递 subjectId

**Files:**
- Modify: `src/app/api/reanswer/route.ts:22`（解构加 `subjectId`）与 `:60`（→ `await getAIService(typeof subjectId === 'string' && subjectId ? subjectId : undefined)`）
- Modify: `src/lib/reanswer-request.ts`（`buildReanswerRequestBody` 入参与返回体加可选 `subjectId: string`）
- Modify: `src/components/correction-editor.tsx:114`（调用处把已有的 `data.subjectId` 放进 request body）
- Test: `src/__tests__/unit/reanswer-request.test.ts`、`src/__tests__/integration/reanswer.test.ts`

**Interfaces:**
- Consumes: Task 3 `getAIService(subjectId?)`
- Produces: `POST /api/reanswer` 请求体新增可选字段 `subjectId?: string`；`buildReanswerRequestBody` 返回对象含 `subjectId`（有值时）

- [ ] **Step 1: 写失败测试**：`reanswer-request.test.ts` 加用例——入参含 `subjectId: "sub-1"` 时 body 含 `subjectId: "sub-1"`；不含时 body 无该字段（或为 undefined）。`reanswer.test.ts` 加集成断言：body 带 `subjectId` 且 mock `prisma.subject.findUnique` 返回 `{ llmModel: null }` → `getAIService` mock 收到 `"sub-1"`；body 不带 → 收到 `undefined`
- [ ] **Step 2: 运行确认失败**：`npx vitest run src/__tests__/unit/reanswer-request.test.ts src/__tests__/integration/reanswer.test.ts`
- [ ] **Step 3: 实现** 三处修改（如 Step 1 所述；correction-editor 中 `data.subjectId` 已存在，仅透传）
- [ ] **Step 4: 运行确认通过**：同 Step 2 + 全量 `npm run test:unit && npm run test:integration`
- [ ] **Step 5: 展示变更并经用户确认后提交** `feat: 重新解答链路按错题本选择模型`

### Task 5: runtime-config 暴露候选模型列表

**Files:**
- Modify: `src/types/api.ts`（`RuntimeConfig` 增加字段）
- Modify: `src/app/api/runtime-config/route.ts`
- Test: `src/__tests__/integration/runtime-config-pages.test.tsx`（在该文件现有结构上加用例）

**Interfaces:**
- Consumes: Task 1 `resolveCandidateModels`、`getAppConfig`
- Produces: `GET /api/runtime-config` 响应新增 `aiModels: { models: string[]; defaultModel: string | null }`；`RuntimeConfig` 类型同步

- [ ] **Step 1: 写失败测试**：登录态下请求返回含 `aiModels`；`LLM_MODELS="m1,m2"` 时 `models` 为 `["m1","m2"]`、`defaultModel` 为 `"m1"`（用 `vi.stubEnv`）；仍需登录（未登录 401，沿用现有断言风格）
- [ ] **Step 2: 运行确认失败**：`npx vitest run src/__tests__/integration/runtime-config-pages.test.tsx`
- [ ] **Step 3: 实现**：`RuntimeConfig` 加 `aiModels: { models: string[]; defaultModel: string | null }`；route 内 `const provider = config.aiProvider` 后调 `resolveCandidateModels(provider, config)` 并入响应对象（**显式构造，不 spread 持久化配置**，沿用文件内 allowlist 注释风格）
- [ ] **Step 4: 运行确认通过**：同 Step 2
- [ ] **Step 5: 展示变更并经用户确认后提交** `feat: runtime-config 暴露候选模型列表`

### Task 6: 错题本 API 支持更新 llmModel

**Files:**
- Modify: `src/app/api/notebooks/[id]/route.ts:63-120`（PUT handler）
- Test: `src/__tests__/integration/notebooks-llm-model.test.ts`（新建，参照 `practice.test.ts` 的 hoisted mock 模式，mock `@/lib/prisma`（subject.findUnique/update）、`@/lib/auth`、`next-auth`、`@/lib/config`）

**Interfaces:**
- Consumes: Task 1 `resolveCandidateModels`；Task 2 `Subject.llmModel`
- Produces: `PUT /api/notebooks/[id]` 接受可选 `llmModel`：`null` / `""` → 存 `null`（回退默认）；合法模型名 → 存该值；不在候选列表 → `badRequest`；缺省（undefined）→ 不改动该字段。`name` 仍必填（现有行为不变）。

- [ ] **Step 1: 写失败测试** `notebooks-llm-model.test.ts` 用例：
  - 归属用户的错题本 + `llmModel: "m2"`（stub `LLM_MODELS="m1,m2"`）→ `prisma.subject.update` 收到 `data` 含 `llmModel: "m2"`，响应 200
  - `llmModel: null` → update data 含 `llmModel: null`
  - `llmModel: "gone"`（不在列表）→ 400 badRequest，不调 update
  - 他人错题本 → 403（钉 Review Focus 第 5 条）
- [ ] **Step 2: 运行确认失败**：`npx vitest run src/__tests__/integration/notebooks-llm-model.test.ts`
- [ ] **Step 3: 实现**：PUT handler 解构 `{ name, llmModel }`；name 校验保持；`llmModel !== undefined` 时按 Interfaces 规则计算进 `data`（校验用 `resolveCandidateModels(getAppConfig().aiProvider, getAppConfig())`）；update 的 `data` 从固定 `{ name }` 改为条件展开
- [ ] **Step 4: 运行确认通过**：同 Step 2 + 全量
- [ ] **Step 5: 展示变更并经用户确认后提交** `feat: 错题本更新接口支持设置模型`

### Task 7: 错题本页面模型选择 UI

**Files:**
- Modify: `src/components/notebook-card.tsx`（~60 行，加下拉后预计 <200 行，无需拆分）
- Modify: `src/app/notebooks/page.tsx`（拉取 runtime-config、保存回调）
- Modify: `src/lib/translations.ts`（zh/en）

**Interfaces:**
- Consumes: Task 5 `GET /api/runtime-config` 的 `aiModels`；Task 6 `PUT /api/notebooks/[id]`
- Produces: `NotebookCardProps` 新增 `llmModel?: string | null; onModelChange?: (id: string, model: string | null) => void`（两者都传才渲染选择入口）

- [ ] **Step 1: 实现 UI**（纯前端，无单测；以人工验证为准）：
  - `NotebookCard`：CardContent 的 Badge 区追加「模型」Badge（显示当前模型名或默认），点击弹出 `DropdownMenu`（`@/components/ui/dropdown-menu`），选项 = 默认项 + `models` 列表，当前项打勾（`Check` 图标）；菜单项点击 `e.stopPropagation()` 防触发卡片跳转
  - `notebooks/page.tsx`：加载时 `apiClient.get('/api/runtime-config')` 存 `aiModels`（无 `models` 或长度 0 时不传 `onModelChange`，入口隐藏）；`onModelChange` 调 `apiClient.put('/api/notebooks/' + id, { name: notebook.name, llmModel: model })` 成功后本地更新对应卡片状态
  - `translations.ts`：`notebooks` section 加 `llmModelLabel`（zh: "模型" / en: "Model"）、`llmModelDefault`（zh: "默认" / en: "Default"），两语言都要加
- [ ] **Step 2: 类型与 lint 检查**：`npm run lint`，预期无新增错误
- [ ] **Step 3: 全量回归**：`npm run test:unit && npm run test:integration`，预期全绿
- [ ] **Step 4: 人工验证**：用户在页面上为某错题本选择非默认模型 → 上传该本错题分析时服务端日志（`ai` 模块）显示使用覆盖后的模型；改回默认 → 日志恢复
- [ ] **Step 5: 展示变更并经用户确认后提交** `feat: 错题本页面支持选择 AI 模型`

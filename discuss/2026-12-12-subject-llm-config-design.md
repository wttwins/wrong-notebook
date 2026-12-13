# 设计：按错题本（科目）选择 LLM 模型

日期：2026-12-12
状态：待审批

## 意图

不同科目的错题本使用不同的 LLM 模型：API 地址与密钥全局共享不变，仅按错题本切换模型名；未配置映射的错题本回退到 `.env` 的默认 LLM。

## 目标

- `.env` 支持配置候选模型列表（仅模型名，地址/密钥复用现有配置）。
- 默认 LLM（.env 现有 AI 配置）作为全部错题本的兜底。
- 每个用户在错题本页面为自己的错题本选择模型（默认取 `LLM_MODELS` 第一个），运行时生效、无需重启。
- 现有 provider 抽象（gemini / openai / azure）不被破坏。

## 非目标

- 不做 provider 级切换——地址和 key 全局唯一。
- 不为 Azure provider 提供按错题本换模型（保持默认）。

## 约束

- 配置优先级 `app-config.json > .env > DEFAULT_CONFIG` 不破坏。
- 多用户数据隔离不变；模型选择是用户级的（只能设置自己名下的错题本）。
- 严禁自动提交 git；遵循现有错误处理 / logger / i18n 规范。

## 方案对比

| 方案 | 说明 | 取舍 | 结论 |
|------|------|------|------|
| A. 列表放 .env + 选择结果存 Subject 表（用户在错题本页面自选） | 候选列表静态定义在 .env；每个用户给自己的错题本选模型，随错题本持久化 | 需要 DB 迁移；用户级粒度最贴合"错题本里选模型"的交互 | ✅ 用户已选 |
| B. 列表与映射全放 .env | 实现最简单，全静态 | 任何调整都要重启，且无 UI；映射是系统级的 | ❌ 用户未选 |
| C. 映射存 app-config.json（管理员在设置页统一配置） | 系统级映射，无需迁移 | 普通用户无法自选；错题本归属用户，系统级映射错位 | ❌ 已否决（用户改主意：选模型入口在错题本页面，属用户级） |

## 设计

### 1. .env 模型列表

```bash
# 候选 LLM 模型列表（逗号分隔，仅模型名；地址/密钥沿用 AI_PROVIDER 对应的现有配置）
LLM_MODELS="MiniMax-M4,deepseek-v4.1-flash-1017,kimi-k2"
```

- 解析：逗号分隔 → trim → 过滤空串 → 去重。
- **默认模型语义**：`LLM_MODELS` 已配置时，第一个即为系统默认模型（`OPENAI_MODEL`/`GEMINI_MODEL` 不再强加进列表）；未配置时，列表只含 `OPENAI_MODEL` / `GEMINI_MODEL` 一个默认模型，功能退化为全员默认。

### 2. 选择结果存储（Subject 表）

Subject 表新增可选字段（Prisma 迁移）：

```prisma
model Subject {
    // ...现有字段
    llmModel String? // 该错题本使用的 LLM 模型名；null = 用系统默认
}
```

- 每个用户给自己名下的错题本设置，数据随错题本持久化、随错题本删除而消失。
- 置空 / null = 回退系统默认（`LLM_MODELS` 第一个，或未配置时的 provider 默认模型）。

### 3. AI 工厂改造（src/lib/ai/index.ts）

`getAIService(subjectId?: string): AIService`

- openai：映射命中时复制 active 实例配置并覆盖 `model` 字段（baseUrl / apiKey / disableThinking 复用 active 实例）。
- gemini：映射命中时覆盖 `gemini.model`（apiKey / baseUrl 复用）。
- azure：不支持覆盖，行为不变。
- 映射值不在候选列表中 → 忽略映射并记 `ai` warn 日志，回退默认模型。

### 4. subjectId 的获取

| 调用点 | subjectId 来源 |
|--------|----------------|
| `POST /api/analyze` | 请求体已有 `subjectId` |
| `POST /api/practice/generate` | `errorItem.subjects[0]?.id` |
| `POST /api/reanswer` | `errorItem.subjects[0]?.id` |
| geogebra analyze / generate | `errorItem.subjects[0]?.id` |

拿不到 subjectId 时走默认模型（与未映射行为一致）。

### 5. 错题本页面 UI

- 错题本管理界面每个错题本增加一个「选择模型」入口（按钮弹出 Popover/Dialog 或行内下拉）：
  - 选项 = 「默认」+ `LLM_MODELS` 候选列表；当前选中项高亮。
  - 选择即保存（走现有错题本更新接口 `PUT/PATCH /api/notebooks/[id]` 或等效）。
- 候选列表来源：新增接口 `GET /api/ai/models`，返回 `{ models: string[], defaultModel: string }`（服务端解析 LLM_MODELS + provider 默认模型；需要登录）。
- 文案走 `@/lib/translations.ts`（zh/en），移动端可用。

### 6. 边界行为

- `llmModel` 不在候选列表中 → 忽略 + warn 日志（防止改 .env 后残留选择静默换模型）。
- 拿不到 subjectId → 默认模型。
- `LLM_MODELS` 为空 → 全部错题本走 provider 默认模型，选择入口可隐藏。

## 测试计划

- 单测：env 列表解析（分隔 / trim / 去重 / 默认模型语义）、工厂覆盖逻辑（命中 / 未命中 / 非法值）。
- 集成：analyze 传 subjectId + 错题本 llmModel 命中时 provider 收到覆盖后的 model；null / 非法值走默认；`GET /api/ai/models` 需登录。
- 完成后按仓库规则运行 `npm run test:unit && npm run test:integration`，失败自动修复重跑。

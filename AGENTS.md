# AGENTS.md

本文件为 AI 编码代理（Claude Code、Codex 等）提供本仓库的工作指南。

# 智能错题本 (Smart Wrong Notebook)

基于 AI 的智能错题管理系统：拍照上传错题 → AI 分析（OCR + 解析 + 知识点标签）→ 人工校对入库 → 筛选复习 / 举一反三练习 / 导出打印。支持多用户（数据按 `userId` 严格隔离）、多错题本、管理员后台、抽奖等附加功能。

## 技术栈

- **框架**: Next.js 16 (App Router) + React 19，TypeScript (strict)
- **数据库**: SQLite (Prisma ORM 5.22)，开发库在 `prisma/dev.db`
- **样式**: Tailwind CSS v4 + Shadcn UI (Radix primitives)
- **认证**: NextAuth.js v4 (credentials provider + bcryptjs)
- **AI**: Google Gemini / OpenAI / Azure OpenAI，运行时可动态切换
- **测试**: Vitest（单元 + 集成）+ Playwright（E2E）
- **包管理**: npm

## 常用命令

```bash
# 开发
npm run dev                 # 启动开发服务器 (-H 0.0.0.0)

# 构建
npm run build               # 生产构建 (standalone output)
npm run start               # 启动生产服务器

# 代码检查
npm run lint                # ESLint 检查 (仅 src)

# 测试
npm run test                # 全量 Vitest 测试
npm run test:unit           # 仅单元测试
npm run test:integration    # 仅集成测试
npm run test:coverage       # 带覆盖率
npx vitest run src/__tests__/unit/config.test.ts   # 运行单个测试文件
npm run test:e2e            # Playwright E2E
npm run test:report         # 查看 E2E 报告

# 数据库 (Prisma)
npx prisma migrate dev      # 开发环境迁移
npx prisma db seed          # 种子数据 (默认管理员 admin@localhost / 123456)
npx prisma studio           # 可视化查看数据

# 工具脚本 (scripts/)
node scripts/reset-password.js <邮箱> <新密码>   # 重置用户密码
```

**测试规则**（来自 `.cursorrulers`）：代码编辑完成后（无错误），基于变更自动运行 `npm run test:unit && npm run test:integration`；失败时自动修复并重跑；跳过 .md/.css/.env.example 等非逻辑文件。禁止自动 `npm run build`（除非用户明确要求）。

## 架构总览

### 核心业务流（错题录入闭环）

```
用户上传图片 → 图片压缩 (browser-image-compression, 目标 1MB) → 裁剪 (ImageCropper)
  → POST /api/analyze
      → 按用户年级/学科注入知识点标签到 prompt
      → AI Provider (Gemini/OpenAI/Azure, JSON mode) 分析
      → Zod 校验 (src/lib/ai/schema.ts) → 标签标准化
  → CorrectionEditor 人工校对 (Markdown/LaTeX 实时预览)
  → POST /api/error-items 保存 (自动去重检测, 原图 Base64 入库)
```

### AI 多提供商抽象层 (`src/lib/ai/`)

- **工厂模式**: `getAIService()` (`src/lib/ai/index.ts`) 根据配置返回 Provider 实例；接口定义在 `types.ts`
- **提示词模板**: `prompts.ts`，AI 输出经 Zod (`schema.ts`) 运行时校验；解析链路为 直接解析 → 提取 JSON → jsonrepair → 报错
- 标签查询服务: `tag-service.ts`；预置 10 学科标签数据在 `src/lib/tag-data/`

### 配置优先级（重要）

```
config/app-config.json（最高，网页设置保存，含 AI 配置与抽奖规则）
  > 环境变量 .env（AI_PROVIDER、GOOGLE_API_KEY、NEXTAUTH_SECRET 等）
  > 代码内 DEFAULT_CONFIG（最低）
```

- `config/app-config.json` 在 `.gitignore` 中，不入库；仓库用 `config/.gitkeep` 保留目录
- 读写逻辑在 `src/lib/config.ts`

### 数据模型 (`prisma/schema.prisma`)

```
User ─┬─ Subject（错题本）─┬─ ErrorItem（错题，多对多 KnowledgeTag，1:N ReviewSchedule）
      ├─ PracticeRecord
      └─ KnowledgeTag（无限层级树, 邻接表, 系统/自定义标签）
Prize ── DrawRecord（抽奖功能，记录含奖品名称/图片快照）
```

### 目录结构要点

| 目录 | 职责 |
|------|------|
| `src/app/` | App Router 页面 + `api/` 路由（analyze、error-items、notebooks、practice、lottery、admin 等） |
| `src/components/` | 业务组件；`ui/` 为 Shadcn 基础组件 |
| `src/lib/` | 业务逻辑：`ai/`（AI 抽象层）、`config.ts`、`logger.ts`、`auth.ts`、`prisma.ts`（客户端单例）、`translations.ts`（i18n）、`lottery.ts` 等 |
| `src/contexts/` | `LanguageContext.tsx`（zh/en 语言上下文） |
| `src/__tests__/` | `unit/` + `integration/`，测试环境配置在 `setup.ts` |
| `e2e/` | Playwright E2E 测试 |
| `scripts/` | 维护调试脚本（密码重置、各学科标签种子、AI 连通性测试等） |
| `doc/` | 项目文档（见下） |

### 已知设计约束（不要"顺手"改掉）

1. **自定义 Logger**（`src/lib/logger.ts`）：不用 pino——pino 的 thread-stream 与 Turbopack 不兼容。API 与 pino 兼容，支持 `createLogger('模块名')`、`logger.box()` 等。模块命名规范：API 路由 `api:路径`、AI 层 `ai:子模块`。
2. **错误响应统一**用 `@/lib/api-errors`；日志后端用 `@/lib/logger`，前端用 `@/lib/frontend-logger`（批量发送到 `POST /api/logs/frontend`）。
3. **奖品图片不进数据库**：错题原图是 Base64 入库，但抽奖奖品图存 `data/uploads/prizes/`，DB 只存相对路径（`src/lib/prize-image.ts` 做魔数/路径安全校验）。
4. **抽奖为服务端权威 + 动画演出**：先 `POST /api/lottery/draw` 拿结果再播放转盘动画；库存扣减用 Prisma 事务内条件更新（`updateMany` + `stock: { gt: 0 }`），不能先查再扣。详见 `doc/LOTTERY.md`。
5. **AI Prompt 输出用 XML 标签格式**（非裸 JSON），减少格式错误；标签按学科注入以节省 token。

## 代码规范

### 语言与 Git

- 所有输出使用**简体中文**（回复、思考、代码注释、commit message）
- 🚫 **严禁自动提交**：必须用户确认后才能执行 `git add/commit`；提交前展示 `git status` 和 `git diff`
- 提交格式：`<type>: <中文描述>`（feat/fix/docs/style/refactor/test/chore/ci）
- 🚫 禁止 AI 署名（No Claude/AI attribution）

### TypeScript / React

- 避免 `any`，使用 `unknown` 或具体类型；优先 `import type`
- 组件文件 PascalCase，Props 必须有类型，>200 行需拆分
- 导入顺序：React/Next → 第三方 → `@/components` → `@/lib` → types → styles

### 安全

- 敏感信息存 `.env`，禁止硬编码
- Prisma 参数化查询；验证所有用户输入，过滤 XSS

### 国际化与响应式

- 翻译定义在 `@/lib/translations.ts`，UI 文本使用 `t.section.key`，Fallback 用英文
- UI 必须同时支持 PC 和移动端（Mobile-first）

## 文档索引 (`doc/`)

| 文档 | 内容 |
|------|------|
| `PROJECT_OVERVIEW.md` | 项目全景：技术栈、目录结构、数据模型、设计决策 |
| `operational_flow.md` | 业务流程详解（录入/分析/校对/练习全链路） |
| `LOTTERY.md` | 抽奖功能：数据模型、接口、转盘 UED、迁移与回归验证 |
| `LOGGING_GUIDE.md` | 日志系统用法与最佳实践 |
| `MARKDOWN_GUIDE.md` | Markdown + LaTeX 公式渲染支持 |
| `TABLE_RECOGNITION.md` | AI 表格识别（转 Markdown 表格） |
| `HTTPS_SETUP.md` | 屏幕截图功能所需 HTTPS 配置 |
| `release-guide.md` | 版本发布流程（git tag 触发 Docker 镜像构建） |
| `setup-wsl-network.md` | WSL 局域网访问/端口转发 |

## 深入阅读指引

改动对应模块前建议先读：

- AI 分析链路 → `src/lib/ai/` 全目录 + `doc/operational_flow.md` 阶段二
- 新增 API 路由 → 参照 `src/app/api/` 现有路由的错误处理模式（`@/lib/api-errors`）+ 日志命名规范
- 数据库变更 → `prisma/schema.prisma` + 新增迁移（勿手改 `dev.db`）；抽奖迁移的验证流程见 `doc/LOTTERY.md` 第七节
- 前端页面 → `src/app/` + `src/components/`，文案必须走 i18n

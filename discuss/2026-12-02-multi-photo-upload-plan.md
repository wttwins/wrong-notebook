# 多张照片录入 + 图片旋转 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 错题录入支持一次上传多张照片（多张按顺序合成一条错题），并在裁剪环节支持 90°/180°/270° 旋转。

**Architecture:** 多图数组从上传组件贯通到 AI Provider（vision 多图输入）与数据库（`originalImages` JSON 字段）；裁剪器底层换 `react-easy-crop` 获得旋转能力；两个录入入口共用一个新的 `MultiPhotoUploader` 组件编排"多选 → 逐张裁剪 → 逐张压缩"流程。

**Tech Stack:** Next.js 16 App Router / React 19 / react-easy-crop / Prisma 5 (SQLite) / Vitest

**Spec:** `discuss/2026-12-02-multi-photo-upload-design.md`

## Global Constraints

- AI Prompt 输出保持 XML 标签格式；标签按学科注入
- 错题原图 Base64 入库，每张独立压缩目标 1MB（`processImageFile` 既有行为）
- UI 文案走 i18n（`@/lib/translations.ts`），中英双语；Fallback 英文
- TS 文件 ≤800 行；避免 `any`，用 `unknown` 或具体类型
- 新增 Prisma migration，勿手改 `dev.db`
- 项目规则：**提交前需用户确认**（`git add/commit` 不自动执行）
- 每个任务完成后运行：`npm run test:unit && npm run test:integration`（改动相关测试失败须先修复）
- `POST /api/analyze` 与 `POST /api/error-items` 必须兼容旧的单图请求体（旧客户端/测试不破坏）
- **存储格式统一**：`originalImages` JSON 数组存完整 data URL（与 `originalImageUrl` 惯例一致）；API 请求体每张图允许 data URL 或裸 base64，route 层归一化后传 Provider
- **列表接口瘦身**：错题本列表类接口返回时裁掉 `originalImages` 字段，多图仅在详情接口全量返回；现有 `originalImageUrl` 行为不动
- **导出导入闭环**：`/api/import` 顺带写入 `originalImages`（与导出字段对称），避免往返丢图
- **reanswer 升级**（用户已选 A）：`/api/reanswer` 链路同步升级为多图，AI 重新解题可见完整题目

## Review Focus

1. **图片顺序**：多图按用户选择顺序进入 AI、入库、展示——顺序错乱即缺陷（测试钉在 Task 2/3/7）
2. **混合格式输入**：`imagesBase64[]` 中每项可能是 `data:` URL 或裸 base64，混用都要能解析（测试钉在 Task 3）
3. **旧单图兼容**：只传旧字段 `imageBase64` 的请求、以及存量单图记录的详情页展示，都不能回归（测试钉在 Task 3/7）
4. **旋转方向**：旋转 90° 后裁剪输出的图片方向必须与按钮语义一致（↺=逆时针）（Task 4 手动验证项）
5. **多图上限**：一次超过 5 张应明确拒绝而非静默丢弃（测试钉在 Task 3）

---

### Task 1: 数据模型与共享类型

**Files:**
- Modify: `prisma/schema.prisma`（`model ErrorItem`，`originalImageUrl` 之后）
- Create: `prisma/migrations/<timestamp>_add_original_images/migration.sql`（由 prisma 生成）
- Modify: `src/types/api.ts:48-53`（`ErrorItem` 接口）

**Interfaces:**
- Produces: `ErrorItem.originalImages?: string[]`（types/api.ts）；DB 列 `originalImages String?`

- [ ] **Step 1: 修改 schema** — `model ErrorItem` 中 `originalImageUrl String` 的下一行加 `originalImages String? // JSON 数组，按顺序存全部原图 data URL（含第一张）；旧数据为 null`

- [ ] **Step 2: 生成迁移** — Run: `npx prisma migrate dev --name add_original_images`
  Expected: 迁移创建成功、`prisma generate` 完成，无数据丢失提示

- [ ] **Step 3: 更新 `src/types/api.ts`** — `ErrorItem` 接口在 `originalImageUrl: string;` 后加 `originalImages?: string[];`

- [ ] **Step 4: 验证** — Run: `npm run test:unit && npm run test:integration`
  Expected: 全部通过（schema 变更不破坏现有测试）

- [ ] **Step 5: Commit**（经用户确认）`feat: 错题数据模型新增 originalImages 多图字段`

---

### Task 2: AI 抽象层多图支持

**Files:**
- Modify: `src/lib/ai/types.ts`（`AIService` 接口）
- Modify: `src/lib/ai/openai-provider.ts:217`（`analyzeImage`）+ 新增 `analyzeImages`
- Modify: `src/lib/ai/gemini-provider.ts:161`（同上）
- Modify: `src/lib/ai/azure-provider.ts:142`（同上）
- Modify: `src/lib/ai/prompts.ts:334`（`generateAnalyzePrompt`）
- Test: `src/__tests__/unit/ai-prompts.test.ts`

**Interfaces:**
- Produces:
  - `src/lib/ai/types.ts` 新增并导出：
    ```ts
    export interface AnalyzeImageInput { base64: string; mimeType?: string }
    ```
    `AIService` 新增方法：
    ```ts
    analyzeImages(images: AnalyzeImageInput[], language?: 'zh' | 'en', grade?: 7|8|9|10|11|12|null, subject?: string|null, gradeSemester?: string|null): Promise<ParsedQuestionFromSchema>
    ```
  - `generateAnalyzePrompt(options: PromptOptions)` 的 `PromptOptions` 新增可选 `imageCount?: number`；`imageCount > 1` 时在题目描述指令区插入多图合并说明（按顺序属同一道题、前后连续、合并解析）
- 三个 Provider 的 `analyzeImage` 改为委托：包装成单元素数组调 `analyzeImages`

- [ ] **Step 1: 写失败测试**（`src/__tests__/unit/ai-prompts.test.ts` 新增用例）
  - `generateAnalyzePrompt({ ..., imageCount: 3 })` 输出包含"多张照片"与"按顺序"字样
  - `imageCount` 为 1 或缺省时，输出不包含多图说明
- [ ] **Step 2: 运行确认失败** — Run: `npx vitest run src/__tests__/unit/ai-prompts.test.ts` → FAIL
- [ ] **Step 3: 实现** — `prompts.ts` 的 `PromptOptions` 加 `imageCount?: number`；`generateAnalyzePrompt` 在 `imageCount && imageCount > 1` 时拼接多图说明段（说明 N 张照片按拍摄顺序构成同一道题，前一张末尾与后一张开头连续，须合并理解，表格/图形跨图时须跨图拼接）
- [ ] **Step 4: 测试通过** — Run: 同 Step 2 → PASS
- [ ] **Step 5: 三个 Provider 实现 `analyzeImages`**
  - openai/azure：user 消息 `content` 数组按顺序追加 N 个 `{ type: "image_url", image_url: { url: dataUrl } }` part（注意 openai-provider 的 `adaptMessagesForLongCat` 已兼容 image_url part，无需改）
  - gemini：`parts` 数组按顺序追加 N 个 `{ inlineData: { mimeType, data } }`
  - 所有 Provider：解析、Zod 校验、错误处理复用现有单图实现代码路径（提取共同私有方法或循环体），`handleError` 不变
  - `types.ts` 的 `AIService` 加 `analyzeImages`；各 Provider 的 `analyzeImage` 改为一行委托
  - **reanswer 多图**：`reanswerQuestion` 第 4 参数从 `imageBase64?: string` 改为 `images?: AnalyzeImageInput[]`（3 个 Provider 同步：vision 消息按顺序追加多图，单元素数组行为与旧实现等价），prompt 端在多图时附加与 Task 2 主流程相同的多图合并说明
- [ ] **Step 6: 全量测试** — Run: `npm run test:unit && npm run test:integration` → PASS（`src/__tests__/unit/ai/` 下 provider 既有测试不回归；若其直接调用 `analyzeImage`，委托后行为不变）
- [ ] **Step 7: Commit**（经用户确认）`feat: AI 层支持多图分析 analyzeImages 与多图提示词`

---

### Task 3: /api/analyze 与 /api/reanswer 兼容新旧请求体

**Files:**
- Modify: `src/app/api/analyze/route.ts:24-48`（请求体解析与 AI 调用）
- Modify: `src/app/api/reanswer/route.ts`（请求体 `imageBase64` → `imagesBase64`，归一化后传 `reanswerQuestion`）
- Test: `src/__tests__/integration/analyze.test.ts`、`src/__tests__/integration/reanswer.test.ts`（单测 `reanswer-request.test.ts` 同步请求体类型）

**Interfaces:**
- Consumes: Task 2 的 `analyzeImages(images: AnalyzeImageInput[], ...)`
- Produces: 请求体新增 `imagesBase64?: string[]`（每项可为 `data:` URL 或裸 base64）；`imageBase64` 旧字段仍可用；**上限 5 张**，超出返回 `badRequest`

- [ ] **Step 1: 写失败测试**（`analyze.test.ts` 新增 describe 块，mock `mockAIService.analyzeImages`）
  - `imagesBase64` 传 3 项（一项 data URL、两项裸 base64）→ `analyzeImages` 被调用一次，参数为按顺序的 3 元素数组，data URL 项的 mimeType 被解析、base64 为裸数据
  - 仅传旧字段 `imageBase64` → `analyzeImages` 被调用且数组长度为 1（行为与之前等价）
  - `imagesBase64` 为空数组 → 400 `Missing image data`
  - `imagesBase64` 传 6 项 → 400，提示超出上限
- [ ] **Step 2: 运行确认失败** — Run: `npx vitest run src/__tests__/integration/analyze.test.ts` → 新用例 FAIL
- [ ] **Step 3: 实现** — route.ts 中：
  1. 解析出 `imagesBase64: string[] | undefined` 与旧 `imageBase64`
  2. 归一化为 `AnalyzeImageInput[]`：旧字段 → 单元素数组；每项走现有 data URL 解析逻辑（提取为局部函数复用）
  3. 校验：数组非空、长度 ≤5，违反则 `badRequest`
  4. 调 `aiService.analyzeImages(...)`（grade/subject/gradeSemester 传参不变）
  5. `/api/reanswer` 同规则：接收 `imagesBase64?: string[]`（兼容旧 `imageBase64`），归一化后调 `reanswerQuestion(..., images, ...)`
- [ ] **Step 4: 测试通过** — Run: 同 Step 2 → 全部 PASS（含既有单图用例）
- [ ] **Step 5: Commit**（经用户确认）`feat: /api/analyze 支持多图请求体并兼容旧单图格式`

---

### Task 4: 裁剪器旋转（底层换 react-easy-crop）

**Files:**
- Modify: `src/components/image-cropper.tsx`（整体重写，对外接口不变）
- Modify: `src/lib/translations.ts`（cropper 文案：旋转按钮提示）
- Modify: `package.json`（移除 `react-image-crop`）

**Interfaces:**
- Consumes: `react-easy-crop`（已在依赖中，`onCropComplete(croppedArea, croppedAreaPixels)` + `rotation` prop）
- Produces: 组件对外接口**完全不变**：`{ imageSrc, open, onClose, onCropComplete(blob: Blob) }`——调用方（Task 5/6）零感知

- [ ] **Step 1: 重写 `image-cropper.tsx`**
  - 用 `Cropper` 组件：`image={imageSrc}`、受控 `rotation` 状态（步进 90）、`cropSize` 自适应
  - 工具栏加两个旋转按钮（↺ 逆时针 / ↻ 顺时针，`RotateCcw`/`RotateCw` 图标），点击 ±90 取模 360
  - 确认时按 `croppedAreaPixels + rotation` 用 canvas 输出 JPEG Blob（旋转 90/270 时 canvas 宽高对调；`ctx.translate/rotate` 后绘制），逻辑参考现有 `getCroppedImg` 的输出格式
  - 未拖动裁剪框时确认 → 输出旋转后的整图（保持现有"原图兜底"语义）
- [ ] **Step 2: i18n** — `translations.ts` 的 `common.cropper` 加 `rotateLeft`/`rotateRight`（中：左转 90°/右转 90°，英：Rotate left/right）
- [ ] **Step 3: 移除旧依赖** — Run: `npm uninstall react-image-crop`（仅 image-cropper.tsx 使用，已确认）
- [ ] **Step 4: 构建/测试验证** — Run: `npm run test:unit && npm run test:integration` → PASS
- [ ] **Step 5: 手动验证**（无自动化，需真机浏览器）— Run: `scripts/serve.sh restart` 后在录入页：分别旋转 90/180/270 确认裁剪输出方向正确、↺ 与 ↻ 方向相反
- [ ] **Step 6: Commit**（经用户确认）`feat: 裁剪器支持 90° 步进旋转（底层切换 react-easy-crop）`

---

### Task 5: MultiPhotoUploader 共享编排组件

**Files:**
- Create: `src/components/multi-photo-uploader.tsx`
- Modify: `src/components/upload-zone.tsx`（`onImageSelect` → `onImagesSelect: (files: File[]) => void`）
- Test: `src/__tests__/unit/multi-photo-uploader.test.tsx`（若 RTL 环境复杂可降级为纯函数抽取测试，见 Step 1 说明）

**Interfaces:**
- Consumes: `UploadZone`（Task 5 内改造）、`ImageCropper`（Task 4，接口未变）
- Produces:
  ```ts
  interface MultiPhotoUploaderProps {
      isAnalyzing: boolean;
      onAllCropped: (files: File[]) => void;  // 全部裁剪完成后回调，顺序即选择顺序
  }
  ```
  `UploadZone` 新 props：`onImagesSelect(files: File[])`（多选文件合并追加；截图/拖拽等单文件来源包装成单元素数组；`maxFiles` 放开、input 加 `multiple`）

- [ ] **Step 1: 实现编排逻辑**
  - 状态：`pendingFiles: File[]`（待裁剪队列）、`croppedFiles: File[]`、当前裁剪索引
  - 流程：收到文件追加队列 → 有队列即打开 ImageCropper 裁第一张 → `onCropComplete` 存入 `croppedFiles` 并推进下一张 → 队列裁完调 `onAllCropped(croppedFiles)` 并清空
  - 已选未裁的缩略图条（横向小图 + 右上角 × 删除；删除后重新编号）
  - 裁剪中显示"第 N/M 张"进度（i18n key：`upload.cropProgress`，如"裁剪第 {n} / {m} 张"）
  - 中途 `onClose` 取消 → 清空队列与已裁列表（不产出半套结果）
  - 组件保持 ≤200 行，超过则把缩略图条拆为内部子组件
- [ ] **Step 2: 改造 UploadZone** — `onImageSelect(file: File)` 改为 `onImagesSelect(files: File[])`；`useDropzone` 去 `maxFiles: 1`、`onDrop` 传整个数组；隐藏 input 加 `multiple`；截图流程 `onImagesSelect([file])`
- [ ] **Step 3: 测试** — 将"队列推进"纯逻辑（追加、删除、推进索引、裁完清空）抽为 `usePhotoQueue` hook 或纯函数放 `multi-photo-uploader.tsx` 同文件导出，单测覆盖：追加 3 张 → 依次裁剪完成 → `onAllCropped` 收到 3 个且顺序一致；中间删除 1 张 → 数量与顺序正确；取消 → 全清空
- [ ] **Step 4: 验证** — Run: `npx vitest run src/__tests__/unit/multi-photo-uploader.test.tsx` → PASS；`npm run test:unit && npm run test:integration` → PASS
- [ ] **Step 5: Commit**（经用户确认）`feat: 新增 MultiPhotoUploader 多图编排组件，UploadZone 支持多选`

---

### Task 6: 两个录入页接入多图链路

**Files:**
- Modify: `src/app/notebooks/[id]/add/page.tsx:100-138,308-314,395-424`
- Modify: `src/app/page.tsx`（与 add 页同构的单图流程段）

**Interfaces:**
- Consumes: Task 3 的 `imagesBase64` 请求体；Task 5 的 `MultiPhotoUploader`；`processImageFile(file)` 返回 data URL 字符串
- Produces: 两页的 `handleSave` 请求体新增 `originalImages: string[]`

- [ ] **Step 1: add 页改造**（`notebooks/[id]/add/page.tsx`）
  - `UploadZone`+`ImageCropper` 编排段替换为 `MultiPhotoUploader onAllCropped={handleAnalyze}`
  - `handleAnalyze(files: File[])`：逐张 `processImageFile` → `imagesBase64: string[]`（并保留压缩日志）；`currentImage` 存第一张（供 CorrectionEditor 预览）；`currentImages` 状态存全部
  - `handleSave` 请求体加 `originalImages: currentImages`
  - 页面超 800 行则把分析/保存逻辑抽到同目录 hook 文件
- [ ] **Step 2: 首页改造**（`src/app/page.tsx`）— 与 Step 1 同构修改（首页是"先分析、保存时再选错题本"的流程，保存处同样带 `originalImages`）
- [ ] **Step 3: 文案** — 上传卡片提示文案更新（"可一次选择多张照片，按顺序组成一道题"，中英）
- [ ] **Step 4: 验证** — Run: `npm run lint && npm run test:unit && npm run test:integration` → PASS
- [ ] **Step 5: 手动验证** — `scripts/serve.sh restart` 后：两个入口各上传 2-3 张 → 逐张裁剪+旋转 → AI 返回合并题目 → 校对页保存成功
- [ ] **Step 6: Commit**（经用户确认）`feat: 录入页接入多图上传分析链路`

---

### Task 7: 保存入库与多图展示

**Files:**
- Modify: `src/app/api/error-items/route.ts:29,166`（接收 `originalImages`）
- Modify: `src/app/api/import/route.ts:256`（导入时写入 `originalImages`，与导出对称）
- Modify: `src/app/api/error-items/list/route.ts`、错题本列表类查询（返回时裁掉 `originalImages` 字段）
- Modify: `src/types/api.ts`（Task 1 已加，确认 save 请求类型同步）
- Modify: `src/app/error-items/[id]/page.tsx:530-535,587-605`（原题图区域）
- Modify: `src/app/print-preview/page.tsx:255-265`（打印原图区域）
- Modify: `src/lib/translations.ts`（如需"第 N 张"标注文案）
- Test: `src/__tests__/integration/error-items.test.ts`

**Interfaces:**
- Consumes: Task 1 的 DB 列 `originalImages`
- Produces: 读取统一走 `item.originalImages?.length ? item.originalImages : [item.originalImageUrl]`（旧数据回退）

- [ ] **Step 1: 写失败测试**（`error-items.test.ts` 新增用例）
  - POST 带 `originalImages: [img1, img2, img3]` 与 `originalImageUrl: img1` → 落库后 `originalImages` JSON 解析为 3 项、顺序一致
  - POST 仅带旧 `originalImageUrl` → `originalImages` 为 null，读取回退逻辑可用
  - 导出→导入往返带 `originalImages` → 导入后 3 张图完整（不丢图）
  - 列表接口返回的条目不含 `originalImages` 字段（详情接口仍含）
- [ ] **Step 2: 运行确认失败** — Run: `npx vitest run src/__tests__/integration/error-items.test.ts` → 新用例 FAIL
- [ ] **Step 3: 实现** — route.ts 解析 `originalImages`（校验为数组、长度 ≤5、每项为字符串，非法则 badRequest；合法时存 `JSON.stringify`）；`/api/import` 同步写入；列表类接口返回时剥除 `originalImages`（用 select/字段映射，不动 `originalImageUrl`）；详情页与打印页改为映射渲染多张（纵向连排；详情页图片查看器可逐张切换）
- [ ] **Step 4: 测试通过 + 全量** — Run: `npm run test:unit && npm run test:integration` → PASS（含存量单图用例）
- [ ] **Step 5: 手动验证** — 详情页/打印预览展示多张原图且顺序正确；旧错题记录（单图）展示不回归
- [ ] **Step 6: Commit**（经用户确认）`feat: 错题保存与详情/打印支持多张原图展示`

---

### Task 8: 收尾验证

- [ ] **Step 1: 全量回归** — Run: `npm run lint && npm run test:unit && npm run test:integration` → 全部 PASS
- [ ] **Step 2: 端到端手动回归** — `scripts/serve.sh restart`；走通"多选 3 张（含横拍 1 张旋转 90°）→ 逐张裁剪 → AI 合并分析 → 校对 → 保存 → 详情多图 → 打印"
- [ ] **Step 3: 依赖清理确认** — `grep -r "react-image-crop" src/ package.json` → 无残留

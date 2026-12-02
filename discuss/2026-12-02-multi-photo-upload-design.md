# 设计文档：错题录入支持多张照片 + 图片旋转

> 状态：待评审
> 日期：2026-12-02

## 一、意图与背景

一道题目太长（如占半页的大题）一张照片拍不下，用户需要分 2-3 张按顺序拍摄。当前录入链路从上传到入库全链路只支持单张照片，导致这类题目无法完整录入。

同时，拍照手法问题可能导致照片方向不正（横拍、倒拍），需要在裁剪环节支持旋转（90°/180°/270°）后再上传。

## 二、目标 / 非目标 / 反目标

### 目标

1. 录入页支持一次上传多张照片（多选或连续拍照），多张照片按顺序合成**一条**错题记录
2. AI 分析接收多张图片，理解"多张图按顺序属于同一道题"
3. 裁剪环节支持每张照片旋转 90°/180°/270°
4. 错题详情页、打印预览按顺序展示全部原图
5. 存量单图数据完全兼容，无需迁移数据内容

### 非目标

- 不做"一次选多张、每张各自成一条错题"的批量录入模式
- 不做图片拖动调整顺序（第一版固定为选择顺序，后续可加）
- 不做证件照/试卷整页切分等高级功能

### 反目标（出现即为失败）

- 拼接方案：不在前端把多张图拼成一张长图（会因压缩到 1MB 损失小字分辨率，影响 OCR 质量）
- 丢失原图：任何一张原图都不能因多图改造而丢失
- 存量数据破坏：旧错题记录的原图展示不能因此失效

## 三、约束

- 错题原图仍以 Base64 入 SQLite（现有设计约束），每张独立压缩（目标 1MB）
- AI Provider 三实现（OpenAI/Gemini/Azure）都要支持多图
- AI Prompt 保持 XML 标签输出格式
- UI 文案走 i18n（`@/lib/translations.ts`），PC/移动端双端可用
- 文件行数上限：TS 文件 ≤800 行

## 四、方案对比（已选定 B）

### 方案 A：前端拼接长图（否决）

多张图 canvas 垂直拼接后走现有单图链路。改动最小，但长图压缩后小字模糊、原图丢失，影响核心的 OCR 识别质量。

### 方案 B：多图数组贯通全链路（选定）✅

每张图独立裁剪/旋转/压缩，请求体改 `imagesBase64[]`，AI vision 接口原生多图输入，数据库新增多图字段。改动面大但语义正确、识别质量最优。

## 五、设计

### 5.1 前端录入（两个入口同步改）

`src/app/page.tsx`（首页快速录入）与 `src/app/notebooks/[id]/add/page.tsx`（错题本内录入）现有相同的单图流程，均需升级：

```
UploadZone（支持 multiple 多选/连续拍照）
  → 维护 photos: File[] 列表（缩略图预览，支持删除单张）
  → 逐张进入 ImageCropper（裁剪 + 旋转 90°/180°/270°）
  → 全部完成 → 逐张 processImageFile 压缩 → imagesBase64[]
  → POST /api/analyze { imagesBase64: [...] }
```

裁剪交互：多选后进入"逐张裁剪"流程，每张裁剪完成后自动进入下一张，顶部显示"第 2/3 张"进度。旋转按钮（↺90° ↻90° / 180°）放在裁剪器工具栏。

### 5.2 图片旋转

现用 `react-image-crop` 无旋转能力；`react-easy-crop`（已在 package.json 中但未使用）原生支持 rotation。**决策：改造 ImageCropper 底层为 react-easy-crop**，一次性获得裁剪+旋转，旋转 90° 步进，输出时 canvas 应用旋转。`react-image-crop` 若无他处使用则移除依赖。

### 5.3 API 层

`POST /api/analyze`：请求体从 `imageBase64: string` 扩展为兼容两种形式——优先 `imagesBase64: string[]`（新），兼容旧 `imageBase64`（旧客户端/测试不破坏）。服务端统一转数组处理。

### 5.4 AI 抽象层

- `types.ts`：`analyzeImage(imageBase64, ...)` → 新增 `analyzeImages(images: {base64, mimeType}[], ...)`；单图方法保留为多图的便捷封装（内部包装成单元素数组），避免破坏现有调用与测试
- `openai-provider.ts` / `gemini-provider.ts` / `azure-provider.ts`：vision 消息体从单 image part 改为按顺序追加多个 image part（OpenAI: `image_url` 数组；Gemini: 多个 inlineData part）
- `prompts.ts`：新增多图说明——"本次提供 N 张照片，按顺序属于同一道题，前一张末尾与后一张开头是连续内容，请合并为完整题目解析"

### 5.5 数据模型（Prisma 迁移）

```prisma
model ErrorItem {
  originalImageUrl String          // 保留：存第一张图，兼容现有读取方
  originalImages   String?         // 新增：JSON 数组，按顺序存全部原图 data URL
  ...
}
```

- 新记录写入 `originalImages`（含单图也写，统一读取路径）
- 读取方优先取 `originalImages`，为空（旧数据）回退 `originalImageUrl`
- 新增 Prisma migration，勿手改 dev.db

### 5.6 保存与展示

- `POST /api/error-items`：接收并写入 `originalImages`
- `src/types/api.ts`：`ErrorItem` 类型新增 `originalImages?: string[]`
- 详情页 `error-items/[id]/page.tsx`、打印预览 `print-preview/page.tsx`：按顺序渲染多张原图（纵向排列，图片间标注"第 N 张"或直接连排，第一版连排即可）
- `/api/import` 与 `openclaw/batch-upload`：不动，仍是单图写入

## 六、留给实现者的决策

- 多选后删除单张的交互（缩略图右上角 × 即可）
- `analyzeImages` 与旧 `analyzeImage` 的具体函数签名微调
- 测试用例的划分（单测：prompts/类型；集成：analyze 接口兼容新旧请求体）

## 七、验收清单

1. 首页与错题本录入页均可多选 2-3 张照片，逐张裁剪+旋转后合成一条错题
2. AI 返回的分析结果基于多张图合并的完整题目
3. 详情页/打印预览按顺序展示全部原图
4. 存量单图错题详情页展示不受影响
5. 旋转 90°/180°/270° 后裁剪保存的方向正确
6. `npm run test:unit && npm run test:integration` 通过

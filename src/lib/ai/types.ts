// Re-export the Zod-validated type from schema.ts
export type { ParsedQuestionFromSchema as ParsedQuestion } from './schema';
import type { ParsedQuestionFromSchema } from './schema';

// Import and re-export MistakeStatus from the single source of truth
import type { MistakeStatus } from '../mistake-status';
export type { MistakeStatus };

export type DifficultyLevel = 'easy' | 'medium' | 'hard' | 'harder';

export interface ReanswerQuestionResult {
    answerText: string;
    analysis: string;
    knowledgePoints: string[];
    wrongAnswerText: string;
    mistakeAnalysis: string;
    mistakeStatus: MistakeStatus;
}

export interface GeogebraAnalysisResult {
    suitable: boolean;
    commands: string[];
    description: string;
}

/**
 * GeoGebra 第一步：题目解析与可行性评估结果
 */
export interface GeogebraStepAnalysisResult {
    /** 是否为数学/物理题 */
    isMathPhysics: boolean;
    /** 是否适合 GeoGebra 动态演示 */
    suitable: boolean;
    /** 判断理由（不适合时为拒绝原因） */
    reason: string;
    /** 题目解析文本（Markdown） */
    analysisText: string;
    /** 构造步骤，每步一项 */
    steps: string[];
}

/**
 * 一次分析请求中的单张图片输入
 */
export interface AnalyzeImageInput {
    /** 裸 base64 数据（不含 data: 前缀） */
    base64: string;
    mimeType?: string;
}

export interface AIService {
    analyzeImage(imageBase64: string, mimeType?: string, language?: 'zh' | 'en', grade?: 7 | 8 | 9 | 10 | 11 | 12 | null, subject?: string | null, gradeSemester?: string | null): Promise<ParsedQuestionFromSchema>;
    /**
     * 多图分析：多张照片按顺序属于同一道题，由 AI 合并理解
     */
    analyzeImages(images: AnalyzeImageInput[], language?: 'zh' | 'en', grade?: 7 | 8 | 9 | 10 | 11 | 12 | null, subject?: string | null, gradeSemester?: string | null): Promise<ParsedQuestionFromSchema>;
    generateSimilarQuestion(originalQuestion: string, knowledgePoints: string[], language?: 'zh' | 'en', difficulty?: DifficultyLevel, gradeSemester?: string | null): Promise<ParsedQuestionFromSchema>;
    reanswerQuestion(questionText: string, language?: 'zh' | 'en', subject?: string | null, images?: AnalyzeImageInput[], gradeSemester?: string | null): Promise<ReanswerQuestionResult>;
    generateCommandsFromAnalysis(questionText: string, analysisText: string, previousErrors?: string, images?: AnalyzeImageInput[]): Promise<GeogebraAnalysisResult>;
}

export interface AIConfig {
    apiKey?: string;
    baseUrl?: string;
    model?: string;
    /**
     * 关闭推理模型的「思考模式」。
     * true = 强制关闭；false = 强制开启；undefined = 由 Provider 按端点自动判定。
     */
    disableThinking?: boolean;
    // Azure OpenAI 特有字段
    azureDeployment?: string;   // Azure 部署名称
    azureApiVersion?: string;   // API 版本 (如 2024-02-15-preview)
}

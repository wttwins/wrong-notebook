import OpenAI from "openai";
import * as undici from "undici";
import { AIService, ParsedQuestion, DifficultyLevel, AIConfig, ReanswerQuestionResult, GeogebraAnalysisResult, AnalyzeImageInput } from "./types";
import { generateAnalyzePrompt, generateSimilarQuestionPrompt, generateGeogebraCommandsPrompt } from './prompts';
import { extractJsonObject } from './json-extract';
import { getAppConfig } from '../config';
import { safeParseParsedQuestion } from './schema';
import { getMathTagsFromDB, getTagsFromDB } from './tag-service';
import { createLogger } from '../logger';
import { normalizeMistakeStatusForSave } from '../mistake-status';

const logger = createLogger('ai:openai');

/**
 * 思考模式默认策略：
 * - 显式 true/false 永远优先，与端点是否被识别无关；
 * - 普通三操作和 LongCat 图片分支保留旧默认 disabled；
 * - GeoGebra 未显式选择时仅对已识别端点默认 disabled，未知端点不发字段。
 */
const THINKING_CAPABLE_HOSTS = (process.env.THINKING_CAPABLE_HOSTS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

function isThinkingCapableEndpoint(baseUrl?: string): boolean {
    if (!baseUrl) return false;
    const lower = baseUrl.toLowerCase();
    return THINKING_CAPABLE_HOSTS.some((host) => lower.includes(host));
}

type OpenAIUserContent = string | Array<
    { type: "text"; text: string } |
    { type: "image_url"; image_url: { url: string } }
>;

export class OpenAIProvider implements AIService {
    private openai: OpenAI;
    private model: string;
    private baseURL: string;
    private apiKey: string;
    private isLongCat: boolean;
    private disableThinking: boolean;
    private explicitDisableThinking: boolean | undefined;
    private isThinkingCapable: boolean;

    constructor(config?: AIConfig) {
        const apiKey = config?.apiKey;
        const baseURL = config?.baseUrl;

        if (!apiKey) {
            throw new Error("AI_AUTH_ERROR: OPENAI_API_KEY is required for OpenAI provider");
        }

        // Node 内置 fetch（undici）的 headersTimeout 默认 300 秒——非流式 LLM 调用
        // 响应头要等模型全部生成完才返回，超过 300 秒会被 undici 掐断并包装成
        // "Request timed out"。这里给客户端配置自定义 dispatcher，取消 undici 层
        // 的头/体超时，让超时完全由 SDK 的 timeout 参数（默认 600s）统一控制。
        const longTimeoutDispatcher = new undici.Agent({
            headersTimeout: 0,
            bodyTimeout: 0,
        });

        this.openai = new OpenAI({
            apiKey: apiKey,
            baseURL: baseURL || undefined,
            fetchOptions: {
                dispatcher: longTimeoutDispatcher,
            } as any,
            defaultHeaders: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            },
        });

        this.model = config?.model || 'gpt-4o'; // Fallback for safety
        this.baseURL = baseURL || 'https://api.openai.com/v1';
        this.apiKey = apiKey;
        this.isLongCat = this.baseURL.includes('longcat.chat');

        // 先保存用户显式选择，再保存解析后的实际默认值。
        this.isThinkingCapable = isThinkingCapableEndpoint(this.baseURL);
        this.explicitDisableThinking = config?.disableThinking;
        this.disableThinking = config?.disableThinking ?? this.isThinkingCapable;

        logger.info({
            provider: 'OpenAI',
            model: this.model,
            baseURL: this.baseURL,
            apiKeyPrefix: apiKey.substring(0, 8) + '...',
            disableThinking: this.disableThinking,
            thinkingCapableEndpoint: this.isThinkingCapable,
        }, 'AI Provider initialized');
    }

    /**
     * 构造控制思考模式的请求参数。
     *
     * 部分推理型端点通过顶层 `thinking` 字段控制（OpenAI 官方接口无此字段，
     * 但 SDK 会原样透传未知的顶层参数）。
     * 关闭思考可避免思维链吃满 max_tokens 导致 content 为空。
     */
    private thinkingParam(legacyDefaultDisabled = false): Record<string, unknown> {
        if (this.explicitDisableThinking !== undefined) {
            return { thinking: { type: this.explicitDisableThinking ? 'disabled' : 'enabled' } };
        }
        // 按操作保留 main 的默认行为，而不是用主机识别覆盖旧的 disabled。
        if (legacyDefaultDisabled || this.disableThinking) {
            return { thinking: { type: 'disabled' } };
        }
        return {};
    }

    /**
     * 合并请求参数。思考模式参数需要在运行时按配置注入，
     * 而 OpenAI SDK 的请求类型不允许未知顶层字段，故此处统一断言。
     */
    private withThinking<T extends object>(params: T, legacyDefaultDisabled = true): T {
        return { ...params, ...this.thinkingParam(legacyDefaultDisabled) } as T;
    }

    private adaptMessagesForLongCat(messages: Array<{ role: string; content: any }>): Array<{ role: string; content: any }> {
        return messages.map(msg => {
            if (typeof msg.content === 'string') {
                return { ...msg, content: [{ type: 'text', text: msg.content }] };
            }
            if (Array.isArray(msg.content)) {
                const adapted = msg.content.map((part: any) => {
                    if (part.type === 'image_url') {
                        return {
                            type: 'input_image',
                            input_image: { data: [part.image_url.url], type: 'url' }
                        };
                    }
                    return part;
                });
                return { ...msg, content: adapted };
            }
            return msg;
        });
    }

    private extractTag(text: string, tagName: string): string | null {
        const startTag = `<${tagName}>`;
        const endTag = `</${tagName}>`;
        const startIndex = text.indexOf(startTag);

        // 如果找不到开始标签，返回 null
        if (startIndex === -1) {
            return null;
        }

        const contentStartIndex = startIndex + startTag.length;
        const endIndex = text.lastIndexOf(endTag);

        // 特殊处理：如果闭合标签丢失（通常主要发生在最后的 analysis 标签被截断时）
        // 我们尝试读取到字符串末尾
        if (endIndex === -1 && tagName === 'analysis') {
            logger.warn({ tagName }, 'Tag was verified unclosed, treating as truncated and reading to end');
            return text.substring(contentStartIndex).trim();
        }

        if (endIndex === -1 || contentStartIndex >= endIndex) {
            return null;
        }

        return text.substring(contentStartIndex, endIndex).trim();
    }

    private parseResponse(text: string): ParsedQuestion {
        logger.debug({ textLength: text.length }, 'Parsing AI response');

        const questionText = this.extractTag(text, "question_text");
        const answerText = this.extractTag(text, "answer_text");
        const analysis = this.extractTag(text, "analysis");
        const subjectRaw = this.extractTag(text, "subject");
        const knowledgePointsRaw = this.extractTag(text, "knowledge_points");
        const requiresImageRaw = this.extractTag(text, "requires_image");
        const wrongAnswerText = this.extractTag(text, "wrong_answer_text") || "";
        const mistakeAnalysis = this.extractTag(text, "mistake_analysis") || "";
        const mistakeStatusRaw = this.extractTag(text, "mistake_status");

        // Basic Validation
        if (!questionText || !answerText || !analysis) {
            logger.error({ rawTextSample: text.substring(0, 500) }, 'Missing critical XML tags');
            throw new Error("Invalid AI response: Missing critical XML tags (<question_text>, <answer_text>, or <analysis>)");
        }

        // Process Subject
        let subject: ParsedQuestion['subject'] = '其他';
        const validSubjects: ParsedQuestion['subject'][] = ["数学", "物理", "化学", "生物", "英语", "语文", "历史", "地理", "政治", "其他"];
        if (subjectRaw && (validSubjects as string[]).includes(subjectRaw)) {
            subject = subjectRaw as ParsedQuestion['subject'];
        }

        // Process Knowledge Points
        let knowledgePoints: string[] = [];
        if (knowledgePointsRaw) {
            // Split by comma or newline, trim whitespaces
            knowledgePoints = knowledgePointsRaw.split(/[,，\n]/).map(k => k.trim()).filter(k => k.length > 0);
        }

        // Process requiresImage (default to false if not present or unrecognized)
        const requiresImage = requiresImageRaw?.toLowerCase().trim() === 'true';
        const mistakeStatus = normalizeMistakeStatusForSave(mistakeStatusRaw, wrongAnswerText);

        // Construct Result
        const result: ParsedQuestion = {
            questionText,
            answerText,
            analysis,
            wrongAnswerText,
            mistakeAnalysis,
            mistakeStatus,
            subject,
            knowledgePoints,
            requiresImage
        };

        // Final Schema Validation (just to be safe, though likely compliant by now)
        const validation = safeParseParsedQuestion(result);
        if (validation.success) {
            logger.debug('Validated successfully via XML tags');
            return validation.data;
        } else {
            logger.warn({ validationError: validation.error.format() }, 'Schema validation warning');
            // We still return it as we trust our extraction more than the schema at this point (or we can throw)
            // Let's return the extracted data to be permissive
            return result;
        }
    }

    async analyzeImage(imageBase64: string, mimeType: string = "image/jpeg", language: 'zh' | 'en' = 'zh', grade?: 7 | 8 | 9 | 10 | 11 | 12 | null, subject?: string | null, gradeSemester?: string | null): Promise<ParsedQuestion> {
        return this.analyzeImages([{ base64: imageBase64, mimeType }], language, grade, subject, gradeSemester);
    }

    async analyzeImages(images: AnalyzeImageInput[], language: 'zh' | 'en' = 'zh', grade?: 7 | 8 | 9 | 10 | 11 | 12 | null, subject?: string | null, gradeSemester?: string | null): Promise<ParsedQuestion> {
        const config = getAppConfig();

        // 从数据库获取各学科标签
        // 如果指定了学科，只获取该学科；否则获取所有学科标签供 AI 判断
        const prefetchedMathTags = (subject === '数学' || !subject) ? await getMathTagsFromDB(grade || null) : [];
        const prefetchedPhysicsTags = (subject === '物理' || !subject) ? await getTagsFromDB('physics') : [];
        const prefetchedChemistryTags = (subject === '化学' || !subject) ? await getTagsFromDB('chemistry') : [];
        const prefetchedBiologyTags = (subject === '生物' || !subject) ? await getTagsFromDB('biology') : [];
        const prefetchedEnglishTags = (subject === '英语' || !subject) ? await getTagsFromDB('english') : [];

        const systemPrompt = generateAnalyzePrompt(language, grade, subject, {
            customTemplate: config.prompts?.analyze,
            imageCount: images.length,
            prefetchedMathTags,
            prefetchedPhysicsTags,
            prefetchedChemistryTags,
            prefetchedBiologyTags,
            prefetchedEnglishTags,
        }, gradeSemester);

        // 多图按顺序追加为多个 image_url part
        const imageParts = images.map(img => ({
            type: "image_url" as const,
            image_url: { url: `data:${img.mimeType || 'image/jpeg'};base64,${img.base64}` },
        }));
        const totalImageSize = images.reduce((sum, img) => sum + img.base64.length, 0);

        logger.box('🔍 AI Image Analysis Request', {
            provider: 'OpenAI',
            endpoint: `${this.baseURL}/chat/completions`,
            imageCount: images.length,
            imageSize: `${totalImageSize} bytes`,
            model: this.model,
            language,
            grade: grade || 'all'
        });
        logger.box('📝 Full System Prompt', systemPrompt);

        try {
            // 构建请求参数（用于日志显示，图片数据截断）
            const requestParamsForLog = {
                model: this.model,
                messages: [
                    {
                        role: "system",
                        content: systemPrompt
                    },
                    {
                        role: "user",
                        content: images.map(img => ({
                            type: "image_url",
                            image_url: {
                                url: `data:${img.mimeType || 'image/jpeg'};base64,[...${img.base64.length} bytes base64 data...]`,
                            },
                        })),
                    },
                ],
                max_tokens: 32768,
            };

            logger.box('📤 API Request (发送给 AI 的原始请求)', JSON.stringify(requestParamsForLog, null, 2));

            let response: any;

            if (this.isLongCat) {
                // LongCat 使用不同的多模态格式，绕过 SDK 直接请求
                const messages = this.adaptMessagesForLongCat([
                    { role: "system", content: systemPrompt },
                    { role: "user", content: imageParts },
                ]);

                const res = await fetch(`${this.baseURL}/chat/completions`, {
                    method: 'POST',
                    headers: {
                        'Authorization': `Bearer ${this.apiKey}`,
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({
                        model: this.model,
                        messages,
                        ...this.thinkingParam(true),
                        max_tokens: 32768,
                    }),
                });

                if (!res.ok) {
                    const errBody = await res.text();
                    logger.error({ status: res.status, body: errBody }, 'LongCat API error');
                    throw new Error(`${res.status} status code (${errBody})`);
                }

                response = await res.json();
            } else {
                response = await this.openai.chat.completions.create(
                    this.withThinking({
                        model: this.model,
                        messages: [
                            {
                                role: "system",
                                content: systemPrompt
                            },
                            {
                                role: "user",
                                content: imageParts,
                            },
                        ],
                        // response_format: { type: "json_object" }, // Removing to improve compatibility with 3rd party providers
                        max_tokens: 32768,
                    }) as any
                );
            }

            logger.box('📦 Full API Response', JSON.stringify(response, null, 2));

            // 检查响应是否有效
            if (!response || !response.choices || response.choices.length === 0) {
                logger.error({ response: JSON.stringify(response) }, 'Invalid API response - no choices array');
                throw new Error("AI_RESPONSE_ERROR: API returned empty or invalid response");
            }

            const text = response.choices[0]?.message?.content || "";

            logger.box('🤖 AI Raw Response', text);

            if (!text) throw new Error("Empty response from AI");
            const parsedResult = this.parseResponse(text);

            logger.box('✅ Parsed & Validated Result', JSON.stringify(parsedResult, null, 2));

            return parsedResult;

        } catch (error) {
            logger.box('❌ Error during AI analysis', {
                error: error instanceof Error ? error.message : String(error),
                stack: error instanceof Error ? error.stack : undefined
            });
            this.handleError(error);
            throw error;
        }
    }

    async generateSimilarQuestion(originalQuestion: string, knowledgePoints: string[], language: 'zh' | 'en' = 'zh', difficulty: DifficultyLevel = 'medium', gradeSemester?: string | null): Promise<ParsedQuestion> {
        const config = getAppConfig();
        const systemPrompt = generateSimilarQuestionPrompt(language, originalQuestion, knowledgePoints, difficulty, {
            customTemplate: config.prompts?.similar
        }, gradeSemester);
        const userPrompt = `\nOriginal Question: "${originalQuestion}"\nKnowledge Points: ${knowledgePoints.join(", ")}\n    `;

        logger.box('🎯 Generate Similar Question Request', {
            provider: 'OpenAI',
            endpoint: `${this.baseURL}/chat/completions`,
            model: this.model,
            originalQuestion: originalQuestion.substring(0, 100) + '...',
            knowledgePoints: knowledgePoints.join(', '),
            difficulty,
            language
        });
        logger.box('📝 System Prompt', systemPrompt);
        logger.box('📝 User Prompt', userPrompt);

        try {
            const response = await this.openai.chat.completions.create(
                this.withThinking({
                    model: this.model,
                    messages: [
                        { role: "system", content: systemPrompt },
                        { role: "user", content: userPrompt },
                    ],
                    // response_format: { type: "json_object" }, // Removing to improve compatibility with 3rd party providers
                    max_tokens: 32768,
                }) as any
            );

            const text = response.choices[0]?.message?.content || "";

            logger.box('🤖 AI Raw Response', text);

            if (!text) throw new Error("Empty response from AI");
            const parsedResult = this.parseResponse(text);

            logger.box('✅ Parsed & Validated Result', JSON.stringify(parsedResult, null, 2));

            return parsedResult;

        } catch (error) {
            logger.box('❌ Error during question generation', {
                error: error instanceof Error ? error.message : String(error),
                stack: error instanceof Error ? error.stack : undefined
            });
            this.handleError(error);
            throw error;
        }
    }

    async reanswerQuestion(questionText: string, language: 'zh' | 'en' = 'zh', subject?: string | null, images?: AnalyzeImageInput[], gradeSemester?: string | null): Promise<ReanswerQuestionResult> {
        const { generateReanswerPrompt, generateMultiImageInstruction } = await import('./prompts');
        let prompt = generateReanswerPrompt(language, questionText, subject, undefined, gradeSemester);
        if (images && images.length > 1) {
            prompt += '\n\n' + generateMultiImageInstruction(images.length);
        }

        logger.info({
            provider: 'OpenAI',
            endpoint: `${this.baseURL}/chat/completions`,
            model: this.model,
            questionLength: questionText.length,
            subject: subject || 'auto',
            imageCount: images?.length || 0
        }, 'Reanswer Question Request');
        logger.debug({ prompt }, 'Full prompt');

        try {
            // 根据是否有图片构建不同的消息内容
            let userContent: OpenAIUserContent = "请根据上述题目提供答案和解析。";
            if (images && images.length > 0) {
                // 如果有图片，构建多模态消息（多张图按顺序追加）
                const imageParts = images.map(img => {
                    const url = img.base64.startsWith('data:') ? img.base64 : `data:${img.mimeType || 'image/jpeg'};base64,${img.base64}`;
                    return { type: "image_url" as const, image_url: { url } };
                });
                logger.debug({ imageCount: images.length }, 'Images added to request');
                userContent = [
                    { type: "text", text: "请结合图片和题目描述提供答案和解析。" },
                    ...imageParts
                ];
            } else {
                logger.debug({ hasImages: !!images?.length }, 'No image data');
            }

            // 打印请求参数
            const requestParams = {
                model: this.model,
                messages: [
                    { role: "system", content: prompt.substring(0, 200) + "..." },
                    { role: "user", content: typeof userContent === 'string' ? userContent : "[包含图片的多模态消息]" }
                ],
                max_tokens: 32768
            };
            logger.debug({ requestParams }, 'Request parameters');

            const response = await this.openai.chat.completions.create(
                this.withThinking({
                    model: this.model,
                    messages: [
                        { role: "system", content: prompt },
                        { role: "user", content: userContent }
                    ],
                    max_tokens: 32768,
                }) as any
            );

            logger.debug({ response: JSON.stringify(response) }, 'Full API response');

            // 检查响应是否有效
            if (!response || !response.choices || response.choices.length === 0) {
                logger.error({ response: JSON.stringify(response) }, 'Invalid API response - no choices array');
                throw new Error("AI_RESPONSE_ERROR: API returned empty or invalid response");
            }

            const text = response.choices[0]?.message?.content || "";

            logger.debug({ rawResponse: text }, 'AI raw response');

            if (!text) throw new Error("Empty response from AI");

            // 解析响应
            const answerText = this.extractTag(text, "answer_text") || "";
            const analysis = this.extractTag(text, "analysis") || "";
            const knowledgePointsRaw = this.extractTag(text, "knowledge_points") || "";
            const knowledgePoints = knowledgePointsRaw.split(/[,，\n]/).map(k => k.trim()).filter(k => k.length > 0);
            const wrongAnswerText = this.extractTag(text, "wrong_answer_text") || "";
            const mistakeAnalysis = this.extractTag(text, "mistake_analysis") || "";
            const mistakeStatus = normalizeMistakeStatusForSave(
                this.extractTag(text, "mistake_status"),
                wrongAnswerText
            );

            logger.info('Reanswer parsed successfully');

            return { answerText, analysis, knowledgePoints, wrongAnswerText, mistakeAnalysis, mistakeStatus };

        } catch (error) {
            logger.error({ error, stack: error instanceof Error ? error.stack : undefined }, 'Error during reanswer');
            this.handleError(error);
            throw error;
        }
    }

    /** GeoGebra 请求底座：发送提示词（可附题目图片）→ 提取 JSON 对象。空响应/非法 JSON 自动重试一次 */
    private async geogebraRequest(prompt: string, images?: AnalyzeImageInput[]): Promise<Record<string, unknown>> {
        try {
            let lastError: Error | null = null;
            // 有图时 user 消息升级为多模态 content 数组（与 analyzeImages 同格式）
            const userContent: string | Array<
                | { type: "text"; text: string }
                | { type: "image_url"; image_url: { url: string } }
            > =
                images && images.length > 0
                    ? [
                        { type: "text", text: "请按提示词要求输出 JSON。" },
                        ...images.map((img): { type: "image_url"; image_url: { url: string } } => ({
                            type: "image_url",
                            image_url: { url: `data:${img.mimeType || 'image/jpeg'};base64,${img.base64}` },
                        })),
                    ]
                    : "请按提示词要求输出 JSON。";
            // 思考模式自适应：显式配置优先；未配置时不发送 thinking 字段；
            // 空响应（思维链吃满配额，kimi 类）→ 重试强制禁用；
            // 端点拒绝 disabled（要求 adaptive thinking，MiniMax-M4 类）→ 重试省略字段。
            let mode: 'auto' | 'force-disabled' | 'omit' = 'auto';
            for (let attempt = 1; attempt <= 2; attempt++) {
                const params: Record<string, unknown> = {
                    model: this.model,
                    messages: [
                        { role: "system", content: prompt },
                        { role: "user", content: userContent }
                    ],
                    // 配额 64k：GeoGebra 输出 token 较大（多条命令的大 JSON），主流程为 32k
                    max_tokens: 65536,
                };
                if (mode === 'force-disabled') {
                    params.thinking = { type: 'disabled' };
                } else if (mode !== 'omit') {
                    const tp = this.thinkingParam(false);
                    if (tp.thinking !== undefined) params.thinking = tp.thinking;
                }

                let text = '';
                try {
                    // 非流式：等模型整体生成完再返回（GGB 命令需要整体解析后一次性渲染）。
                    // maxRetries: 0 —— 禁用 SDK 静默自动重试（默认 2 次），避免一次点击
                    // 产生多次顺序模型调用；超时对齐前端 600s，失败立即返回明确错误。
                    const response: any = await this.openai.chat.completions.create(params as any, {
                        timeout: 600_000,
                        maxRetries: 0,
                    });
                    text = response?.choices?.[0]?.message?.content || '';
                } catch (e) {
                    const msg = e instanceof Error ? e.message : String(e);
                    if (attempt === 1 && /adaptive thinking|is not allowed|effort=none/i.test(msg)) {
                        lastError = e instanceof Error ? e : new Error(msg);
                        logger.warn({ attempt, model: this.model }, '端点拒绝禁用思考，下次省略 thinking 字段重试');
                        mode = 'omit';
                        continue;
                    }
                    throw e;
                }

                // 记录模型返回的完整结果，与 GeoGebra prompt sent 日志对照排查
                logger.info({ result: text, attempt, thinkingMode: mode }, 'GeoGebra prompt result');

                if (!text) {
                    // 思考模型偶发把 token 全部耗在推理上导致正文为空，下次强制禁用思考重试
                    lastError = new Error("Empty response from AI");
                    mode = 'force-disabled';
                    continue;
                }

                const parsed = extractJsonObject(text);
                if (!parsed) {
                    lastError = new Error("AI_RESPONSE_INVALID: GeoGebra 响应不是合法 JSON");
                    continue;
                }
                return parsed;
            }
            throw lastError ?? new Error("Empty response from AI");
        } catch (error) {
            logger.error({ error, stack: error instanceof Error ? error.stack : undefined }, 'Error during GeoGebra analysis');
            this.handleError(error);
            throw error;
        }
    }

    async generateCommandsFromAnalysis(questionText: string, analysisText: string, previousErrors?: string, images?: AnalyzeImageInput[]): Promise<GeogebraAnalysisResult> {
        const prompt = generateGeogebraCommandsPrompt(questionText, analysisText, previousErrors);

        logger.info({
            provider: 'OpenAI',
            model: this.model,
            questionLength: questionText.length,
            imageCount: images?.length || 0,
        }, 'GeoGebra commands request');

        // 记录发送给模型的完整提示词，便于排查生成质量问题
        logger.info({ prompt }, 'GeoGebra prompt sent');

        const parsed = await this.geogebraRequest(prompt, images);

        return {
            suitable: Boolean(parsed.suitable),
            commands: Array.isArray(parsed.commands)
                ? parsed.commands.filter((c): c is string => typeof c === 'string' && c.trim() !== "")
                : [],
            description: typeof parsed.description === 'string' ? parsed.description : "",
        };
    }

    private handleError(error: unknown) {
        logger.error({ error }, 'OpenAI error');
        if (error instanceof Error) {
            const msg = error.message.toLowerCase();
            if (msg.includes('fetch failed') || msg.includes('network') || msg.includes('connect')) {
                throw new Error("AI_CONNECTION_FAILED");
            }
            // 超时错误 (包括 408 Request Timeout)
            if (msg.includes('timeout') || msg.includes('timed out') || msg.includes('aborted') || msg.includes('408')) {
                throw new Error("AI_TIMEOUT_ERROR");
            }
            // 配额/频率限制错误
            if (msg.includes('quota') || msg.includes('额度') || msg.includes('rate limit') || msg.includes('429') || msg.includes('too many')) {
                throw new Error("AI_QUOTA_EXCEEDED");
            }
            // 权限/403 错误
            if (msg.includes('403') || msg.includes('forbidden') || msg.includes('permission')) {
                throw new Error("AI_PERMISSION_DENIED");
            }
            // 资源不存在/404 错误
            if (msg.includes('404') || msg.includes('not found') || msg.includes('does not exist')) {
                throw new Error("AI_NOT_FOUND");
            }
            // 服务器错误 (500/502/503/504)
            if (msg.includes('500') || msg.includes('502') || msg.includes('503') || msg.includes('504') ||
                msg.includes('无可用') || msg.includes('overloaded') || msg.includes('unavailable')) {
                throw new Error("AI_SERVICE_UNAVAILABLE");
            }
            if (msg.includes('invalid json') || msg.includes('parse')) {
                throw new Error("AI_RESPONSE_ERROR");
            }
            if (msg.includes('api key') || msg.includes('unauthorized') || msg.includes('401')) {
                throw new Error("AI_AUTH_ERROR");
            }
        }
        throw new Error("AI_UNKNOWN_ERROR");
    }
}


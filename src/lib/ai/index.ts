import { AIService } from "./types";
import { GeminiProvider } from "./gemini-provider";
import { OpenAIProvider } from "./openai-provider";
import { AzureOpenAIProvider } from "./azure-provider";

export * from "./types";

import { getAppConfig, getActiveOpenAIConfig } from "../config";
import { resolveCandidateModels } from "./model-list";
import { prisma } from "../prisma";
import { createLogger } from "../logger";

const logger = createLogger('ai');

/**
 * 获取 AI 服务实例。
 *
 * 传入 subjectId 时按错题本覆盖模型（Subject.llmModel，用户在错题本页面选择）：
 * 仅替换 model 字段，baseUrl / apiKey 等仍复用当前全局配置；
 * 未传、映射为空、值不在候选列表（LLM_MODELS）或 provider 为 azure 时走系统默认模型。
 */
export async function getAIService(subjectId?: string): Promise<AIService> {
    // Always get fresh config
    const config = getAppConfig();
    const provider = config.aiProvider;

    if (provider === "azure") {
        logger.info({ deployment: config.azure?.deploymentName }, 'Using Azure OpenAI Provider');
        return new AzureOpenAIProvider(config.azure);
    }

    const overrideModel = subjectId ? await resolveSubjectOverrideModel(subjectId, provider, config) : undefined;
    const { defaultModel } = resolveCandidateModels(provider, config);
    const effectiveModel = overrideModel ?? defaultModel;

    if (provider === "openai") {
        const activeConfig = getActiveOpenAIConfig();
        const effectiveConfig = effectiveModel ? { ...activeConfig, model: effectiveModel } : activeConfig;
        logger.info({ activeInstance: activeConfig?.name, model: effectiveConfig?.model }, 'Using OpenAI Provider');
        return new OpenAIProvider(effectiveConfig);
    }

    logger.info({ model: effectiveModel ?? config.gemini?.model }, 'Using Gemini Provider');
    const geminiConfig = effectiveModel ? { ...config.gemini, model: effectiveModel } : config.gemini;
    return new GeminiProvider(geminiConfig);
}

/** 查询错题本选择的模型；无效（空/不在候选列表）时返回 undefined 并按需 warn */
async function resolveSubjectOverrideModel(
    subjectId: string,
    provider: 'gemini' | 'openai' | 'azure',
    config: ReturnType<typeof getAppConfig>
): Promise<string | undefined> {
    try {
        const subject = await prisma.subject.findUnique({
            where: { id: subjectId },
            select: { llmModel: true },
        });
        const llmModel = subject?.llmModel;
        if (!llmModel) return undefined;

        const { models } = resolveCandidateModels(provider, config);
        if (!models.includes(llmModel)) {
            logger.warn({ subjectId, llmModel }, 'llmModel not in candidate list, fallback to default');
            return undefined;
        }
        return llmModel;
    } catch (error) {
        // 查库失败不阻断 AI 调用，回退默认模型
        logger.warn({ subjectId, error }, 'Failed to resolve subject llmModel, fallback to default');
        return undefined;
    }
}

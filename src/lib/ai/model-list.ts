import type { AppConfig } from '@/lib/config';

/**
 * LLM_MODELS 候选模型列表解析。
 *
 * 语义（见 discuss/2026-12-12-subject-llm-config-design.md）：
 * - LLM_MODELS 配置了候选模型列表（逗号分隔，仅模型名），第一个即为系统默认模型；
 * - 未配置时回退各 provider 自身的默认模型；
 * - azure 按部署名路由，不支持按错题本换模型，返回空列表。
 */

/** 解析 LLM_MODELS：逗号分隔 → trim → 过滤空串 → 去重（保持首次出现顺序） */
export function parseLlmModels(raw: string | undefined): string[] {
    if (!raw) return [];
    const seen = new Set<string>();
    const models: string[] = [];
    for (const part of raw.split(',')) {
        const model = part.trim();
        if (!model || seen.has(model)) continue;
        seen.add(model);
        models.push(model);
    }
    return models;
}

/** 候选模型列表与系统默认模型；defaultModel 为 null 表示不支持按错题本覆盖 */
export function resolveCandidateModels(
    provider: 'gemini' | 'openai' | 'azure',
    config: AppConfig
): { models: string[]; defaultModel: string | null } {
    // azure：按部署名路由，即使配置了 LLM_MODELS 也不支持按错题本换模型
    if (provider === 'azure') {
        return { models: [], defaultModel: null };
    }

    const fromEnv = parseLlmModels(process.env.LLM_MODELS);
    if (fromEnv.length > 0) {
        return { models: fromEnv, defaultModel: fromEnv[0] };
    }

    if (provider === 'openai') {
        const active = config.openai?.instances?.find(
            (instance) => instance.id === config.openai?.activeInstanceId
        );
        return active?.model
            ? { models: [active.model], defaultModel: active.model }
            : { models: [], defaultModel: null };
    }

    if (provider === 'gemini') {
        const model = config.gemini?.model;
        return model
            ? { models: [model], defaultModel: model }
            : { models: [], defaultModel: null };
    }

    // azure：不支持按错题本换模型
    return { models: [], defaultModel: null };
}

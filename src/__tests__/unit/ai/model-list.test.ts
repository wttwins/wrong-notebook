/**
 * LLM_MODELS 候选模型列表解析单元测试
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import type { AppConfig } from '@/lib/config';
import { parseLlmModels, resolveCandidateModels } from '@/lib/ai/model-list';

describe('parseLlmModels', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('逗号分隔 + trim + 过滤空串 + 去重（保持首次出现顺序）', () => {
        expect(parseLlmModels("a, b,,c,a")).toEqual(["a", "b", "c"]);
    });

    it('undefined 返回空数组', () => {
        expect(parseLlmModels(undefined)).toEqual([]);
    });

    it('空字符串返回空数组', () => {
        expect(parseLlmModels("")).toEqual([]);
    });
});

describe('resolveCandidateModels', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    const openaiCfg: AppConfig = {
        aiProvider: 'openai',
        openai: {
            instances: [{ id: 'inst-1', name: 'test', apiKey: 'key', baseUrl: 'https://example.com/v1', model: 'gpt-4o' }],
            activeInstanceId: 'inst-1',
        },
    };

    const geminiCfg: AppConfig = {
        aiProvider: 'gemini',
        gemini: { apiKey: 'key', model: 'gemini-2.5-flash' },
    };

    it('LLM_MODELS 已配置时 openai 返回列表且默认为第一个', () => {
        vi.stubEnv('LLM_MODELS', 'm1,m2');
        expect(resolveCandidateModels('openai', openaiCfg)).toEqual({
            models: ["m1", "m2"],
            defaultModel: "m1",
        });
    });

    it('LLM_MODELS 未设置时 gemini 返回 config 默认模型', () => {
        vi.stubEnv('LLM_MODELS', '');
        expect(resolveCandidateModels('gemini', geminiCfg)).toEqual({
            models: ["gemini-2.5-flash"],
            defaultModel: "gemini-2.5-flash",
        });
    });

    it('azure 不支持按错题本换模型，返回空列表', () => {
        vi.stubEnv('LLM_MODELS', 'm1,m2');
        expect(resolveCandidateModels('azure', { aiProvider: 'azure' })).toEqual({
            models: [],
            defaultModel: null,
        });
    });

    it('openai 无 active 实例时返回空列表', () => {
        vi.stubEnv('LLM_MODELS', '');
        expect(resolveCandidateModels('openai', { aiProvider: 'openai', openai: { instances: [], activeInstanceId: undefined } })).toEqual({
            models: [],
            defaultModel: null,
        });
    });
});

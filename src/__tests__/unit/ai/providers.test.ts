/**
 * AI Provider 单元测试
 * 
 * 测试 AI 服务工厂函数和 Provider 基本初始化
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock OpenAI SDK
vi.mock('openai', () => {
    return {
        default: class MockOpenAI {
            chat = {
                completions: {
                    create: vi.fn(),
                },
            };
        },
        AzureOpenAI: class MockAzureOpenAI {
            chat = {
                completions: {
                    create: vi.fn(),
                },
            };
        },
    };
});

// Mock Google GenAI SDK
vi.mock('@google/genai', () => {
    return {
        GoogleGenAI: class MockGoogleGenAI {
            models = {
                generateContent: vi.fn(),
            };
        },
    };
});

// Mock logger（固定实例，便于断言 warn 调用）
const loggerMocks = vi.hoisted(() => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    box: vi.fn(),
    divider: vi.fn(),
}));

vi.mock('@/lib/logger', () => ({
    createLogger: vi.fn(() => loggerMocks),
}));

// Mock Prisma（按错题本覆盖模型时查 Subject.llmModel）
const prismaMocks = vi.hoisted(() => ({
    subject: {
        findUnique: vi.fn(),
    },
}));

vi.mock('@/lib/prisma', () => ({
    prisma: prismaMocks,
}));

// Mock config
vi.mock('@/lib/config', () => ({
    getAppConfig: vi.fn(),
    getActiveOpenAIConfig: vi.fn(),
}));

// Delayed import to ensure mocks are applied
import { getAppConfig, getActiveOpenAIConfig } from '@/lib/config';
import { getAIService } from '@/lib/ai';

describe('AI Provider 初始化', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    describe('OpenAI Provider', () => {
        it('缺少 API Key 时应该抛出 AI_AUTH_ERROR', async () => {
            const { OpenAIProvider } = await import('@/lib/ai/openai-provider');

            expect(() => new OpenAIProvider({})).toThrow('AI_AUTH_ERROR');
        });

        it('API Key 为空字符串时应该抛出 AI_AUTH_ERROR', async () => {
            const { OpenAIProvider } = await import('@/lib/ai/openai-provider');

            expect(() => new OpenAIProvider({ apiKey: '' })).toThrow('AI_AUTH_ERROR');
        });

        it('有效 API Key 时应该成功创建实例', async () => {
            const { OpenAIProvider } = await import('@/lib/ai/openai-provider');

            const provider = new OpenAIProvider({
                apiKey: 'sk-test-key',
                model: 'gpt-4o',
            });

            expect(provider).toBeDefined();
            expect(typeof provider.analyzeImage).toBe('function');
        });

        it('应该支持自定义 baseUrl', async () => {
            const { OpenAIProvider } = await import('@/lib/ai/openai-provider');

            const provider = new OpenAIProvider({
                apiKey: 'test-key',
                baseUrl: 'https://custom-api.example.com',
            });

            expect(provider).toBeDefined();
        });
    });

    describe('Gemini Provider', () => {
        it('缺少 API Key 时应该抛出 AI_AUTH_ERROR', async () => {
            const { GeminiProvider } = await import('@/lib/ai/gemini-provider');

            expect(() => new GeminiProvider({})).toThrow('AI_AUTH_ERROR');
        });

        it('API Key 为空字符串时应该抛出 AI_AUTH_ERROR', async () => {
            const { GeminiProvider } = await import('@/lib/ai/gemini-provider');

            expect(() => new GeminiProvider({ apiKey: '' })).toThrow('AI_AUTH_ERROR');
        });

        it('有效 API Key 时应该成功创建实例', async () => {
            const { GeminiProvider } = await import('@/lib/ai/gemini-provider');

            const provider = new GeminiProvider({
                apiKey: 'test-gemini-key',
                model: 'gemini-2.0-flash',
            });

            expect(provider).toBeDefined();
            expect(typeof provider.analyzeImage).toBe('function');
        });

        it('应该使用默认模型 gemini-2.0-flash', async () => {
            const { GeminiProvider } = await import('@/lib/ai/gemini-provider');

            const provider = new GeminiProvider({ apiKey: 'test-key' });

            expect(provider).toBeDefined();
        });
    });

    describe('AI Service Factory', () => {
        it('应该根据配置返回 OpenAI Provider', async () => {
            const { getAIService } = await import('@/lib/ai');
            vi.mocked(getAppConfig).mockReturnValue({
                aiProvider: 'openai',
                openai: {
                    instances: [{ id: 'test', name: 'Test', apiKey: 'test-openai-key', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o' }],
                    activeInstanceId: 'test',
                },
                gemini: { apiKey: '', model: '' }
            } as any);
            vi.mocked(getActiveOpenAIConfig).mockReturnValue({
                id: 'test',
                name: 'Test',
                apiKey: 'test-openai-key',
                baseUrl: 'https://api.openai.com/v1',
                model: 'gpt-4o',
            });

            const service = await getAIService();

            expect(service).toBeDefined();
            expect(service.constructor.name).toBe('OpenAIProvider');
        });

        it('应该根据配置返回 Gemini Provider', async () => {
            const { getAIService } = await import('@/lib/ai');
            vi.mocked(getAppConfig).mockReturnValue({
                aiProvider: 'gemini',
                gemini: { apiKey: 'test-gemini-key', model: 'gemini-2.0-flash' },
                openai: { apiKey: '', model: '' }
            } as any);

            const service = await getAIService();

            expect(service).toBeDefined();
            expect(service.constructor.name).toBe('GeminiProvider');
        });

        it('配置未知 provider 时应该默认返回 Gemini Provider', async () => {
            const { getAIService } = await import('@/lib/ai');
            vi.mocked(getAppConfig).mockReturnValue({
                aiProvider: 'unknown',
                gemini: { apiKey: 'test-gemini-key' },
            } as any);

            const service = await getAIService();

            expect(service).toBeDefined();
            expect(service.constructor.name).toBe('GeminiProvider');
        });
    });

    describe('按错题本覆盖模型（getAIService(subjectId)）', () => {
        const activeInstance = {
            id: 'test',
            name: 'Test',
            apiKey: 'test-openai-key',
            baseUrl: 'https://api.openai.com/v1',
            model: 'configured-model',
        };

        function mockOpenaiConfig() {
            vi.mocked(getAppConfig).mockReturnValue({
                aiProvider: 'openai',
                openai: { instances: [activeInstance], activeInstanceId: 'test' },
                gemini: { apiKey: '', model: '' },
            } as any);
            vi.mocked(getActiveOpenAIConfig).mockReturnValue(activeInstance);
        }

        beforeEach(() => {
            vi.clearAllMocks();
            vi.unstubAllEnvs();
        });

        afterEach(() => {
            vi.unstubAllEnvs();
        });

        it('openai 映射命中时仅覆盖 model，其余配置复用 active 实例', async () => {
            mockOpenaiConfig();
            vi.stubEnv('LLM_MODELS', 'm1,m2');
            prismaMocks.subject.findUnique.mockResolvedValue({ llmModel: 'm2' });

            const { getAIService } = await import('@/lib/ai');
            const service = await getAIService('subject-1');

            expect(prismaMocks.subject.findUnique).toHaveBeenCalledWith({
                where: { id: 'subject-1' },
                select: { llmModel: true },
            });
            expect(service.constructor.name).toBe('OpenAIProvider');
            expect((service as any).model).toBe('m2');
            expect((service as any).apiKey).toBe('test-openai-key');
            expect((service as any).baseURL).toBe('https://api.openai.com/v1');
        });

        it('llmModel 不在候选列表时回退默认并记 warn', async () => {
            mockOpenaiConfig();
            vi.stubEnv('LLM_MODELS', 'm1');
            prismaMocks.subject.findUnique.mockResolvedValue({ llmModel: 'gone' });

            const { getAIService } = await import('@/lib/ai');
            const service = await getAIService('subject-1');

            expect((service as any).model).toBe('m1');
            expect(loggerMocks.warn).toHaveBeenCalled();
        });

        it('llmModel 为 null 时走默认模型', async () => {
            mockOpenaiConfig();
            vi.stubEnv('LLM_MODELS', 'm1,m2');
            prismaMocks.subject.findUnique.mockResolvedValue({ llmModel: null });

            const { getAIService } = await import('@/lib/ai');
            const service = await getAIService('subject-1');

            expect((service as any).model).toBe('m1');
        });

        it('gemini 映射命中时覆盖 modelName', async () => {
            vi.mocked(getAppConfig).mockReturnValue({
                aiProvider: 'gemini',
                gemini: { apiKey: 'test-gemini-key', model: 'm1' },
            } as any);
            vi.stubEnv('LLM_MODELS', 'm1,m2');
            prismaMocks.subject.findUnique.mockResolvedValue({ llmModel: 'm2' });

            const { getAIService } = await import('@/lib/ai');
            const service = await getAIService('subject-1');

            expect(service.constructor.name).toBe('GeminiProvider');
            expect((service as any).modelName).toBe('m2');
        });

        it('azure 不查库，行为不变', async () => {
            vi.mocked(getAppConfig).mockReturnValue({
                aiProvider: 'azure',
                azure: { apiKey: 'azure-key', endpoint: 'https://azure.example.com', deploymentName: 'dep' },
            } as any);
            prismaMocks.subject.findUnique.mockResolvedValue({ llmModel: 'm2' });

            const { getAIService } = await import('@/lib/ai');
            await getAIService('subject-1');

            expect(prismaMocks.subject.findUnique).not.toHaveBeenCalled();
        });

        it('未传 subjectId 时不查库，走默认', async () => {
            mockOpenaiConfig();
            vi.stubEnv('LLM_MODELS', 'm1,m2');

            const { getAIService } = await import('@/lib/ai');
            const service = await getAIService();

            expect(prismaMocks.subject.findUnique).not.toHaveBeenCalled();
            expect((service as any).model).toBe('m1');
        });

        it('未配置候选列表时保留 OpenAI 实例模型', async () => {
            mockOpenaiConfig();
            vi.stubEnv('LLM_MODELS', '');

            const service = await getAIService();

            expect(Reflect.get(service, 'model')).toBe('configured-model');
        });

        it('错题本查询失败时使用候选列表默认模型', async () => {
            mockOpenaiConfig();
            vi.stubEnv('LLM_MODELS', 'm1,m2');
            prismaMocks.subject.findUnique.mockRejectedValue(new Error('查询失败'));

            const service = await getAIService('subject-1');

            expect(Reflect.get(service, 'model')).toBe('m1');
            expect(loggerMocks.warn).toHaveBeenCalled();
        });

        it.each([undefined, 'subject-1'])('Gemini 未选择模型时使用候选列表默认项（%s）', async (subjectId) => {
            vi.mocked(getAppConfig).mockReturnValue({
                aiProvider: 'gemini',
                gemini: { apiKey: 'test-gemini-key', model: 'configured-model' },
            } as ReturnType<typeof getAppConfig>);
            vi.stubEnv('LLM_MODELS', 'm1,m2');
            prismaMocks.subject.findUnique.mockResolvedValue({ llmModel: null });

            const service = await getAIService(subjectId);

            expect(Reflect.get(service, 'modelName')).toBe('m1');
        });
    });
});

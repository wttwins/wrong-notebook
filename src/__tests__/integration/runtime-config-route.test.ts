/**
 * /api/runtime-config API 集成测试
 * 测试候选模型列表（aiModels）经 allowlist 暴露给前端
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
    mockSession: {
        user: { email: 'user@example.com', name: 'Test User' },
        expires: '2025-12-31',
    },
    mockGetAppConfig: vi.fn(),
}));

vi.mock('next-auth', () => ({
    getServerSession: vi.fn(() => Promise.resolve(mocks.mockSession)),
}));

vi.mock('@/lib/auth', () => ({
    authOptions: {},
}));

vi.mock('@/lib/config', () => ({
    getAppConfig: mocks.mockGetAppConfig,
}));

import { GET } from '@/app/api/runtime-config/route';

describe('/api/runtime-config', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.unstubAllEnvs();
        mocks.mockGetAppConfig.mockReturnValue({
            aiProvider: 'openai',
            timeouts: { analyze: 900000 },
            openai: {
                instances: [{ id: 'inst-1', name: 'test', apiKey: 'key', baseUrl: 'https://example.com/v1', model: 'gpt-4o' }],
                activeInstanceId: 'inst-1',
            },
        });
    });

    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('LLM_MODELS 已配置时返回候选列表且默认为第一个', async () => {
        vi.stubEnv('LLM_MODELS', 'm1,m2');

        const response = await GET();
        const data = await response.json();

        expect(data.aiModels).toEqual({ models: ['m1', 'm2'], defaultModel: 'm1' });
    });

    it('LLM_MODELS 未配置时返回 provider 默认模型', async () => {
        vi.stubEnv('LLM_MODELS', '');

        const response = await GET();
        const data = await response.json();

        expect(data.aiModels).toEqual({ models: ['gpt-4o'], defaultModel: 'gpt-4o' });
    });

    it('未登录时返回 401', async () => {
        const { getServerSession } = await import('next-auth');
        vi.mocked(getServerSession).mockResolvedValueOnce(null);

        const response = await GET();

        expect(response.status).toBe(401);
    });
});

/**
 * PUT /api/notebooks/[id] 的 llmModel 更新集成测试
 * 规则：null/'' → 存 null（回退默认）；合法模型名 → 存该值；不在候选列表 → 400；他人错题本 → 403
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
    mockSession: {
        user: { email: 'user@example.com', name: 'Test User' },
        expires: '2025-12-31',
    },
    mockUser: { id: 'user-123' },
    mockNotebook: { id: 'nb-1', name: '数学', userId: 'user-123' },
    mockSubjectFindUnique: vi.fn(),
    mockSubjectUpdate: vi.fn(),
    mockGetAppConfig: vi.fn(),
}));

vi.mock('next-auth', () => ({
    getServerSession: vi.fn(() => Promise.resolve(mocks.mockSession)),
}));

vi.mock('@/lib/auth', () => ({ authOptions: {} }));

vi.mock('@/lib/prisma', () => ({
    prisma: {
        subject: {
            findUnique: mocks.mockSubjectFindUnique,
            update: mocks.mockSubjectUpdate,
        },
        user: { findUnique: vi.fn(async () => mocks.mockUser) },
    },
}));

vi.mock('@/lib/config', () => ({
    getAppConfig: mocks.mockGetAppConfig,
}));

import { PUT } from '@/app/api/notebooks/[id]/route';

function putRequest(body: Record<string, unknown>) {
    return new Request('http://localhost/api/notebooks/nb-1', {
        method: 'PUT',
        body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json' },
    });
}

const routeParams = { params: Promise.resolve({ id: 'nb-1' }) };

describe('PUT /api/notebooks/[id] llmModel', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.unstubAllEnvs();
        vi.stubEnv('LLM_MODELS', 'm1,m2');
        mocks.mockGetAppConfig.mockReturnValue({
            aiProvider: 'openai',
            openai: {
                instances: [{ id: 'inst-1', name: 'test', apiKey: 'key', baseUrl: 'https://example.com/v1', model: 'm1' }],
                activeInstanceId: 'inst-1',
            },
        });
        mocks.mockSubjectFindUnique.mockResolvedValue({ ...mocks.mockNotebook });
        mocks.mockSubjectUpdate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
            ...mocks.mockNotebook,
            ...data,
            _count: { errorItems: 0 },
        }));
    });

    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('合法模型名时保存并返回更新后的错题本', async () => {
        const response = await PUT(putRequest({ name: '数学', llmModel: 'm2' }), routeParams);
        const data = await response.json();

        expect(response.status).toBe(200);
        expect(mocks.mockSubjectUpdate).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ name: '数学', llmModel: 'm2' }) })
        );
        expect(data.llmModel).toBe('m2');
    });

    it('llmModel 为 null 时清空选择（回退系统默认）', async () => {
        const response = await PUT(putRequest({ name: '数学', llmModel: null }), routeParams);

        expect(response.status).toBe(200);
        expect(mocks.mockSubjectUpdate).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ llmModel: null }) })
        );
    });

    it('llmModel 为空字符串时同样清空', async () => {
        const response = await PUT(putRequest({ name: '数学', llmModel: '' }), routeParams);

        expect(response.status).toBe(200);
        expect(mocks.mockSubjectUpdate).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ llmModel: null }) })
        );
    });

    it('不在候选列表时返回 400 且不调用 update', async () => {
        const response = await PUT(putRequest({ name: '数学', llmModel: 'gone' }), routeParams);

        expect(response.status).toBe(400);
        expect(mocks.mockSubjectUpdate).not.toHaveBeenCalled();
    });

    it('不传 llmModel 时该字段不受影响', async () => {
        const response = await PUT(putRequest({ name: '新名字' }), routeParams);

        expect(response.status).toBe(200);
        const updateArgs = mocks.mockSubjectUpdate.mock.calls[0][0];
        expect(updateArgs.data).not.toHaveProperty('llmModel');
    });

    it('他人错题本返回 403', async () => {
        mocks.mockSubjectFindUnique.mockResolvedValue({ ...mocks.mockNotebook, userId: 'other-user' });

        const response = await PUT(putRequest({ name: '数学', llmModel: 'm2' }), routeParams);

        expect(response.status).toBe(403);
        expect(mocks.mockSubjectUpdate).not.toHaveBeenCalled();
    });
});

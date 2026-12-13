/**
 * /api/error-items/list 列表接口集成测试
 * 重点：多图字段 originalImages 在列表响应中被剥除（payload 瘦身），其余字段保持
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
    mockPrismaUser: {
        findUnique: vi.fn(),
    },
    mockPrismaErrorItem: {
        findMany: vi.fn(),
        count: vi.fn(),
    },
    mockSession: {
        user: { email: 'user@example.com', name: 'Test User' },
        expires: '2025-12-31',
    },
}));

vi.mock('@/lib/prisma', () => ({
    prisma: {
        user: mocks.mockPrismaUser,
        errorItem: mocks.mockPrismaErrorItem,
    },
}));

vi.mock('next-auth', () => ({
    getServerSession: vi.fn(() => Promise.resolve(mocks.mockSession)),
}));

vi.mock('@/lib/auth', () => ({
    authOptions: {},
}));

import { GET } from '@/app/api/error-items/list/route';

describe('/api/error-items/list', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.mockPrismaUser.findUnique.mockResolvedValue({ id: 'user-123' });
        mocks.mockPrismaErrorItem.count.mockResolvedValue(1);
        mocks.mockPrismaErrorItem.findMany.mockResolvedValue([
            {
                id: 'item-1',
                questionText: '多图题',
                originalImageUrl: 'data:image/jpeg;base64,first',
                originalImages: JSON.stringify(['data:image/jpeg;base64,first', 'data:image/jpeg;base64,second']),
                subject: { id: 's1', name: '数学' },
                tags: [],
            },
            {
                id: 'item-2',
                questionText: '旧单图题',
                originalImageUrl: 'data:image/jpeg;base64,legacy',
                originalImages: null,
                subject: null,
                tags: [],
            },
        ]);
    });

    it('列表响应应剥除 originalImages（详情接口才全量返回）', async () => {
        const request = new Request('http://localhost/api/error-items/list?page=1&pageSize=10');
        const response = await GET(request);
        const data = await response.json();

        expect(response.status).toBe(200);
        expect(data.items).toHaveLength(2);
        for (const item of data.items) {
            expect(item).not.toHaveProperty('originalImages');
        }
        // 其余字段不受影响
        expect(data.items[0].originalImageUrl).toBe('data:image/jpeg;base64,first');
        expect(data.items[0].questionText).toBe('多图题');
    });
});

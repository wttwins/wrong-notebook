import { describe, it, expect } from 'vitest';
import { getOriginalImages } from '@/lib/error-item-images';

describe('getOriginalImages', () => {
    it('新数据：originalImages JSON 数组应解析并保持顺序', () => {
        const item = {
            originalImages: JSON.stringify(['data:a', 'data:b', 'data:c']),
            originalImageUrl: 'data:a',
        };
        expect(getOriginalImages(item)).toEqual(['data:a', 'data:b', 'data:c']);
    });

    it('旧数据：originalImages 为 null 时回退到 originalImageUrl 单图', () => {
        const item = { originalImages: null, originalImageUrl: 'data:legacy' };
        expect(getOriginalImages(item)).toEqual(['data:legacy']);
    });

    it('originalImages 为非法 JSON 时回退到 originalImageUrl', () => {
        const item = { originalImages: '{broken json', originalImageUrl: 'data:legacy' };
        expect(getOriginalImages(item)).toEqual(['data:legacy']);
    });

    it('完全无图时返回空数组', () => {
        expect(getOriginalImages({ originalImages: null, originalImageUrl: null })).toEqual([]);
        expect(getOriginalImages({})).toEqual([]);
    });

    it('已解析的 string[] 形态（前端类型）也应支持', () => {
        const item = { originalImages: ['data:a', 'data:b'], originalImageUrl: 'data:a' };
        expect(getOriginalImages(item)).toEqual(['data:a', 'data:b']);
    });
});

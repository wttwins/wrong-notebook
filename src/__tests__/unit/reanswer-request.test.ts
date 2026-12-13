import { describe, expect, it } from 'vitest';
import { buildReanswerRequestBody } from '@/lib/reanswer-request';

describe('reanswer request body', () => {
    it('重新解答只要有原图就应该带上原图，供错因分析使用', () => {
        const requestBody = buildReanswerRequestBody({
            questionText: '校正后的题目',
            language: 'zh',
            subject: '数学',
            imagePreview: 'data:image/jpeg;base64,abc',
        });

        expect(requestBody.imageBase64).toBe('data:image/jpeg;base64,abc');
    });

    it('没有原图时不传 imageBase64', () => {
        const requestBody = buildReanswerRequestBody({
            questionText: '校正后的题目',
            language: 'zh',
            subject: '数学',
        });

        expect(requestBody).not.toHaveProperty('imageBase64');
    });

    it('多图时应走 imagesBase64 且按顺序携带全部原图', () => {
        const requestBody = buildReanswerRequestBody({
            questionText: '校正后的题目',
            language: 'zh',
            subject: '数学',
            imagePreviews: ['data:image/jpeg;base64,first', 'data:image/jpeg;base64,second'],
        });

        expect(requestBody.imagesBase64).toEqual([
            'data:image/jpeg;base64,first',
            'data:image/jpeg;base64,second',
        ]);
        expect(requestBody).not.toHaveProperty('imageBase64');
    });

    it('传入 subjectId 时应带到请求体（按错题本选模型）', () => {
        const requestBody = buildReanswerRequestBody({
            questionText: '校正后的题目',
            language: 'zh',
            subject: '数学',
            subjectId: 'sub-1',
        });

        expect(requestBody.subjectId).toBe('sub-1');
    });

    it('未传 subjectId 时不携带该字段', () => {
        const requestBody = buildReanswerRequestBody({
            questionText: '校正后的题目',
            language: 'zh',
            subject: '数学',
        });

        expect(requestBody).not.toHaveProperty('subjectId');
    });
});

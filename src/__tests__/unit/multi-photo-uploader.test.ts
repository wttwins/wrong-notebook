/**
 * MultiPhotoUploader 照片队列纯逻辑单元测试
 * 队列规则：追加 → 逐张裁剪（pending 头部进入 cropped 尾部）→ 全部完成后产出有序结果
 */
import { describe, it, expect } from 'vitest';
import {
    createPhotoQueue,
    enqueuePhotos,
    removePendingPhoto,
    completeCurrent,
    isQueueFinished,
    getCurrentPhoto,
    resetQueue,
    type PhotoQueue,
} from '@/lib/photo-queue';

function file(name: string): File {
    return new File([''], name, { type: 'image/jpeg' });
}

describe('photo-queue', () => {
    it('空队列未完成且无当前图片', () => {
        const q = createPhotoQueue();
        expect(isQueueFinished(q)).toBe(false);
        expect(getCurrentPhoto(q)).toBeNull();
    });

    it('追加 3 张后逐张完成，产出顺序与裁剪顺序一致', () => {
        let q: PhotoQueue = enqueuePhotos(createPhotoQueue(), [file('a.jpg'), file('b.jpg'), file('c.jpg')]);

        expect(getCurrentPhoto(q)?.name).toBe('a.jpg');
        expect(isQueueFinished(q)).toBe(false);

        q = completeCurrent(q, file('crop-a.jpg'));
        expect(getCurrentPhoto(q)?.name).toBe('b.jpg');

        q = completeCurrent(q, file('crop-b.jpg'));
        expect(getCurrentPhoto(q)?.name).toBe('c.jpg');

        q = completeCurrent(q, file('crop-c.jpg'));
        expect(q.cropped.map(f => f.name)).toEqual(['crop-a.jpg', 'crop-b.jpg', 'crop-c.jpg']);
        expect(isQueueFinished(q)).toBe(true);
        expect(getCurrentPhoto(q)).toBeNull();
    });

    it('删除待裁剪队列中间一张后，数量与顺序正确', () => {
        let q: PhotoQueue = enqueuePhotos(createPhotoQueue(), [file('a.jpg'), file('b.jpg'), file('c.jpg')]);

        q = removePendingPhoto(q, 1); // 删除 b
        expect(q.pending.map(f => f.name)).toEqual(['a.jpg', 'c.jpg']);

        q = completeCurrent(q, file('crop-a.jpg'));
        q = completeCurrent(q, file('crop-c.jpg'));
        expect(q.cropped.map(f => f.name)).toEqual(['crop-a.jpg', 'crop-c.jpg']);
        expect(isQueueFinished(q)).toBe(true);
    });

    it('重置后清空全部状态', () => {
        let q: PhotoQueue = enqueuePhotos(createPhotoQueue(), [file('a.jpg')]);
        q = completeCurrent(q, file('crop-a.jpg'));
        q = resetQueue(q);
        expect(q.pending).toHaveLength(0);
        expect(q.cropped).toHaveLength(0);
        expect(isQueueFinished(q)).toBe(false);
    });

    it('仅追加未裁剪时不应视为完成', () => {
        const q = enqueuePhotos(createPhotoQueue(), [file('a.jpg')]);
        expect(q.pending).toHaveLength(1);
        expect(isQueueFinished(q)).toBe(false);
    });
});

/**
 * MultiPhotoUploader 的照片队列纯逻辑。
 * 规则：追加 → 逐张裁剪（pending 头部为当前裁剪目标，完成后进入 cropped 尾部）
 * → pending 清空且有产出时视为完成；任何状态变换都返回新对象（不可变更新）。
 */

export interface PhotoQueue {
    /** 待裁剪的照片（头部为当前裁剪目标） */
    pending: File[];
    /** 已完成裁剪的照片，顺序即最终产出顺序 */
    cropped: File[];
}

export function createPhotoQueue(): PhotoQueue {
    return { pending: [], cropped: [] };
}

export function resetQueue(): PhotoQueue {
    return createPhotoQueue();
}

/** 追加照片到待裁剪队列（多选/截图等来源统一走这里） */
export function enqueuePhotos(queue: PhotoQueue, files: File[]): PhotoQueue {
    if (files.length === 0) return queue;
    return { ...queue, pending: [...queue.pending, ...files] };
}

/** 删除待裁剪队列中指定下标的照片（已裁剪的不受影响） */
export function removePendingPhoto(queue: PhotoQueue, pendingIndex: number): PhotoQueue {
    if (pendingIndex < 0 || pendingIndex >= queue.pending.length) return queue;
    return {
        ...queue,
        pending: queue.pending.filter((_, i) => i !== pendingIndex),
    };
}

/** 当前裁剪目标完成：pending 头部移除，裁剪结果追加到 cropped 尾部 */
export function completeCurrent(queue: PhotoQueue, croppedFile: File): PhotoQueue {
    if (queue.pending.length === 0) return queue;
    return {
        pending: queue.pending.slice(1),
        cropped: [...queue.cropped, croppedFile],
    };
}

/** 当前正在裁剪的照片（pending 头部），无则为 null */
export function getCurrentPhoto(queue: PhotoQueue): File | null {
    return queue.pending[0] ?? null;
}

/** 全部裁剪完成：有产出且待裁剪队列已清空 */
export function isQueueFinished(queue: PhotoQueue): boolean {
    return queue.cropped.length > 0 && queue.pending.length === 0;
}

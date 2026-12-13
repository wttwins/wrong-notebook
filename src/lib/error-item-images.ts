/**
 * 错题原图读取的统一入口：优先 originalImages（JSON 字符串或已解析数组，多图按顺序），
 * 为空（旧数据）回退 originalImageUrl 单图。
 */

export interface ErrorItemImagesSource {
    /** DB 原始形态：JSON 字符串；部分前端类型为已解析的 string[] */
    originalImages?: string | string[] | null;
    originalImageUrl?: string | null;
}

export function getOriginalImages(item: ErrorItemImagesSource): string[] {
    const raw = item.originalImages;
    if (raw) {
        let parsed: unknown = raw;
        if (typeof raw === 'string') {
            try {
                parsed = JSON.parse(raw);
            } catch {
                // 非法 JSON：走 originalImageUrl 回退
                parsed = null;
            }
        }
        if (Array.isArray(parsed)) {
            const images = parsed.filter((img): img is string => typeof img === 'string' && img.length > 0);
            if (images.length > 0) return images;
        }
    }
    return item.originalImageUrl ? [item.originalImageUrl] : [];
}

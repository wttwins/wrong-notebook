/**
 * GeoGebra 相关的通用工具函数与多小问数据结构
 */

import type { AnalyzeImageInput, GeogebraStepAnalysisResult } from "@/lib/ai/types";

/**
 * 判断学科名称是否为数学/物理相关（仅这两科支持 GeoGebra 动态演示）
 */
export function isMathPhysicsSubject(subjectName: string): boolean {
    const name = (subjectName || "").toLowerCase();
    return (
        name.includes("数学") ||
        name.includes("math") ||
        name.includes("物理") ||
        name.includes("physics")
    );
}

/**
 * 从错题记录的原图字段（originalImages JSON 数组 / originalImageUrl 单图，均为 data URL）
 * 提取 AI 视觉输入所需的 base64 图片列表。
 */
export function extractItemImages(
    originalImages: string | null | undefined,
    originalImageUrl: string | null | undefined
): AnalyzeImageInput[] {
    const dataUrls: string[] = [];

    if (originalImages?.trim()) {
        try {
            const arr: unknown = JSON.parse(originalImages);
            if (Array.isArray(arr)) {
                dataUrls.push(...arr.filter((u): u is string => typeof u === 'string' && u.startsWith('data:')));
            }
        } catch { /* 旧数据格式异常时回退单图 */ }
    }

    if (dataUrls.length === 0 && originalImageUrl?.startsWith('data:')) {
        dataUrls.push(originalImageUrl);
    }

    return dataUrls
        .map((u): AnalyzeImageInput | null => {
            const m = u.match(/^data:([^;]+);base64,([\s\S]*)$/);
            return m && m[2].length > 0 ? { base64: m[2], mimeType: m[1] } : null;
        })
        .filter((img): img is AnalyzeImageInput => img !== null);
}

/**
 * 单个小问的 GeoGebra 数据
 */
export interface GeogebraPart {
    /** 小问标识/小标题，如 "第3小问(变速问题)" */
    label: string;
    /** 小问文本（作为生成命令的题目输入；为空时回退题面全文） */
    question: string;
    /** [旧字段] 构造步骤，仅旧数据兼容读取，新流程不再使用 */
    steps?: string;
    /** GeoGebra 命令（JSON 数组字符串或换行分隔） */
    commands: string;
    /** 解析结果（显示用），重新进入时免重新解析 */
    analysis?: GeogebraStepAnalysisResult | null;
}

function isGeogebraPart(v: unknown): v is GeogebraPart {
    if (!v || typeof v !== 'object') return false;
    const p = v as Record<string, unknown>;
    const analysisOk = p.analysis === undefined ||
        (typeof p.analysis === 'object' && p.analysis !== null && !Array.isArray(p.analysis));
    const stepsOk = p.steps === undefined || typeof p.steps === 'string';
    return (
        typeof p.label === 'string' &&
        typeof p.question === 'string' &&
        typeof p.commands === 'string' &&
        analysisOk &&
        stepsOk
    );
}

/**
 * 解析题目的多小问 GeoGebra 数据（JSON 字符串 → 数组）。
 * 结构不合法或为空时返回空数组，由调用方做旧数据回退。
 */
export function parseGeogebraParts(raw: string | null | undefined): GeogebraPart[] {
    if (!raw?.trim()) return [];
    try {
        const parsed: unknown = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter(isGeogebraPart);
    } catch {
        return [];
    }
}

/**
 * 序列化多小问数据（只挑业务字段，运行时状态不入库；
 * 过滤空小问：无小问文本、无步骤且无命令的项不入库）。
 * 全部为空时返回 null（清空字段）。
 */
export function serializeGeogebraParts(parts: GeogebraPart[]): string | null {
    const kept = parts
        .map((p) => ({
            label: p.label.trim(),
            question: p.question.trim(),
            // 旧数据的 steps 原样保留，新数据不再写入
            ...(p.steps !== undefined ? { steps: p.steps } : {}),
            commands: p.commands,
            ...(p.analysis ? { analysis: p.analysis } : {}),
        }))
        .filter((p) => p.label || p.question || p.commands.trim() || (p.steps && p.steps.trim()));
    if (kept.length === 0) return null;
    return JSON.stringify(kept);
}

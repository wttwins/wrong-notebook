/**
 * 从 AI 响应文本中稳健提取 JSON 对象。
 * 处理三种常见情况：裸 JSON、markdown 代码块包裹、前后夹杂说明文字。
 * 供各 AI Provider 的 GeoGebra 分析方法复用，避免三处重复解析逻辑。
 */
export function extractJsonObject(text: string): Record<string, unknown> | null {
    if (!text?.trim()) return null;

    let jsonStr = text.trim();

    // 剥离 markdown 代码块（```json ... ``` 或 ``` ... ```）
    const codeBlockMatch = jsonStr.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (codeBlockMatch) {
        jsonStr = codeBlockMatch[1].trim();
    }

    // 截取首尾大括号之间的内容
    const objStart = jsonStr.indexOf('{');
    const objEnd = jsonStr.lastIndexOf('}');
    if (objStart === -1 || objEnd === -1 || objEnd <= objStart) return null;

    try {
        const parsed = JSON.parse(jsonStr.substring(objStart, objEnd + 1));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return parsed as Record<string, unknown>;
        }
        return null;
    } catch {
        return null;
    }
}

"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ArrowLeft, Loader2, Plus, Save, Trash2 } from "lucide-react";
import { MarkdownRenderer } from "@/components/markdown-renderer";
import { PartEditor, type PartState } from "@/components/geogebra/part-editor";
import { useLanguage } from "@/contexts/LanguageContext";
import { apiClient } from "@/lib/api-client";
import { parseGeogebraParts, serializeGeogebraParts } from "@/lib/geogebra-utils";

interface ErrorItemDetail {
    id: string;
    questionText?: string | null;
    answerText?: string | null;
    analysis?: string | null;
    subject?: { id: string; name: string } | null;
    geogebraCommands?: string | null;
    geogebraSteps?: string | null;
    geogebraParts?: string | null;
}

/** 小问状态点：灰=未生成，绿=已生成命令 */
function statusOf(p: PartState): "none" | "commands" {
    return p.commands ? "commands" : "none";
}

const DOT_CLASS: Record<string, string> = {
    none: "bg-muted-foreground/40",
    commands: "bg-green-500",
};

function newPart(): PartState {
    return {
        key: Math.random().toString(36).slice(2, 10),
        label: "",
        question: "",
        commands: "",
        description: "",
        analysisText: null,
        generating: false,
        error: null,
        failedCommands: null,
    };
}

export default function GeogebraDemoPage() {
    const params = useParams();
    const router = useRouter();
    const { t } = useLanguage();
    const g = t.geogebra;

    const id = params.id as string;

    const [item, setItem] = useState<ErrorItemDetail | null>(null);
    const [loading, setLoading] = useState(true);

    const [parts, setParts] = useState<PartState[]>([]);
    const [activeKey, setActiveKey] = useState("");
    const [generateAll, setGenerateAll] = useState(false);
    const [saving, setSaving] = useState(false);
    // AI 为非流式输出；MiniMax 自适应思考下生成时长波动大（实测 4~15 分钟），超时给足 20 分钟
    const aiTimeout = 1200000;
    // 每个小问的调用序号：重复点击时旧请求结果作废，只有最新调用能写状态（保证按钮总能重新点击）
    const generateSeqRef = useRef(new Map<string, number>());
    // 每个小问的请求控制器：重新点击时立即中止旧请求，避免资源浪费
    const generateCtrlRef = useRef(new Map<string, AbortController>());
    // parts 的实时镜像：异步流程中读取最新状态，避免闭包拿到过期快照
    const partsRef = useRef<PartState[]>([]);

    /** 静默自动保存：生成成功后立即持久化小问数据，重进子页面直接恢复 */
    const persistParts = useCallback((next: PartState[]) => {
        const payload = serializeGeogebraParts(next);
        if (!payload) return;
        apiClient.put(`/api/error-items/${id}`, { geogebraParts: payload })
            .catch((err) => console.error("自动保存失败:", err));
    }, [id]);

    useEffect(() => {
        if (!id) return;
        apiClient.get<ErrorItemDetail>(`/api/error-items/${id}`)
            .then((data) => {
                setItem(data);
                // 优先恢复已保存的小问；旧数据（单题 commands/steps）回退为单个小问；
                // 否则新建一个空白小问（解析直接用题目原始解析，无需重新解析）
                const saved = parseGeogebraParts(data.geogebraParts);
                let initial: PartState[];
                if (saved.length > 0) {
                    initial = saved.map((p) => ({
                        ...newPart(),
                        label: p.label,
                        question: p.question,
                        commands: p.commands,
                        analysisText: p.analysis?.analysisText ?? null,
                    }));
                } else if (data.geogebraCommands) {
                    initial = [{
                        ...newPart(),
                        label: "(1)",
                        commands: data.geogebraCommands,
                    }];
                } else {
                    initial = [{ ...newPart() }];
                }
                partsRef.current = initial;
                setParts(initial);
                setActiveKey(initial[0]?.key || "");
            })
            .catch(() => {
                alert(g?.loadFailed || "题目加载失败");
                router.push(`/error-items/${id}`);
            })
            .finally(() => setLoading(false));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id]);

    /** 错误信息统一映射为可读文案 */
    const mapAiError = (error: unknown): string => {
        const err = error as { data?: { message?: string }; message?: string };
        const msg = err?.data?.message || err?.message || "";
        if (msg.includes("AI_AUTH_ERROR")) return "AI 认证失败，请检查设置";
        if (msg.includes("AI_CONNECTION")) return "AI 连接失败，请检查网络";
        if (msg.includes("AI_TIMEOUT")) return "AI 请求超时，请重试";
        if (msg.includes("AI_RESPONSE_INVALID")) return "AI 返回格式异常，请重试";
        return "请求失败，请稍后重试";
    };

    const updatePart = useCallback((key: string, patch: Partial<PartState>) => {
        // 所有编辑路径都经由 partsRef 更新，保证生成/保存读到的是最新内容
        const next = partsRef.current.map((p) => (p.key === key ? { ...p, ...patch } : p));
        partsRef.current = next;
        setParts(next);
    }, []);

    // ── 为某个小问生成命令（可重复点击，旧结果作废；成功后自动持久化）────
    const generateForPart = useCallback(async (key: string, previousErrors?: string) => {
        const part = partsRef.current.find((p) => p.key === key);
        if (!part) return;
        const mySeq = (generateSeqRef.current.get(key) || 0) + 1;
        generateSeqRef.current.set(key, mySeq);
        // 中止该小问的上一次请求，重试立即生效
        generateCtrlRef.current.get(key)?.abort();
        const ctrl = new AbortController();
        generateCtrlRef.current.set(key, ctrl);
        updatePart(key, { generating: true, error: null });
        try {
            const result = await apiClient.post<{ suitable: boolean; commands: string[]; description: string }>(
                `/api/error-items/${id}/geogebra/generate`,
                { questionText: part.question.trim(), previousErrors: previousErrors || "" },
                { timeout: aiTimeout, signal: ctrl.signal }
            );
            if (generateSeqRef.current.get(key) !== mySeq) return; // 已被更新的一次调用取代
            if (result.suitable && result.commands.length > 0) {
                const patch: Partial<PartState> = {
                    commands: JSON.stringify(result.commands),
                    description: result.description,
                    failedCommands: null, // 新一轮生成，清空上一轮的失败记录
                };
                const next = partsRef.current.map((p) => (p.key === key ? { ...p, ...patch } : p));
                partsRef.current = next;
                setParts(next);
                persistParts(next); // 命令自动保存
            } else {
                updatePart(key, { error: result.description || "无法生成有效的 GeoGebra 命令" });
            }
        } catch (error) {
            if (generateSeqRef.current.get(key) !== mySeq) return;
            updatePart(key, { error: mapAiError(error) });
        } finally {
            if (generateSeqRef.current.get(key) === mySeq) {
                updatePart(key, { generating: false });
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id, aiTimeout]);

    // ── 一键生成全部（顺序调用，跳过已生成的小问）───────────────────────
    const handleGenerateAll = useCallback(async () => {
        if (generateAll) return;
        setGenerateAll(true);
        try {
            for (const p of partsRef.current) {
                if (p.commands) continue;
                await generateForPart(p.key);
            }
        } finally {
            setGenerateAll(false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [generateAll]);

    // ── 小问增删 ────────────────────────────────────────────────────────
    const addPart = useCallback(() => {
        const p = newPart();
        const next = [...partsRef.current, p];
        partsRef.current = next;
        setParts(next);
        setActiveKey(p.key);
    }, []);

    const removePart = useCallback((key: string) => {
        let next = partsRef.current.filter((p) => p.key !== key);
        if (!next.length) next = [newPart()];
        partsRef.current = next;
        setParts(next);
        if (key === activeKey) setActiveKey(next[0].key);
    }, [activeKey]);

    // ── 确认保存 ────────────────────────────────────────────────────────
    const handleSave = useCallback(async () => {
        if (!id || saving) return;
        setSaving(true);
        try {
            await apiClient.put(`/api/error-items/${id}`, {
                geogebraParts: serializeGeogebraParts(partsRef.current),
            });
            alert(g?.saveSuccess || "已保存到本题"); // 停留在当前页面继续编辑
        } catch (error) {
            console.error(error);
            alert((error as { data?: { message?: string } })?.data?.message || "保存失败");
        } finally {
            setSaving(false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id, saving]);

    const hasAnyCommands = parts.some((p) => p.commands);
    const canGenerateAll = parts.some((p) => !p.commands);

    if (loading) {
        return (
            <div className="flex items-center justify-center min-h-[400px]">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
        );
    }

    return (
        <div className="container mx-auto px-4 py-6 max-w-6xl space-y-4">
            {/* 顶部导航 */}
            <div className="flex items-center justify-between">
                <Link href={`/error-items/${id}`}>
                    <Button variant="ghost" size="sm" className="gap-1">
                        <ArrowLeft className="h-4 w-4" />{g?.backToDetail || "返回详情"}
                    </Button>
                </Link>
                <h1 className="text-base md:text-xl font-semibold">{g?.title || "GeoGebra 动态演示"}</h1>
                <div className="w-24" />
            </div>

            {/* 题目区（题面上下文） */}
            <Card>
                <CardHeader>
                    <CardTitle className="text-sm md:text-base">
                        {item?.subject?.name ? `${item.subject.name} · ` : ""}题目
                    </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                    <div className="max-h-64 overflow-y-auto">
                        {item?.questionText
                            ? <MarkdownRenderer content={item.questionText} />
                            : <p className="text-sm text-muted-foreground">题目文本为空</p>}
                    </div>
                    <p className="text-xs text-muted-foreground border-t pt-3">
                        解析直接使用题目已有解析，无需重新解析。可在下方标签页添加小问（填写小问文本）分别生成图形：
                    </p>
                </CardContent>
            </Card>

            {/* 小问标签页（每个小问的解析 + 绘图） */}
            <Card>
                <CardHeader>
                    <div className="flex items-center justify-between">
                        <CardTitle className="text-sm md:text-base">{g?.stepsPanelTitle || "小问"}</CardTitle>
                        <div className="flex gap-2">
                            <Button size="sm" variant="outline" onClick={addPart} className="gap-1">
                                <Plus className="h-4 w-4" />{g?.addPart || "添加小问"}
                            </Button>
                            <Button
                                size="sm"
                                variant="outline"
                                onClick={handleGenerateAll}
                                disabled={generateAll || !canGenerateAll}
                                className="gap-1"
                            >
                                {generateAll
                                    ? <Loader2 className="h-4 w-4 animate-spin" />
                                    : <Save className="h-4 w-4" />}
                                {generateAll ? (g?.generatingAll || "批量生成中...") : (g?.generateAll || "一键生成全部")}
                            </Button>
                            {hasAnyCommands && (
                                <Button size="sm" onClick={handleSave} disabled={saving} className="gap-1">
                                    {saving
                                        ? <Loader2 className="h-4 w-4 animate-spin" />
                                        : <Save className="h-4 w-4" />}
                                    {saving ? (g?.saving || "保存中...") : (g?.save || "确认保存")}
                                </Button>
                            )}
                        </div>
                    </div>
                </CardHeader>
                <CardContent>
                    <Tabs value={activeKey} onValueChange={setActiveKey}>
                        <TabsList className="flex-wrap h-auto">
                            {parts.map((p, i) => (
                                <TabsTrigger key={p.key} value={p.key} className="gap-1.5" title={p.label.trim() || `小问 ${i + 1}`}>
                                    <span className={`h-2 w-2 rounded-full shrink-0 ${DOT_CLASS[statusOf(p)]}`} />
                                    <span className="max-w-36 md:max-w-48 truncate">{p.label.trim() || `小问 ${i + 1}`}</span>
                                    {parts.length > 1 && (
                                        <span
                                            role="button"
                                            tabIndex={0}
                                            onClick={(e) => { e.stopPropagation(); removePart(p.key); }}
                                            onKeyDown={(e) => { if (e.key === "Enter") { e.stopPropagation(); removePart(p.key); } }}
                                            className="ml-0.5 text-muted-foreground hover:text-destructive"
                                            title="删除该小问"
                                        >
                                            <Trash2 className="h-3 w-3" />
                                        </span>
                                    )}
                                </TabsTrigger>
                            ))}
                        </TabsList>
                        {parts.map((p) => (
                            <TabsContent key={p.key} value={p.key} className="mt-3">
                                <PartEditor
                                    part={p}
                                    strings={g}
                                    fallbackAnalysis={item?.analysis || ""}
                                    onUpdate={updatePart}
                                    onGenerate={generateForPart}
                                />
                            </TabsContent>
                        ))}
                    </Tabs>
                </CardContent>
            </Card>
        </div>
    );
}

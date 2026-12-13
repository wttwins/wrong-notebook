"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, Wand2, AlertTriangle } from "lucide-react";
import { MarkdownRenderer } from "@/components/markdown-renderer";
import { GeogebraDemo } from "@/components/geogebra-demo";
import { RetryErrorDialog } from "@/components/geogebra/retry-error-dialog";

type GeoStrings = typeof import("@/lib/translations").translations.en.geogebra;

/** 单个小问的完整编辑状态（页面层维护，本组件纯受控展示） */
export interface PartState {
    key: string;
    label: string;
    /** 小问文本（为空时生成回退题面全文） */
    question: string;
    commands: string;
    description: string;
    /** 解析结果（旧数据自动保存的 GeoGebra 解析；为空时显示题目原始解析） */
    analysisText: string | null;
    generating: boolean;
    error: string | null;
    /** 本轮渲染中执行失败的 GGB 命令（未定义变量/未知指令等） */
    failedCommands: string[] | null;
}

interface PartEditorProps {
    part: PartState;
    strings: GeoStrings;
    /** 题目原始解析（录入时 AI 生成），无小问专属解析时显示 */
    fallbackAnalysis: string;
    onUpdate: (key: string, patch: Partial<PartState>) => void;
    onGenerate: (key: string, previousErrors?: string) => void;
}

/**
 * 单个小问的编辑面板：小问文本 → 生成命令 → 绘图。
 * 解析直接使用题目已有解析，无需重新解析。
 */
export function PartEditor({ part, strings: g, fallbackAnalysis, onUpdate, onGenerate }: PartEditorProps) {
    const analysisText = part.analysisText || fallbackAnalysis;
    // 「AI 修正重试」先弹框让用户补充画布弹窗错误，确认后才发起生成
    const [retryDialogOpen, setRetryDialogOpen] = useState(false);

    return (
        <div className="space-y-3">
            {/* 小问标题（自定义，标签页同步显示） */}
            <Input
                value={part.label}
                onChange={(e) => onUpdate(part.key, { label: e.target.value })}
                placeholder={g.partTitlePlaceholder || "小问标题（如：第3小问(变速问题)）"}
                className="text-sm"
            />

            {/* 小问文本 + 生成按钮 */}
            <div className="flex gap-2">
                <Textarea
                    value={part.question}
                    onChange={(e) => onUpdate(part.key, { question: e.target.value })}
                    rows={2}
                    placeholder={g.partQuestionPlaceholder || "输入小问文本（留空则为整道题生成）"}
                    className="flex-1 text-sm"
                />
                <Button size="sm" onClick={() => onGenerate(part.key)} className="gap-1 shrink-0 self-start">
                    {part.generating
                        ? <Loader2 className="h-4 w-4 animate-spin" />
                        : <Wand2 className="h-4 w-4" />}
                    {part.generating ? g.generating : g.generate}
                </Button>
            </div>
            {part.error && <p className="text-sm text-destructive">{part.error}</p>}

            {/* 解析（直接使用题目已有解析，不重新解析） */}
            <div className="rounded-md border bg-muted/30 p-3">
                <p className="text-xs text-muted-foreground mb-2">{g.analysisTitle}</p>
                <div className="max-h-[420px] overflow-y-auto">
                    {analysisText
                        ? <MarkdownRenderer content={analysisText} />
                        : <p className="text-sm text-muted-foreground">{g.noAnalysis}</p>}
                </div>
            </div>

            {/* 绘图区（仅本小问已生成命令时渲染） */}
            {part.commands ? (
                <>
                    {part.description && <p className="text-sm text-muted-foreground">{part.description}</p>}
                    {part.failedCommands && part.failedCommands.length > 0 && (
                        <div className="rounded-md border border-amber-500/40 bg-amber-500/5 p-3">
                            <div className="flex items-start justify-between gap-2">
                                <div className="flex items-start gap-2 text-sm">
                                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                                    <div>
                                        <p className="font-medium text-amber-700">
                                            {g.commandErrors || "部分命令执行失败"}
                                            （{part.failedCommands.length} 条）
                                        </p>
                                        <p className="text-xs text-muted-foreground mt-1 max-h-20 overflow-y-auto font-mono">
                                            {part.failedCommands.join("；\n")}
                                        </p>
                                    </div>
                                </div>
                                <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => setRetryDialogOpen(true)}
                                    disabled={part.generating}
                                    className="gap-1 shrink-0"
                                >
                                    {part.generating
                                        ? <Loader2 className="h-4 w-4 animate-spin" />
                                        : <Wand2 className="h-4 w-4" />}
                                    {g.retryFix || "AI 修正重试"}
                                </Button>
                            </div>
                        </div>
                    )}
                    <GeogebraDemo
                        commands={part.commands}
                        height={620}
                        showToolBar={true}
                        onCommandErrors={(failed) => onUpdate(part.key, { failedCommands: failed })}
                    />
                </>
            ) : (
                <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                    {g.stepsEmpty}
                </div>
            )}

            {/* 修正重试的错误信息编辑框 */}
            <RetryErrorDialog
                open={retryDialogOpen}
                initialErrors={(part.failedCommands || []).join("\n")}
                strings={g}
                onSubmit={(errorText) => {
                    setRetryDialogOpen(false);
                    onGenerate(part.key, errorText);
                }}
                onCancel={() => setRetryDialogOpen(false)}
            />
        </div>
    );
}

"use client";

import { useState } from "react";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Wand2 } from "lucide-react";

type GeoStrings = typeof import("@/lib/translations").translations.en.geogebra;

interface RetryErrorDialogProps {
    open: boolean;
    /** 打开时预填的错误信息（当前失败命令列表） */
    initialErrors: string;
    strings: GeoStrings;
    /** 确认修正：全文（含用户补充的画布弹窗错误）作为 previousErrors 传给 AI */
    onSubmit: (errorText: string) => void;
    onCancel: () => void;
}

/**
 * 「AI 修正重试」的错误信息编辑框：
 * 预填画布执行失败的命令，允许用户补充 GeoGebra 弹窗的错误文本
 * （如「未定义的变量P」），确认后全文交给 AI 一并分析。
 */
export function RetryErrorDialog({ open, initialErrors, strings: g, onSubmit, onCancel }: RetryErrorDialogProps) {
    const [errorText, setErrorText] = useState(initialErrors);
    // 每次打开时重置为最新失败命令（渲染期调整 state，替代 effect 避免级联渲染）
    const [prevOpen, setPrevOpen] = useState(open);
    if (open !== prevOpen) {
        setPrevOpen(open);
        if (open) setErrorText(initialErrors);
    }

    if (!open) return null;

    return (
        <Dialog open={open} onOpenChange={(next) => { if (!next) onCancel(); }}>
            <DialogContent className="sm:max-w-lg max-h-[75vh] flex flex-col gap-4 overflow-hidden">
                <DialogHeader className="shrink-0">
                    <DialogTitle>{g.retryDialogTitle || "补充错误信息"}</DialogTitle>
                    <DialogDescription>
                        {g.retryDialogDesc || "已预填执行失败的命令。可把页面上弹出的错误提示（如「未定义的变量P」）补充进来，AI 会一并分析修正。"}
                    </DialogDescription>
                </DialogHeader>
                <Textarea
                    value={errorText}
                    onChange={(e) => setErrorText(e.target.value)}
                    rows={8}
                    wrap="off"
                    className="font-mono text-xs overflow-auto whitespace-pre flex-1 min-h-0"
                    placeholder={g.retryDialogPlaceholder || "粘贴或补充页面上弹出的错误信息…"}
                />
                <DialogFooter className="shrink-0 gap-2">
                    <Button variant="outline" onClick={onCancel}>
                        {g.retryDialogCancel || "取消"}
                    </Button>
                    <Button onClick={() => onSubmit(errorText)} className="gap-1">
                        <Wand2 className="h-4 w-4" />
                        {g.retryDialogConfirm || "开始修正"}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

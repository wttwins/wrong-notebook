"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { BookOpen, Pencil, Trash2, Bot, Check } from "lucide-react";
import { Button } from "@/components/ui/button";

interface NotebookCardProps {
    id: string;
    name: string;
    errorCount: number;
    onClick: () => void;
    onRename?: () => void;
    onDelete?: (id: string) => void;
    itemLabel?: string;
    /** 该错题本当前选择的模型；null/undefined = 系统默认 */
    llmModel?: string | null;
    /** 候选模型列表（来自 runtime-config）；与 onModelChange 同时传入才渲染选择入口 */
    modelOptions?: string[];
    /** 「默认」选项文案 */
    defaultModelLabel?: string;
    /** 「模型」入口文案 */
    modelLabel?: string;
    /** 选择模型回调；model 为 null 表示回退系统默认 */
    onModelChange?: (id: string, model: string | null) => void;
}

export function NotebookCard({ id, name, errorCount, onClick, onRename, onDelete, itemLabel = "items", llmModel, modelOptions, defaultModelLabel = "Default", modelLabel = "Model", onModelChange }: NotebookCardProps) {
    const showModelSelector = Boolean(modelOptions && modelOptions.length > 0 && onModelChange);
    const currentModel = llmModel || null;

    return (
        <Card
            className="cursor-pointer hover:border-primary/50 transition-colors relative group"
            onClick={onClick}
        >
            <CardHeader className="pb-3">
                <div className="flex items-start justify-between">
                    <div className="flex items-center gap-2">
                        <BookOpen className="h-5 w-5 md:h-6 md:w-6 text-primary" />
                        <CardTitle className="text-lg truncate">{name}</CardTitle>
                    </div>
                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                        {onRename && (
                            <Button
                                variant="ghost"
                                size="icon-sm"
                                className="h-8 w-8"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onRename();
                                }}
                            >
                                <Pencil className="h-4 w-4 md:h-6 md:w-6" />
                            </Button>
                        )}
                        {onDelete && (
                            <Button
                                variant="ghost"
                                size="icon-sm"
                                className="h-8 w-8"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onDelete(id);
                                }}
                            >
                                <Trash2 className={`h-4 w-4 md:h-6 md:w-6 ${errorCount > 0 ? "text-muted-foreground" : "text-destructive"}`} />
                            </Button>
                        )}
                    </div>
                </div>
            </CardHeader>
            <CardContent>
                <div className="flex items-center gap-2 flex-wrap">
                    <Badge variant="secondary">
                        {errorCount} {itemLabel}
                    </Badge>
                    {showModelSelector && (
                        <span
                            className="inline-flex"
                            onClick={(e) => e.stopPropagation()}
                        >
                            <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                    <Badge
                                        variant="outline"
                                        className="cursor-pointer hover:border-primary/50 gap-1"
                                    >
                                        <Bot className="h-3 w-3" />
                                        {modelLabel}: {currentModel || defaultModelLabel}
                                    </Badge>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="start" onClick={(e) => e.stopPropagation()}>
                                    <DropdownMenuItem
                                        className="gap-2"
                                        onSelect={() => onModelChange?.(id, null)}
                                    >
                                        <Check className={`h-4 w-4 ${currentModel === null ? "opacity-100" : "opacity-0"}`} />
                                        {defaultModelLabel}
                                    </DropdownMenuItem>
                                    {(modelOptions ?? []).map((model) => (
                                        <DropdownMenuItem
                                            key={model}
                                            className="gap-2"
                                            onSelect={() => onModelChange?.(id, model)}
                                        >
                                            <Check className={`h-4 w-4 ${currentModel === model ? "opacity-100" : "opacity-0"}`} />
                                            {model}
                                        </DropdownMenuItem>
                                    ))}
                                </DropdownMenuContent>
                            </DropdownMenu>
                        </span>
                    )}
                </div>
            </CardContent>
        </Card>
    );
}

"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { UploadZone } from "@/components/upload-zone";
import { ImageCropper } from "@/components/image-cropper";
import { Button } from "@/components/ui/button";
import { X } from "lucide-react";
import { useLanguage } from "@/contexts/LanguageContext";
import {
    createPhotoQueue,
    enqueuePhotos,
    completeCurrent,
    getCurrentPhoto,
    isQueueFinished,
    resetQueue,
    type PhotoQueue,
} from "@/lib/photo-queue";

interface MultiPhotoUploaderProps {
    /** 是否处于分析中（禁用上传与确认） */
    isAnalyzing: boolean;
    /** 用户点击"开始分析"后回调，顺序即选择顺序 */
    onAllCropped: (files: File[]) => void;
}

/**
 * 多图上传编排组件：多选/拍照 → 逐张裁剪（含旋转）→ 缩略图列表（可删除）
 * → 点击"开始分析"产出有序 File[]。
 * 队列状态逻辑在 @/lib/photo-queue（纯函数，可单测）。
 */
export function MultiPhotoUploader({ isAnalyzing, onAllCropped }: MultiPhotoUploaderProps) {
    const { t } = useLanguage();
    const [queue, setQueue] = useState<PhotoQueue>(createPhotoQueue);
    const isCropperOpen = queue.pending.length > 0;

    const handleImagesSelect = useCallback((files: File[]) => {
        if (files.length === 0) return;
        setQueue(q => enqueuePhotos(q, files));
    }, []);

    // 当前裁剪目标的稳定预览 URL（避免每次渲染重复 createObjectURL）
    const current = getCurrentPhoto(queue);
    const currentUrl = useMemo(() => (current ? URL.createObjectURL(current) : null), [current]);
    useEffect(() => {
        return () => {
            if (currentUrl) URL.revokeObjectURL(currentUrl);
        };
    }, [currentUrl]);

    // 已裁剪缩略图的稳定预览 URL
    const previews = useMemo(
        () => queue.cropped.map(f => ({ name: f.name, url: URL.createObjectURL(f) })),
        [queue.cropped]
    );
    useEffect(() => {
        return () => {
            previews.forEach(p => URL.revokeObjectURL(p.url));
        };
    }, [previews]);

    const handleCropComplete = (blob: Blob) => {
        setQueue(q => completeCurrent(q, new File([blob], "cropped-image.jpg", { type: "image/jpeg" })));
    };

    const handleCropperClose = () => {
        // 中途取消：清空队列，不产出半套结果
        setQueue(resetQueue());
    };

    const allCropped = isQueueFinished(queue);
    const totalToCrop = queue.cropped.length + queue.pending.length;
    const cropProgressText = (t.upload?.cropProgress || "Cropping photo {n} / {m}")
        .replace("{n}", String(queue.cropped.length + 1))
        .replace("{m}", String(totalToCrop));
    const analyzeText = (t.upload?.startAnalyze || "Analyze {n} photos")
        .replace("{n}", String(queue.cropped.length));

    return (
        <div className="space-y-4">
            <UploadZone onImagesSelect={handleImagesSelect} isAnalyzing={isAnalyzing || isCropperOpen} />

            {isCropperOpen && currentUrl && (
                <p className="text-sm text-center text-muted-foreground">{cropProgressText}</p>
            )}

            {queue.cropped.length > 0 && (
                <div className="space-y-3">
                    <div className="flex flex-wrap gap-3">
                        {previews.map((p, i) => (
                            <div key={`${p.name}-${i}`} className="relative w-24 h-24">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                    src={p.url}
                                    alt={p.name}
                                    className="w-24 h-24 object-cover rounded-md border"
                                />
                                <span className="absolute bottom-1 left-1 bg-black/60 text-white text-xs rounded px-1">
                                    {i + 1}
                                </span>
                                <Button
                                    variant="destructive"
                                    size="icon"
                                    className="absolute -top-2 -right-2 h-6 w-6"
                                    title={t.upload?.removePhoto || "Remove this photo"}
                                    aria-label={t.upload?.removePhoto || "Remove this photo"}
                                    onClick={() => {
                                        const target = previews[i];
                                        if (target) URL.revokeObjectURL(target.url);
                                        setQueue(q => ({
                                            ...q,
                                            cropped: q.cropped.filter((_, idx) => idx !== i),
                                        }));
                                    }}
                                >
                                    <X className="h-3 w-3" />
                                </Button>
                            </div>
                        ))}
                    </div>

                    {allCropped && (
                        <div className="flex justify-center">
                            <Button
                                onClick={() => {
                                    const files = queue.cropped;
                                    setQueue(resetQueue());
                                    onAllCropped(files);
                                }}
                                disabled={isAnalyzing}
                            >
                                {analyzeText}
                            </Button>
                        </div>
                    )}
                </div>
            )}

            <ImageCropper
                imageSrc={currentUrl || ""}
                open={isCropperOpen}
                onClose={handleCropperClose}
                onCropComplete={handleCropComplete}
            />
        </div>
    );
}

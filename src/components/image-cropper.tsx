"use client";

import { useState, useRef, useEffect } from "react";
import ReactCrop, { Crop, PixelCrop, centerCrop } from "react-image-crop";
import "react-image-crop/dist/ReactCrop.css";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { RotateCcw, RotateCw } from "lucide-react";
import { useLanguage } from "@/contexts/LanguageContext";

interface ImageCropperProps {
    imageSrc: string;
    open: boolean;
    onClose: () => void;
    onCropComplete: (croppedImageBlob: Blob) => void;
}

/**
 * 将图片按 90° 步进旋转并重编码为 JPEG Blob（用于拍照方向不正的校正）。
 * 只在 90° 倍数下使用，无像素插值损失（仅一次 JPEG 重编码）。
 */
async function rotateImageBy(src: string, degrees: number): Promise<Blob> {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = src;
    });

    const rad = (degrees * Math.PI) / 180;
    const swap = Math.abs(degrees) % 180 === 90;
    const canvas = document.createElement("canvas");
    canvas.width = swap ? img.naturalHeight : img.naturalWidth;
    canvas.height = swap ? img.naturalWidth : img.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is empty");
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(rad);
    ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);

    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {
            if (!blob) {
                reject(new Error("Canvas is empty"));
                return;
            }
            resolve(blob);
        }, "image/jpeg", 0.95);
    });
}

export function ImageCropper({ imageSrc, open, onClose, onCropComplete }: ImageCropperProps) {
    const { t } = useLanguage();
    const [crop, setCrop] = useState<Crop>();
    const [completedCrop, setCompletedCrop] = useState<PixelCrop>();
    const imgRef = useRef<HTMLImageElement>(null);
    // 本地旋转后的图片源（初始与 props 一致；每次旋转重编码并替换）
    const [rotatedSrc, setRotatedSrc] = useState(imageSrc);
    const [isRotating, setIsRotating] = useState(false);
    const rotatedUrlRef = useRef<string | null>(null);

    // 每次打开新的图片时重置旋转状态
    useEffect(() => {
        setRotatedSrc(imageSrc);
        if (rotatedUrlRef.current) {
            URL.revokeObjectURL(rotatedUrlRef.current);
            rotatedUrlRef.current = null;
        }
    }, [imageSrc]);

    // 关闭时清理旋转产生的临时 URL
    useEffect(() => {
        if (!open && rotatedUrlRef.current) {
            URL.revokeObjectURL(rotatedUrlRef.current);
            rotatedUrlRef.current = null;
        }
    }, [open]);

    const handleRotate = async (degrees: number) => {
        if (isRotating) return;
        setIsRotating(true);
        try {
            const blob = await rotateImageBy(rotatedSrc, degrees);
            const url = URL.createObjectURL(blob);
            if (rotatedUrlRef.current) {
                URL.revokeObjectURL(rotatedUrlRef.current);
            }
            rotatedUrlRef.current = url;
            setRotatedSrc(url);
            // 转正后重置选框，避免旧坐标落在旋转后的图外
            setCrop(undefined);
            setCompletedCrop(undefined);
        } catch (e) {
            console.error(e);
        } finally {
            setIsRotating(false);
        }
    };

    function onImageLoad(e: React.SyntheticEvent<HTMLImageElement>) {
        const { width, height } = e.currentTarget;
        // Start with a centered crop covering most of the image
        // Since we want free aspect, we just make a box
        const initialCrop = centerCrop(
            {
                unit: '%',
                width: 80,
                height: 50,
                x: 10,
                y: 25
            },
            width,
            height
        );
        setCrop(initialCrop);
    }

    const getCroppedImg = async (
        image: HTMLImageElement,
        crop: PixelCrop
    ): Promise<Blob | null> => {
        const canvas = document.createElement("canvas");
        const scaleX = image.naturalWidth / image.width;
        const scaleY = image.naturalHeight / image.height;
        canvas.width = crop.width * scaleX;
        canvas.height = crop.height * scaleY;
        const ctx = canvas.getContext("2d");

        if (!ctx) {
            return null;
        }

        ctx.drawImage(
            image,
            crop.x * scaleX,
            crop.y * scaleY,
            crop.width * scaleX,
            crop.height * scaleY,
            0,
            0,
            crop.width * scaleX,
            crop.height * scaleY
        );

        return new Promise((resolve, reject) => {
            canvas.toBlob((blob) => {
                if (!blob) {
                    reject(new Error("Canvas is empty"));
                    return;
                }
                resolve(blob);
            }, "image/jpeg");
        });
    };

    const handleConfirm = async () => {
        if (completedCrop && imgRef.current) {
            try {
                const croppedBlob = await getCroppedImg(imgRef.current, completedCrop);
                if (croppedBlob) {
                    onCropComplete(croppedBlob);
                }
            } catch (e) {
                console.error(e);
            }
        } else {
            // 未拖动选框时输出旋转后的整图（保持原有"原图兜底"语义）
            if (imageSrc) {
                try {
                    const res = await fetch(rotatedSrc);
                    const blob = await res.blob();
                    onCropComplete(blob);
                } catch (e) {
                    console.error(e);
                }
            }
        }
    };

    return (
        <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
            <DialogContent className="max-w-3xl h-[90vh] flex flex-col p-0 gap-0">
                <DialogHeader className="p-4 border-b shrink-0">
                    <DialogTitle>{t.common.cropper?.title || "Crop Image"}</DialogTitle>
                </DialogHeader>

                <div className="flex-1 bg-black w-full overflow-auto flex items-center justify-center p-4">
                    <ReactCrop
                        crop={crop}
                        onChange={(_, percentCrop) => setCrop(percentCrop)}
                        onComplete={(c) => setCompletedCrop(c)}
                        className="max-h-full"
                    >
                        <img
                            ref={imgRef}
                            alt="Crop me"
                            src={rotatedSrc}
                            onLoad={onImageLoad}
                            style={{ maxHeight: '70vh', maxWidth: '100%', objectFit: 'contain' }}
                        />
                    </ReactCrop>
                </div>

                <div className="p-4 border-t bg-background shrink-0">
                    <div className="flex justify-between items-center">
                        <p className="text-sm text-muted-foreground">
                            {t.common.cropper?.hint || "💡 Drag to adjust crop area"}
                        </p>
                        <div className="flex gap-2">
                            {/* 旋转按钮：拍摄方向不正时校正（90° 步进） */}
                            <Button
                                variant="outline"
                                size="icon"
                                title={t.common.cropper?.rotateLeft || "Rotate left 90°"}
                                aria-label={t.common.cropper?.rotateLeft || "Rotate left 90°"}
                                onClick={() => handleRotate(-90)}
                                disabled={isRotating}
                            >
                                <RotateCcw className="h-4 w-4" />
                            </Button>
                            <Button
                                variant="outline"
                                size="icon"
                                title={t.common.cropper?.rotateRight || "Rotate right 90°"}
                                aria-label={t.common.cropper?.rotateRight || "Rotate right 90°"}
                                onClick={() => handleRotate(90)}
                                disabled={isRotating}
                            >
                                <RotateCw className="h-4 w-4" />
                            </Button>
                            <Button variant="outline" onClick={onClose}>
                                {t.common.cancel || "Cancel"}
                            </Button>
                            <Button onClick={handleConfirm}>
                                {t.common.confirm || "Confirm"}
                            </Button>
                        </div>
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}

import { NextResponse } from "next/server";
import { authOptions } from "@/lib/auth";
import { getServerSession } from "next-auth";
import { createLogger } from "@/lib/logger";
import { getAIService } from "@/lib/ai";
import { isMathPhysicsSubject, extractItemImages } from "@/lib/geogebra-utils";
import { loadOwnedErrorItem } from "../item-access";

const logger = createLogger('api:error-items:geogebra:generate');

/**
 * GeoGebra 命令生成：基于题目（或小问文本）+ 原始解析直接生成命令。
 * 只生成不写库；前端自动保存走 PUT /api/error-items/[id]。
 */
export async function POST(
    req: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;
    const session = await getServerSession(authOptions);

    try {
        const loaded = await loadOwnedErrorItem(id, session?.user?.email);
        if ("error" in loaded) return loaded.error;

        const errorItem = loaded.item;

        // 科目预检：仅数学/物理
        if (!isMathPhysicsSubject(errorItem.subject?.name || "")) {
            return NextResponse.json({
                suitable: false,
                commands: [],
                description: "仅数学和物理题目支持 GeoGebra 动态演示",
            });
        }

        const body = await req.json().catch(() => ({}));
        // 小问文本覆盖（多小问场景传小问内容），未传时用题面全文
        const questionText = typeof body.questionText === 'string' && body.questionText.trim()
            ? body.questionText.trim()
            : errorItem.questionText;
        const previousErrors = typeof body.previousErrors === 'string' ? body.previousErrors : "";

        if (!questionText?.trim()) {
            return NextResponse.json(
                { message: "题目文本为空，无法生成命令" },
                { status: 400 }
            );
        }

        // 题目原图一并带入生成（几何图形、函数图像等视觉信息）
        const images = extractItemImages(errorItem.originalImages, errorItem.originalImageUrl);

        const aiService = await getAIService(errorItem.subjectId ?? undefined);
        const result = await aiService.generateCommandsFromAnalysis(
            questionText,
            errorItem.analysis || "",
            previousErrors,
            images
        );

        logger.info({ id, suitable: result.suitable, commandCount: result.commands.length, imageCount: images.length }, 'GeoGebra commands generated');

        return NextResponse.json(result);
    } catch (error) {
        logger.error({ error }, 'Error during GeoGebra command generation');

        const errorMsg = error instanceof Error ? error.message : String(error);

        if (errorMsg.startsWith("AI_")) {
            return NextResponse.json({ message: errorMsg }, { status: 502 });
        }

        return NextResponse.json({ message: "Failed to generate GeoGebra commands" }, { status: 500 });
    }
}

import { NextResponse } from "next/server";
import { getAIService } from "@/lib/ai";
import { authOptions } from "@/lib/auth";
import { getServerSession } from "next-auth";
import { badRequest, createErrorResponse, ErrorCode } from "@/lib/api-errors";
import { createLogger } from "@/lib/logger";

const logger = createLogger('api:reanswer');

export async function POST(req: Request) {
    logger.info('Reanswer API called');

    const session = await getServerSession(authOptions);

    // 认证检查
    if (!session) {
        logger.warn('Unauthorized access attempt');
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }

    try {
        const body = await req.json();
        const { questionText, language = 'zh', subject, subjectId, imageBase64, imagesBase64, gradeSemester } = body;

        // 归一化图片输入：imagesBase64[]（新，多图按顺序）兼容旧 imageBase64（单图）
        // 每项可为 data: URL 或裸 base64，统一解析为 { base64, mimeType }
        const images: { base64: string; mimeType?: string }[] = [];
        if (Array.isArray(imagesBase64)) {
            for (const item of imagesBase64) {
                if (typeof item !== 'string' || !item) continue;
                const m = item.match(/^data:([^;]+);base64,(.+)$/);
                if (m) {
                    images.push({ mimeType: m[1], base64: m[2] });
                } else {
                    images.push({ base64: item });
                }
            }
        } else if (typeof imageBase64 === 'string' && imageBase64) {
            const m = imageBase64.match(/^data:([^;]+);base64,(.+)$/);
            if (m) {
                images.push({ mimeType: m[1], base64: m[2] });
            } else {
                images.push({ base64: imageBase64 });
            }
        }

        logger.debug({
            questionLength: questionText?.length,
            language,
            subject,
            imageCount: images.length,
            gradeSemester
        }, 'Reanswer request received');

        if (!questionText || questionText.trim().length === 0) {
            logger.warn('Missing question text');
            return badRequest("Missing question text");
        }

        const aiService = await getAIService(typeof subjectId === 'string' && subjectId ? subjectId : undefined);

        // 根据是否有图片选择不同的重新解题方式（多图按顺序传给 AI）
        const result = await aiService.reanswerQuestion(questionText, language, subject, images.length > 0 ? images : undefined, gradeSemester);

        logger.info('Reanswer successful');

        return NextResponse.json(result);
    } catch (error: unknown) {
        const errorMessageFromError = error instanceof Error ? error.message : String(error);
        const stack = error instanceof Error ? error.stack : undefined;
        logger.error({ error: errorMessageFromError, stack }, 'Reanswer error occurred');

        let errorMessage = errorMessageFromError || "Failed to reanswer question";

        if (errorMessageFromError.includes('AI_AUTH_ERROR')) {
            errorMessage = 'AI_AUTH_ERROR';
        } else if (errorMessageFromError === 'AI_CONNECTION_FAILED') {
            errorMessage = 'AI_CONNECTION_FAILED';
        } else if (errorMessageFromError === 'AI_RESPONSE_ERROR') {
            errorMessage = 'AI_RESPONSE_ERROR';
        }

        return createErrorResponse(errorMessage, 500, ErrorCode.AI_ERROR);
    }
}

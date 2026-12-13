import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { unauthorized, forbidden, notFound } from "@/lib/api-errors";
import { ErrorItem, Subject } from "@prisma/client";

/**
 * GeoGebra 子路由共用的鉴权与取题逻辑：
 * 校验会话 → 取题 → 校验归属，失败时直接返回可发送的错误响应。
 */
export async function loadOwnedErrorItem(
    id: string,
    sessionEmail: string | null | undefined
): Promise<{ item: ErrorItem & { subject: Subject | null } } | { error: NextResponse }> {
    let userId: string | null = null;

    if (sessionEmail) {
        const user = await prisma.user.findUnique({
            where: { email: sessionEmail },
            select: { id: true },
        });
        userId = user?.id ?? null;
    }

    if (!userId) {
        return { error: unauthorized("Authentication required") };
    }

    const errorItem = await prisma.errorItem.findUnique({
        where: { id },
        include: { subject: true },
    });

    if (!errorItem) {
        return { error: notFound("Item not found") };
    }

    if (errorItem.userId !== userId) {
        return { error: forbidden("Not authorized to access this item") };
    }

    return { item: errorItem };
}

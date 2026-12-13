import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { authOptions } from "@/lib/auth";
import { getServerSession } from "next-auth";
import { unauthorized, forbidden, notFound, badRequest, internalError } from "@/lib/api-errors";
import { getAppConfig } from "@/lib/config";
import { resolveCandidateModels } from "@/lib/ai/model-list";
import { createLogger } from "@/lib/logger";

const logger = createLogger('api:notebooks:id');

/**
 * GET /api/notebooks/[id]
 * 获取单个错题本详情
 */
export async function GET(
    req: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;
    const session = await getServerSession(authOptions);

    try {
        let user;
        if (session?.user?.email) {
            user = await prisma.user.findUnique({
                where: { email: session.user.email },
            });
        }

        if (!user) {
            return unauthorized("Authentication required");
        }

        const notebook = await prisma.subject.findUnique({
            where: { id },
            include: {
                _count: {
                    select: {
                        errorItems: true,
                    },
                },
            },
        });

        if (!notebook) {
            return notFound("Notebook not found");
        }

        if (notebook.userId !== user.id) {
            return forbidden("Not authorized to access this notebook");
        }

        return NextResponse.json(notebook);
    } catch (error) {
        logger.error({ error }, 'Error fetching notebook');
        return internalError("Failed to fetch notebook");
    }
}

/**
 * PUT /api/notebooks/[id]
 * 更新错题本信息
 */
export async function PUT(
    req: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;
    const session = await getServerSession(authOptions);

    try {
        let user;
        if (session?.user?.email) {
            user = await prisma.user.findUnique({
                where: { email: session.user.email },
            });
        }

        if (!user) {
            return unauthorized("Authentication required");
        }

        const notebook = await prisma.subject.findUnique({
            where: { id },
        });

        if (!notebook) {
            return notFound("Notebook not found");
        }

        if (notebook.userId !== user.id) {
            return forbidden("Not authorized to update this notebook");
        }

        const body = await req.json();
        const { name, llmModel } = body;

        if (!name || !name.trim()) {
            return badRequest("Notebook name is required");
        }

        const updateData: { name: string; llmModel?: string | null } = {
            name: name.trim(),
        };

        // 错题本模型选择：null/'' → 清空（回退系统默认）；必须为当前候选列表中的模型名
        if (llmModel !== undefined) {
            if (llmModel === null || llmModel === '') {
                updateData.llmModel = null;
            } else if (typeof llmModel === 'string') {
                const config = getAppConfig();
                const { models } = resolveCandidateModels(config.aiProvider, config);
                if (!models.includes(llmModel)) {
                    return badRequest("Unknown model");
                }
                updateData.llmModel = llmModel;
            } else {
                return badRequest("Invalid llmModel");
            }
        }

        const updated = await prisma.subject.update({
            where: { id },
            data: updateData,
            include: {
                _count: {
                    select: {
                        errorItems: true,
                    },
                },
            },
        });

        return NextResponse.json(updated);
    } catch (error) {
        logger.error({ error }, 'Error updating notebook');
        return internalError("Failed to update notebook");
    }
}

/**
 * DELETE /api/notebooks/[id]
 * 删除错题本
 */
export async function DELETE(
    req: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;
    const session = await getServerSession(authOptions);

    try {
        let user;
        if (session?.user?.email) {
            user = await prisma.user.findUnique({
                where: { email: session.user.email },
            });
        }

        if (!user) {
            return unauthorized("Authentication required");
        }

        const notebook = await prisma.subject.findUnique({
            where: { id },
            include: {
                _count: {
                    select: {
                        errorItems: true,
                    },
                },
            },
        });

        if (!notebook) {
            return notFound("Notebook not found");
        }

        if (notebook.userId !== user.id) {
            return forbidden("Not authorized to delete this notebook");
        }

        // 检查是否有错题
        if (notebook._count.errorItems > 0) {
            return badRequest("Cannot delete notebook with error items. Please move or delete all items first.");
        }

        await prisma.subject.delete({
            where: { id },
        });

        return NextResponse.json({ message: "Notebook deleted successfully" });
    } catch (error) {
        logger.error({ error }, 'Error deleting notebook');
        return internalError("Failed to delete notebook");
    }
}

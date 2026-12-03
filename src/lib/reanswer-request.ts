export type ReanswerRequestBody = {
    questionText: string;
    language: 'zh' | 'en';
    subject: string;
    /** 旧字段：单图（服务端仍兼容） */
    imageBase64?: string;
    /** 新字段：多图按顺序（一道题多张照片） */
    imagesBase64?: string[];
    gradeSemester?: string;
};

export function buildReanswerRequestBody({
    questionText,
    language,
    subject,
    imagePreview,
    imagePreviews,
    gradeSemester,
}: {
    questionText: string;
    language: 'zh' | 'en';
    subject: string;
    imagePreview?: string | null;
    imagePreviews?: string[];
    gradeSemester?: string;
}): ReanswerRequestBody {
    const requestBody: ReanswerRequestBody = {
        questionText,
        language,
        subject,
    };

    // 多图优先：imagePreviews 非空（≥1 张）时统一走 imagesBase64
    if (imagePreviews && imagePreviews.length > 0) {
        requestBody.imagesBase64 = imagePreviews;
    } else if (imagePreview) {
        requestBody.imageBase64 = imagePreview;
    }

    if (gradeSemester) {
        requestBody.gradeSemester = gradeSemester;
    }

    return requestBody;
}

import { inspectTransparentPng } from "@/lib/canvas/canvas-transparent-png.mjs";
import { getMediaBlob } from "@/services/file-storage";
import { getImageBlob } from "@/services/image-storage";
import type { CanvasNodeData } from "@/types/canvas";

export type PairedBackgroundPreservationInput = {
    targetHasTransparentBackground: boolean;
    modelSupportsTransparent: boolean;
    explicitTransparentSetting?: string;
    basePrompt: string;
};

export type PairedBackgroundPreservationPlan = {
    transparentBackground: "true" | "false";
    flattenTargetToWhite: boolean;
    prompt: string;
};

/**
 * 依据目标底图是否包含透明背景，决定「万物迁移 / 模特换装 / 区域编辑」的背景保留策略：
 * - 原图是透明 PNG 且模型支持透明背景：自动开启 transparentBackground 并在提示词要求保持透明通道；
 * - 原图是透明 PNG 但模型不支持透明背景：把发给模型的目标图垫纯白底，避免透明像素底层 (0,0,0) 塌缩成纯黑背景；
 * - 原图是普通不透明图：维持原有配置与原图实景背景。
 */
export function resolvePairedBackgroundPreservation(input: PairedBackgroundPreservationInput): PairedBackgroundPreservationPlan {
    const explicit = input.explicitTransparentSetting === "true" ? "true" : "false";
    if (!input.targetHasTransparentBackground) {
        return {
            transparentBackground: explicit,
            flattenTargetToWhite: false,
            prompt: input.basePrompt,
        };
    }
    if (input.modelSupportsTransparent) {
        return {
            transparentBackground: "true",
            flattenTargetToWhite: false,
            prompt: `${input.basePrompt}\n重要：图1（目标底图）本身是透明背景抠图，生成成品必须严格保持纯透明背景（保留 Alpha 透明通道），严禁填充黑色或任何纯色/场景背景。`,
        };
    }
    return {
        transparentBackground: "false",
        flattenTargetToWhite: true,
        prompt: `${input.basePrompt}\n重要：图1（目标底图）为干净纯白背景主体图，生成成品请严格保留干净纯白背景，严禁变成黑色背景。`,
    };
}

export function syncTransparentImageParameters(imageParametersJson: string | undefined, transparentBackground: "true" | "false"): string {
    if (!imageParametersJson || !imageParametersJson.trim()) return "{}";
    try {
        const parsed = JSON.parse(imageParametersJson) as Record<string, unknown>;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return imageParametersJson;
        if (!("transparentBackground" in parsed)) return imageParametersJson;
        return JSON.stringify({ ...parsed, transparentBackground: transparentBackground === "true" });
    } catch {
        return imageParametersJson;
    }
}

export function metadataIndicatesTransparentPng(node: CanvasNodeData): boolean {
    const meta = node.metadata;
    if (!meta) return false;
    return Boolean(meta.verifiedPng || meta.transparentBackground === "true" || meta.imageLayer?.kind === "transparent");
}

async function readNodeImageBlob(node: CanvasNodeData): Promise<Blob | null> {
    const { storageKey, content = "" } = node.metadata ?? {};
    if (storageKey) {
        try {
            const read = storageKey.startsWith("image:") || storageKey.startsWith("generation-image:") ? getImageBlob : getMediaBlob;
            const blob = await read(storageKey);
            if (blob) return blob;
        } catch {
            // 读取存储失败时再尝试直接从预览地址获取。
        }
    }
    if (!content.trim()) return null;
    try {
        const response = await fetch(content, { credentials: "same-origin" });
        if (!response.ok) return null;
        return await response.blob();
    } catch {
        return null;
    }
}

export async function detectTransparentBackgroundBlob(blob: Blob): Promise<boolean> {
    try {
        await inspectTransparentPng(blob);
        return true;
    } catch {
        return false;
    }
}

export async function detectTransparentBackgroundNode(node: CanvasNodeData): Promise<{ transparent: boolean; blob?: Blob }> {
    const mime = (node.metadata?.mimeType || "").toLowerCase();
    if (mime === "image/jpeg" || mime === "image/jpg") {
        return { transparent: false };
    }
    const blob = await readNodeImageBlob(node);
    if (!blob) {
        return { transparent: metadataIndicatesTransparentPng(node) };
    }
    const transparent = await detectTransparentBackgroundBlob(blob);
    return { transparent, blob };
}

export async function flattenTransparentBlobToWhiteDataUrl(blob: Blob): Promise<string | null> {
    if (typeof createImageBitmap !== "function" || typeof document === "undefined") return null;
    const bitmap = await createImageBitmap(blob);
    try {
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bitmap, 0, 0);
        return canvas.toDataURL("image/png");
    } finally {
        bitmap.close();
    }
}

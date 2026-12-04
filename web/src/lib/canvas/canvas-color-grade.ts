import { resourceFileUrl, resourceStorageKey, uploadResourceFile } from "@/services/api/resources";
import { resolveProcessableImageSource } from "@/services/canvas-original-image";
import { loadRasterImage } from "@/lib/image-raster";
import { assertCurrentUserSession, captureUserSession } from "@/lib/user-scope";
import type { ReferenceImage } from "@/types/image";

/** 调色参数，单位与 CSS filter 一致（百分比 / 度） */
export type CanvasColorGrade = {
    brightness: number;
    contrast: number;
    saturate: number;
    hueRotate: number;
};

export const DEFAULT_COLOR_GRADE: CanvasColorGrade = { brightness: 100, contrast: 100, saturate: 100, hueRotate: 0 };

export function isNeutralColorGrade(grade: CanvasColorGrade) {
    return grade.brightness === 100 && grade.contrast === 100 && grade.saturate === 100 && grade.hueRotate === 0;
}

/**
 * 预览（img 的 CSS filter）与导出（canvas 的 ctx.filter）共用同一个字符串。
 * 两处各写一份的话，用户看到的和生成用的就会悄悄不一致。
 */
export function colorGradeCssFilter(grade: CanvasColorGrade) {
    return `brightness(${grade.brightness}%) contrast(${grade.contrast}%) saturate(${grade.saturate}%) hue-rotate(${grade.hueRotate}deg)`;
}

// 同一张图 + 同一组参数在一次会话内只上传一次；缓存 Promise 以合并并发批量请求。
// 不做跨会话缓存：那需要往节点 metadata 回写，而构建参考图的路径拿不到写入通道。
type PublishedColorGrade = { url: string; storageKey: string; type: string };
const publishedCache = new Map<string, Promise<PublishedColorGrade>>();
let cacheSession: AbortSignal | undefined;
const MAX_COLOR_GRADE_PIXELS = 33_554_432;

function cacheKey(url: string, grade: CanvasColorGrade) {
    return `${url}|${grade.brightness}|${grade.contrast}|${grade.saturate}|${grade.hueRotate}`;
}

async function renderGradedBlob(image: HTMLImageElement, grade: CanvasColorGrade) {
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    if (!width || !height || width * height > MAX_COLOR_GRADE_PIXELS) {
        throw new Error("原图分辨率超过调色导出上限");
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    try {
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("无法创建画布上下文");
        // ctx.filter 在少数浏览器上不存在——那会静默导出一张未调色的图，
        // 与用户看到的预览不一致。宁可明确失败。
        if (!("filter" in ctx)) throw new Error("当前浏览器不支持导出调色结果，请换用 Chrome / Edge");
        ctx.filter = colorGradeCssFilter(grade);
        ctx.drawImage(image, 0, 0);

        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
        if (!blob) throw new Error("调色结果导出失败");
        return { blob, width, height };
    } finally {
        canvas.width = 0;
        canvas.height = 0;
        image.removeAttribute("src");
    }
}

/**
 * 把调色节点的参考图落地成真实资源——照 resolveCanvasDrawingReference 的做法：
 * 本地渲染 → 上传 → 换成 storageKey/url，让下游按普通图片消费。
 *
 * 只在生成真正要用它时才调用（见 canvas-node-generation），所以拖滑杆调参数不会产生上传。
 */
export async function resolveCanvasColorGradeReference(image: ReferenceImage, requestSignal?: AbortSignal): Promise<ReferenceImage> {
    const source = image.source;
    if (!source || source.kind !== "colorgrade") return image;

    const session = captureUserSession();
    if (cacheSession !== session.signal) {
        publishedCache.clear();
        cacheSession = session.signal;
    }
    requestSignal?.throwIfAborted();
    const key = cacheKey(source.storageKey || source.url, source.grade);
    let pending = publishedCache.get(key);
    if (!pending) {
        const signal = requestSignal ? AbortSignal.any([session.signal, requestSignal]) : session.signal;
        pending = (async (): Promise<PublishedColorGrade> => {
            const raster = await resolveProcessableImageSource({ metadata: { content: source.url, storageKey: source.storageKey } });
            let render;
            try {
                signal.throwIfAborted();
                const loaded = await loadRasterImage(raster.url, signal);
                render = await renderGradedBlob(loaded, source.grade);
            } finally {
                raster.release();
            }
            signal.throwIfAborted();
            assertCurrentUserSession(session);
            const resource = await uploadResourceFile(
                render.blob,
                "image",
                {
                    width: render.width,
                    height: render.height,
                    fileName: `colorgrade-${image.id}.png`,
                },
                undefined,
                { signal, expectedScope: session.scope },
            );
            assertCurrentUserSession(session);
            const storageKey = resourceStorageKey(resource.id);
            const url = resource.publicUrl || resourceFileUrl(resource.id);
            const type = resource.mimeType || "image/png";
            return { url, storageKey, type };
        })();
        publishedCache.set(key, pending);
        pending.catch(() => {
            if (publishedCache.get(key) === pending) publishedCache.delete(key);
        });
    }

    try {
        const published = await pending;
        requestSignal?.throwIfAborted();
        return { ...image, dataUrl: "", url: published.url, storageKey: published.storageKey, type: published.type };
    } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") throw error;
        throw new Error(error instanceof Error ? `调色参考图生成失败：${error.message}` : "调色参考图生成失败");
    }
}

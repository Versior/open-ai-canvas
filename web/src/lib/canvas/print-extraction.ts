import { loadRasterImage } from "@/lib/image-raster";
import { assertPixelSize, resolveCropPixels, type ImageCropRect } from "./image-operation-plan";

export type PrintExtractionSettings = { source: string; crop: ImageCropRect; tolerance: number; edgesOnly?: boolean };
export const FULL_PRINT_CROP: ImageCropRect = { x: 0, y: 0, width: 1, height: 1 };

export function printExtractionSignature({ source, crop: { x, y, width, height }, tolerance, edgesOnly }: PrintExtractionSettings) {
    return JSON.stringify([source, x, y, width, height, tolerance, edgesOnly !== false]);
}

/** 只保存素材版本标识，不把原图 data URL 或临时访问地址抄进节点草稿。 */
export function printSourceKey(id: string, storageKey: string | undefined, content: string | undefined) {
    if (storageKey) return `${id}:${storageKey}`;
    if (!content) return "";
    let hash = 2166136261;
    for (let i = 0; i < content.length; i++) hash = Math.imul(hash ^ content.charCodeAt(i), 16777619);
    return `${id}:${content.length}:${hash >>> 0}`;
}

/** 只处理可由边缘样本确认的平底色。无法确认就要求重选，不尝试补画图案。 */
export function removePrintBackground(data: Uint8ClampedArray, width: number, height: number, tolerance: number, edgesOnly = true) {
    assertPixelSize({ width, height });
    if (data.length !== width * height * 4 || !Number.isInteger(tolerance) || tolerance < 0 || tolerance > 64) throw new Error("图片像素或底色容差无效");
    const corners = [0, width - 1, (height - 1) * width, width * height - 1].map((pixel) => pixel * 4);
    const similar = (a: number, b: number) => Math.max(Math.abs(data[a] - data[b]), Math.abs(data[a + 1] - data[b + 1]), Math.abs(data[a + 2] - data[b + 2])) <= tolerance;
    const transparentBase = corners.filter((p) => data[p + 3] === 0).length >= 3;
    const base = corners.find((p) => data[p + 3] === 255 && corners.filter((q) => data[q + 3] === 255 && similar(p, q)).length >= 3);
    const matches = (p: number) => data[p + 3] === 0 || (data[p + 3] === 255 && !transparentBase && base !== undefined && similar(base, p));
    let border = 0,
        matching = 0;
    function eachEdge(visit: (pixel: number) => void) {
        for (let x = 0; x < width; x++) {
            visit(x);
            if (height > 1) visit((height - 1) * width + x);
        }
        for (let y = 1; y < height - 1; y++) {
            visit(y * width);
            if (width > 1) visit((y + 1) * width - 1);
        }
    }
    eachEdge((pixel) => {
        border++;
        if (matches(pixel * 4)) matching++;
    });
    if ((!transparentBase && base === undefined) || matching < border * 0.75) throw new Error("选区边缘底色不一致。请重新框选平整图案，四周留出一圈布底。");
    const count = width * height;
    if (!transparentBase && edgesOnly) {
        // 只从选区外沿向四邻扩张，封闭的同色字不被当成布底；透明像素也可连通。
        const seen = new Uint8Array(count);
        const queue = new Uint32Array(count);
        let end = 0;
        const visit = (i: number) => {
            if (seen[i] || !matches(i * 4)) return;
            seen[i] = 1;
            queue[end++] = i;
            data[i * 4 + 3] = 0;
        };
        eachEdge(visit);
        for (let n = 0; n < end; n++) {
            const i = queue[n];
            if (i % width > 0) visit(i - 1);
            if (i % width < width - 1) visit(i + 1);
            if (i >= width) visit(i - width);
            if (i + width < count) visit(i + width);
        }
    } else if (!transparentBase) {
        for (let p = 0; p < data.length; p += 4) if (matches(p)) data[p + 3] = 0;
    }
    let visible = 0;
    for (let p = 3; p < data.length; p += 4) if (data[p]) visible++;
    if (!visible) throw new Error("选区没有可保留的印花，请降低容差或重新框选。");
    if (visible === width * height) throw new Error("无法分离透明背景，请重新框选。");
}

export async function extractPrintPNG(originalURL: string, settings: PrintExtractionSettings, signal: AbortSignal) {
    const image = await loadRasterImage(originalURL, signal);
    const { x, y, width, height } = resolveCropPixels({ width: image.naturalWidth, height: image.naturalHeight }, settings.crop);
    if (width * height > 8_388_608) throw new Error("单次选区最多 838 万像素，请缩小选区；不会缩小原图冒充原尺寸。");
    const canvas = document.createElement("canvas");
    Object.assign(canvas, { width, height });
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("浏览器无法创建印花处理画布");
    try {
        ctx.drawImage(image, x, y, width, height, 0, 0, width, height);
        const pixels = ctx.getImageData(0, 0, width, height);
        removePrintBackground(pixels.data, width, height, settings.tolerance, settings.edgesOnly !== false);
        ctx.putImageData(pixels, 0, 0);
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
        if (!blob?.size || blob.type !== "image/png") throw new Error("无法编码透明 PNG");
        return { blob, width, height };
    } finally {
        canvas.width = canvas.height = 0;
        image.removeAttribute("src");
    }
}

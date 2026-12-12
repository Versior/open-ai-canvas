import { blendStudioDetailSeamPixels, harmonizeStudioScrollSurfaces, type StudioPixelSurface, type StudioSeamBlendReport } from "@/lib/ecommerce-studio/detail-seam-blender";
import { STUDIO_DETAIL_EDGE_DEPTH, STUDIO_DETAIL_OVERLAP, studioBackgroundJoin, studioDetailJoinGuide, verifiedStudioOverlap, type StudioEdgeStatus } from "@/lib/ecommerce-studio/detail-seams";
import type { StudioComposedShot } from "./studio-delivery";

export type StudioDetailJoin = { afterScreen: number; status: StudioEdgeStatus; removedRows: number; blend?: StudioSeamBlendReport };

async function readBitmap(url: string, signal?: AbortSignal) {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error("详情页成品读取失败");
    return createImageBitmap(await response.blob());
}

function readBands(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D, before: ImageBitmap, after: ImageBitmap, width: number, height: number, bottomRows: number, topRows: number) {
    canvas.width = width;
    canvas.height = height;
    context.drawImage(before, 0, before.height - bottomRows, before.width, bottomRows, 0, 0, width, height);
    const bottom = context.getImageData(0, 0, width, height).data;
    context.clearRect(0, 0, width, height);
    context.drawImage(after, 0, 0, after.width, topRows, 0, 0, width, height);
    return { bottom, top: context.getImageData(0, 0, width, height).data };
}

async function inspectJoinBitmaps(before: ImageBitmap, after: ImageBitmap, guide: ReturnType<typeof studioDetailJoinGuide>, signal?: AbortSignal): Promise<Omit<StudioDetailJoin, "afterScreen"> & { blob?: Blob }> {
    const canvas = document.createElement("canvas");
    try {
        signal?.throwIfAborted();
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) throw new Error("浏览器无法读取详情页的衔接像素");
        let removedRows = 0;
        if (guide?.kind === "positioned" && before.width === after.width) {
            const rows = Math.round((guide.height * after.width) / guide.width);
            if (rows >= 8 && after.width >= 16 && rows <= Math.ceil(Math.min(before.height, after.height) * STUDIO_DETAIL_OVERLAP) + 1) {
                const { bottom, top } = readBands(canvas, context, before, after, after.width, rows, rows, rows);
                if (verifiedStudioOverlap(bottom, top, after.width, rows)) removedRows = rows;
            }
        }
        if (!removedRows) {
            const edgeRows = Math.min(48, Math.floor(after.height * STUDIO_DETAIL_EDGE_DEPTH), Math.floor((before.height * STUDIO_DETAIL_EDGE_DEPTH * after.width) / before.width));
            const originalRows = Math.round((edgeRows * before.width) / after.width);
            if (edgeRows < 8 || originalRows < 8 || after.width < 16) return { status: "unmatched", removedRows: 0 };
            const { bottom, top } = readBands(canvas, context, before, after, after.width, edgeRows, originalRows, edgeRows);
            return { ...studioBackgroundJoin(bottom, top, after.width, edgeRows), removedRows: 0 };
        }
        canvas.width = after.width;
        canvas.height = after.height - removedRows;
        context.drawImage(after, 0, removedRows, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((result) => (result ? resolve(result) : reject(new Error("详情页衔接像素导出失败"))), "image/png"));
        signal?.throwIfAborted();
        return { status: "matched", removedRows, blob };
    } finally {
        canvas.width = canvas.height = 0;
    }
}

function surfaceFromBitmap(bitmap: ImageBitmap, targetWidth: number, cropTop = 0): StudioPixelSurface | undefined {
    const sourceHeight = Math.max(1, bitmap.height - cropTop);
    const targetHeight = Math.max(1, Math.round((sourceHeight * targetWidth) / bitmap.width));
    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    try {
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context || typeof context.getImageData !== "function") return undefined;
        context.drawImage(bitmap, 0, cropTop, bitmap.width, sourceHeight, 0, 0, targetWidth, targetHeight);
        const imageData = context.getImageData(0, 0, targetWidth, targetHeight);
        if (!imageData?.data || imageData.data.length !== targetWidth * targetHeight * 4) return undefined;
        return { pixels: new Uint8ClampedArray(imageData.data), width: targetWidth, height: targetHeight };
    } catch {
        return undefined;
    } finally {
        canvas.width = canvas.height = 0;
    }
}

async function surfaceToBlob(surface: StudioPixelSurface, signal?: AbortSignal): Promise<Blob | undefined> {
    const canvas = document.createElement("canvas");
    canvas.width = surface.width;
    canvas.height = surface.height;
    try {
        const context = canvas.getContext("2d");
        if (!context || typeof context.putImageData !== "function") return undefined;
        const imageData = typeof ImageData === "function" ? new ImageData(new Uint8ClampedArray(surface.pixels), surface.width, surface.height) : context.createImageData(surface.width, surface.height);
        if (!(typeof ImageData === "function")) imageData.data.set(surface.pixels);
        context.putImageData(imageData, 0, 0);
        const blob = await new Promise<Blob | undefined>((resolve) => canvas.toBlob((result) => resolve(result || undefined), "image/png"));
        signal?.throwIfAborted();
        return blob;
    } catch {
        return undefined;
    } finally {
        canvas.width = canvas.height = 0;
    }
}

const MAX_SINGLE_SCROLL_PIXELS = 16_000_000;
const MAX_SINGLE_SCROLL_EDGE = 32_767;

async function surfacesToSingleLongBlob(surfaces: readonly StudioPixelSurface[], signal?: AbortSignal): Promise<{ blob: Blob; totalHeight: number; seamRatios: number[]; screenRatios: number[] } | undefined> {
    if (!surfaces.length) return undefined;
    const width = surfaces[0].width;
    const totalHeight = surfaces.reduce((sum, item) => sum + item.height, 0);
    if (width <= 0 || totalHeight <= 0 || totalHeight > MAX_SINGLE_SCROLL_EDGE || width * totalHeight > MAX_SINGLE_SCROLL_PIXELS) return undefined;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = totalHeight;
    try {
        const context = canvas.getContext("2d");
        if (!context || typeof context.putImageData !== "function") return undefined;
        const seamRatios: number[] = [];
        const screenRatios: number[] = [];
        let offsetY = 0;
        for (let index = 0; index < surfaces.length; index++) {
            const surface = surfaces[index];
            screenRatios.push(offsetY / totalHeight);
            if (index > 0) seamRatios.push(offsetY / totalHeight);
            const imageData = typeof ImageData === "function" ? new ImageData(new Uint8ClampedArray(surface.pixels), surface.width, surface.height) : context.createImageData(surface.width, surface.height);
            if (!(typeof ImageData === "function")) imageData.data.set(surface.pixels);
            context.putImageData(imageData, 0, offsetY);
            offsetY += surface.height;
        }
        const blob = await new Promise<Blob | undefined>((resolve) => canvas.toBlob((result) => resolve(result || undefined), "image/png"));
        signal?.throwIfAborted();
        if (!blob) return undefined;
        return { blob, totalHeight, seamRatios, screenRatios };
    } catch {
        return undefined;
    } finally {
        canvas.width = canvas.height = 0;
    }
}

export async function prepareStudioDetailAssembly(shots: readonly StudioComposedShot[], signal?: AbortSignal, inspectAll = false, options?: { blend?: boolean }) {
    const rawImageUrls = shots.map((shot) => shot.url);
    const removedByIndex = shots.map(() => 0);
    const joins: StudioDetailJoin[] = [];
    const created: string[] = [];
    const release = () => created.forEach((url) => URL.revokeObjectURL(url));
    const shouldBlend = options?.blend !== false && shots.length > 1;
    // 按需缓存单次解码的 ImageBitmap，避免多屏预览与导出阶段重复 fetch + 解码位图。
    const bitmaps = new Map<number, ImageBitmap>();
    const loadBitmapAt = async (index: number) => {
        const cached = bitmaps.get(index);
        if (cached) return cached;
        signal?.throwIfAborted();
        const bitmap = await readBitmap(shots[index].url, signal);
        bitmaps.set(index, bitmap);
        return bitmap;
    };
    const closeBitmaps = () => {
        bitmaps.forEach((bitmap) => bitmap.close());
        bitmaps.clear();
    };
    try {
        for (let index = 1; index < shots.length; index++) {
            signal?.throwIfAborted();
            const previous = shots[index - 1];
            const current = shots[index];
            if (previous.composed || current.composed) continue;
            const guide = studioDetailJoinGuide(current.shot, current.output.resourceId, previous.output.resourceId, index);
            if (!guide && !inspectAll) continue;
            const before = await loadBitmapAt(index - 1);
            const after = await loadBitmapAt(index);
            const { blob, ...join } = await inspectJoinBitmaps(before, after, guide, signal);
            joins.push({ afterScreen: index, ...join });
            removedByIndex[index] = join.removedRows;
            if (!blob) continue;
            const url = URL.createObjectURL(blob);
            created.push(url);
            rawImageUrls[index] = url;
        }

        if (!shouldBlend) {
            return { imageUrls: rawImageUrls, rawImageUrls, joins, blended: false, singleLongImageUrl: undefined as string | undefined, seamRatios: [] as number[], screenRatios: [] as number[], release };
        }

        const loaded: ImageBitmap[] = [];
        for (let index = 0; index < shots.length; index++) {
            loaded.push(await loadBitmapAt(index));
        }
        const targetWidth = Math.max(16, Math.min(1280, Math.min(...loaded.map((bitmap) => bitmap.width))));
        const surfaces: StudioPixelSurface[] = [];
        let surfaceReady = true;
        for (let index = 0; index < loaded.length; index++) {
            const surface = surfaceFromBitmap(loaded[index], targetWidth, removedByIndex[index]);
            if (!surface) {
                surfaceReady = false;
                break;
            }
            surfaces.push(surface);
        }
        // 位图已全部转为内存像素缓冲，立即释放底层 ImageBitmap 降低内存峰值。
        closeBitmaps();

        if (!surfaceReady || surfaces.length !== shots.length) {
            return { imageUrls: rawImageUrls, rawImageUrls, joins, blended: false, singleLongImageUrl: undefined as string | undefined, seamRatios: [] as number[], screenRatios: [] as number[], release };
        }

        // 先执行全卷低饱和背景微白平衡统一，再逐缝执行 4 层拉普拉斯多频段金字塔融合，彻底消除整卷冷暖跳色与拼接缝。
        const harmonized = harmonizeStudioScrollSurfaces(surfaces);
        for (let index = 0; index < surfaces.length; index++) surfaces[index] = harmonized[index];

        const reports = new Map<number, StudioSeamBlendReport>();
        for (let index = 0; index < surfaces.length - 1; index++) {
            signal?.throwIfAborted();
            if (shots[index].composed || shots[index + 1].composed) continue;
            const result = blendStudioDetailSeamPixels(surfaces[index], surfaces[index + 1]);
            surfaces[index] = result.upper;
            surfaces[index + 1] = result.lower;
            reports.set(index + 1, result.report);
        }

        const blendedUrls: string[] = [];
        for (let index = 0; index < surfaces.length; index++) {
            signal?.throwIfAborted();
            const blob = await surfaceToBlob(surfaces[index], signal);
            if (!blob) {
                return { imageUrls: rawImageUrls, rawImageUrls, joins, blended: false, singleLongImageUrl: undefined as string | undefined, seamRatios: [] as number[], screenRatios: [] as number[], release };
            }
            const url = URL.createObjectURL(blob);
            created.push(url);
            blendedUrls.push(url);
        }

        // 在安全像素上限内额外输出物理单一连续长图，彻底消除预览 DOM 多 <img> 缩放抗锯齿产生的 0.5px 发丝横缝。
        const single = await surfacesToSingleLongBlob(surfaces, signal);
        let singleLongImageUrl: string | undefined;
        if (single) {
            singleLongImageUrl = URL.createObjectURL(single.blob);
            created.push(singleLongImageUrl);
        }

        const enrichedJoins = joins.map((join) => ({ ...join, ...(reports.get(join.afterScreen) ? { blend: reports.get(join.afterScreen) } : {}) }));
        return {
            imageUrls: blendedUrls,
            rawImageUrls,
            joins: enrichedJoins,
            blended: true,
            singleLongImageUrl,
            seamRatios: single?.seamRatios || [],
            screenRatios: single?.screenRatios || [],
            release,
        };
    } catch (error) {
        release();
        throw error;
    } finally {
        closeBitmaps();
    }
}

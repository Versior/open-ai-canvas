import { assertPixelSize, type PixelSize } from "./image-operation-plan";
import type { ImageEditRegion } from "./image-region-edit";

type Raster = { data: Uint8ClampedArray; size: PixelSize };

function assertRaster(raster: Raster, label: string) {
    assertPixelSize(raster.size);
    if (raster.data.length !== raster.size.width * raster.size.height * 4) throw new Error(`${label}像素与尺寸不匹配`);
}

export class TransferSourceNeedsCutout extends Error {}

/** 只接受已经抠好的透明素材，不猜测白底，也不替用户自动抠图。 */
export function assertTransparentTransferSource(data: Uint8ClampedArray, size: PixelSize) {
    assertRaster({ data, size }, "透明素材");
    let hasVisiblePixel = false;
    let hasTransparency = false;
    let hasTransparentEdge = false;
    for (let y = 0; y < size.height; y++) {
        for (let x = 0; x < size.width; x++) {
            const alpha = data[(y * size.width + x) * 4 + 3];
            hasVisiblePixel ||= alpha > 0;
            hasTransparency ||= alpha < 255;
            hasTransparentEdge ||= (x === 0 || y === 0 || x === size.width - 1 || y === size.height - 1) && alpha === 0;
            if (hasVisiblePixel && hasTransparentEdge) return;
        }
    }
    if (!hasVisiblePixel) throw new Error("透明来源图 · 图 2 完全透明，没有可贴入的像素");
    throw new TransferSourceNeedsCutout(hasTransparency ? "透明来源图 · 图 2 没有透明外缘，请先去除背景或换一张透明 PNG。" : "透明来源图 · 图 2 完全不透明，请先去除背景或换一张透明 PNG。");
}

function contains(region: ImageEditRegion, x: number, y: number) {
    return x >= region.x && x < region.x + region.width && y >= region.y && y < region.y + region.height;
}

function validateRegion(region: ImageEditRegion, size: PixelSize) {
    if (![region.x, region.y, region.width, region.height].every(Number.isSafeInteger) || region.x < 0 || region.y < 0 || region.width < 1 || region.height < 1 || region.x + region.width > size.width || region.y + region.height > size.height)
        throw new Error("迁入位置必须是目标底图内的整数区域");
}

export function transparentTransferIssue(size: PixelSize | null, regions: readonly ImageEditRegion[]) {
    if (!size) return "正在读取目标底图…";
    const editable = regions.filter((region) => !region.protect);
    if (!editable.length) return "请框选一个透明素材的迁入位置";
    if (editable.length !== 1) return "透明素材贴入只能有一个迁入位置";
    try {
        regions.forEach((region) => validateRegion(region, size));
    } catch (error) {
        return error instanceof Error ? error.message : "迁入位置无效";
    }
    return "";
}

/**
 * 将透明来源按比例居中放入唯一的迁入框。
 * 只在来源有 alpha 的像素、修改框和保护区允许的交集内写入；其余 RGBA 原样返回。
 */
export function compositeTransparentTransfer(target: Uint8ClampedArray, targetSize: PixelSize, source: Uint8ClampedArray, sourceSize: PixelSize, regions: readonly ImageEditRegion[]) {
    const targetRaster = { data: target, size: targetSize };
    const sourceRaster = { data: source, size: sourceSize };
    assertRaster(targetRaster, "目标底图");
    assertTransparentTransferSource(source, sourceSize);
    const editable = regions.filter((region) => !region.protect);
    const protectedRegions = regions.filter((region) => region.protect);
    if (editable.length !== 1) throw new Error("透明素材贴入只能有一个迁入位置");
    regions.forEach((region) => validateRegion(region, targetSize));

    const destination = editable[0];
    const scale = Math.min(destination.width / sourceSize.width, destination.height / sourceSize.height);
    const renderedWidth = Math.max(1, Math.round(sourceSize.width * scale));
    const renderedHeight = Math.max(1, Math.round(sourceSize.height * scale));
    const left = destination.x + Math.floor((destination.width - renderedWidth) / 2);
    const top = destination.y + Math.floor((destination.height - renderedHeight) / 2);
    const result = target.slice();
    let applied = 0;

    for (let y = top; y < top + renderedHeight; y++) {
        for (let x = left; x < left + renderedWidth; x++) {
            if (x < 0 || y < 0 || x >= targetSize.width || y >= targetSize.height || protectedRegions.some((region) => contains(region, x, y))) continue;
            const sourceX = Math.min(sourceSize.width - 1, Math.floor(((x - left) * sourceSize.width) / renderedWidth));
            const sourceY = Math.min(sourceSize.height - 1, Math.floor(((y - top) * sourceSize.height) / renderedHeight));
            const sourceOffset = (sourceY * sourceSize.width + sourceX) * 4;
            const targetOffset = (y * targetSize.width + x) * 4;
            const sourceAlpha = source[sourceOffset + 3];
            if (!sourceAlpha) continue;

            const sa = sourceAlpha / 255;
            const da = target[targetOffset + 3] / 255;
            const outputAlpha = sa + da * (1 - sa);
            if (!outputAlpha) continue;
            for (let channel = 0; channel < 3; channel++) result[targetOffset + channel] = Math.round((source[sourceOffset + channel] * sa + target[targetOffset + channel] * da * (1 - sa)) / outputAlpha);
            result[targetOffset + 3] = Math.round(outputAlpha * 255);
            applied++;
        }
    }
    if (!applied) throw new Error("没有可贴入的像素，请缩小保护区或换一张透明素材。");
    return result;
}

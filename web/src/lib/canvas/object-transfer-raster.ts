import { convertIndexedToRgb, decode, encode, hasPngSignature } from "fast-png";
import { assertPixelSize, type PixelSize } from "./image-operation-plan";
import type { ImageEditRegion } from "./image-region-edit";
import { assertTransparentTransferSource, compositeTransparentTransfer } from "./object-transfer";

export const MAX_ORIGINAL_BYTES = 40 * 1024 * 1024;
const MAX_ORIGINAL_PIXELS = 8 * 1024 * 1024;
const PNG_COLOR_CHUNKS = ["iCCP", "gAMA", "cHRM", "cICP", "mDCV", "cLLI"];
const SRGB_CHROMATICITIES = [31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000];

function checkSize(size: PixelSize, expected: PixelSize | undefined, maxPixels: number) {
    assertPixelSize(size);
    if (size.width * size.height > maxPixels) throw new Error(`每张原图最多支持 ${maxPixels} 像素，请先裁切`);
    if (expected && (size.width !== expected.width || size.height !== expected.height)) throw new Error("目标原图尺寸与选区不一致，请重新框选");
}

function inspectStaticPNG(bytes: Uint8Array, expected: PixelSize | undefined, maxPixels: number) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < 33 || !hasPngSignature(bytes) || view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452) throw new Error("PNG 文件头不完整");
    const size = { width: view.getUint32(16), height: view.getUint32(20) };
    checkSize(size, expected, maxPixels);
    if (bytes[24] > 8 || (bytes[24] !== 8 && bytes[25] !== 3)) throw new Error("请转换为 8 位静态 PNG");
    let ended = false;
    const metadata = new Map<string, DataView>();
    for (let at = 8; at + 12 <= bytes.length;) {
        const len = view.getUint32(at),
            tag = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
        const start = at + 8;
        at += len + 12;
        if (at > bytes.length) break;
        if (tag === "acTL" || tag === "fcTL" || tag === "fdAT") throw new Error("检测到动画 PNG，请使用静态 PNG");
        if (tag === "sRGB" || tag === "eXIf" || PNG_COLOR_CHUNKS.includes(tag)) {
            if (metadata.has(tag)) throw new Error("PNG 色彩或方向信息重复");
            metadata.set(tag, new DataView(bytes.buffer, bytes.byteOffset + start, len));
        }
        if (tag === "IEND") {
            ended = len === 0 && at === bytes.length;
            break;
        }
    }
    if (!ended) throw new Error("PNG 数据不完整");
    return metadata;
}

export function decodeStaticPNG(bytes: Uint8Array, expected: PixelSize | undefined, maxPixels: number) {
    const metadata = inspectStaticPNG(bytes, expected, maxPixels);
    if (metadata.has("eXIf") || PNG_COLOR_CHUNKS.some((tag) => metadata.has(tag))) throw new Error("请转换为标准 sRGB 静态 PNG 并移除方向、动画与嵌入色彩配置");
    return decode(bytes, { checkCrc: true });
}

// Read straight (unpremultiplied) samples. A canvas round trip loses RGB under alpha=0 and rounds low-alpha colors.
function pngRaster(png: ReturnType<typeof decode>) {
    const size = { width: png.width, height: png.height };
    const raw = png.palette ? convertIndexedToRgb(png) : png.data;
    const channels = png.palette ? png.palette[0].length : png.channels;
    if (raw instanceof Uint16Array || raw.length !== size.width * size.height * channels) throw new Error("无法无损读取 PNG 像素");
    if (channels === 4) return { size, data: new Uint8ClampedArray(raw.buffer, raw.byteOffset, raw.length) };
    const data = new Uint8ClampedArray(size.width * size.height * 4);
    const key = png.transparency;
    for (let i = 0, p = 0; i < raw.length; i += channels, p += 4) {
        data[p] = raw[i];
        data[p + 1] = channels === 3 ? raw[i + 1] : raw[i];
        data[p + 2] = channels === 3 ? raw[i + 2] : raw[i];
        data[p + 3] = channels === 2 ? raw[i + 1] : key?.length && key.every((v, ch) => raw[i + ch] === v) ? 0 : 255;
    }
    return { size, data };
}

export async function originalRaster(blob: Blob, expected?: PixelSize, maxPixels = MAX_ORIGINAL_PIXELS) {
    if (!blob.size || blob.size > MAX_ORIGINAL_BYTES) throw new Error("每张原件必须非空且不超过 40 MiB");
    const header = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
    if (hasPngSignature(header)) return pngRaster(decodeStaticPNG(new Uint8Array(await blob.arrayBuffer()), expected, maxPixels));
    if (!expected) throw new Error("来源图必须是静态 PNG");
    if (header[0] !== 0xff || header[1] !== 0xd8 || header[2] !== 0xff) throw new Error("目标底图仅支持静态 PNG 或 JPEG");
    checkSize(expected, undefined, maxPixels);
    return visibleRaster(blob, expected, maxPixels);
}

async function visibleRaster(blob: Blob, expected: PixelSize | undefined, maxPixels: number) {
    const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
    try {
        checkSize(bitmap, expected, maxPixels);
        const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d", { colorSpace: "srgb" });
        if (!ctx) throw new Error("无法读取原图的 sRGB 像素");
        ctx.drawImage(bitmap, 0, 0);
        return { size: { width: bitmap.width, height: bitmap.height }, data: ctx.getImageData(0, 0, bitmap.width, bitmap.height).data };
    } finally {
        bitmap.close();
    }
}

async function assertSrgbTarget({ data, size }: ReturnType<typeof pngRaster>, channels: 1 | 3, metadata: ReturnType<typeof inspectStaticPNG>) {
    // An opaque copy keeps low alpha from rounding different RGB values to the same canvas sample.
    const opaque = new Uint8Array(size.width * size.height * channels);
    for (let i = 0, j = 0; i < data.length; i += 4, j += channels) {
        opaque[j] = data[i];
        if (channels === 3) {
            opaque[j + 1] = data[i + 1];
            opaque[j + 2] = data[i + 2];
        }
    }
    const png = new Uint8Array(encode({ ...size, channels, depth: 8, data: opaque }));
    const chunks = [...metadata.values()].map((chunk) => new Uint8Array(chunk.buffer, chunk.byteOffset - 8, chunk.byteLength + 12).slice());
    const tagged = new Blob([png.subarray(0, 33), ...chunks, png.subarray(33)], { type: "image/png" });
    const { data: srgb } = await visibleRaster(tagged, size, MAX_ORIGINAL_PIXELS);
    for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] && (data[i] !== srgb[i] || data[i + 1] !== srgb[i + 1] || data[i + 2] !== srgb[i + 2])) throw new Error("色彩配置与 sRGB 不等价，请另存为 sRGB PNG 后重新框选");
    }
}

async function transferRaster(blob: Blob, role: "目标底图" | "透明来源图", expected?: PixelSize) {
    try {
        if (!blob.size || blob.size > MAX_ORIGINAL_BYTES) throw new Error("原件必须非空且不超过 40 MiB");
        const header = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
        if (!hasPngSignature(header)) return await originalRaster(blob, expected);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const metadata = inspectStaticPNG(bytes, expected, MAX_ORIGINAL_PIXELS);
        const png = decode(bytes, { checkCrc: true });
        const raw = pngRaster(png);
        const srgb = metadata.get("sRGB"),
            gamma = metadata.get("gAMA"),
            chromaticities = metadata.get("cHRM");
        const standardColor =
            (!srgb || (srgb.byteLength === 1 && srgb.getUint8(0) <= 3)) &&
            (!gamma || (gamma.byteLength === 4 && gamma.getUint32(0) === 45455)) &&
            (!chromaticities || (chromaticities.byteLength === 32 && SRGB_CHROMATICITIES.every((value, index) => chromaticities.getUint32(index * 4) === value))) &&
            !["eXIf", "iCCP", "cICP", "mDCV", "cLLI"].some((tag) => metadata.has(tag));
        if (standardColor) return raw;

        if (!expected) return await visibleRaster(blob, undefined, MAX_ORIGINAL_PIXELS);
        if (metadata.has("eXIf")) throw new Error("含方向信息，请按当前显示方向另存为 sRGB PNG 后重新框选");
        await assertSrgbTarget(raw, png.channels <= 2 && !png.palette ? 1 : 3, metadata);
        return raw;
    } catch (error) {
        throw new Error(`${role}：${error instanceof Error ? error.message : "无法读取原图"}`);
    }
}

export async function checkTransferSource(blob: Blob) {
    const source = await transferRaster(blob, "透明来源图");
    assertTransparentTransferSource(source.data, source.size);
}

function assertUnchangedTransferPixels(before: Uint8ClampedArray, after: Uint8Array, width: number, height: number, regions: readonly ImageEditRegion[]) {
    const edit = regions.find((region) => !region.protect)!;
    const assertRect = (x: number, y: number, w: number, h: number) => {
        for (let row = y; row < y + h; row++) {
            const start = (row * width + x) * 4;
            for (let index = start; index < start + w * 4; index++) {
                if (before[index] !== after[index]) throw new Error("框外或保护区像素发生变化，未上传");
            }
        }
    };
    assertRect(0, 0, width, edit.y);
    assertRect(0, edit.y + edit.height, width, height - edit.y - edit.height);
    assertRect(0, edit.y, edit.x, edit.height);
    assertRect(edit.x + edit.width, edit.y, width - edit.x - edit.width, edit.height);
    for (const region of regions) if (region.protect) assertRect(region.x, region.y, region.width, region.height);
}

export async function renderTransferPNG(target: Blob, source: Blob, size: PixelSize, regions: readonly ImageEditRegion[]) {
    const base = await transferRaster(target, "目标底图", size),
        stamp = await transferRaster(source, "透明来源图");
    const data = compositeTransparentTransfer(base.data, size, stamp.data, stamp.size, regions);
    const png = encode({ ...size, channels: 4, depth: 8, data });
    const result = decode(png, { checkCrc: true });
    if (result.width !== size.width || result.height !== size.height || result.channels !== 4 || result.depth !== 8 || !(result.data instanceof Uint8Array) || result.data.length !== data.length || result.data.some((v, i) => v !== data[i]))
        throw new Error("成品 PNG 像素回读不一致，未上传");
    assertUnchangedTransferPixels(base.data, result.data, size.width, size.height, regions);
    return new Blob([png.slice().buffer], { type: "image/png" });
}

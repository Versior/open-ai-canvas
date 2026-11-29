import { convertIndexedToRgb, decode, encode, hasPngSignature } from "fast-png";
import { assertPixelSize, type PixelSize } from "./image-operation-plan";
import type { ImageEditRegion } from "./image-region-edit";
import { compositeTransparentTransfer } from "./object-transfer";

export const MAX_ORIGINAL_BYTES = 40 * 1024 * 1024;
function checkSize(size: PixelSize, expected: PixelSize | undefined, maxPixels: number) {
    assertPixelSize(size);
    if (size.width * size.height > maxPixels) throw new Error(`每张原图最多支持 ${maxPixels} 像素，请先裁切`);
    if (expected && (size.width !== expected.width || size.height !== expected.height)) throw new Error("目标原图尺寸与选区不一致，请重新框选");
}

export function decodeStaticPNG(bytes: Uint8Array, expected: PixelSize | undefined, maxPixels: number) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < 33 || view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452) throw new Error("PNG 文件头不完整");
    const size = { width: view.getUint32(16), height: view.getUint32(20) };
    checkSize(size, expected, maxPixels);
    if (bytes[24] > 8 || (bytes[24] !== 8 && bytes[25] !== 3)) throw new Error("请转换为 8 位静态 PNG");
    let ended = false;
    for (let at = 8; at + 12 <= bytes.length;) {
        const len = view.getUint32(at),
            tag = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
        at += len + 12;
        if (at > bytes.length) break;
        if (["acTL", "fcTL", "fdAT", "eXIf", "iCCP", "gAMA", "cHRM", "cICP", "mDCV", "cLLI"].includes(tag)) throw new Error("请转换为标准 sRGB 静态 PNG 并移除方向、动画与嵌入色彩配置");
        if (tag === "IEND") {
            ended = len === 0 && at === bytes.length;
            break;
        }
    }
    if (!ended) throw new Error("PNG 数据不完整");
    return decode(bytes, { checkCrc: true });
}

// Read straight (unpremultiplied) samples. A canvas round trip loses RGB under alpha=0 and rounds low-alpha colors.
function decodePNG(bytes: Uint8Array, expected: PixelSize | undefined, maxPixels: number) {
    const png = decodeStaticPNG(bytes, expected, maxPixels);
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

export async function originalRaster(blob: Blob, expected?: PixelSize, maxPixels = 8 * 1024 * 1024) {
    if (!blob.size || blob.size > MAX_ORIGINAL_BYTES) throw new Error("每张原件必须非空且不超过 40 MiB");
    const header = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
    if (hasPngSignature(header)) return decodePNG(new Uint8Array(await blob.arrayBuffer()), expected, maxPixels);
    if (!expected) throw new Error("来源图必须是静态 PNG");
    if (header[0] !== 0xff || header[1] !== 0xd8 || header[2] !== 0xff) throw new Error("目标底图仅支持静态 PNG 或 JPEG");
    checkSize(expected, undefined, maxPixels);
    const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
    try {
        checkSize(bitmap, expected, maxPixels);
        const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d", { colorSpace: "srgb" });
        if (!ctx) throw new Error("无法读取 JPEG 原图");
        ctx.drawImage(bitmap, 0, 0);
        return { size: expected, data: ctx.getImageData(0, 0, bitmap.width, bitmap.height).data };
    } finally {
        bitmap.close();
    }
}

export async function renderTransferPNG(target: Blob, source: Blob, size: PixelSize, regions: readonly ImageEditRegion[]) {
    const base = await originalRaster(target, size),
        stamp = await originalRaster(source);
    const data = compositeTransparentTransfer(base.data, size, stamp.data, stamp.size, regions);
    const png = encode({ ...size, channels: 4, depth: 8, data });
    const result = decode(png, { checkCrc: true });
    if (result.width !== size.width || result.height !== size.height || result.channels !== 4 || result.depth !== 8 || result.data.length !== data.length || result.data.some((v, i) => v !== data[i])) throw new Error("成品 PNG 像素回读不一致，未上传");
    return new Blob([png.slice().buffer], { type: "image/png" });
}

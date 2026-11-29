import { encode } from "fast-png";
import { ecommerceSliceFileName, type EcommerceSlicePlatform } from "@/lib/ecommerce/ecommerce-slice";
import { createZip } from "@/lib/zip";
import { detailSliceLayout } from "./detail-slices";
import { decodeStaticPNG, MAX_ORIGINAL_BYTES, originalRaster } from "./object-transfer-raster";
import { LOCAL_RECOLOR_MAX_PIXELS, validEditRegions, type ImageEditRegion } from "./image-region-edit";
import { assertPixelSize, productSquareSide, PRODUCT_SQUARE_TOO_LARGE, type PixelSize } from "./image-operation-plan";

export function whiteEdgeReport({ width, height }: PixelSize, rgba: Uint8ClampedArray) {
    assertPixelSize({ width, height });
    if (rgba.length !== width * height * 4) throw new Error("原件像素不完整，无法检查白底");
    const report = { total: 0, white: 0, nearWhite: 0, nonWhite: 0, nonOpaque: 0 };
    const count = (pixel: number) => {
        const i = pixel * 4;
        report.total++;
        if (rgba[i + 3] !== 255) {
            report.nonOpaque++;
            return;
        }
        const lowest = Math.min(rgba[i], rgba[i + 1], rgba[i + 2]);
        if (lowest === 255) report.white++;
        else if (lowest >= 245) report.nearWhite++;
        else report.nonWhite++;
    };
    for (let x = 0; x < width; x++) {
        count(x);
        if (height > 1) count((height - 1) * width + x);
    }
    for (let y = 1; y < height - 1; y++) {
        count(y * width);
        if (width > 1) count(y * width + width - 1);
    }
    return report;
}

export type WhiteEdgeReport = ReturnType<typeof whiteEdgeReport>;

/** 算覆盖量，不猜油墨：RGB 决定版名，原 alpha 是该版像素的浓度。 */
export async function exportPrintColorPlates(source: Blob) {
    const { size, data } = await originalRaster(source, undefined, 4_000_000);
    const plates = new Map<number, Uint8Array>();
    const pixels = size.width * size.height;
    let hasClear = false;
    for (let p = 0; p < pixels; p++) {
        const i = p * 4,
            alpha = data[i + 3];
        if (!alpha) {
            hasClear = true;
            continue;
        }
        const rgb = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
        let plate = plates.get(rgb);
        if (!plate) {
            if (plates.size === 8) throw new Error("超过 8 种可见实色，请连接平色图稿；不会自动合并相近颜色。");
            plates.set(rgb, (plate = new Uint8Array(pixels)));
        }
        plate[p] = alpha;
    }
    if (!plates.size) throw new Error("原图完全透明，没有可分版的印花。");
    if (!hasClear) throw new Error("请连接有透明底的印花 PNG；不会把底色猜作油墨。");
    return createZip(
        [...plates]
            .sort(([a], [b]) => a - b)
            .map(([rgb, coverage]) => ({
                name: `${rgb.toString(16).toUpperCase().padStart(6, "0")}.png`,
                data: encode({ ...size, data: coverage, channels: 1 }).slice().buffer,
            })),
    );
}

export async function exportDetailSlices(source: Blob, size: PixelSize, platform: EcommerceSlicePlatform) {
    const { pieces, issue } = detailSliceLayout(size, platform);
    if (issue) throw new Error(issue);
    const { data } = await originalRaster(source, size, 12_000_000);
    const stride = size.width * 4;
    return createZip(
        pieces.map(({ index, top, height }) => ({
            name: ecommerceSliceFileName({ code: "商品", index, total: pieces.length, extension: "png" }),
            data: encode({ width: size.width, height, channels: 4, data: data.subarray(top * stride, (top + height) * stride) }).slice().buffer,
        })),
    );
}

// PNG pHYs uses integer pixels per metre: round(300 / 0.0254) = 11811. Last four bytes are the chunk CRC.
const density300 = Uint8Array.of(0, 0, 0, 9, 112, 72, 89, 115, 0, 0, 46, 35, 0, 0, 46, 35, 1, 120, 165, 63, 118);

export async function printDensity300PNG(blob: Blob, expected?: PixelSize) {
    if (!blob.size || blob.size > MAX_ORIGINAL_BYTES) throw new Error("每张原件必须非空且不超过 40 MiB");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    decodeStaticPNG(bytes, expected, 12_000_000);
    const view = new DataView(bytes.buffer);
    let prior = -1,
        seenData = false;
    for (let at = 33; at < bytes.length;) {
        const length = view.getUint32(at),
            tag = view.getUint32(at + 4);
        if (tag === 0x49444154) seenData = true; // IDAT
        if (tag === 0x70485973) {
            // pHYs must occur at most once, before IDAT
            if (prior !== -1 || seenData || length !== 9 || bytes[at + 16] > 1) throw new Error("PNG 的物理尺寸块无效，请重新导出原图");
            prior = at;
        }
        at += length + 12;
    }
    const tail = prior === -1 ? [blob.slice(33)] : [blob.slice(33, prior), blob.slice(prior + density300.length)];
    return new Blob([blob.slice(0, 33), density300, ...tail], { type: "image/png" });
}

/** 工艺交接用覆盖量，不做抠图，也不根据 RGB 推断白墨。 */
export async function printAlphaPlatePNG(source: Blob) {
    const { size, data } = await originalRaster(source, undefined, 12_000_000);
    const coverage = new Uint8Array(size.width * size.height);
    let min = 255,
        max = 0;
    for (let p = 0; p < coverage.length; p++) {
        const a = (coverage[p] = data[p * 4 + 3]);
        min = Math.min(min, a);
        max = Math.max(max, a);
    }
    if (!max) throw new Error("原图完全透明，没有可交付的印花");
    if (min === 255) throw new Error("原图完全不透明，请连接带透明度的印花 PNG");
    return new Blob([encode({ ...size, channels: 1, data: coverage }).slice().buffer], { type: "image/png" });
}

export type ProductPNGOperation = "flatten-white" | "square-white" | "tile-proof" | "mirror-print";

export async function prepareProductPNG(blob: Blob, kind: ProductPNGOperation, expected?: PixelSize) {
    const tile = kind === "tile-proof";
    // Four unscaled copies; bound the output, not just the input allocation.
    const {
        size: { width, height },
        data,
    } = await originalRaster(blob, expected, tile ? 3_000_000 : 12_000_000);
    const square = kind === "square-white" ? productSquareSide({ width, height }) : undefined;
    if (kind === "square-white" && !square) throw new Error(PRODUCT_SQUARE_TOO_LARGE);
    const w = square ?? (tile ? width * 2 : width),
        h = square ?? (tile ? height * 2 : height);
    const channels = tile || kind === "mirror-print" ? 4 : 3,
        pixels = new Uint8Array(w * h * channels);
    if (tile) {
        for (let y = 0; y < h; y++) {
            const i = (y % height) * width * 4,
                row = data.subarray(i, i + width * 4),
                offset = y * w * 4;
            pixels.set(row, offset);
            pixels.set(row, offset + row.length);
        }
    } else if (kind === "mirror-print") {
        // One word per RGBA pixel; copy without premultiplying transparent RGB.
        pixels.set(data);
        const output = new Uint32Array(pixels.buffer);
        for (let y = 0; y < height; y++) {
            output.subarray(y * width, (y + 1) * width).reverse();
        }
    } else {
        const left = Math.floor((w - width) / 2),
            top = Math.floor((h - height) / 2);
        if (w !== width || h !== height) pixels.fill(255);
        for (let y = 0, i = 0; y < height; y++) {
            let j = ((y + top) * w + left) * 3;
            for (let x = 0; x < width; x++, i += 4) {
                const a = data[i + 3];
                for (let c = 0; c < 3; c++) pixels[j++] = Math.round((data[i + c] * a + 255 * (255 - a)) / 255);
            }
        }
    }
    return new Blob([encode({ width: w, height: h, channels, data: pixels }).slice().buffer], { type: "image/png" });
}

export async function renderRegionColorPNG(blob: Blob, size: PixelSize, regions: readonly ImageEditRegion[], color: string) {
    if (!/^#[a-f\d]{6}$/i.test(color)) throw new Error("请选择有效的目标颜色");
    if (!validEditRegions(size, regions) || !regions.some((r) => !r.protect)) throw new Error("请提供原图内有效的修改区域");
    const { data } = await originalRaster(blob, size, LOCAL_RECOLOR_MAX_PIXELS);
    const { width, height } = size;
    const mask = new Uint8Array(width * height);
    for (const protect of [false, true])
        for (const r of regions)
            if (!!r.protect === protect) {
                for (let y = r.y; y < r.y + r.height; y++) mask.fill(protect ? 0 : 1, y * width + r.x, y * width + r.x + r.width);
            }
    // Mid-gray maps to the chosen swatch; shadows and highlights retain tonal detail.
    const rgb = [1, 3, 5].map((start) => parseInt(color.slice(start, start + 2), 16));
    const ramps = rgb.map((c) => Uint8Array.from({ length: 256 }, (_, l) => Math.round(l <= 128 ? (c * l) / 128 : c + ((255 - c) * (l - 128)) / 127)));
    let changed = false;
    for (let p = 0, i = 0; p < mask.length; p++, i += 4) {
        if (!mask[p] || !data[i + 3]) continue;
        const l = (54 * data[i] + 183 * data[i + 1] + 19 * data[i + 2] + 128) >> 8;
        for (let c = 0; c < 3; c++) {
            const value = ramps[c][l];
            changed ||= value !== data[i + c];
            data[i + c] = value;
        }
    }
    if (!changed) throw new Error("没有像素发生换色，请调整修改区、保护区或目标颜色");
    return new Blob([encode({ width, height, channels: 4, data }).slice().buffer], { type: "image/png" });
}

export async function trimTransparentPNG(blob: Blob) {
    const {
        size: { width, height },
        data,
    } = await originalRaster(blob);
    let left = width,
        top = height,
        right = -1,
        bottom = -1;
    for (let y = 0, i = 3; y < height; y++)
        for (let x = 0; x < width; x++, i += 4) {
            if (!data[i]) continue;
            left = Math.min(left, x);
            right = Math.max(right, x);
            top = Math.min(top, y);
            bottom = y;
        }
    if (right < 0) throw new Error("原件完全透明，没有可保留的内容");
    if (left === 0 && top === 0 && right === width - 1 && bottom === height - 1) return blob.slice(0, blob.size, "image/png");
    const w = right - left + 1,
        h = bottom - top + 1,
        pixels = new Uint8Array(w * h * 4);
    for (let row = 0; row < h; row++) {
        const start = ((top + row) * width + left) * 4;
        pixels.set(data.subarray(start, start + w * 4), row * w * 4);
    }
    return new Blob([encode({ width: w, height: h, channels: 4, data: pixels }).slice().buffer], { type: "image/png" });
}

/** RGB 各分 16 档，组内用未预乘的 RGB 按 alpha 加权。相同覆盖量按色箱索引稳定排序。 */
export function productColorSwatches(rgba: Uint8ClampedArray) {
    const bins = new Map<number, { weight: number; r: number; g: number; b: number }>();
    for (let i = 0; i < rgba.length; i += 4) {
        const a = rgba[i + 3];
        if (!a) continue;
        const r = rgba[i],
            g = rgba[i + 1],
            b = rgba[i + 2],
            key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        let bin = bins.get(key);
        if (!bin) {
            bin = { weight: 0, r: 0, g: 0, b: 0 };
            bins.set(key, bin);
        }
        bin.weight += a;
        bin.r += r * a;
        bin.g += g * a;
        bin.b += b * a;
    }
    if (!bins.size) throw new Error("原图没有可见像素");
    return [...bins]
        .sort(([a, v], [b, w]) => w.weight - v.weight || a - b)
        .slice(0, 6)
        .map(
            ([, v]) =>
                "#" +
                [v.r, v.g, v.b]
                    .map((n) =>
                        Math.round(n / v.weight)
                            .toString(16)
                            .padStart(2, "0"),
                    )
                    .join(""),
        );
}

export function swatchSVG(colors: readonly string[]) {
    if (!colors.length || colors.some((c) => !/^#[0-9a-f]{6}$/i.test(c))) throw new Error("色值无效");
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${colors.length * 112}" height="108" viewBox="0 0 ${colors.length * 112} 108"><title>商品主色卡</title><rect width="100%" height="100%" fill="white"/>${colors.map((c, i) => `<g transform="translate(${i * 112} 0)"><rect width="112" height="76" fill="${c}"/><text x="56" y="97" text-anchor="middle" font-family="monospace" font-size="15" fill="black">${c.toUpperCase()}</text></g>`).join("")}</svg>`;
}

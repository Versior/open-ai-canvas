import { encode } from "fast-png";

export type StudioRaster = { width: number; height: number; data: Uint8ClampedArray };
export const pixelLimit = 12_000_000;
export function checkRasterSize(width: number, height: number) {
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > pixelLimit) throw Error("输出或原图超出 1200 万像素限制，请先缩小原图或扩图倍率");
}
export const pngBytes = (r: StudioRaster) => encode({ width: r.width, height: r.height, channels: 4, depth: 8, data: r.data });
export const rasterPNG = (r: StudioRaster) => new Blob([pngBytes(r).slice().buffer], { type: "image/png" });

/** Only sample the background when a foreground matte is supplied. The original rectangle is copied byte-for-byte. */
export function expandTexture(r: StudioRaster, scale: number, matte?: Uint8ClampedArray): StudioRaster {
    if (![1.25, 1.5, 2].includes(scale)) throw Error("请选择 1.25、1.5 或 2 倍画幅");
    const width = Math.round(r.width * scale),
        height = Math.round(r.height * scale);
    checkRasterSize(width, height);
    if (width <= r.width || height <= r.height) throw Error("图片太小，当前倍率未能增大画幅");
    const ox = Math.floor((width - r.width) / 2),
        oy = Math.floor((height - r.height) / 2),
        data = new Uint8ClampedArray(width * height * 4);
    const reflect = (p: number, len: number) => (p < 0 ? -p - 1 : p >= len ? 2 * len - p - 1 : p);
    const src = new Uint32Array(r.data.buffer, r.data.byteOffset, r.width * r.height),
        dst = new Uint32Array(data.buffer);
    const cleanRows: number[] = [];
    if (matte) {
        if (matte.length !== r.data.length) throw Error("主体蒙版尺寸与原件不符");
        for (let y = 0; y < r.height; y++)
            for (let x = 0; x < r.width; x++) {
                if (matte[(y * r.width + x) * 4 + 3] <= 12) {
                    cleanRows.push(y);
                    break;
                }
            }
        if (!cleanRows.length) throw Error("没有可延展的背景，可改用边缘镜像");
    }
    const sampled = matte ? new Uint32Array(r.width) : null;
    let rowIndex = 0;
    for (let y = 0; y < height; y++) {
        const iy = y - oy,
            sy = reflect(iy, r.height);
        let row = src.subarray(sy * r.width, (sy + 1) * r.width);
        if (sampled && matte) {
            // A row entirely covered by the garment borrows the closest row containing any background.
            while (rowIndex + 1 < cleanRows.length && Math.abs(cleanRows[rowIndex + 1] - sy) < Math.abs(cleanRows[rowIndex] - sy)) rowIndex++;
            while (rowIndex > 0 && Math.abs(cleanRows[rowIndex - 1] - sy) < Math.abs(cleanRows[rowIndex] - sy)) rowIndex--;
            const offset = cleanRows[rowIndex] * r.width;
            for (let x = 0; x < r.width;) {
                if (matte[(offset + x) * 4 + 3] <= 12) {
                    sampled[x] = src[offset + x];
                    x++;
                    continue;
                }
                const start = x;
                while (x < r.width && matte[(offset + x) * 4 + 3] > 12) x++;
                for (let i = start; i < x; i++) sampled[i] = src[offset + (start === 0 || (x < r.width && x - i < i - start + 1) ? x : start - 1)];
            }
            row = sampled;
        }
        for (let x = 0; x < width; x++) dst[y * width + x] = row[reflect(x - ox, r.width)];
        if (iy >= 0 && iy < r.height) dst.set(src.subarray(iy * r.width, (iy + 1) * r.width), y * width + ox);
    }
    return { width, height, data };
}

export function cropDetail(r: StudioRaster, x: number, y: number, percent: number): StudioRaster {
    if (![x, y, percent].every(Number.isFinite) || x < 0 || x > 100 || y < 0 || y > 100 || percent < 10 || percent > 90) throw Error("工艺取样范围无效");
    const width = Math.max(1, Math.round((r.width * percent) / 100)),
        height = Math.max(1, Math.round((r.height * percent) / 100));
    const ox = Math.round(((r.width - width) * x) / 100),
        oy = Math.round(((r.height - height) * y) / 100),
        data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < height; i++) {
        const start = ((oy + i) * r.width + ox) * 4;
        data.set(r.data.subarray(start, start + width * 4), i * width * 4);
    }
    return { width, height, data };
}

export function retouchProduct(r: StudioRaster, strength: number): StudioRaster {
    if (!Number.isFinite(strength) || strength < 0 || strength > 100) throw Error("精修强度无效");
    const data = new Uint8ClampedArray(r.data),
        lum = (i: number) => (54 * r.data[i] + 183 * r.data[i + 1] + 19 * r.data[i + 2]) >> 8;
    const hist = new Uint32Array(256);
    let n = 0;
    for (let i = 0; i < data.length; i += 4)
        if (data[i + 3] > 127) {
            hist[lum(i)]++;
            n++;
        }
    if (!n) throw Error("没有可精修的主体像素");
    const q = (f: number) => {
        let k = 0;
        for (let i = 0; i < 256; i++) if ((k += hist[i]) >= n * f) return i;
        return 255;
    };
    const low = q(0.015),
        high = q(0.985),
        gain = Math.min(1.28, 230 / Math.max(1, high - low));
    for (let y = 0; y < r.height; y++)
        for (let x = 0; x < r.width; x++) {
            const p = (y * r.width + x) * 4;
            if (!data[p + 3]) continue;
            const l = lum(p);
            let total = 0,
                count = 0;
            for (const nei of [x > 0 ? p - 4 : p, x + 1 < r.width ? p + 4 : p, y > 0 ? p - r.width * 4 : p, y + 1 < r.height ? p + r.width * 4 : p])
                if (r.data[nei + 3] > 127) {
                    total += lum(nei);
                    count++;
                }
            const delta = (strength / 100) * ((high - low > 20 ? (l - low) * gain + 12 - l : 0) + 0.36 * (l - (count ? total / count : l)));
            for (let ch = 0; ch < 3; ch++) data[p + ch] += delta;
        }
    return { width: r.width, height: r.height, data };
}

import * as ort from "onnxruntime-web/wasm";
import ortWasm from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import ortModule from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url";
import { hasPngSignature } from "fast-png";
import { originalRaster, MAX_ORIGINAL_BYTES } from "./object-transfer-raster";
import { cropDetail, expandTexture, pixelLimit, checkRasterSize, rasterPNG, retouchProduct, type StudioRaster } from "./commerce-studio-raster";
import { garmentGLB } from "./commerce-studio-mesh";
import type { StudioFile, StudioOptions } from "./commerce-studio";

function surface(w: number, h: number) {
    checkRasterSize(w, h);
    const ctx = new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true });
    if (!ctx) throw Error("无法打开本机图像处理器");
    return ctx;
}
function fromSurface(ctx: OffscreenCanvasRenderingContext2D): StudioRaster {
    return ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
}
function toSurface(r: StudioRaster) {
    const ctx = surface(r.width, r.height);
    ctx.putImageData(new ImageData(new Uint8ClampedArray(r.data), r.width, r.height), 0, 0);
    return ctx.canvas;
}
async function raster(blob: Blob, strict: boolean): Promise<StudioRaster> {
    if (!blob.size || blob.size > MAX_ORIGINAL_BYTES) throw Error("原件需非空且不超过 40 MiB");
    if (hasPngSignature(new Uint8Array(await blob.slice(0, 8).arrayBuffer()))) {
        if (strict) {
            const r = await originalRaster(blob, undefined, pixelLimit);
            return { ...r.size, data: r.data };
        }
    }
    const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
    try {
        const ctx = surface(bitmap.width, bitmap.height);
        ctx.drawImage(bitmap, 0, 0);
        return fromSurface(ctx);
    } finally {
        bitmap.close();
    }
}

function alphaBounds(r: StudioRaster) {
    let x0 = r.width,
        y0 = r.height,
        x1 = -1,
        y1 = -1,
        clear = 0,
        clearBorder = 0,
        solid = 0;
    for (let i = 3; i < r.data.length; i += 4) {
        const a = r.data[i];
        if (a === 0) {
            clear++;
            const p = i >> 2;
            if (p < r.width || p >= r.width * (r.height - 1) || p % r.width === 0 || p % r.width === r.width - 1) clearBorder++;
        }
        if (a < 20) continue;
        const pixel = i >> 2,
            x = pixel % r.width,
            y = Math.floor(pixel / r.width);
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
        if (a >= 180) solid++;
    }
    return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, clear, clearBorder, solid };
}
async function foreground(r: StudioRaster) {
    const n = r.width * r.height,
        initial = alphaBounds(r);
    if (!initial.solid) throw Error("原图没有可识别的主体");
    // A transparent hole in the product is not proof that its exterior background was removed.
    const border = n - Math.max(0, r.width - 2) * Math.max(0, r.height - 2);
    if (initial.clear > n * 0.02 && initial.clearBorder >= Math.ceil(border * 0.02) && initial.solid > n * 0.005) return r;
    const s = 320,
        ctx = surface(s, s);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(toSurface(r), 0, 0, s, s);
    const pixels = fromSurface(ctx).data,
        plane = s * s,
        values = new Float32Array(plane * 3);
    let peak = 1;
    for (let i = 0; i < pixels.length; i += 4) peak = Math.max(peak, pixels[i], pixels[i + 1], pixels[i + 2]);
    for (let c = 0; c < 3; c++) {
        const mean = [0.485, 0.456, 0.406][c],
            sd = [0.229, 0.224, 0.225][c];
        for (let p = 0; p < plane; p++) values[c * plane + p] = (pixels[4 * p + c] / peak - mean) / sd;
    }
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    ort.env.wasm.wasmPaths = { wasm: new URL(ortWasm, self.location.origin).href, mjs: new URL(ortModule, self.location.origin).href };
    const response = await fetch(`${import.meta.env.BASE_URL}canvas/models/u2netp/u2netp.onnx`, { credentials: "same-origin" });
    if (!response.ok) throw Error("抠图权重不可用");
    const weights = await response.arrayBuffer();
    if (weights.byteLength !== 4574861) throw Error("抠图权重不完整");
    const session = await ort.InferenceSession.create(weights, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
    try {
        const outputs = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", values, [1, 3, s, s]) }, [session.outputNames[0]]);
        const prob = outputs[session.outputNames[0]].data;
        if (!(prob instanceof Float32Array) || prob.length !== plane) throw Error("模型未返回有效蒙版");
        let min = 1,
            max = 0;
        for (const v of prob) {
            min = Math.min(min, v);
            max = Math.max(max, v);
        }
        if (!(max - min > 0.05)) throw Error("没有足够明确的前景与背景");
        const mask = ctx.createImageData(s, s);
        for (let i = 0; i < plane; i++) {
            const a = ((prob[i] - min) / (max - min)) * 255;
            mask.data.set([a, a, a, 255], i * 4);
        }
        ctx.putImageData(mask, 0, 0);
        const full = surface(r.width, r.height);
        full.imageSmoothingQuality = "high";
        full.drawImage(ctx.canvas, 0, 0, r.width, r.height);
        const matte = fromSurface(full).data;
        for (let i = 0; i < matte.length; i += 4) {
            const a = matte[i];
            r.data[i + 3] = Math.round(r.data[i + 3] * (a < 5 ? 0 : a > 250 ? 1 : a / 255));
        }
        const bounds = alphaBounds(r);
        if (!bounds.clear || !bounds.solid) throw Error("未得到同时含前景和透明背景的成品");
        return r;
    } finally {
        await session.release();
    }
}

function replaceScene(fg: StudioRaster, bg: StudioRaster, scale: number) {
    if (!Number.isFinite(scale) || scale < 25 || scale > 100) throw Error("商品占比无效");
    const box = alphaBounds(fg),
        ctx = surface(bg.width, bg.height);
    ctx.drawImage(toSurface(bg), 0, 0);
    const k = (Math.min(bg.width / box.w, bg.height / box.h) * scale) / 100,
        w = box.w * k,
        h = box.h * k;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(toSurface(fg), box.x, box.y, box.w, box.h, (bg.width - w) / 2, (bg.height - h) / 2, w, h);
    return fromSurface(ctx);
}

function hero(r: StudioRaster, brief: string) {
    const text = brief.trim().replace(/\s+/gu, " ");
    if (!text || Array.from(text).length > 60) throw Error("请输入 1–60 字已核实的卖点");
    const ctx = surface(1200, 1500),
        k = Math.min(1080 / r.width, 1000 / r.height);
    ctx.fillStyle = "#f5f2eb";
    ctx.fillRect(0, 0, 1200, 1500);
    ctx.drawImage(toSurface(r), (1200 - r.width * k) / 2, 60 + (1000 - r.height * k) / 2, r.width * k, r.height * k);
    ctx.fillStyle = "#19262a";
    ctx.fillRect(0, 1120, 1200, 380);
    ctx.fillStyle = "#fff";
    ctx.font = "600 48px sans-serif";
    ctx.textBaseline = "top";
    const lines: string[] = [];
    let line = "";
    for (const c of text) {
        if (line && ctx.measureText(line + c).width > 1060) {
            lines.push(line);
            line = "";
        }
        line += c;
    }
    lines.push(line);
    lines.forEach((l, i) => ctx.fillText(l, 70, 1120 + (380 - lines.length * 68) / 2 + i * 68));
    return fromSurface(ctx);
}

self.onmessage = async ({ data }: { data: { kind: StudioFile; blobs: Blob[]; options: StudioOptions } }) => {
    try {
        const { kind, blobs, options: o } = data,
            r = await raster(blobs[0], kind === "studio-expand" || kind === "studio-detail");
        let result: StudioRaster;
        switch (kind) {
            case "studio-cutout":
                result = await foreground(r);
                break;
            case "studio-expand":
                // Keep an untouched original: foreground inference writes the resulting alpha in place.
                result = expandTexture(r, o.scale ?? 1.5, o.extendMode === "mirror" ? undefined : (await foreground({ width: r.width, height: r.height, data: r.data.slice() })).data);
                break;
            case "studio-detail":
                result = cropDetail(r, o.x ?? 50, o.y ?? 50, o.scale ?? 40);
                break;
            case "studio-scene":
                result = replaceScene(await foreground(r), await raster(blobs[1], false), o.scale ?? 78);
                break;
            case "studio-retouch":
                result = retouchProduct(r, o.strength ?? 60);
                break;
            case "studio-hero":
                result = hero(r, o.brief ?? "");
                break;
            case "studio-mesh":
                self.postMessage({ blob: garmentGLB(await foreground(r), o.strength ?? 8) });
                return;
            default:
                throw Error("不支持的处理类型");
        }
        self.postMessage({ blob: rasterPNG(result), width: result.width, height: result.height });
    } catch (e) {
        self.postMessage({ error: e instanceof Error ? e.message : "本机处理失败" });
    }
};

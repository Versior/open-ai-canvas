import { requiresTransparentPng } from "./commerce-image-edits.mjs";

/** The toolbar isn't a batch row. Its edit intent also identifies receipts written without a studioTool. @param {{edit?: string, studioTool?: string} | undefined} metadata */
export function submittedPngTool(metadata) {
    return metadata?.edit === "remove-background" ? "studio-cutout" : metadata?.studioTool;
}

function isTaskOutputId(id, rootId, taskId) {
    const prefix = `${rootId}:task:${taskId}:image:`;
    return typeof id === "string" && id.startsWith(prefix) && /^(0|[1-9]\d*)$/.test(id.slice(prefix.length));
}

/** One provider receipt with several outputs is not a group of independently submitted jobs. */
export function isTaskImageStack(node) {
    const m = node?.metadata,
        ids = m?.batchChildIds;
    return !!(node?.type === "image" && m?.isBatchRoot && m.taskId && ids?.length && new Set(ids).size === ids.length && ids.every((id) => isTaskOutputId(id, node.id, m.taskId)));
}

export function isPngTaskStack(node) {
    return requiresTransparentPng(node?.metadata?.batchRowId?.split(":")[0]) && isTaskImageStack(node);
}

export function isPngTaskChild(node) {
    const m = node?.metadata;
    return !!(node?.type === "image" && m?.taskId && m.batchRootId && requiresTransparentPng(m.batchRowId?.split(":")[0]) && isTaskOutputId(node.id, m.batchRootId, m.taskId));
}

const MAX_BYTES = 40 * 1024 * 1024;
const MAX_PIXELS = 4096 * 4096;

/** Read only as many scanline bytes as the header declares before invoking the full decoder. */
async function checkScanlines(chunks, expected) {
    const reader = new ReadableStream({
        pull(controller) {
            const chunk = chunks.next();
            if (chunk.done) controller.close();
            else controller.enqueue(chunk.value);
        },
    })
        .pipeThrough(new DecompressionStream("deflate"))
        .getReader();
    let size = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > expected) throw Error("PNG 像素数据超出文件头声明的范围");
        }
        if (size !== expected) throw Error("PNG 像素数据不完整");
    } finally {
        await reader.cancel();
    }
}

function hasExteriorBackground(clear, width, height) {
    // Look for a contiguous edge-connected background, not scattered clear pixels or enclosed holes.
    const minimum = Math.max(2, Math.ceil(clear.length * 0.005));
    const queue = new Uint32Array(minimum);
    function seed(pixel) {
        if (!clear[pixel]) return false;
        let count = 0;
        function visit(index) {
            if (count >= minimum || !clear[index]) return;
            clear[index] = 0;
            queue[count++] = index;
        }
        visit(pixel);
        for (let head = 0; head < count && count < minimum; head++) {
            const p = queue[head];
            if (p % width) visit(p - 1);
            if (p % width < width - 1) visit(p + 1);
            if (p >= width) visit(p - width);
            if (p < clear.length - width) visit(p + width);
        }
        return count === minimum;
    }
    for (let x = 0; x < width; x++) if (seed(x) || seed(clear.length - width + x)) return true;
    for (let y = 1; y < height - 1; y++) if (seed(y * width) || seed((y + 1) * width - 1)) return true;
    return false;
}

/** @param {Blob} blob @param {{width?: number, height?: number}} [expectedSize] */
export async function inspectTransparentPng(blob, expectedSize) {
    if (blob.size < 45 || blob.size > MAX_BYTES) throw Error("成品 PNG 必须完整且不超过 40 MiB");
    const { convertIndexedToRgb, decode, hasPngSignature } = await import("fast-png");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const view = new DataView(bytes.buffer);
    if (!hasPngSignature(bytes) || view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452) throw Error("模型没有返回真实 PNG 成品");
    const width = view.getUint32(16),
        height = view.getUint32(20);
    if (!width || !height || width > 8192 || height > 8192 || width * height > MAX_PIXELS) throw Error("PNG 尺寸超出验收范围");
    if (
        [
            ["width", width],
            ["height", height],
        ].some(([key, actual]) => expectedSize?.[key] != null && expectedSize[key] !== 0 && expectedSize[key] !== actual)
    )
        throw Error("PNG 尺寸与原件记录不一致");
    const depth = bytes[24],
        color = bytes[25],
        channels = [1, 0, 3, 1, 2, 0, 4][color];
    if (!channels || (depth !== 8 && !(color === 3 && [1, 2, 4].includes(depth))) || bytes[26] || bytes[27] || bytes[28]) throw Error("请交付非隔行的 8 位或索引色静态 PNG");

    const chunks = [];
    let ended = false;
    let count = 0;
    for (let at = 8; at + 12 <= bytes.length;) {
        const length = view.getUint32(at),
            tag = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
        const next = at + length + 12;
        if (next > bytes.length || ++count > 4096 || (tag === "IHDR" && at !== 8)) throw Error("PNG 数据块不完整或超出验收限制");
        if (["acTL", "fcTL", "fdAT", "iCCP", "eXIf"].includes(tag)) throw Error("请交付无动画、嵌入色彩配置或方向元数据的静态 PNG");
        if (tag === "IDAT" && length) chunks.push(bytes.subarray(at + 8, next - 4));
        if (tag === "IEND") {
            ended = length === 0 && next === bytes.length;
            break;
        }
        at = next;
    }
    if (!ended || !chunks.length) throw Error("PNG 图像数据不完整");
    let png, pixels;
    try {
        await checkScanlines(chunks.values(), (Math.ceil((width * channels * depth) / 8) + 1) * height);
        png = decode(bytes, { checkCrc: true });
        pixels = png.palette ? convertIndexedToRgb(png) : png.data;
    } catch (error) {
        throw Error("无法解码 PNG 成品，文件或校验和有误", { cause: error });
    }

    const stride = png.palette ? png.palette[0].length : png.channels;
    const transparency = png.transparency;
    if (stride % 2 && transparency?.length !== stride) throw Error("PNG 成品没有透明背景");
    if (pixels.length !== width * height * stride) throw Error("PNG 像素数量与尺寸不一致");
    const clear = new Uint8Array(width * height);
    let visible = false;
    for (let p = 0, i = 0; p < clear.length; p++, i += stride) {
        const alpha = stride % 2 ? (transparency.every((v, ch) => pixels[i + ch] === v) ? 0 : 255) : pixels[i + stride - 1];
        clear[p] = Number(alpha === 0);
        visible ||= alpha > 0;
    }
    if (!visible) throw Error("PNG 结果完全透明，未找到可见主体");
    if (!hasExteriorBackground(clear, width, height)) throw Error("PNG 成品缺少与外缘连通的透明背景");
    return { width, height, bytes: blob.size, mimeType: "image/png" };
}

/** @param {Blob} original @param {Blob} stored */
export async function assertSamePngBytes(original, stored) {
    if (original === stored) return;
    if (original.size > MAX_BYTES || original.size !== stored.size) throw Error("透明 PNG 原件与入库文件不一致");
    const source = new Uint8Array(await original.arrayBuffer()),
        saved = new Uint8Array(await stored.arrayBuffer());
    if (!source.every((byte, i) => byte === saved[i])) throw Error("透明 PNG 原件与入库文件不一致");
}

/** @param {string | undefined} kind @param {{storageKey?: string, dataUrl?: string, width?: number, height?: number}} image @param {(key: string) => Promise<Blob>} readOriginal @param {AbortSignal} [signal] @param {string} [materializedKey] */
export async function verifyCanvasPngOutput(kind, image, readOriginal, signal, materializedKey) {
    if (!requiresTransparentPng(kind)) return;
    signal?.throwIfAborted();
    let blob;
    if (image?.storageKey) {
        if (materializedKey && image.storageKey !== materializedKey) throw Error("透明 PNG 原件与入库资源不一致");
        blob = await readOriginal(image.storageKey);
    } else {
        if (!image?.dataUrl) throw Error("任务未返回可验收的 PNG 原件");
        const response = await fetch(image.dataUrl, { signal, credentials: "same-origin" });
        if (!response.ok) throw Error(`PNG 原件读取失败（HTTP ${response.status}）`);
        blob = await response.blob();
        if (materializedKey) {
            const stored = await readOriginal(materializedKey);
            await assertSamePngBytes(blob, stored);
            blob = stored;
        }
    }
    const info = await inspectTransparentPng(blob, image);
    signal?.throwIfAborted();
    return { info, blob };
}

/** @param {import('../../types/canvas').CanvasNodeData} node @param {import('../../types/canvas').CanvasNodeData[]} nodes @param {string} taskId @param {(string | undefined)[]} [keys] */
export function pngDeliveryMatches(node, nodes, taskId, keys) {
    const meta = node.metadata,
        count = meta?.generationOutputCount;
    if (!taskId || !count || (keys && keys.length !== count)) return false;
    const matches = (m, index) => m?.taskId === taskId && m.verifiedPng?.taskId === taskId && m.verifiedPng.outputIndex === index && !!m.storageKey && m.verifiedPng.storageKey === m.storageKey && (!keys?.[index] || keys[index] === m.storageKey);
    if (count === 1) return matches(meta, 0);
    if (meta.batchChildIds?.length !== count || !meta.primaryImageId) return false;
    const byId = new Map(nodes.map((child) => [child.id, child]));
    const indices = new Set();
    for (const id of meta.batchChildIds) {
        const child = byId.get(id)?.metadata,
            index = child?.verifiedPng?.outputIndex;
        if (child?.batchRootId !== node.id || !Number.isInteger(index) || index < 0 || index >= count || !matches(child, index)) return false;
        indices.add(index);
    }
    const primary = byId.get(meta.primaryImageId)?.metadata;
    return indices.size === count && meta.batchChildIds.includes(meta.primaryImageId) && primary?.storageKey === meta.storageKey && matches(meta, primary?.verifiedPng?.outputIndex);
}

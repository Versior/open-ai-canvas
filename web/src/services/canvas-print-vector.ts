import { assertPrintVectorSize, tracePrintSVG } from "@/lib/canvas/print-vector";
import { readCanvasOriginalBlob } from "./canvas-original-image";

export async function exportPrintVector(storageKey: string, dropWhite: boolean, signal: AbortSignal) {
    signal.throwIfAborted();
    const blob = await readCanvasOriginalBlob(storageKey);
    signal.throwIfAborted();
    if (blob.size > 16 * 1024 * 1024) throw new Error("请裁出 16 MiB 以内的静态印花 PNG。");
    const bytes = new DataView(await blob.arrayBuffer());
    if (bytes.byteLength < 33 || bytes.getUint32(0) !== 0x89504e47 || bytes.getUint32(4) !== 0x0d0a1a0a || bytes.getUint32(12) !== 0x49484452) throw new Error("当前仅接收静态 PNG 原件，请先导出印花 PNG。");
    const width = bytes.getUint32(16),
        height = bytes.getUint32(20);
    assertPrintVectorSize(width, height);
    for (let p = 8; p + 12 <= bytes.byteLength;) {
        const tag = bytes.getUint32(p + 4),
            length = bytes.getUint32(p);
        if (length > bytes.byteLength - p - 12) throw new Error("原件 PNG 数据不完整");
        if (tag === 0x6163544c || tag === 0x65584966) throw new Error("不描摹动画或含方向标记的 PNG；请先导出标准静态 PNG。"); // acTL, eXIf
        p += length + 12;
    }
    signal.throwIfAborted();
    const image = await createImageBitmap(blob);
    const canvas = document.createElement("canvas");
    try {
        signal.throwIfAborted();
        if (image.width !== width || image.height !== height) throw new Error("解码尺寸与原图不一致");
        Object.assign(canvas, { width, height });
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("浏览器无法读取印花像素");
        ctx.drawImage(image, 0, 0);
        return new Blob([tracePrintSVG(ctx.getImageData(0, 0, width, height).data, width, height, dropWhite)], { type: "image/svg+xml" });
    } finally {
        image.close();
        canvas.width = canvas.height = 0;
    }
}

import { skuContainRect, skuDeliveryFormats, type SkuDeliverySettings } from "@/lib/canvas/sku-delivery";
import { loadRasterImage } from "@/lib/image-raster";
import { createZip } from "@/lib/zip";
import { resolveProcessableImageSource } from "./canvas-original-image";

/** 每次只解码一次原件。只下载当前选择的整包，不回写图片、上传或调用生成。 */
export async function exportSkuDelivery(storageKey: string, settings: SkuDeliverySettings, signal: AbortSignal) {
    signal.throwIfAborted();
    const formats = skuDeliveryFormats(settings.sizes);
    if (!storageKey || !formats.length) throw new Error("需要已保存的原图和至少一个规格");
    if (settings.background !== "white" && settings.background !== "transparent") throw new Error("请选择有效的补边底色");
    const original = await resolveProcessableImageSource({ metadata: { storageKey } });
    const canvas = document.createElement("canvas");
    let image: HTMLImageElement | undefined;
    try {
        image = await loadRasterImage(original.url, signal);
        const files: { name: string; data: Blob }[] = [];
        for (const f of formats) {
            signal.throwIfAborted();
            canvas.width = f.width;
            canvas.height = f.height;
            const ctx = canvas.getContext("2d");
            if (!ctx) throw new Error("浏览器无法绘制 SKU 交付画幅");
            if (settings.background === "white") {
                ctx.fillStyle = "#fff";
                ctx.fillRect(0, 0, f.width, f.height);
            }
            const rect = skuContainRect(image.naturalWidth, image.naturalHeight, f.width, f.height);
            ctx.drawImage(image, rect.x, rect.y, rect.width, rect.height);
            const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
            if (!blob?.size || blob.type !== "image/png") throw new Error(`无法编码 ${f.label} PNG`);
            files.push({ name: `${f.label}-${f.id}.png`, data: blob });
        }
        signal.throwIfAborted();
        return createZip(files);
    } finally {
        image?.removeAttribute("src");
        canvas.width = canvas.height = 0;
        original.release();
    }
}

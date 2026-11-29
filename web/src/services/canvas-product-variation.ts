import { assertProductCutout, assertProductSceneSize, productScenes, renderProductScene } from "@/lib/canvas/product-variation";
import { loadRasterImage } from "@/lib/image-raster";
import { createZip } from "@/lib/zip";
import { resolveProcessableImageSource } from "./canvas-original-image";

export async function exportProductScenes(storageKey: string, sceneIds: readonly string[], signal: AbortSignal) {
    const scenes = productScenes(sceneIds);
    if (!storageKey || !scenes.length) throw new Error("需要一张已保存的商品原件和至少一种背景");
    signal.throwIfAborted();
    const original = await resolveProcessableImageSource({ metadata: { storageKey } });
    const canvas = document.createElement("canvas");
    let image: HTMLImageElement | undefined;
    try {
        image = await loadRasterImage(original.url, signal);
        const { naturalWidth: width, naturalHeight: height } = image;
        assertProductSceneSize(width, height);
        Object.assign(canvas, { width, height });
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) throw new Error("浏览器无法读取商品像素");
        ctx.drawImage(image, 0, 0);
        const { data } = ctx.getImageData(0, 0, width, height);
        assertProductCutout(data, width, height);
        const files: { name: string; data: Blob }[] = [];
        for (const scene of scenes) {
            signal.throwIfAborted();
            ctx.putImageData(new ImageData(renderProductScene(data, width, height, scene), width, height), 0, 0);
            const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
            if (!blob?.size || blob.type !== "image/png") throw new Error(`无法编码${scene.label}场景 PNG`);
            files.push({ name: `${scene.label}.png`, data: blob });
        }
        signal.throwIfAborted();
        return createZip(files);
    } finally {
        image?.removeAttribute("src");
        canvas.width = canvas.height = 0;
        original.release();
    }
}

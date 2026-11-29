import { createEcommerceCopy } from "@/lib/ecommerce/ecommerce-contract";
import { createEcommerceLayoutBlock } from "@/lib/ecommerce/ecommerce-layout";
import { rasterizeEcommerceDetailPage, rasterizeEcommerceLayout } from "@/lib/ecommerce/ecommerce-rasterize";
import { ecommerceSliceSpec } from "@/lib/ecommerce/ecommerce-slice";
import { loadRasterImage } from "@/lib/image-raster";
import { decodeDataUrl } from "@/lib/image-utils";
import { createZip } from "@/lib/zip";
import { resolveProcessableImageSource } from "./canvas-original-image";

export type DetailPageExportScreen = { id: string; title: string; headline: string; storageKey: string };

/** 只合成已验收的三屏原件。即使标题为空也重编码为 PNG，不把 JPEG 改后缀交付。 */
export async function exportDetailPage(screens: DetailPageExportScreen[], signal: AbortSignal) {
    const spec = ecommerceSliceSpec("generic")!;
    const images: string[] = [];
    const layout = { name: "分屏标题", blocks: [createEcommerceLayoutBlock("headline")] };
    for (const screen of screens) {
        signal.throwIfAborted();
        const original = await resolveProcessableImageSource({ metadata: { storageKey: screen.storageKey } });
        try {
            const image = await loadRasterImage(original.url, signal);
            const height = Math.max(1, Math.round((spec.width * image.naturalHeight) / image.naturalWidth));
            image.removeAttribute("src");
            if (height > spec.maxSliceHeight) throw new Error(`「${screen.title}」按 ${spec.width}px 等比缩放后高 ${height}px，超出 ${spec.maxSliceHeight}px 安全切点。可从该屏图片节点单独下载原件。`);
            images.push(await rasterizeEcommerceLayout({ imageUrl: original.url, layout, copy: { ...createEcommerceCopy(), headline: screen.headline }, size: { width: spec.width, height } }));
        } finally {
            original.release();
        }
    }
    signal.throwIfAborted();
    const { longImage, pieces, fileNames } = await rasterizeEcommerceDetailPage({ imageUrls: images, platform: "generic", gap: 0 });
    signal.throwIfAborted();
    const png = (name: string, dataUrl: string) => ({ name, data: decodeDataUrl(dataUrl).bytes });
    return createZip([
        ...images.map((url, i) => png(`分屏/0${i + 1}-${screens[i].title}.png`, url)),
        { name: "详情页长图.png", data: longImage.blob },
        ...pieces.map((piece, i) => ({ name: `切片/${fileNames[i]}`, data: piece.blob })),
        {
            name: "manifest.json",
            data: JSON.stringify(
                { template: "通用三屏", width: longImage.width, height: longImage.height, screens: screens.map(({ id, title, headline }) => ({ id, title, headline })), slices: pieces.map(({ top, height }, i) => ({ file: fileNames[i], top, height })) },
                null,
                2,
            ),
        },
    ]);
}

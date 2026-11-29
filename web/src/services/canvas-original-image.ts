import { prepareRasterSource, rasterBlobSource } from "@/lib/image-raster";
import { getImageBlob } from "@/services/image-storage";
import { getMediaBlob } from "@/services/file-storage";
import type { CanvasNodeMetadata } from "@/types/canvas";

/** 远端原件经 browser-process 授权；不得用缩略图或过期的展示 URL 代替。 */
export async function readCanvasOriginalBlob(key: string) {
    if (!key) throw new Error("请先连接已保存的图片原件");
    const blob = await (key.startsWith("image:") || key.startsWith("generation-image:") ? getImageBlob(key) : getMediaBlob(key));
    if (!blob?.size) throw new Error("原图文件不可用，请重新接入原始图片");
    return blob;
}

export async function resolveProcessableImageSource({ metadata }: { metadata?: Pick<CanvasNodeMetadata, "content" | "storageKey"> }) {
    return metadata?.storageKey ? rasterBlobSource(await readCanvasOriginalBlob(metadata.storageKey)) : prepareRasterSource(metadata?.content || "");
}

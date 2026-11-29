import { renderTransferPNG } from "./object-transfer-raster";

self.onmessage = async ({ data }: MessageEvent<Parameters<typeof renderTransferPNG>>) => {
    try {
        self.postMessage({ blob: await renderTransferPNG(...data) });
    } catch (error) {
        self.postMessage({ error: error instanceof Error ? error.message : "无法合成 PNG" });
    }
};

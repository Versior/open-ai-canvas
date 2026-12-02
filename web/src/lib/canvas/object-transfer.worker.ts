import { checkTransferSource, renderTransferPNG } from "./object-transfer-raster";
import { TransferSourceNeedsCutout } from "./object-transfer";

export type TransferWorkerRequest = { source: Blob; paste?: { target: Blob; size: Parameters<typeof renderTransferPNG>[2]; regions: Parameters<typeof renderTransferPNG>[3] } };
export type TransferWorkerReply = { ok: true; blob?: Blob } | { ok: false; message: string; needsCutout: boolean };

self.onmessage = async ({ data: { source, paste } }: MessageEvent<TransferWorkerRequest>) => {
    try {
        if (paste) self.postMessage({ ok: true, blob: await renderTransferPNG(paste.target, source, paste.size, paste.regions) } satisfies TransferWorkerReply);
        else {
            await checkTransferSource(source);
            self.postMessage({ ok: true } satisfies TransferWorkerReply);
        }
    } catch (error) {
        self.postMessage({ ok: false, message: error instanceof Error ? error.message : "本地 PNG 处理失败", needsCutout: error instanceof TransferSourceNeedsCutout } satisfies TransferWorkerReply);
    }
};

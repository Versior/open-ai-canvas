import { readCanvasOriginalBlob } from "./canvas-original-image";
import { checkPsdSize, type psdLayerSnapshot } from "@/lib/canvas/layered-psd-plan.mjs";

export async function exportCanvasLayeredPsd(plan: ReturnType<typeof psdLayerSnapshot>, signal: AbortSignal): Promise<Blob> {
    checkPsdSize(plan.width, plan.height, plan.layers.length);
    const layers = [];
    for (const layer of plan.layers) {
        signal.throwIfAborted();
        layers.push({ ...layer, blob: await readCanvasOriginalBlob(layer.key) });
    }
    signal.throwIfAborted();
    const worker = new Worker(new URL("../lib/canvas/layered-psd.worker.mjs", import.meta.url), { type: "module" });
    const { promise, resolve, reject } = Promise.withResolvers<Blob>();
    const abort = () => reject(signal.reason);
    try {
        signal.addEventListener("abort", abort, { once: true });
        worker.onerror = worker.onmessageerror = () => reject(Error("无法启动 PSD 编码器"));
        worker.onmessage = ({ data }) => (data.buffer instanceof ArrayBuffer && data.buffer.byteLength ? resolve(new Blob([data.buffer], { type: "image/vnd.adobe.photoshop" })) : reject(Error(data.error || "没有可用的 PSD 文件")));
        worker.postMessage({ width: plan.width, height: plan.height, layers });
        return await promise;
    } finally {
        signal.removeEventListener("abort", abort);
        worker.terminate();
    }
}

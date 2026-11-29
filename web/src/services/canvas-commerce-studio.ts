import type { StudioFile, StudioOptions } from "@/lib/canvas/commerce-studio";
import { studioTools, studioFileMode } from "@/lib/canvas/commerce-studio";
import { readCanvasOriginalBlob } from "./canvas-original-image";
export type StudioProduct = { blob: Blob; width?: number; height?: number };
export async function renderStudioFile(kind: StudioFile, keys: string[], options: StudioOptions, signal: AbortSignal): Promise<StudioProduct> {
    signal.throwIfAborted();
    if (studioFileMode(kind, options) !== kind) throw Error("当前为图片模型模式，不能改用本地处理");
    if (keys.length !== studioTools[kind].max || new Set(keys).size !== keys.length || keys.some((k) => !k)) throw Error("请重新连接所需的不同原件");
    const blobs = await Promise.all(keys.map(readCanvasOriginalBlob));
    signal.throwIfAborted();
    const worker = new Worker(new URL("../lib/canvas/commerce-studio.worker.ts", import.meta.url), { type: "module" });
    let abort: (() => void) | undefined;
    try {
        return await new Promise((resolve, reject) => {
            abort = () => reject(signal.reason);
            signal.addEventListener("abort", abort, { once: true });
            worker.onerror = worker.onmessageerror = () => reject(Error("无法加载本机处理器，请检查模型与 WASM 资源"));
            worker.onmessage = ({ data }) => {
                const mesh = kind === "studio-mesh";
                if (!(data.blob instanceof Blob) || !data.blob.size || data.blob.type !== (mesh ? "model/gltf-binary" : "image/png") || (!mesh && !(data.width > 0 && data.height > 0))) reject(Error(data.error || "没有可交付的成品"));
                else resolve(data);
            };
            worker.postMessage({ kind, options, blobs });
        });
    } finally {
        if (abort) signal.removeEventListener("abort", abort);
        worker.terminate();
    }
}

import type { PixelSize } from "@/lib/canvas/image-operation-plan";
import type { EcommerceSlicePlatform } from "@/lib/ecommerce/ecommerce-slice";
import type { ImageEditRegion } from "@/lib/canvas/image-region-edit";
import type { ProductPNGOperation, WhiteEdgeReport } from "@/lib/canvas/png-utilities";
import { readCanvasOriginalBlob } from "./canvas-original-image";

type FileOperation =
    | { kind: "trim" | "alpha-plate" | "color-plates" }
    | { kind: "palette" | "density-300" | ProductPNGOperation; size?: PixelSize }
    | { kind: "detail-slices"; size: PixelSize; platform: EcommerceSlicePlatform }
    | { kind: "recolor"; size: PixelSize; regions: ImageEditRegion[]; color: string };
type WhiteEdgeCheck = { kind: "white-edge"; size?: PixelSize };
export type PngUtility = FileOperation | WhiteEdgeCheck;

export function runPngUtility(storageKey: string, operation: FileOperation, signal: AbortSignal): Promise<Blob>;
export function runPngUtility(storageKey: string, operation: WhiteEdgeCheck, signal: AbortSignal): Promise<WhiteEdgeReport>;
export async function runPngUtility(storageKey: string, operation: PngUtility, signal: AbortSignal) {
    signal.throwIfAborted();
    const source = await readCanvasOriginalBlob(storageKey);
    signal.throwIfAborted();
    const worker = new Worker(new URL("../lib/canvas/png-utilities.worker.ts", import.meta.url), { type: "module" });
    let abort: (() => void) | undefined;
    try {
        return await new Promise<Blob | WhiteEdgeReport>((resolve, reject) => {
            abort = () => reject(signal.reason);
            signal.addEventListener("abort", abort, { once: true });
            worker.onerror = worker.onmessageerror = () => reject(new Error("图片处理器未能完成操作"));
            worker.onmessage = ({ data }) => {
                if (operation.kind === "white-edge" && data.report?.total > 0) resolve(data.report);
                else if (operation.kind !== "white-edge" && data.blob instanceof Blob && data.blob.size) resolve(data.blob);
                else reject(new Error(data.error || "没有取得处理结果"));
            };
            worker.postMessage({ source, operation });
        });
    } finally {
        if (abort) signal.removeEventListener("abort", abort);
        worker.terminate();
    }
}

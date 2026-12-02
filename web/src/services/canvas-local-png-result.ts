import type { PixelSize } from "@/lib/canvas/image-operation-plan";
import type { ImageEditRegion } from "@/lib/canvas/image-region-edit";
import type { PairedEditSession } from "@/lib/canvas/paired-region-edit";
import type { LocalEditBinding } from "@/lib/canvas/local-edit";
import type { TransferWorkerReply, TransferWorkerRequest } from "@/lib/canvas/object-transfer.worker";
import { assertCurrentUserSession, captureUserSession } from "@/lib/user-scope";
import { resourceFileUrl, resourceStorageKey, uploadResourceFile } from "@/services/api/resources";
import { renderStudioFile } from "@/services/canvas-commerce-studio";
import { readCanvasOriginalBlob } from "@/services/canvas-original-image";
import { runPngUtility } from "@/services/canvas-png-utility";

export type TransparentTransferRequest = { operation: "paste"; pairedEdit: PairedEditSession; cutout?: Blob; regions: ImageEditRegion[]; size: PixelSize; submissionId: string; signal: AbortSignal };
export type LocalPngRequest = TransparentTransferRequest | { operation: "recolor"; localEdit: LocalEditBinding; regions: ImageEditRegion[]; size: PixelSize; color: string; submissionId: string; signal: AbortSignal };

async function readTransferOriginal(image: PairedEditSession["source"], label: string) {
    try {
        return await readCanvasOriginalBlob(image.storageKey);
    } catch (error) {
        throw new Error(`${label}（${image.title}）：${error instanceof Error ? error.message : "无法读取原图"}`);
    }
}

async function runTransferWorker(request: TransferWorkerRequest, signal: AbortSignal) {
    signal.throwIfAborted();
    const worker = new Worker(new URL("../lib/canvas/object-transfer.worker.ts", import.meta.url), { type: "module" });
    let abort: (() => void) | undefined;
    try {
        return await new Promise<TransferWorkerReply>((resolve, reject) => {
            abort = () => reject(signal.reason);
            signal.addEventListener("abort", abort, { once: true });
            worker.onerror = worker.onmessageerror = () => reject(new Error("本地图片处理器未能完成贴入"));
            worker.onmessage = ({ data }: MessageEvent<TransferWorkerReply>) => resolve(data);
            worker.postMessage(request);
        });
    } finally {
        if (abort) signal.removeEventListener("abort", abort);
        worker.terminate();
    }
}

export async function inspectTransparentPasteSource(image: PairedEditSession["source"], signal: AbortSignal) {
    const session = captureUserSession();
    const source = await readTransferOriginal(image, "透明来源图 · 图 2");
    assertCurrentUserSession(session);
    return runTransferWorker({ source }, AbortSignal.any([session.signal, signal]));
}

export async function prepareTransparentPasteSource(image: PairedEditSession["source"], requestSignal: AbortSignal) {
    const session = captureUserSession();
    const signal = AbortSignal.any([session.signal, requestSignal]);
    const { blob } = await renderStudioFile("studio-cutout", [image.storageKey], { execution: "local" }, signal);
    assertCurrentUserSession(session);
    const result = await runTransferWorker({ source: blob }, signal);
    if (!result.ok) throw new Error(result.needsCutout ? "本地去背未得到透明外缘，请换一张透明 PNG 或切换到 AI 迁移。" : result.message);
    return blob;
}

/** No model dependency or offline-upload fallback: only a ready remote PNG can become a result node. */
export async function uploadLocalPngResult(request: LocalPngRequest, checkBinding: () => void) {
    const session = captureUserSession();
    const signal = AbortSignal.any([session.signal, request.signal]);
    function check() {
        signal.throwIfAborted();
        assertCurrentUserSession(session);
        checkBinding();
    }
    check();
    let blob: Blob;
    if (request.operation === "recolor") {
        blob = await runPngUtility(request.localEdit.storageKey, { kind: "recolor", size: request.size, regions: request.regions, color: request.color }, signal);
    } else {
        const [target, source] = await Promise.all([readTransferOriginal(request.pairedEdit.target, "目标底图 · 图 1"), request.cutout ?? readTransferOriginal(request.pairedEdit.source, "透明来源图 · 图 2")]);
        check();
        const result = await runTransferWorker({ source, paste: { target, regions: request.regions, size: request.size } }, signal);
        if (!result.ok) throw new Error(result.message);
        if (!result.blob?.size) throw new Error("未生成成品 PNG");
        blob = result.blob;
    }
    check();
    const { width, height } = request.size;
    const prefix = request.operation === "paste" ? "transfer" : "recolor";
    const resource = await uploadResourceFile(blob, "image", { fileName: `${prefix === "transfer" ? "object-transfer" : prefix}.png`, width, height, idempotencyKey: `${prefix}:${request.submissionId}` }, undefined, {
        expectedScope: session.scope,
        signal,
    });
    check();
    if (!resource?.id || resource.kind !== "image" || resource.status !== "ready" || resource.mimeType !== "image/png" || resource.width !== width || resource.height !== height || resource.size !== blob.size)
        throw new Error("未取得就绪的原尺寸 PNG 回执，未添加成品节点");
    return { url: resourceFileUrl(resource.id), storageKey: resourceStorageKey(resource.id), width, height, bytes: blob.size, mimeType: "image/png" };
}

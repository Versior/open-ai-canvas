import { parseExperimentalLayerTargets } from "@/lib/canvas/canvas-image-layers";
import { assertImageLayerPixelBudget, readImageLayerBlob } from "@/lib/canvas/canvas-image-layer-run.mjs";
import { readCanvasOriginalBlob } from "@/services/canvas-original-image";
import { resourceIdFromStorageKey, resourceStorageKey, uploadResourceFile } from "@/services/api/resources";
import { inspectImageLayer } from "@/services/canvas-image-layer-compositor";
import { assertCurrentUserSession, captureUserSession } from "@/lib/user-scope";
import type { ReferenceImage } from "@/types/image";
import { resolveImageLayerExtractions, type ImageLayerExtraction } from "@/lib/canvas/canvas-image-layer-strategy";
import { extractImageLayerFromSource } from "@/services/canvas-image-layer-source";

export type ImageLayerStage = "extract" | "remove-background";
type LayerImage = { dataUrl: string; storageKey?: string; width?: number; height?: number; bytes?: number; mimeType?: string };

/** 报价/发单前只登记一次原件，重放不重新上传或使用临时预览地址。 */
export async function persistImageLayerOrderSource(source: ReferenceImage, signal: AbortSignal) {
    const id = resourceIdFromStorageKey(source.storageKey);
    if (id) return { storageKey: resourceStorageKey(id), mimeType: source.type, dataUrl: "" };
    const session = captureUserSession();
    const blob = await readImageLayerBlob(source, readCanvasOriginalBlob, signal);
    assertCurrentUserSession(session);
    const resource = await uploadResourceFile(blob, "image", { fileName: source.name, idempotencyKey: source.storageKey }, undefined, { expectedScope: session.scope, signal });
    assertCurrentUserSession(session);
    return { storageKey: resourceStorageKey(resource.id), mimeType: resource.mimeType || blob.type, dataUrl: "" };
}

/** 各层独立并发；去背景只依赖本层提取，不依赖其他层或底图。 */
export async function runImageLayerExtraction({
    source,
    sourceInfo: inspected,
    targets,
    extractions,
    removeFromBackground,
    signal,
    assertActive,
    runStage,
    onProgress,
    onLocalResult,
    onLayerError,
}: {
    source: ReferenceImage;
    sourceInfo?: Awaited<ReturnType<typeof inspectImageLayer>>;
    targets: string[];
    extractions?: ImageLayerExtraction[];
    removeFromBackground?: boolean[];
    signal: AbortSignal;
    assertActive(index: number): void;
    runStage(index: number, stage: ImageLayerStage): Promise<"complete" | "background-removal-required">;
    onProgress?(index: number, phase: ImageLayerStage | "complete" | "error"): void;
    onLocalResult?(index: number, image: LayerImage): Promise<void>;
    onLayerError?(index: number, error: unknown): void;
}) {
    parseExperimentalLayerTargets(targets.join("\n"));
    const methods = resolveImageLayerExtractions(targets.length, extractions, removeFromBackground);
    if (methods.some((extraction) => extraction.method !== "generate") && !onLocalResult) throw new Error("原图提取结果保存回调缺失，未提交模型请求");
    if (signal.aborted) throw new DOMException("拆层已停止", "AbortError");
    const sourceInfo = inspected ?? (await inspectImageLayer(source));
    if (!sourceInfo.nonempty) throw new Error("源图是完全透明的空图");
    const canvas = { width: sourceInfo.width, height: sourceInfo.height };
    assertImageLayerPixelBudget(canvas, targets.length);
    const check = (index: number) => {
        if (signal.aborted) throw new DOMException("拆层已停止", "AbortError");
        assertActive(index);
    };
    const outcomes = await Promise.allSettled(
        targets.map(async (_, index) => {
            try {
                check(index);
                onProgress?.(index, "extract");
                if (methods[index].method !== "generate") {
                    const image = await extractImageLayerFromSource(source, methods[index], canvas);
                    check(index);
                    await onLocalResult!(index, image);
                    check(index);
                    onProgress?.(index, "complete");
                    return;
                }
                const phase = await runStage(index, "extract");
                check(index);
                if (phase === "background-removal-required") {
                    onProgress?.(index, "remove-background");
                    if ((await runStage(index, "remove-background")) !== "complete") throw new Error("去背景订单尚未交付，未再次发单");
                    check(index);
                }
                onProgress?.(index, "complete");
            } catch (error) {
                onLayerError?.(index, error);
                onProgress?.(index, "error");
                throw error;
            }
        }),
    );
    if (signal.aborted) throw new DOMException("拆层已停止", "AbortError");
    const failures = outcomes.flatMap((outcome, index) => (outcome.status === "rejected" ? [`${targets[index]}：${outcome.reason instanceof Error ? outcome.reason.message : "图层生成失败"}`] : []));
    if (failures.length) throw new Error(`${failures.length}/${targets.length} 个图层未通过；其他图层结果已保留。${failures.join("；")}`);
}

import { CanvasNodeType, type CanvasBatchRow, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";
import { batchOutputResultPending } from "./canvas-batch-references";
import { isBoundImageBatch } from "./canvas-batch-table";
import { isGenerationCostUncertainError } from "./canvas-generation-batch";
import { detailPageInputMatches } from "./product-detail-page";
import { fashionBatchInputsMatch, isFashionBatchType } from "./fashion-batch";
import { isStudioModel } from "./commerce-studio";
import { studioBindingsCurrent } from "./commerce-studio-generation";
import { studioNodeExecution } from "./commerce-image-edits.mjs";

export const batchReceiptLabel = { draft: "草稿", running: "生成中", done: "已就绪", retry: "生成失败", review: "待核对回执", cancelled: "已取消" };

/** 配置确认和失败重试均看当时的实际连线与原件版本，不能拿过时的草稿发单。 */
export function boundBatchInputsCurrent(source: CanvasNodeData, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    if (!isBoundImageBatch(source.type)) return true;
    const ids = new Set(connections.filter((e) => e.toNodeId === source.id && e.relation !== "batch-output").map((e) => e.fromNodeId));
    const inputs = nodes.filter((n) => ids.has(n.id));
    if (source.metadata?.locked || ids.size !== inputs.length) return false;
    if (isStudioModel(source.type)) return studioNodeExecution(source.type, source.metadata) === "model" && studioBindingsCurrent(source.type, source.metadata?.batchTable, inputs);
    return isFashionBatchType(source.type) ? fashionBatchInputsMatch(source.type, source.metadata?.batchTable, inputs) : ids.size === 1 && detailPageInputMatches(source.metadata?.batchTable, inputs[0]);
}

export function batchRowReceipt(source: CanvasNodeData, row: CanvasBatchRow, output?: CanvasNodeData) {
    const batch = source.metadata?.generationBatches?.findLast((b) => b.mode === "batch_image" && b.sourceNodeId === source.id && b.items.some((i) => i.rowId === row.id));
    const item = batch?.items.find((i) => i.rowId === row.id);
    if (!item && !row.outputNodeId) return { state: "draft" } as const;
    const meta = output?.metadata;
    if (!batch || !item || !meta || output.type !== CanvasNodeType.Image || output.id !== row.outputNodeId || item.nodeId !== output.id || meta.batchSourceNodeId !== source.id || meta.batchRowId !== row.id) return { state: "review" } as const;
    if (
        item.costUncertain ||
        meta.taskStage === "submission_unknown" ||
        meta.taskErrorCode === "provider_submission_unknown" ||
        meta.generationErrorCode === "provider_submission_unknown" ||
        isGenerationCostUncertainError(item.errorDetails || meta.errorDetails)
    )
        return { state: "review" } as const;
    if (item.status === "succeeded")
        return {
            state: meta.status === "success" && meta.taskStatus === "succeeded" && item.taskId && item.taskId === meta.taskId && meta.storageKey && item.resultStorageKey === meta.storageKey && !batchOutputResultPending(meta) ? "done" : "review",
        } as const;
    if (item.status === "cancelled") return { state: "cancelled" } as const;
    if (item.status !== "failed") return { state: "running" } as const;
    if (item.costUncertain !== false || !item.inputSnapshot || !item.taskId || item.taskId !== meta.taskId || meta.taskStatus !== "failed" || meta.resourceReloadAvailable || meta.storageKey || meta.content) return { state: "review" } as const;
    return { state: "retry", batchId: batch.id, itemId: item.id } as const;
}

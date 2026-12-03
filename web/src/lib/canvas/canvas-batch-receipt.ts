import { CanvasNodeType, type CanvasBatchRow, type CanvasConnection, type CanvasGenerationBatchItem, type CanvasNodeData } from "@/types/canvas";
import { batchOutputResultPending } from "./canvas-batch-references";
import { isBoundImageBatch } from "./canvas-batch-table";
import { isGenerationCostUncertainError } from "./canvas-generation-batch";
import { detailPageInputMatches } from "./product-detail-page";
import { fashionBatchInputsMatch, isFashionBatchType } from "./fashion-batch";
import { isStudioModel } from "./commerce-studio";
import { studioBindingsCurrent } from "./commerce-studio-generation";
import { studioNodeExecution } from "./commerce-image-edits.mjs";

export const batchReceiptLabel = { draft: "草稿", running: "生成中", done: "已就绪", retry: "生成失败", partial: "部分生成失败", review: "待核对回执", cancelled: "已取消" };

export type FailedBatchRow = {
    rowId: string;
    outputId: string;
    attemptId?: string;
    tasks: { id: string; nodeId: string }[];
    count: number;
    preserveOutput: boolean;
};

function batchResultChildren(output: CanvasNodeData, nodes: ReadonlyMap<string, CanvasNodeData>) {
    const children: CanvasNodeData[] = [];
    for (const id of output.metadata?.batchChildIds || []) {
        const child = nodes.get(id);
        if (child?.type !== CanvasNodeType.Image || child.metadata?.batchRootId !== output.id) return;
        children.push(child);
    }
    return children;
}

export function batchGroupItemState(output: CanvasNodeData, nodes: ReadonlyMap<string, CanvasNodeData>): Partial<CanvasGenerationBatchItem> {
    const children = batchResultChildren(output, nodes);
    if (!children?.length) return { status: "failed", costUncertain: true, errorDetails: "图片组缺少子任务，请在任务中心核对" };
    if (children.some((child) => child.metadata?.status !== "success" && child.metadata?.status !== "error")) return { status: "running" };
    const failures = children.filter((child) => child.metadata?.status === "error" && child.metadata.taskStatus !== "cancelled");
    if (failures.length) {
        const costUncertain = failures.some(({ metadata }) => !metadata?.taskId || metadata.taskStage === "submission_unknown" || isGenerationCostUncertainError(metadata.errorDetails));
        return { status: "failed", errorDetails: failures[0].metadata?.errorDetails, costUncertain };
    }
    if (children.some((child) => child.metadata?.taskStatus === "cancelled")) return { status: "cancelled" };
    const primary = children.find((child) => child.id === output.metadata?.primaryImageId)?.metadata;
    if (primary?.storageKey && primary.storageKey === output.metadata?.storageKey && !batchOutputResultPending(output.metadata) && children.every(({ metadata }) => metadata?.taskId && metadata.taskStatus === "succeeded" && metadata.storageKey)) {
        return { status: "succeeded", resultStorageKey: primary.storageKey, costUncertain: false, errorDetails: undefined };
    }
    return { status: "running" };
}

export function failedBatchRow(source: CanvasNodeData, row: CanvasBatchRow, nodes: ReadonlyMap<string, CanvasNodeData>): FailedBatchRow | undefined {
    const output = nodes.get(row.outputNodeId || "");
    const meta = output?.metadata;
    if (!row.enabled || source.metadata?.locked || output?.type !== CanvasNodeType.Image || !meta || meta.locked || meta.batchSourceNodeId !== source.id || meta.batchRowId !== row.id) return;
    const batch = source.metadata?.generationBatches?.findLast((candidate) => candidate.mode === "batch_image" && candidate.sourceNodeId === source.id && candidate.items.some((item) => item.rowId === row.id));
    const item = batch?.items.find((candidate) => candidate.rowId === row.id);
    if (item && (item.nodeId !== output.id || (item.status !== "failed" && item.status !== "succeeded") || (item.taskId && item.taskId !== meta.taskId))) return;
    const children = batchResultChildren(output, nodes);
    if (!children || children.some((child) => child.metadata?.status !== "error" && child.metadata?.status !== "success")) return;
    const failed = meta.taskId || !children.length ? [output] : children.filter((child) => child.metadata?.status === "error" && child.metadata.taskStatus !== "cancelled");
    if (
        !failed.length ||
        failed.some(
            (node) => node.metadata?.status !== "error" || node.metadata.taskCanRecoverMedia || node.metadata.resourceReloadAvailable || node.metadata.taskStage === "submission_unknown" || node.metadata.taskErrorCode === "provider_submission_unknown",
        )
    )
        return;
    const unsent = item?.notSubmitted && failed.length === 1 && !meta.taskId;
    if (!unsent && failed.some((node) => !node.metadata?.taskId || node.metadata.taskStatus !== "failed")) return;
    return {
        rowId: row.id,
        outputId: output.id,
        attemptId: item?.id,
        tasks: failed.flatMap((node) => (node.metadata?.taskId ? [{ id: node.metadata.taskId, nodeId: node.id }] : [])),
        count: failed.length,
        preserveOutput: Boolean(children.length || meta.storageKey || meta.content),
    };
}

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
        (item.status === "failed" && meta.taskBillingStatus === "uncertain") ||
        meta.taskStage === "submission_unknown" ||
        meta.taskErrorCode === "provider_submission_unknown" ||
        meta.generationErrorCode === "provider_submission_unknown" ||
        isGenerationCostUncertainError(item.errorDetails || meta.errorDetails)
    )
        return { state: "review" } as const;
    const aggregate = !meta.taskId && meta.isBatchRoot && Boolean(meta.batchChildIds?.length);
    if (item.status === "succeeded") {
        const receiptMatches = aggregate || (meta.taskStatus === "succeeded" && item.taskId && item.taskId === meta.taskId);
        return { state: meta.status === "success" && receiptMatches && meta.storageKey && item.resultStorageKey === meta.storageKey && !batchOutputResultPending(meta) ? "done" : "review" } as const;
    }
    if (item.status === "cancelled") return { state: "cancelled" } as const;
    if (item.status !== "failed") return { state: "running" } as const;
    if (aggregate && meta.status === "success" && meta.storageKey) return { state: "partial" } as const;
    if (
        item.costUncertain !== false ||
        !item.inputSnapshot?.studioSettings ||
        !item.inputSnapshot.studioSpec ||
        !item.taskId ||
        item.taskId !== meta.taskId ||
        meta.taskStatus !== "failed" ||
        meta.resourceReloadAvailable ||
        meta.storageKey ||
        meta.content
    )
        return { state: "review" } as const;
    return { state: "retry", batchId: batch.id, itemId: item.id } as const;
}

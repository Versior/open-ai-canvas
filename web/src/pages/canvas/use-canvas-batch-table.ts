import { translate } from "@/i18n";
import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { App } from "antd";
import { nanoid } from "nanoid";

import { MAX_BATCH_REFERENCE_COLUMNS, batchGenerationRows, batchInputColumns, batchReferenceColumns, batchReferenceHandleId, batchTextInputColumns, insertBatchRow, createBatchRowsFromColumns, moveBatchReferenceCell, removeLastBatchReferenceColumn, reorderBatchReferenceColumns } from "@/lib/canvas/canvas-batch-table";
import { reconcileBatchCellConnections } from "@/lib/canvas/canvas-batch-references";
import { patchCanvasBatchTableData, prepareCanvasBatchTableGeneration, type CanvasBatchGenerationTarget } from "@/lib/canvas/canvas-batch-table-state";
import { currentEffectiveConfig, useEffectiveConfig, type AiConfig } from "@/stores/use-config-store";
import { batchImageNeeds } from "@/lib/canvas/commerce-image-edits.mjs";
import { CanvasNodeType, type CanvasBatchRow, type CanvasBatchTableData, type CanvasConnection, type CanvasGenerationBatchMode, type CanvasNodeData } from "@/types/canvas";
import type { BatchGenerationSettings } from "@/components/canvas/batch-generation-settings-dialog";
import type { Asset } from "@/stores/use-asset-store";
import { isRetiredEcommerceNode } from "@/lib/canvas/canvas-retired-nodes";
import { boundBatchInputsCurrent, failedBatchRow, type FailedBatchRow } from "@/lib/canvas/canvas-batch-receipt";
import { batchRowsOwnImageCount, nodeBatchImageSelection, reviewBatchImageOrder } from "@/lib/canvas/canvas-batch-image-model";
import { queryGenerationTask } from "@/services/api/task-center";
import { getActiveUserScope } from "@/lib/user-scope";

type Options = {
    projectId: string;
    nodesRef: { current: CanvasNodeData[] };
    connectionsRef: { current: CanvasConnection[] };
    assets: Asset[];
    setNodes: Dispatch<SetStateAction<CanvasNodeData[]>>;
    setConnections: Dispatch<SetStateAction<CanvasConnection[]>>;
    setSelectedNodeIds: Dispatch<SetStateAction<Set<string>>>;
    enqueueGenerationBatch: (sourceNodeId: string, mode: CanvasGenerationBatchMode, targets: CanvasBatchGenerationTarget[], options?: { concurrency?: number; preparedNodes?: CanvasNodeData[] }) => string | undefined;
};

type PendingBatchGen = {
    nodeId: string;
    rows: CanvasBatchRow[];
    concurrency: number;
    needs: ReturnType<typeof batchImageNeeds>;
    tableSnapshot: string;
    requestedRowIds?: string[];
    initialSettings?: Partial<Pick<AiConfig, "model" | "imageModel" | "imageResolution" | "imageParameters" | "quality" | "size" | "transparentBackground" | "count">>;
    initialCameraControl?: BatchGenerationSettings["cameraControl"];
    replacement?: FailedBatchRow;
    previousBillingUncertain?: boolean;
};

async function verifyFailedBatchTasks(replacement: FailedBatchRow, projectId: string) {
    const tasks = await Promise.all(replacement.tasks.map(async (reference) => {
        const task = await queryGenerationTask(reference.id);
        if (!task || task.id !== reference.id || (task.projectId && task.projectId !== projectId) || (task.clientContext?.nodeId && task.clientContext.nodeId !== reference.nodeId)) throw new Error("原任务已变化，请在任务详情核对");
        if (task.status !== "failed" || task.canRecoverMedia || task.mediaStage || task.stage === "submission_unknown" || task.errorCode === "provider_submission_unknown") throw new Error("请先在任务详情核对原结果或完成恢复");
        return task;
    }));
    return tasks.some((task) => task.billing && ["uncertain", "reserved", "running"].includes(task.billing.status));
}

function outputNeedsReplacement(output?: CanvasNodeData) {
    return output?.metadata?.status === "error" || (output?.metadata?.batchFailedCount ?? 0) > 0;
}

export function useCanvasBatchTable({ projectId, nodesRef, connectionsRef, assets, setNodes, setConnections, setSelectedNodeIds, enqueueGenerationBatch }: Options) {
    const { message } = App.useApp();
    const effectiveConfig = useEffectiveConfig();

    const [batchGenDialog, setBatchGenDialog] = useState<{ open: boolean; pending: PendingBatchGen | null }>({ open: false, pending: null });
    const [batchGenDialogSubmitting, setBatchGenDialogSubmitting] = useState(false);
    const dialogRequest = useRef(0);
    const checkingSubmission = useRef(false);

    const patchTable = useCallback((nodeId: string, patch: Partial<CanvasBatchTableData>) => {
        const next = nodesRef.current.map((node) => {
            if (node.id !== nodeId || node.metadata?.locked) return node;
            return { ...node, metadata: { ...node.metadata, batchTable: patchCanvasBatchTableData(node.metadata?.batchTable, patch) } };
        });
        const edges = reconcileBatchCellConnections(next, connectionsRef.current);
        setNodes(next); setConnections(edges);
    }, [nodesRef, connectionsRef, setNodes, setConnections]);

    const updateRow = useCallback((nodeId: string, rowId: string, patch: Partial<CanvasBatchRow>) => {
        const node = nodesRef.current.find((item) => item.id === nodeId);
        if (!node?.metadata?.batchTable) return;
        patchTable(nodeId, { rows: node.metadata.batchTable.rows.map((row) => row.id === rowId ? { ...row, ...patch } : row) });
    }, [nodesRef, patchTable]);

    const addRow = useCallback((nodeId: string, afterRowId?: string) => {
        const table = nodesRef.current.find((item) => item.id === nodeId)?.metadata?.batchTable;
        if (!table) return;
        const inserted = insertBatchRow(table, afterRowId);
        if (!inserted) return;
        patchTable(nodeId, { rows: inserted.rows });
        return inserted.row.id;
    }, [nodesRef, patchTable]);

    const removeRow = useCallback((nodeId: string, rowId: string) => {
        const table = nodesRef.current.find((item) => item.id === nodeId)?.metadata?.batchTable;
        if (!table) return;
        patchTable(nodeId, { rows: table.rows.filter((row) => row.id !== rowId) });
    }, [nodesRef, patchTable]);

    const addReferenceColumn = useCallback((nodeId: string) => {
        const table = nodesRef.current.find((item) => item.id === nodeId)?.metadata?.batchTable;
        if (!table) return;
        const columns = batchReferenceColumns(table);
        if (columns.length >= MAX_BATCH_REFERENCE_COLUMNS) return message.info(translate("canvasPage.batchTable.maxReferenceColumns", { count: 10 }));
        const nextIndex = columns.length + 1;
        patchTable(nodeId, { referenceColumns: [...columns, { id: `reference-${nanoid()}`, label: translate("canvasPage.batchTable.referenceColumn", { index: nextIndex }) }] });
    }, [message, nodesRef, patchTable]);

    const removeReferenceColumn = useCallback((nodeId: string) => {
        const table = nodesRef.current.find((item) => item.id === nodeId)?.metadata?.batchTable;
        if (!table) return;
        const columns = batchReferenceColumns(table);
        const nextTable = removeLastBatchReferenceColumn(table);
        if (!nextTable) return message.info(translate("canvasPage.batchTable.minReferenceColumns"));
        patchTable(nodeId, nextTable);
        const removed = columns.at(-1);
        if (removed) {
            const handleId = batchReferenceHandleId(removed.id);
            setConnections((current) => current.filter((connection) => !(connection.toNodeId === nodeId && connection.toHandleId === handleId)));
        }
    }, [message, nodesRef, patchTable, setConnections]);

    const addTextColumn = useCallback((nodeId: string) => {
        const table = nodesRef.current.find((item) => item.id === nodeId)?.metadata?.batchTable;
        if (!table) return;
        const columns = table.textColumns || [];
        if (columns.length >= 4) return message.info(translate("canvasPage.batchTable.maxTextColumns", { count: 4 }));
        patchTable(nodeId, { textColumns: [...columns, { id: `text-${nanoid()}`, label: translate("canvasPage.batchTable.textColumn", { index: columns.length + 1 }) }] });
    }, [message, nodesRef, patchTable]);

    const syncRowsFromConnections = useCallback((nodeId: string, silent = false) => {
        const node = nodesRef.current.find((item) => item.id === nodeId);
        const table = node?.metadata?.batchTable;
        if (!node || !table) return false;
        // AI 列表模式已经根据用户要求生成了独立行；参考图连线只负责
        // 提供素材，不能在保存/连线刷新时把 N 行重置成“每张图一行”。
        if (table.aiGenerated || table.referenceMode === "cells") return false;
        const nodeById = new Map(nodesRef.current.map((item) => [item.id, item]));
        const columns = batchInputColumns(node, connectionsRef.current).map((column) => column.filter((inputNodeId) => {
            const input = nodeById.get(inputNodeId);
            return input?.type === CanvasNodeType.Image && Boolean(input.metadata?.content || input.metadata?.storageKey);
        }));
        if (!columns.some((column) => column.length)) {
            if (!silent) message.warning(translate("canvasPage.batchTable.connectImagesFirst"));
            return false;
        }
        const rows = createBatchRowsFromColumns(table.operation, columns, table.rows);
        const textColumns = batchTextInputColumns(node, connectionsRef.current).map((column) => column.filter((inputNodeId) => {
            const input = nodeById.get(inputNodeId);
            return input?.type === CanvasNodeType.Text && Boolean(input.metadata?.content || input.metadata?.prompt);
        }));
        const rowsWithText = rows.map((row, index) => ({
            ...row,
            textNodeIds: textColumns.some((column) => column.length) ? textColumns.flatMap((column) => {
                const input = column.length === 1 ? column[0] : column[index];
                return input ? [input] : [];
            }) : row.textNodeIds,
        }));
        if (!rows.length) {
            if (!silent) message.warning(table.operation === "product" ? "电商创作至少需要一张商品图" : translate("canvasPage.batchTable.tryOnNeedsImages"));
            return false;
        }
        const rowsChanged = JSON.stringify(table.rows) !== JSON.stringify(rowsWithText);
        if (!rowsChanged) return false;
        patchTable(nodeId, { rows: rowsWithText });
        if (!silent) message.success(translate("canvasPage.batchTable.rowsCreated", { count: rows.length }));
        return true;
    }, [connectionsRef, message, nodesRef, patchTable]);

    const fillRowsFromConnections = useCallback((nodeId: string) => {
        syncRowsFromConnections(nodeId);
    }, [syncRowsFromConnections]);

    const reorderReferenceColumns = useCallback((nodeId: string, fromColumnId: string, toColumnId: string) => {
        const table = nodesRef.current.find((item) => item.id === nodeId)?.metadata?.batchTable;
        if (!table) return;
        const nextTable = reorderBatchReferenceColumns(table, fromColumnId, toColumnId);
        if (nextTable !== table) patchTable(nodeId, nextTable);
    }, [nodesRef, patchTable]);

    const moveReferenceCell = useCallback((nodeId: string, sourceRowId: string, sourceColumnIndex: number, targetRowId: string, targetColumnIndex: number) => {
        const table = nodesRef.current.find((item) => item.id === nodeId)?.metadata?.batchTable;
        if (!table) return;
        const nextTable = moveBatchReferenceCell(table, sourceRowId, sourceColumnIndex, targetRowId, targetColumnIndex);
        if (nextTable !== table) patchTable(nodeId, { rows: nextTable.rows });
    }, [nodesRef, patchTable]);

    const executeBatchGeneration = useCallback(
        (pending: PendingBatchGen, settings: BatchGenerationSettings, nodes = nodesRef.current) => {
            const { nodeId, rows, concurrency } = pending;
            const sourceNode = nodes.find((item) => item.id === nodeId);
            const table = sourceNode?.metadata?.batchTable;
            if (!sourceNode || !table) {
                message.warning(translate("canvasPage.batchTable.stateChanged"));
                return false;
            }

            const selectableRowIds = pending.replacement ? undefined : new Set(batchGenerationRows(sourceNode, nodes, pending.requestedRowIds).map((row) => row.id));
            if (JSON.stringify(table) !== pending.tableSnapshot || (selectableRowIds && !rows.every((row) => selectableRowIds.has(row.id)))) {
                message.warning(translate("canvasPage.batchTable.stateChanged"));
                return;
            }

            let prepared: ReturnType<typeof prepareCanvasBatchTableGeneration>;
            try {
                prepared = prepareCanvasBatchTableGeneration({ nodes, connections: connectionsRef.current, sourceNodeId: nodeId, rows, config: currentEffectiveConfig(), settings, assets, replacement: pending.replacement });
            } catch (error) {
                message.error(error instanceof Error ? error.message : translate("canvasPage.batchTable.snapshotFailed"));
                return;
            }
            const { nodes: nextNodes, connections: nextConnections, targets } = prepared;
            if (!enqueueGenerationBatch(nodeId, "batch_image", targets, { concurrency, preparedNodes: nextNodes })) return false;
            setConnections(nextConnections);
            setSelectedNodeIds(new Set(targets.map((target) => target.nodeId)));
            message.success(translate("canvasPage.batchTable.queued", { count: targets.length }));
            return true;
        },
        [assets, connectionsRef, enqueueGenerationBatch, message, nodesRef, setConnections, setSelectedNodeIds],
    );

    const generateRows = useCallback(
        (nodeId: string, requestedRowIds?: string[], draft?: CanvasBatchTableData, intent?: "replace") => {
            if (checkingSubmission.current) return;
            const request = ++dialogRequest.current;
            const live = nodesRef.current.find((item) => item.id === nodeId);
            // 旧电商创作表已下线：它的行是电商套图方案，不能按普通批量表提交。
            if (!live || live.metadata?.locked || isRetiredEcommerceNode(live) || (draft && live.metadata?.batchTable?.rows.length)) return;
            const sourceNode = draft ? { ...live, metadata: { ...live.metadata, batchTable: patchCanvasBatchTableData(live.metadata?.batchTable, draft) } } : live;
            const table = sourceNode.metadata?.batchTable;
            if (!table) return;
            const nodes = draft ? nodesRef.current.map((node) => (node.id === nodeId ? sourceNode : node)) : nodesRef.current;
            if (!boundBatchInputsCurrent(sourceNode, nodes, connectionsRef.current)) return message.warning("原图或草稿已变化，请重新核对后提交");
            const nodeById = new Map(nodes.map((node) => [node.id, node]));
            const requestedRow = requestedRowIds?.length === 1 ? table.rows.find((row) => row.id === requestedRowIds[0]) : undefined;
            const replacement = requestedRow && failedBatchRow(sourceNode, requestedRow, nodeById);
            if (!replacement && (intent === "replace" || outputNeedsReplacement(nodeById.get(requestedRow?.outputNodeId || "")))) return message.warning("请先在结果卡片或任务详情核对原任务状态");
            const rows = replacement && requestedRow ? [requestedRow] : batchGenerationRows(sourceNode, nodes, requestedRowIds).filter((row) => !outputNeedsReplacement(nodeById.get(row.outputNodeId || "")));
            if (!rows.length) return message.info(translate("canvasPage.batchTable.nothingToSubmit"));

            const { count, ...studioOptions } = table.studioOptions ?? {};
            const initialSettings = { ...studioOptions, count: count === undefined ? undefined : String(count), ...table.generationSettings };
            const needs = batchImageNeeds(sourceNode.type, rows);
            const config = currentEffectiveConfig();
            const replacementModel = replacement && nodeById.get(replacement.tasks[0]?.nodeId ?? replacement.outputId)?.metadata?.model;
            const settings = nodeBatchImageSelection(config, replacement ? { ...initialSettings, ...(replacementModel && { model: replacementModel, imageModel: replacementModel }), count: String(replacement.count) } : initialSettings, needs.transparent);
            const pending = { nodeId, rows, needs, concurrency: table.concurrency, tableSnapshot: JSON.stringify(table), requestedRowIds, initialSettings: settings, initialCameraControl: table.generationSettings?.cameraControl, replacement };
            if (replacement) {
                const userScope = getActiveUserScope();
                return verifyFailedBatchTasks(replacement, projectId).then((previousBillingUncertain) => {
                    if (dialogRequest.current === request && getActiveUserScope() === userScope) setBatchGenDialog({ open: true, pending: { ...pending, previousBillingUncertain } });
                }).catch((error) => {
                    if (dialogRequest.current === request && getActiveUserScope() === userScope) message.error(error instanceof Error ? error.message : "无法核对原任务");
                });
            }
            if (table.contentKind === "storyboard") {
                setBatchGenDialog({ open: true, pending });
                return;
            }
            const countPerRow = batchRowsOwnImageCount(sourceNode.type) ? "1" : settings.count;
            const review = reviewBatchImageOrder({ ...config, ...settings, count: countPerRow, taskWorkflowProvider: "model" }, needs);
            if (!review.spec) return message.error(review.issue);
            executeBatchGeneration(pending, { ...settings, spec: review.spec, cameraControl: table.generationSettings?.cameraControl }, nodes);
        },
        [message, nodesRef, connectionsRef, executeBatchGeneration, projectId],
    );

    const closeBatchGenDialog = useCallback(() => {
        ++dialogRequest.current;
        setBatchGenDialog({ open: false, pending: null });
    }, []);

    const confirmBatchGenDialog = useCallback(
        async (settings: BatchGenerationSettings) => {
            const pending = batchGenDialog.pending;
            if (!pending || checkingSubmission.current) return;
            if (!pending.replacement) {
                if (executeBatchGeneration(pending, settings)) closeBatchGenDialog();
                return;
            }
            checkingSubmission.current = true;
            setBatchGenDialogSubmitting(true);
            const request = dialogRequest.current;
            const userScope = getActiveUserScope();
            try {
                const previousBillingUncertain = await verifyFailedBatchTasks(pending.replacement, projectId);
                if (request !== dialogRequest.current || userScope !== getActiveUserScope()) return;
                if (previousBillingUncertain && !pending.previousBillingUncertain) {
                    setBatchGenDialog({ open: true, pending: { ...pending, previousBillingUncertain } });
                    return;
                }
                if (executeBatchGeneration(pending, settings)) closeBatchGenDialog();
            } catch (error) {
                if (request === dialogRequest.current && userScope === getActiveUserScope()) message.error(error instanceof Error ? error.message : "无法核对原任务");
            } finally {
                checkingSubmission.current = false;
                setBatchGenDialogSubmitting(false);
            }
        },
        [batchGenDialog.pending, closeBatchGenDialog, executeBatchGeneration, message, projectId],
    );

    return {
        addReferenceColumn,
        addTextColumn,
        addRow,
        fillRowsFromConnections,
        generateRows,
        moveReferenceCell,
        patchTable,
        removeReferenceColumn,
        removeRow,
        reorderReferenceColumns,
        syncRowsFromConnections,
        updateRow,
        batchGenDialogOpen: batchGenDialog.open,
        batchGenDialogRowCount: batchGenDialog.pending?.rows.length ?? 0,
        batchGenDialogConcurrency: batchGenDialog.pending?.concurrency ?? 1,
        batchGenDialogConfig: effectiveConfig,
        batchGenDialogNeeds: batchGenDialog.pending?.needs,
        batchGenDialogInitialSettings: batchGenDialog.pending?.initialSettings,
        batchGenDialogInitialCameraControl: batchGenDialog.pending?.initialCameraControl,
        batchGenDialogReconfiguring: Boolean(batchGenDialog.pending?.replacement),
        batchGenDialogPreviousBillingUncertain: batchGenDialog.pending?.previousBillingUncertain ?? false,
        batchGenDialogSubmitting,
        closeBatchGenDialog,
        confirmBatchGenDialog,
    };
}

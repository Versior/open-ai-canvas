import { translate } from "@/i18n";
import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { App } from "antd";
import { nanoid } from "nanoid";

import {
    MAX_BATCH_REFERENCE_COLUMNS,
    batchGenerationRows,
    batchInputColumns,
    batchOutputNeedsReplacement,
    batchReferenceColumns,
    batchReferenceHandleId,
    batchTextInputColumns,
    insertBatchRow,
    createBatchRowsFromColumns,
    moveBatchReferenceCell,
    removeLastBatchReferenceColumn,
    reorderBatchReferenceColumns,
} from "@/lib/canvas/canvas-batch-table";
import { reconcileBatchCellConnections } from "@/lib/canvas/canvas-batch-references";
import { patchCanvasBatchTableData, prepareCanvasBatchTableGeneration, type CanvasBatchGenerationTarget } from "@/lib/canvas/canvas-batch-table-state";
import { currentEffectiveConfig, normalizeModelOptionValue, useEffectiveConfig, type AiConfig } from "@/stores/use-config-store";
import { currentGenerationBatchLimit } from "@/lib/generation-batch-limit";
import { modelCapabilityConfigFor } from "@/lib/model-capabilities";
import { batchImageNeeds, batchImageSettings } from "@/lib/canvas/commerce-image-edits.mjs";
import { batchImageDefaults, batchImageModelIssue, reviewBatchImageSettings } from "@/lib/canvas/canvas-batch-image-model";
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
    const tasks = await Promise.all(
        replacement.tasks.map(async (reference) => {
            const task = await queryGenerationTask(reference.id);
            if (!task || task.id !== reference.id || (task.projectId && task.projectId !== projectId) || (task.clientContext?.nodeId && task.clientContext.nodeId !== reference.nodeId)) throw new Error("原任务已变化，请在任务详情核对");
            if (task.status !== "failed" || task.canRecoverMedia || task.mediaStage || task.stage === "submission_unknown" || task.errorCode === "provider_submission_unknown") throw new Error("请先在任务详情核对原结果或完成恢复");
            return task;
        }),
    );
    return tasks.some((task) => task.billing && ["uncertain", "reserved", "running"].includes(task.billing.status));
}

const ACTIVE_BATCH_ITEM_STATUSES = new Set(["waiting", "submitting", "queued", "running"]);

function stripUndefinedSettings<T extends Record<string, unknown>>(raw?: T): Partial<T> {
    if (!raw) return {};
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(raw)) {
        if (value !== undefined && value !== null && value !== "") out[key] = value;
    }
    return out as Partial<T>;
}

export function useCanvasBatchTable({ projectId, nodesRef, connectionsRef, assets, setNodes, setConnections, setSelectedNodeIds, enqueueGenerationBatch }: Options) {
    const { message } = App.useApp();
    const effectiveConfig = useEffectiveConfig();

    const [batchGenDialog, setBatchGenDialog] = useState<{ open: boolean; pending: (PendingBatchGen & { replacement: FailedBatchRow }) | null }>({ open: false, pending: null });
    const [batchGenDialogSubmitting, setBatchGenDialogSubmitting] = useState(false);
    const dialogRequest = useRef(0);
    const checkingSubmission = useRef(false);

    const patchTable = useCallback(
        (nodeId: string, patch: Partial<CanvasBatchTableData>) => {
            const next = nodesRef.current.map((node) => {
                if (node.id !== nodeId || node.metadata?.locked) return node;
                return { ...node, metadata: { ...node.metadata, batchTable: patchCanvasBatchTableData(node.metadata?.batchTable, patch) } };
            });
            const edges = reconcileBatchCellConnections(next, connectionsRef.current);
            nodesRef.current = next;
            connectionsRef.current = edges;
            setNodes(next);
            setConnections(edges);
        },
        [nodesRef, connectionsRef, setNodes, setConnections],
    );

    const updateRow = useCallback(
        (nodeId: string, rowId: string, patch: Partial<CanvasBatchRow>) => {
            const node = nodesRef.current.find((item) => item.id === nodeId);
            if (!node?.metadata?.batchTable) return;
            patchTable(nodeId, { rows: node.metadata.batchTable.rows.map((row) => (row.id === rowId ? { ...row, ...patch } : row)) });
        },
        [nodesRef, patchTable],
    );

    const addRow = useCallback(
        (nodeId: string, afterRowId?: string) => {
            const table = nodesRef.current.find((item) => item.id === nodeId)?.metadata?.batchTable;
            if (!table) return;
            const inserted = insertBatchRow(table, afterRowId);
            if (!inserted) return;
            patchTable(nodeId, { rows: inserted.rows });
            return inserted.row.id;
        },
        [nodesRef, patchTable],
    );

    const removeRow = useCallback(
        (nodeId: string, rowId: string) => {
            const table = nodesRef.current.find((item) => item.id === nodeId)?.metadata?.batchTable;
            if (!table) return;
            patchTable(nodeId, { rows: table.rows.filter((row) => row.id !== rowId) });
        },
        [nodesRef, patchTable],
    );

    const addReferenceColumn = useCallback(
        (nodeId: string) => {
            const table = nodesRef.current.find((item) => item.id === nodeId)?.metadata?.batchTable;
            if (!table) return;
            const columns = batchReferenceColumns(table);
            if (columns.length >= MAX_BATCH_REFERENCE_COLUMNS) return message.info(translate("canvasPage.batchTable.maxReferenceColumns", { count: 10 }));
            const nextIndex = columns.length + 1;
            patchTable(nodeId, { referenceColumns: [...columns, { id: `reference-${nanoid()}`, label: translate("canvasPage.batchTable.referenceColumn", { index: nextIndex }) }] });
        },
        [message, nodesRef, patchTable],
    );

    const removeReferenceColumn = useCallback(
        (nodeId: string) => {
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
        },
        [message, nodesRef, patchTable, setConnections],
    );

    const addTextColumn = useCallback(
        (nodeId: string) => {
            const table = nodesRef.current.find((item) => item.id === nodeId)?.metadata?.batchTable;
            if (!table) return;
            const columns = table.textColumns || [];
            if (columns.length >= 4) return message.info(translate("canvasPage.batchTable.maxTextColumns", { count: 4 }));
            patchTable(nodeId, { textColumns: [...columns, { id: `text-${nanoid()}`, label: translate("canvasPage.batchTable.textColumn", { index: columns.length + 1 }) }] });
        },
        [message, nodesRef, patchTable],
    );

    const syncRowsFromConnections = useCallback(
        (nodeId: string, silent = false) => {
            const node = nodesRef.current.find((item) => item.id === nodeId);
            const table = node?.metadata?.batchTable;
            if (!node || !table) return false;
            // AI 列表模式已经根据用户要求生成了独立行；参考图连线只负责
            // 提供素材，不能在保存/连线刷新时把 N 行重置成“每张图一行”。
            if (table.aiGenerated || table.referenceMode === "cells") return false;
            const nodeById = new Map(nodesRef.current.map((item) => [item.id, item]));
            const columns = batchInputColumns(node, connectionsRef.current).map((column) =>
                column.filter((inputNodeId) => {
                    const input = nodeById.get(inputNodeId);
                    return input?.type === CanvasNodeType.Image && Boolean(input.metadata?.content || input.metadata?.storageKey);
                }),
            );
            if (!columns.some((column) => column.length)) {
                if (!silent) message.warning(translate("canvasPage.batchTable.connectImagesFirst"));
                return false;
            }
            const rows = createBatchRowsFromColumns(table.operation, columns, table.rows);
            const textColumns = batchTextInputColumns(node, connectionsRef.current).map((column) =>
                column.filter((inputNodeId) => {
                    const input = nodeById.get(inputNodeId);
                    return input?.type === CanvasNodeType.Text && Boolean(input.metadata?.content || input.metadata?.prompt);
                }),
            );
            const rowsWithText = rows.map((row, index) => ({
                ...row,
                textNodeIds: textColumns.some((column) => column.length)
                    ? textColumns.flatMap((column) => {
                          const input = column.length === 1 ? column[0] : column[index];
                          return input ? [input] : [];
                      })
                    : row.textNodeIds,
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
        },
        [connectionsRef, message, nodesRef, patchTable],
    );

    const fillRowsFromConnections = useCallback(
        (nodeId: string) => {
            syncRowsFromConnections(nodeId);
        },
        [syncRowsFromConnections],
    );

    const reorderReferenceColumns = useCallback(
        (nodeId: string, fromColumnId: string, toColumnId: string) => {
            const table = nodesRef.current.find((item) => item.id === nodeId)?.metadata?.batchTable;
            if (!table) return;
            const nextTable = reorderBatchReferenceColumns(table, fromColumnId, toColumnId);
            if (nextTable !== table) patchTable(nodeId, nextTable);
        },
        [nodesRef, patchTable],
    );

    const moveReferenceCell = useCallback(
        (nodeId: string, sourceRowId: string, sourceColumnIndex: number, targetRowId: string, targetColumnIndex: number) => {
            const table = nodesRef.current.find((item) => item.id === nodeId)?.metadata?.batchTable;
            if (!table) return;
            const nextTable = moveBatchReferenceCell(table, sourceRowId, sourceColumnIndex, targetRowId, targetColumnIndex);
            if (nextTable !== table) patchTable(nodeId, { rows: nextTable.rows });
        },
        [nodesRef, patchTable],
    );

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
            if (!boundBatchInputsCurrent(sourceNode, nodes, connectionsRef.current) || JSON.stringify(table) !== pending.tableSnapshot || (selectableRowIds && !rows.every((row) => selectableRowIds.has(row.id)))) {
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
            if (!replacement && (intent === "replace" || batchOutputNeedsReplacement(nodeById.get(requestedRow?.outputNodeId || "")))) return message.warning("请先在结果卡片或任务详情核对原任务状态");
            const rows = replacement && requestedRow ? [requestedRow] : batchGenerationRows(sourceNode, nodeById, requestedRowIds);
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
                return verifyFailedBatchTasks(replacement, projectId)
                    .then((previousBillingUncertain) => {
                        if (dialogRequest.current === request && getActiveUserScope() === userScope) setBatchGenDialog({ open: true, pending: { ...pending, replacement, previousBillingUncertain } });
                    })
                    .catch((error) => {
                        if (dialogRequest.current === request && getActiveUserScope() === userScope) message.error(error instanceof Error ? error.message : "无法核对原任务");
                    });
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
                if (executeBatchGeneration(pending, settings)) {
                    const { spec: _spec, cameraControl: _cameraControl, ...generationSettings } = settings;
                    patchTable(pending.nodeId, { generationSettings });
                    closeBatchGenDialog();
                }
            } catch (error) {
                if (request === dialogRequest.current && userScope === getActiveUserScope()) message.error(error instanceof Error ? error.message : "无法核对原任务");
            } finally {
                checkingSubmission.current = false;
                setBatchGenDialogSubmitting(false);
            }
        },
        [batchGenDialog.pending, closeBatchGenDialog, executeBatchGeneration, message, patchTable, projectId],
    );

    /** 功能节点已在面板选定模型与规格，跳过二次草稿/模型弹窗，按实时目录校验后直接入队生成；支持随时并发发起新一轮。 */
    const generateRowsDirect = useCallback(
        (nodeId: string, options?: { draftPatch?: Partial<CanvasBatchTableData>; requestedRowIds?: string[] }) => {
            const existing = nodesRef.current.find((item) => item.id === nodeId);
            if (!existing || existing.metadata?.locked || isRetiredEcommerceNode(existing)) return false;

            const existingBatches = existing.metadata?.generationBatches || [];
            const activeBatches = existingBatches.filter((batch) => batch.mode === "batch_image" && batch.items.some((item) => ACTIVE_BATCH_ITEM_STATUSES.has(item.status)));
            const activeRowIds = new Set(activeBatches.flatMap((batch) => batch.items.filter((item) => ACTIVE_BATCH_ITEM_STATUSES.has(item.status)).map((item) => item.rowId)));
            const isFreshRound = Boolean(options?.draftPatch);

            let effectiveRequestedRowIds = options?.requestedRowIds;
            let normalizedPatch: Partial<CanvasBatchTableData> | undefined;
            if (options?.draftPatch) {
                const preservedActiveRows = (existing.metadata?.batchTable?.rows || []).filter((row) => activeRowIds.has(row.id) && Boolean(row.outputNodeId));
                const usedRowIds = new Set([...preservedActiveRows.map((row) => row.id), ...activeBatches.flatMap((batch) => batch.items.map((item) => item.rowId))]);
                const roundTag = nanoid(4);
                const incomingRows = (options.draftPatch.rows || []).map((row, index) => {
                    if (!usedRowIds.has(row.id)) {
                        usedRowIds.add(row.id);
                        return row;
                    }
                    const prefix = row.id.includes(":") ? row.id.split(":")[0] : row.id;
                    let candidate = `${prefix}:${roundTag}-${index + 1}`;
                    while (usedRowIds.has(candidate)) candidate = `${prefix}:${nanoid(5)}`;
                    usedRowIds.add(candidate);
                    return { ...row, id: candidate };
                });
                const combinedRows = [...preservedActiveRows, ...incomingRows];
                normalizedPatch = { ...options.draftPatch, rows: combinedRows, globalPrompt: undefined };
                effectiveRequestedRowIds = incomingRows.map((row) => row.id);
            }
            const mergedTable = normalizedPatch ? patchCanvasBatchTableData(existing.metadata?.batchTable, normalizedPatch) : existing.metadata?.batchTable;
            if (!mergedTable) return false;

            // 开启新一轮并发生成时，保留仍在运行中的历史批次与非图片批次，只清理已结束的旧 batch_image 记录。
            const nextBatches = isFreshRound ? existingBatches.filter((batch) => batch.mode !== "batch_image" || batch.items.some((item) => ACTIVE_BATCH_ITEM_STATUSES.has(item.status))) : existingBatches;
            const workingNode: CanvasNodeData = normalizedPatch
                ? {
                      ...existing,
                      metadata: {
                          ...existing.metadata,
                          batchTable: mergedTable,
                          ...(isFreshRound ? { generationBatches: nextBatches } : {}),
                      },
                  }
                : existing;
            const workingNodes = normalizedPatch ? nodesRef.current.map((item) => (item.id === nodeId ? workingNode : item)) : nodesRef.current;

            if (!boundBatchInputsCurrent(workingNode, workingNodes, connectionsRef.current)) {
                message.warning("原图连线已变化，请确认已连接的原图后重试");
                return false;
            }
            const rows = batchGenerationRows(workingNode, workingNodes, effectiveRequestedRowIds);
            if (!rows.length) {
                message.info(translate("canvasPage.batchTable.nothingToSubmit"));
                return false;
            }

            const config = currentEffectiveConfig();
            const needs = batchImageNeeds(workingNode.type, rows);
            const studioStored = mergedTable.studioOptions
                ? {
                      model: mergedTable.studioOptions.model,
                      imageModel: mergedTable.studioOptions.imageModel,
                      imageResolution: mergedTable.studioOptions.imageResolution,
                      imageParameters: mergedTable.studioOptions.imageParameters,
                      quality: mergedTable.studioOptions.quality,
                      size: mergedTable.studioOptions.size,
                      transparentBackground: mergedTable.studioOptions.transparentBackground,
                      count: mergedTable.studioOptions.count === undefined ? undefined : String(mergedTable.studioOptions.count),
                  }
                : undefined;
            const stored = {
                ...stripUndefinedSettings(studioStored),
                ...stripUndefinedSettings(mergedTable.generationSettings),
            };

            const model = normalizeModelOptionValue(stored.imageModel || stored.model || config.imageModel || config.model, config.channels);
            const selectedProfile = modelCapabilityConfigFor(config, model).image;
            if (!selectedProfile) {
                message.warning(batchImageModelIssue(config, model, needs) || "请在节点面板选择有效的图片模型");
                return false;
            }
            const countPerRow = batchRowsOwnImageCount(workingNode.type) ? "1" : String(Math.max(1, Math.min(currentGenerationBatchLimit(), Math.floor(Number(stored.count ?? "1")) || 1)));
            const normalizedDefaults = batchImageDefaults(config, model, needs.transparent, { ...stored, count: countPerRow });
            const normalizedSettings = batchImageSettings(
                {
                    ...normalizedDefaults,
                    size: normalizedDefaults.size || "auto",
                    quality: normalizedDefaults.quality || "auto",
                    imageResolution: normalizedDefaults.imageResolution ?? "",
                    imageParameters: normalizedDefaults.imageParameters || "{}",
                    transparentBackground: needs.transparent ? "true" : normalizedDefaults.transparentBackground === "true" ? "true" : "false",
                    count: countPerRow,
                },
                model,
                needs.transparent,
                true,
            );
            const generationConfig = { ...config, ...normalizedSettings, taskWorkflowProvider: "model" as const };
            const modelIssue = batchImageModelIssue(generationConfig, model, needs);
            if (modelIssue) {
                message.warning(modelIssue);
                return false;
            }
            const { issue, spec } = reviewBatchImageSettings(generationConfig, needs.referenceCounts);
            if (issue || !spec) {
                message.warning(issue || "请在节点面板选择有效的模型与规格");
                return false;
            }

            const persistedGenerationSettings = {
                ...stored,
                ...normalizedSettings,
                count: stored.count ?? normalizedSettings.count,
            };
            const nodesWithSettings = workingNodes.map((item) =>
                item.id === nodeId
                    ? {
                          ...item,
                          metadata: {
                              ...item.metadata,
                              batchTable: patchCanvasBatchTableData(item.metadata?.batchTable, { generationSettings: persistedGenerationSettings }),
                          },
                      }
                    : item,
            );

            let prepared: ReturnType<typeof prepareCanvasBatchTableGeneration>;
            try {
                prepared = prepareCanvasBatchTableGeneration({
                    nodes: nodesWithSettings,
                    connections: connectionsRef.current,
                    sourceNodeId: nodeId,
                    rows,
                    config,
                    settings: { ...normalizedSettings, spec, cameraControl: mergedTable.generationSettings?.cameraControl },
                    assets,
                });
            } catch (error) {
                message.error(error instanceof Error ? error.message : translate("canvasPage.batchTable.snapshotFailed"));
                return false;
            }

            const { nodes: nextNodes, connections: nextConnections, targets } = prepared;
            if (!enqueueGenerationBatch(nodeId, "batch_image", targets, { concurrency: mergedTable.concurrency, preparedNodes: nextNodes })) return false;
            setConnections(nextConnections);
            setSelectedNodeIds(new Set(targets.map((target) => target.nodeId)));
            message.success(translate("canvasPage.batchTable.queued", { count: targets.length }));
            return true;
        },
        [assets, connectionsRef, enqueueGenerationBatch, message, nodesRef, setConnections, setSelectedNodeIds],
    );

    return {
        addReferenceColumn,
        addTextColumn,
        addRow,
        fillRowsFromConnections,
        generateRows,
        generateRowsDirect,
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

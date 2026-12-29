import { translate } from "@/i18n";
import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { App } from "antd";
import { nanoid } from "nanoid";

import { batchItemReservesOutput, generationBatchStatus, isGenerationCostUncertainError } from "@/lib/canvas/canvas-generation-batch";
import { batchGroupItemState, boundBatchInputsCurrent, batchRowReceipt } from "@/lib/canvas/canvas-batch-receipt";
import { isBoundImageBatch } from "@/lib/canvas/canvas-batch-table";
import { createCanvasBatchInputSnapshot } from "@/lib/canvas/canvas-batch-input-snapshot";
import { confirmedBatchImageConfig } from "@/lib/canvas/canvas-batch-image-model";
import { batchOutputResultPending } from "@/lib/canvas/canvas-batch-references";
import { buildGenerationConfig, createGenerationRetryContext, isGenerationCanceled, resetGenerationTaskMetadata } from "@/lib/canvas/canvas-project-generation";
import { generationErrorMessage, unchangedModeratedPrompt } from "@/lib/generation-error";
import { nodeGenerationPrompt } from "@/lib/canvas/generation-contract";
import { assertCurrentUserSession, captureUserSession, getActiveUserScope } from "@/lib/user-scope";
import { ApiError } from "@/services/api/request";
import { listGenerationTasks, queryGenerationTask, retryGenerationTask, type GenerationTask } from "@/services/api/task-center";
import { useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import type { Asset } from "@/stores/use-asset-store";
import { CanvasNodeType, type CanvasConnection, type CanvasGenerationBatch, type CanvasGenerationBatchItem, type CanvasGenerationBatchMode, type CanvasNodeData } from "@/types/canvas";

import type { CanvasNodeGenerationOptions } from "./use-canvas-generation-executor";
import type { CanvasNodeGenerationMode } from "@/components/canvas/canvas-node-prompt-panel";

const SCHEDULER_INTERVAL_MS = 2_000;
const MAX_BATCH_HISTORY = 20;

type BatchTarget = Pick<CanvasGenerationBatchItem, "rowId" | "nodeId" | "inputSnapshot">;

type UseCanvasGenerationBatchesOptions = {
    projectId: string;
    projectLoaded: boolean;
    nodes: CanvasNodeData[];
    nodesRef: { current: CanvasNodeData[] };
    connectionsRef: { current: CanvasConnection[] };
    assets: Asset[];
    setNodes: Dispatch<SetStateAction<CanvasNodeData[]>>;
    handleGenerateNode: (nodeId: string, mode: CanvasNodeGenerationMode, prompt: string, options?: CanvasNodeGenerationOptions) => Promise<void>;
    resumeRetriedTask: (node: CanvasNodeData, retry: { initialTask: GenerationTask; signal: AbortSignal }) => Promise<void>;
};

export function useCanvasGenerationBatches({ projectId, projectLoaded, nodes, nodesRef, connectionsRef, assets, setNodes, handleGenerateNode, resumeRetriedTask }: UseCanvasGenerationBatchesOptions) {
    const { message, modal } = App.useApp();
    const effectiveConfig = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const activeTaskLimit = useUserStore((state) => state.runtimeLimits.activeTaskLimit);
    const schedulingRef = useRef(false);
    const controllersRef = useRef(new Map<string, AbortController>());

    const updateBatch = useCallback(
        (sourceNodeId: string, batchId: string, updater: (batch: CanvasGenerationBatch) => CanvasGenerationBatch) => {
            setNodes((current) => {
                let changed = false;
                const next = current.map((node) => {
                    if (node.id !== sourceNodeId || !node.metadata?.generationBatches?.length) return node;
                    const batches = node.metadata.generationBatches.map((batch) => {
                        if (batch.id !== batchId) return batch;
                        const updated = updater(batch);
                        if (updated !== batch) changed = true;
                        return updated;
                    });
                    return changed ? { ...node, metadata: { ...node.metadata, generationBatches: batches } } : node;
                });
                return changed ? next : current;
            });
        },
        [setNodes],
    );

    const enqueueGenerationBatch = useCallback(
        (sourceNodeId: string, mode: CanvasGenerationBatchMode, targets: BatchTarget[], options?: { concurrency?: number; preparedNodes?: CanvasNodeData[] }) => {
            const sourceNode = nodesRef.current.find((node) => node.id === sourceNodeId);
            if (!sourceNode) {
                // 静默 return 会让调用方以为批次已经建好：面板关掉、画布上什么都没发生。
                message.warning("发起生成的节点已经不在画布上了，请重新选择后重试");
                return;
            }
            if (!targets.length) return;
            const userScope = getActiveUserScope();
            const activeNodeIds = new Set((sourceNode.metadata?.generationBatches || []).filter((batch) => batch.userScope === userScope).flatMap((batch) => batch.items.filter(batchItemReservesOutput).map((item) => item.nodeId)));
            const availableTargets = targets.filter((target) => !activeNodeIds.has(target.nodeId));
            if (!availableTargets.length || (options?.preparedNodes && availableTargets.length !== targets.length)) {
                message.info(translate("canvasPage.batches.alreadyQueued"));
                return;
            }
            const now = new Date().toISOString();
            const candidate = options?.preparedNodes ?? nodesRef.current;
            const nodeById = new Map(candidate.map((node) => [node.id, node]));
            let items: CanvasGenerationBatchItem[];
            try {
                items = availableTargets.map((target) => {
                    const node = nodeById.get(target.nodeId);
                    if (!node) throw new Error(translate("canvasPage.batches.targetMissingRegenerate"));
                    return {
                        id: nanoid(),
                        ...target,
                        status: "waiting" as const,
                        retryCount: 0,
                        inputSnapshot: mode === "batch_image" ? (target.inputSnapshot ?? createCanvasBatchInputSnapshot(node, candidate, connectionsRef.current, assets)) : undefined,
                    };
                });
            } catch (error) {
                message.error(error instanceof Error ? error.message : translate("canvasPage.batchTable.snapshotFailed"));
                return;
            }
            const batch: CanvasGenerationBatch = {
                id: nanoid(),
                projectId,
                userScope,
                sourceNodeId,
                mode,
                status: "queued",
                items,
                concurrency: options?.concurrency ? Math.max(1, Math.min(10, Math.floor(options.concurrency))) : undefined,
                createdAt: now,
                updatedAt: now,
            };
            setNodes((current) =>
                (options?.preparedNodes ?? current).map((node) =>
                    node.id === sourceNodeId
                        ? {
                              ...node,
                              metadata: {
                                  ...node.metadata,
                                  generationBatches: [...(node.metadata?.generationBatches || []), batch].slice(-MAX_BATCH_HISTORY),
                              },
                          }
                        : node,
                ),
            );
            return batch.id;
        },
        [assets, connectionsRef, message, nodesRef, projectId, setNodes],
    );

    const reconcileBatches = useCallback(() => {
        const userScope = getActiveUserScope();
        setNodes((current) => {
            const nodeById = new Map(current.map((node) => [node.id, node]));
            let changed = false;
            const nextNodes = current.map((sourceNode) => {
                const batches = sourceNode.metadata?.generationBatches;
                if (!batches?.length) return sourceNode;
                let sourceChanged = false;
                const nextBatches = batches.map((batch) => {
                    if (batch.projectId !== projectId) return batch;
                    let batchChanged = false;
                    const nextItems = batch.items.map((item) => {
                        if (item.status === "succeeded" || item.status === "cancelled") return item;
                        const node = nodeById.get(item.nodeId);
                        const bound = isBoundImageBatch(sourceNode.type);
                        const meta = node?.metadata;
                        const imageGroup = batch.mode === "batch_image" && !meta?.taskId && meta?.isBatchRoot && meta.batchChildIds?.length;
                        const belongsToRow = meta?.batchSourceNodeId === sourceNode.id && meta.batchRowId === item.rowId && (!item.taskId || item.taskId === meta.taskId);
                        if (item.retryOriginalTask) {
                            if (!bound || !item.taskId || !belongsToRow) {
                                batchChanged = true;
                                return { ...item, status: "failed" as const, retryOriginalTask: undefined, errorDetails: "原任务的结果图已变化，请核对任务详情" };
                            }
                            if ((item.status === "waiting" && meta?.taskStatus === "failed") || controllersRef.current.has(batchItemKey(batch.id, item.id))) return item;
                        }
                        if (item.receiptUnconfirmed && node && !meta?.taskId && !meta?.batchChildIds?.length) return item;
                        // 电商组图只封存本次任务的原件；仅有预览、或同一节点换了任务，不能冒认回执。
                        if (bound && node && !belongsToRow) return item;
                        const recordedFailure = item.status === "failed" && !item.receiptUnconfirmed;
                        if (recordedFailure) {
                            if (batch.mode !== "batch_image" || batch.sourceNodeId !== sourceNode.id || batch.userScope !== userScope || !belongsToRow || item.notSubmitted || node?.type !== CanvasNodeType.Image) return item;
                            if (meta?.status !== "success" || !meta.storageKey || (!imageGroup && (!item.taskId || meta.taskStatus !== "succeeded"))) return item;
                            if (!sourceNode.metadata?.batchTable?.rows.some((row) => row.id === item.rowId && row.outputNodeId === node.id)) return item;
                            // 图片组没有组级任务编号，只能回填当前行的最新批次。
                            if (imageGroup && batches.findLast((candidate) => candidate.mode === "batch_image" && candidate.sourceNodeId === sourceNode.id && candidate.items.some((entry) => entry.rowId === item.rowId)) !== batch) return item;
                        }
                        let patch: Partial<CanvasGenerationBatchItem> | null = null;
                        if (!node) {
                            patch = { status: "failed", errorDetails: translate("canvasPage.batches.targetMissing") };
                        } else if (imageGroup) {
                            patch = batchGroupItemState(node, nodeById);
                        } else if (meta?.status === "success" && meta.content && !batchOutputResultPending(meta) && (!bound || (meta.taskId && meta.taskStatus === "succeeded" && meta.storageKey))) {
                            patch = { status: "succeeded", taskId: meta.taskId, errorDetails: undefined, costUncertain: false, ...(bound ? { resultStorageKey: meta.storageKey } : {}) };
                        } else if (node.metadata?.status === "error") {
                            const errorDetails = node.metadata.errorDetails || translate("canvasPage.batches.generationFailed");
                            patch = {
                                status: node.metadata.taskStatus === "cancelled" ? "cancelled" : "failed",
                                taskId: node.metadata.taskId,
                                errorDetails,
                                costUncertain: isGenerationCostUncertainError(new Error(errorDetails)),
                            };
                        } else if (node.metadata?.taskId) {
                            const taskStatus = node.metadata.taskStatus;
                            patch = {
                                taskId: node.metadata.taskId,
                                // 后端成功后还要下载并写入媒体，节点真正拿到内容才算批次成功。
                                status: taskStatus === "queued" ? "queued" : taskStatus === "failed" ? "failed" : taskStatus === "cancelled" ? "cancelled" : "running",
                                errorDetails: undefined,
                            };
                        } else if (item.status === "submitting" && !controllersRef.current.has(batchItemKey(batch.id, item.id))) {
                            patch = { status: "failed", receiptUnconfirmed: true, costUncertain: true, errorDetails: "提交回执待核对，请在任务中心查看原任务" };
                        }
                        if (patch && item.receiptUnconfirmed) {
                            patch.receiptUnconfirmed = undefined;
                            patch.costUncertain = patch.costUncertain ?? false;
                        }
                        if (patch && item.retryOriginalTask) patch.retryOriginalTask = undefined;
                        if (recordedFailure && patch?.status !== "succeeded") return item;
                        if (!patch || !itemChanged(item, patch)) return item;
                        batchChanged = true;
                        return { ...item, ...patch };
                    });
                    const nextBatch = batchChanged ? { ...batch, items: nextItems } : batch;
                    const status = generationBatchStatus(nextBatch);
                    if (!batchChanged && status === batch.status) return batch;
                    sourceChanged = true;
                    return { ...nextBatch, status, updatedAt: new Date().toISOString() };
                });
                if (!sourceChanged) return sourceNode;
                changed = true;
                return { ...sourceNode, metadata: { ...sourceNode.metadata, generationBatches: nextBatches } };
            });
            return changed ? nextNodes : current;
        });
    }, [projectId, setNodes]);

    const failBatchesOutsideScope = useCallback(
        (activeScope: string) => {
            for (const [key, controller] of controllersRef.current) {
                const batchId = key.split(":", 1)[0];
                const batch = nodesRef.current.flatMap((node) => node.metadata?.generationBatches || []).find((candidate) => candidate.id === batchId);
                if (!batch || batch.userScope !== activeScope) controller.abort();
            }
            setNodes((current) => {
                let hasChanges = false;
                const nextNodes = current.map((sourceNode) => {
                    let changed = false;
                    const batches = sourceNode.metadata?.generationBatches?.map((batch) => {
                        if (batch.projectId !== projectId || batch.userScope === activeScope) return batch;
                        let batchChanged = false;
                        const items = batch.items.map((item) => {
                            if (["succeeded", "failed", "cancelled"].includes(item.status)) return item;
                            changed = true;
                            batchChanged = true;
                            return { ...item, status: "failed" as const, errorDetails: "\u8d26\u53f7\u5df2\u5207\u6362\uff0c\u5df2\u505c\u6b62\u539f\u8d26\u53f7\u7684\u751f\u6210\u6279\u6b21" };
                        });
                        if (!batchChanged) return batch;
                        const nextBatch = { ...batch, items, updatedAt: new Date().toISOString() };
                        return { ...nextBatch, status: generationBatchStatus(nextBatch) };
                    });
                    if (!changed) return sourceNode;
                    hasChanges = true;
                    return { ...sourceNode, metadata: { ...sourceNode.metadata, generationBatches: batches } };
                });
                return hasChanges ? nextNodes : current;
            });
        },
        [nodesRef, projectId, setNodes],
    );
    const runOriginalTaskRetry = useCallback(
        async (batch: CanvasGenerationBatch, item: CanvasGenerationBatchItem, node: CanvasNodeData, controller: AbortController) => {
            const taskId = item.taskId;
            const updateItem = (patch: Partial<CanvasGenerationBatchItem>) =>
                updateBatch(batch.sourceNodeId, batch.id, (current) => (current.items.some((candidate) => candidate.id === item.id && candidate.taskId === taskId && candidate.retryOriginalTask) ? withUpdatedItem(current, item.id, patch) : current));
            try {
                const session = captureUserSession();
                const source = nodesRef.current.find((candidate) => candidate.id === batch.sourceNodeId);
                if (session.scope !== batch.userScope || !taskId || !source || !boundBatchInputsCurrent(source, nodesRef.current, connectionsRef.current)) throw new Error("原任务或原件已变化，请核对后重试");
                const signal = AbortSignal.any([session.signal, controller.signal]);
                const task = await retryGenerationTask(taskId, "canvas_image", { signal }).catch(async (error: unknown) => {
                    if (!(error instanceof ApiError) || !error.retryable || error.code !== undefined) throw error;
                    // 请求可能已提交。回读原任务，不能重发重试请求。
                    signal.throwIfAborted();
                    try {
                        return await queryGenerationTask(taskId, { signal });
                    } catch (failure) {
                        signal.throwIfAborted();
                        throw new Error("暂时无法核对重试回执，请在任务详情查看原任务", { cause: failure });
                    }
                });
                signal.throwIfAborted();
                assertCurrentUserSession(session);
                if (task.id !== taskId || task.projectId !== batch.projectId || !["queued", "running", "succeeded"].includes(task.status)) throw new Error("尚未确认原任务已重新入队，请在任务详情核对");
                updateItem({ status: task.status === "queued" ? "queued" : "running", retryOriginalTask: undefined, errorDetails: undefined });
                await resumeRetriedTask(node, { initialTask: task, signal });
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                const errorDetails = generationErrorMessage(error);
                updateItem({ status: "failed", retryOriginalTask: undefined, errorDetails });
                message.error(errorDetails);
            }
        },
        [connectionsRef, message, nodesRef, resumeRetriedTask, updateBatch],
    );
    // 仅查询当前画布的活跃任务来安排批次，跨画布并发仍由后端创建任务时原子校验。
    const scheduleWaitingItems = useCallback(async () => {
        if (!projectLoaded || schedulingRef.current) return;
        schedulingRef.current = true;
        const schedulingScope = getActiveUserScope();
        try {
            failBatchesOutsideScope(schedulingScope);
            // 没有当前画布的等待项时无需查询任务中心，避免空画布持续轮询。
            const hasWaitingItems = nodesRef.current.some((sourceNode) =>
                (sourceNode.metadata?.generationBatches || []).some(
                    (batch) => batch.projectId === projectId && batch.userScope === schedulingScope && batch.status !== "completed" && batch.status !== "cancelled" && batch.items.some((item) => item.status === "waiting"),
                ),
            );
            if (!hasWaitingItems) return;

            const tasks = await listGenerationTasks(100, { projectId, activeOnly: true }).catch(() => null);
            if (getActiveUserScope() !== schedulingScope) {
                failBatchesOutsideScope(getActiveUserScope());
                return;
            }
            if (!tasks) return;
            // Awaiting capacity can outlive node edits, deletion or queue cancellation.
            const currentNodes = nodesRef.current;
            const activeTaskCount = tasks.filter((task) => task.status === "queued" || task.status === "running").length;
            const nodeById = new Map(currentNodes.map((node) => [node.id, node]));
            const pendingReservations = [...controllersRef.current.keys()].filter((key) => {
                const [, itemId] = key.split(":");
                const item = currentNodes
                    .flatMap((node) => node.metadata?.generationBatches || [])
                    .flatMap((batch) => batch.items)
                    .find((candidate) => candidate.id === itemId);
                return item ? item.retryOriginalTask || !nodeById.get(item.nodeId)?.metadata?.taskId : false;
            }).length;
            let availableSlots = Math.max(0, activeTaskLimit - activeTaskCount - pendingReservations);
            if (!availableSlots) return;

            const candidates: Array<{ batch: CanvasGenerationBatch; item: CanvasGenerationBatchItem; node: CanvasNodeData }> = [];
            for (const sourceNode of currentNodes) {
                for (const batch of sourceNode.metadata?.generationBatches || []) {
                    if (batch.projectId !== projectId || batch.userScope !== schedulingScope || batch.status === "completed" || batch.status === "cancelled") continue;
                    let batchAvailableSlots = batch.concurrency ? Math.max(0, batch.concurrency - batch.items.filter((item) => ["submitting", "queued", "running"].includes(item.status)).length) : Number.POSITIVE_INFINITY;
                    for (const item of batch.items) {
                        if (item.status !== "waiting" || availableSlots <= 0 || batchAvailableSlots <= 0) continue;
                        const node = nodeById.get(item.nodeId);
                        if (!node) continue;
                        // 已绑定任务或已有成品的节点交给恢复/对账链路处理，绝不重复提交。
                        if (item.retryOriginalTask) {
                            if (node.metadata?.taskId !== item.taskId || node.metadata?.taskStatus !== "failed") continue;
                        } else if (node.metadata?.taskId || node.metadata?.batchChildIds?.length || (node.metadata?.status === "success" && node.metadata.content && !batchOutputResultPending(node.metadata))) continue;
                        candidates.push({ batch, item, node });
                        availableSlots -= 1;
                        batchAvailableSlots -= 1;
                    }
                }
            }

            for (const { batch, item, node } of candidates) {
                if (getActiveUserScope() !== batch.userScope) {
                    failBatchesOutsideScope(getActiveUserScope());
                    continue;
                }
                const key = batchItemKey(batch.id, item.id);
                if (controllersRef.current.has(key)) continue;
                if (item.retryOriginalTask) {
                    const controller = new AbortController();
                    controllersRef.current.set(key, controller);
                    updateBatch(batch.sourceNodeId, batch.id, (current) => withUpdatedItem(current, item.id, { status: "submitting", errorDetails: undefined }));
                    void runOriginalTaskRetry(batch, item, node, controller).finally(() => {
                        controllersRef.current.delete(key);
                        reconcileBatches();
                    });
                    continue;
                }
                const generationMode: CanvasNodeGenerationMode = batch.mode === "storyboard_video" ? "video" : "image";
                const markNotSubmitted = (errorDetails: string) => {
                    updateBatch(batch.sourceNodeId, batch.id, (current) => withUpdatedItem(current, item.id, { status: "failed", errorDetails, notSubmitted: true }));
                };
                const failBeforeSubmission = (errorDetails: string) => {
                    markNotSubmitted(errorDetails);
                    setNodes((current) => current.map((target) => (target.id === node.id && !target.metadata?.taskId ? { ...target, metadata: { ...target.metadata, status: "error", errorDetails } } : target)));
                };
                // buildGenerationConfig 在「节点选的模型或渠道已不可用」时会抛错。
                // 不接住它，异常会冲出整个调度循环——同一轮里排在后面的镜头一个都不提交，
                // 而且每轮都在同一个镜头上再抛一次，整批永远停摆，用户只看到「点了没反应」。
                let generationConfig;
                try {
                    generationConfig = confirmedBatchImageConfig(effectiveConfig, node, nodeById.get(batch.sourceNodeId), item.inputSnapshot) ?? buildGenerationConfig(effectiveConfig, node, generationMode);
                } catch (error) {
                    failBeforeSubmission(generationErrorMessage(error));
                    continue;
                }
                if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                    failBeforeSubmission(translate("canvasPage.batches.modelNotConfigured"));
                    continue;
                }
                const prompt = item.inputSnapshot?.prompt ?? nodeGenerationPrompt(node).trim();
                if (!prompt) {
                    failBeforeSubmission(translate("canvasPage.batches.promptEmpty"));
                    continue;
                }
                const controller = new AbortController();
                controllersRef.current.set(key, controller);
                updateBatch(batch.sourceNodeId, batch.id, (current) => withUpdatedItem(current, item.id, { status: "submitting", errorDetails: undefined, notSubmitted: undefined }));
                if (getActiveUserScope() !== batch.userScope) {
                    controller.abort();
                    controllersRef.current.delete(key);
                    failBatchesOutsideScope(getActiveUserScope());
                    continue;
                }
                void handleGenerateNode(node.id, generationMode, prompt, {
                    controller,
                    userScope: batch.userScope,
                    waitForTaskCapacity: true,
                    skipDuplicateConfirmation: true,
                    inputSnapshot: item.inputSnapshot,
                    onPreflightFailure: markNotSubmitted,
                    onCapacityDeferred: () => {
                        updateBatch(batch.sourceNodeId, batch.id, (current) => withUpdatedItem(current, item.id, { status: "waiting", errorDetails: undefined, notSubmitted: undefined }));
                    },
                    retryContext:
                        node.metadata?.retryOf && node.metadata.attemptGroupId && node.metadata.taskClientOperationId
                            ? { retryOf: node.metadata.retryOf, attemptGroupId: node.metadata.attemptGroupId, clientOperationId: node.metadata.taskClientOperationId }
                            : undefined,
                }).finally(() => {
                    controllersRef.current.delete(key);
                    reconcileBatches();
                });
            }
        } finally {
            schedulingRef.current = false;
        }
    }, [activeTaskLimit, effectiveConfig, failBatchesOutsideScope, handleGenerateNode, isAiConfigReady, nodesRef, projectId, projectLoaded, reconcileBatches, runOriginalTaskRetry, setNodes, updateBatch]);

    const retryFailedBatchItems = useCallback(
        (sourceNodeId: string, batchId: string, itemId?: string, originalTaskId?: string) => {
            const batch = findBatch(nodesRef.current, sourceNodeId, batchId);
            if (!batch) return;
            const bound = isBoundImageBatch(nodesRef.current.find((n) => n.id === sourceNodeId)?.type);
            const eligible = (current: CanvasNodeData[], item: CanvasGenerationBatchItem) => {
                if (!bound) return true;
                const source = current.find((n) => n.id === sourceNodeId);
                const row = source?.metadata?.batchTable?.rows.find((r) => r.id === item.rowId && r.enabled);
                if (!source || !row || batch.projectId !== projectId || batch.userScope !== getActiveUserScope() || !boundBatchInputsCurrent(source, current, connectionsRef.current)) return false;
                const screen = batchRowReceipt(
                    source,
                    row,
                    current.find((n) => n.id === item.nodeId),
                );
                return screen.state === "retry" && screen.itemId === item.id && screen.batchId === batchId;
            };
            const nodeById = new Map(nodesRef.current.map((node) => [node.id, node]));
            const failedItems = batch.items.filter((item) => item.status === "failed" && (!itemId || item.id === itemId));
            if (!failedItems.length) return message.info(translate("canvasPage.batches.nothingToRetry"));
            if (failedItems.some((item) => item.receiptUnconfirmed)) return message.warning("原任务提交回执待核对，请先查看任务中心");
            if (batch.mode === "batch_image" && failedItems.some((item) => nodeById.get(item.nodeId)?.metadata?.batchChildIds?.length)) {
                return message.info("请从图片组中的失败卡片更换模型或核对原任务");
            }
            if (bound && (!itemId || !failedItems.every((item) => (!originalTaskId || item.taskId === originalTaskId) && eligible(nodesRef.current, item)))) return message.warning("请先核对原任务和费用，不重复提交");
            const blockedItems = failedItems.filter((item) => {
                const node = nodeById.get(item.nodeId);
                return unchangedModeratedPrompt(node?.metadata, item.inputSnapshot?.prompt ?? (node ? nodeGenerationPrompt(node) : ""));
            });
            const retryableItems = failedItems.filter((item) => !blockedItems.includes(item));
            if (blockedItems.length)
                message.warning(blockedItems.some((item) => item.inputSnapshot) ? translate("canvasPage.batches.tasksBlocked", { count: blockedItems.length }) : translate("canvasPage.batches.shotsBlocked", { count: blockedItems.length }));
            if (!retryableItems.length) return;
            const retry = async () => {
                const retryContexts = new Map<string, Awaited<ReturnType<typeof createGenerationRetryContext>>>();
                await Promise.all(
                    retryableItems.map(async (item) => {
                        const retryNode = nodeById.get(item.nodeId);
                        if (originalTaskId || !retryNode?.metadata?.taskId) return;
                        retryContexts.set(item.nodeId, await createGenerationRetryContext(retryNode.metadata.taskId, retryNode.metadata.attemptGroupId));
                    }),
                );
                const retryItemIds = new Set(retryableItems.map((item) => item.id));
                const retryNodeIds = new Set(retryableItems.map((item) => item.nodeId));
                // 链接重试幂等键期间，另一点击、回执或账号切换可能已使这次确认失效。
                if (bound && !retryableItems.every((item) => eligible(nodesRef.current, item))) return;
                setNodes((current) =>
                    current.map((node) => {
                        if (node.id === sourceNodeId) {
                            const batches = (node.metadata?.generationBatches || []).map((currentBatch) => {
                                if (currentBatch.id !== batchId) return currentBatch;
                                const items: CanvasGenerationBatchItem[] = currentBatch.items.map((item) =>
                                    retryItemIds.has(item.id)
                                        ? { ...item, status: "waiting" as const, taskId: originalTaskId, retryOriginalTask: originalTaskId ? true : undefined, errorDetails: undefined, costUncertain: false, retryCount: item.retryCount + 1 }
                                        : item,
                                );
                                const nextBatch = { ...currentBatch, items, updatedAt: new Date().toISOString() };
                                return { ...nextBatch, status: generationBatchStatus(nextBatch) };
                            });
                            return { ...node, metadata: { ...node.metadata, generationBatches: batches } };
                        }
                        if (originalTaskId || !retryNodeIds.has(node.id)) return node;
                        const retryContext = retryContexts.get(node.id);
                        return {
                            ...node,
                            metadata: {
                                ...resetGenerationTaskMetadata(node.metadata),
                                ...(retryContext
                                    ? {
                                          retryOf: retryContext.retryOf,
                                          attemptGroupId: retryContext.attemptGroupId,
                                          taskClientOperationId: retryContext.clientOperationId,
                                      }
                                    : {}),
                            },
                        };
                    }),
                );
                message.success(retryableItems.some((item) => item.inputSnapshot) ? translate("canvasPage.batches.requeuedWithSnapshot", { count: retryableItems.length }) : translate("canvasPage.batches.requeued", { count: retryableItems.length }));
            };
            if (retryableItems.some((item) => item.costUncertain)) {
                modal.confirm({
                    title: translate("canvasPage.batches.uncertainTitle"),
                    content: translate("canvasPage.batches.uncertainContent"),
                    okText: translate("canvasPage.batches.retryAnyway"),
                    cancelText: translate("canvasPage.batches.notNow"),
                    onOk: retry,
                });
                return;
            }
            return retry().catch((error) => {
                message.error(generationErrorMessage(error));
            });
        },
        [message, modal, nodesRef, setNodes, projectId, connectionsRef],
    );

    const stopRemainingBatchItems = useCallback(
        (sourceNodeId: string, batchId: string) => {
            const batch = findBatch(nodesRef.current, sourceNodeId, batchId);
            if (!batch) return;
            const nodeById = new Map(nodesRef.current.map((node) => [node.id, node]));
            // 只允许停止还在本地等待队列中的项目。进入 submitting 后请求可能已经被服务端接收，
            // 即使前端尚未拿到 taskId 也不能再把它标成取消，避免隐藏已计费任务。
            const stoppableItems = batch.items.filter((item) => item.status === "waiting" && (item.retryOriginalTask || !nodeById.get(item.nodeId)?.metadata?.taskId));
            if (!stoppableItems.length) return message.info(translate("canvasPage.batches.nothingToStop"));
            modal.confirm({
                title: translate("canvasPage.batches.stopTitle"),
                content: translate("canvasPage.batches.stopContent", { count: stoppableItems.length }),
                okText: translate("canvasPage.batches.stopOk"),
                cancelText: translate("canvasPage.batches.keepGenerating"),
                okButtonProps: { danger: true },
                onOk: () => {
                    const latestNodeById = new Map(nodesRef.current.map((node) => [node.id, node]));
                    const latestBatch = findBatch(nodesRef.current, sourceNodeId, batchId);
                    const latestStoppableItems = latestBatch
                        ? latestBatch.items.filter((item) => item.status === "waiting" && stoppableItems.some((candidate) => candidate.id === item.id) && (item.retryOriginalTask || !latestNodeById.get(item.nodeId)?.metadata?.taskId))
                        : [];
                    const stoppableIds = new Set(latestStoppableItems.map((item) => item.id));
                    updateBatch(sourceNodeId, batchId, (current) => {
                        const items: CanvasGenerationBatchItem[] = current.items.map((item) =>
                            stoppableIds.has(item.id) ? { ...item, status: item.retryOriginalTask ? "failed" : "cancelled", retryOriginalTask: undefined, errorDetails: undefined } : item,
                        );
                        const nextBatch = { ...current, items, updatedAt: new Date().toISOString() };
                        return { ...nextBatch, status: generationBatchStatus(nextBatch) };
                    });
                },
            });
        },
        [message, modal, nodesRef, updateBatch],
    );

    useEffect(() => {
        if (!projectLoaded) return;
        reconcileBatches();
    }, [nodes, projectLoaded, reconcileBatches]);

    useEffect(() => {
        if (!projectLoaded) return;
        void scheduleWaitingItems();
        const timer = window.setInterval(() => {
            reconcileBatches();
            void scheduleWaitingItems();
        }, SCHEDULER_INTERVAL_MS);
        return () => window.clearInterval(timer);
    }, [projectLoaded, reconcileBatches, scheduleWaitingItems]);

    return {
        enqueueGenerationBatch,
        retryFailedBatchItems,
        stopRemainingBatchItems,
    };
}

function batchItemKey(batchId: string, itemId: string) {
    return `${batchId}:${itemId}`;
}

function itemChanged(item: CanvasGenerationBatchItem, patch: Partial<CanvasGenerationBatchItem>) {
    return Object.entries(patch).some(([key, value]) => item[key as keyof CanvasGenerationBatchItem] !== value);
}

function withUpdatedItem(batch: CanvasGenerationBatch, itemId: string, patch: Partial<CanvasGenerationBatchItem>) {
    const items = batch.items.map((item) => (item.id === itemId ? { ...item, ...patch } : item));
    const nextBatch = { ...batch, items, updatedAt: new Date().toISOString() };
    return { ...nextBatch, status: generationBatchStatus(nextBatch) };
}

function findBatch(nodes: CanvasNodeData[], sourceNodeId: string, batchId: string) {
    return nodes.find((node) => node.id === sourceNodeId)?.metadata?.generationBatches?.find((batch) => batch.id === batchId);
}

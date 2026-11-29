import type { Dispatch, SetStateAction } from "react";
import { commitCanvasGenerationResult } from "@/lib/canvas/canvas-generation-result";
import { canvasGenerationPromptMetadata } from "@/lib/canvas/canvas-generation-submission";
import { buildSourceImageLayerNodeResult, generationTaskNodeId } from "@/lib/canvas/canvas-generation-task-sync";
import { currentImageLayerOrderConfig, imageLayerRemovalPrompt } from "@/lib/canvas/canvas-image-layer-plan";
import {
    assertImageLayerPixelBudget,
    assertImageLayerReceipt,
    assertImageLayerRun,
    canContinueLayerRemoval,
    canReplayUnboundLayer,
    imageLayerRetryAction,
    isLayerRemovalStage,
    layerOrderReference,
    layerReceipt,
    layerStageOperationId,
    markImageLayerFailure,
    type ImageLayerRetryIntent,
} from "@/lib/canvas/canvas-image-layer-run.mjs";
import { imageLayerProviderMetadata } from "@/lib/canvas/canvas-image-layers";
import { buildImageGenerationMetadata, createGenerationRetryContext, nodeReferenceImage, resetGenerationTaskMetadata, runCanvasGenerationTaskToConsumer } from "@/lib/canvas/canvas-project-generation";
import { resourceIdFromStorageKey } from "@/services/api/resources";
import { queryGenerationTask, recoverGenerationTaskMedia, waitForGenerationTask, type GenerationTask } from "@/services/api/task-center";
import { prepareCanvasMediaNodeAsset } from "@/services/canvas-generation-consumer";
import { extractImageLayerFromSource } from "@/services/canvas-image-layer-source";
import { runGenerationConsumer } from "@/services/generation-consumer-lifecycle";
import type { CanvasConnection, CanvasNodeData } from "@/types/canvas";

type LayerOrderOptions = {
    projectId: string;
    intent?: ImageLayerRetryIntent;
    signal: AbortSignal;
    nodesRef: { current: CanvasNodeData[] };
    connectionsRef: { current: CanvasConnection[] };
    setNodes: Dispatch<SetStateAction<CanvasNodeData[]>>;
    bindGenerationTask(id: string, task: GenerationTask): void;
    applyGenerationTaskResult(id: string, task: GenerationTask): Promise<void>;
};

/** 首次、丢回执重放与明确失败后的重试都从已确认的拆层计划构造同一份请求。 */
export async function runCanvasImageLayerOrder(node: CanvasNodeData, { projectId, intent, signal, nodesRef, connectionsRef, setNodes, bindGenerationTask, applyGenerationTaskResult }: LayerOrderOptions) {
    const meta = node.metadata!;
    const layer = meta.layerExtraction;
    const split = layer ?? meta.layerDecomposition!;
    const current = () => nodesRef.current.find((item) => item.id === node.id);
    const receipt = layerReceipt(meta.taskId, current);
    const check = (id?: string) => {
        signal.throwIfAborted();
        receipt.check(id);
    };
    const consume = async (task: GenerationTask) => {
        check(task.id);
        await applyGenerationTaskResult(node.id, task);
        check(task.id);
    };
    try {
        check();
        const original = receipt.id ? await queryGenerationTask(receipt.id, { signal }) : undefined;
        check();
        const nextStage = layer?.phase === "background-removal-required";
        if ((intent || isLayerRemovalStage(layer, meta.taskId)) && !original) throw new Error("缺少可核对的阶段原单，未提交新订单");
        if (original) {
            assertImageLayerReceipt(original, receipt.id!, projectId, node.id, generationTaskNodeId(original));
            const action = imageLayerRetryAction(original, split, intent);
            if (action === "review") throw new Error("原单已取消，或提交、保存、费用状态尚待核对；不会另发生成订单");
            if (action !== "submit") {
                const bind = (task: GenerationTask) => {
                    check(task.id);
                    assertImageLayerReceipt(task, original.id, projectId, node.id, generationTaskNodeId(task));
                    bindGenerationTask(node.id, task);
                };
                const initialTask = action === "recover" ? await recoverGenerationTaskMedia(original.id) : original;
                bind(initialTask);
                const completed = initialTask.status === "succeeded" ? initialTask : await waitForGenerationTask(initialTask.id, { initialTask, signal, timeoutMs: 25 * 60_000, onTaskUpdate: bind });
                assertImageLayerReceipt(completed, original.id, projectId, node.id, generationTaskNodeId(completed));
                await consume(completed);
                return receipt.id;
            }
        }

        const groupId = layer?.groupId ?? node.id;
        const group = nodesRef.current.find((item) => item.id === groupId)?.metadata;
        const workflow = group?.imageLayerWorkflow;
        const sourceNode = nodesRef.current.find((item) => item.id === split.sourceNodeId);
        const source = sourceNode && nodeReferenceImage(sourceNode);
        if (!source || !split.canvas) throw new Error("拆分原件或原图尺寸缺失，请重新打开拆分");
        const stored = split.source ?? (!layer && meta.references?.length === 1 && meta.references[0] === (source.storageKey || source.dataUrl) ? source : undefined);
        if (!stored) throw new Error("找不到已确认的拆分原件，请重新打开拆分");
        const run = { sourceId: split.sourceNodeId, storageKey: stored.storageKey, dataUrl: stored.dataUrl, groupId, binding: workflow?.psdInput };
        const checkInput = () => {
            check();
            assertImageLayerRun(run, nodesRef.current, connectionsRef.current, layer && node.id);
        };
        checkInput();
        if (layer?.strategy && layer.strategy.method !== "generate") {
            if (original) throw new Error("原图裁取层不应绑定模型订单，请核对原单");
            const strategy = layer.strategy;
            await runGenerationConsumer(signal, async (consumerSignal) => {
                const image = await extractImageLayerFromSource(source, strategy, split.canvas);
                checkInput();
                const result = await buildSourceImageLayerNodeResult(node, image, consumerSignal);
                const completed = await prepareCanvasMediaNodeAsset(projectId, result, consumerSignal);
                consumerSignal.throwIfAborted();
                checkInput();
                setNodes((items) => commitCanvasGenerationResult(items, node, completed, ""));
            });
            return;
        }
        if (!original && !canReplayUnboundLayer(meta, workflow?.stageOrders)) throw new Error("缺少可核对的原单回执，请先到任务中心核对；未另发生成订单");

        const removing = isLayerRemovalStage(layer, original?.id);
        const stage = removing ? "remove-background" : layer ? "extract" : "decompose";
        const plan = group?.experimentalLayerPlan?.requests.find((item) => item.nodeId === node.id);
        const order = workflow?.order;
        const settings = removing ? layer?.removalSettings : (order?.settings ?? meta);
        if (!settings?.model || (nextStage && !workflow?.stageOrders)) throw new Error("缺少已确认的阶段型号或规格，请核对原单；不会自动换型号");
        const canvas = split.canvas;
        const total = workflow?.total;
        assertImageLayerPixelBudget(canvas, total, Boolean(run.binding));
        const config = currentImageLayerOrderConfig(settings, canvas, !layer);
        config.transparentBackground = layer ? (layer.index > 0 ? "true" : "false") : settings.transparentBackground || "false";
        const input = removing ? layer?.removalSource : (order?.reference ?? { ...stored, mimeType: source.type });
        if (!resourceIdFromStorageKey(input?.storageKey)) throw new Error("拆层参考图没有已登记的原件，不能重放订单");
        const reference = layerOrderReference(removing ? node.id : split.sourceNodeId, input);
        const prompt = removing ? plan && imageLayerRemovalPrompt(plan.target) : (plan?.generation?.prompt ?? order?.prompt ?? meta.prompt);
        if (!prompt?.trim()) throw new Error("缺少本阶段已确认的提示词");
        const beforeTaskCreate = () => {
            checkInput();
            const liveMeta = current()?.metadata;
            const live = liveMeta?.layerExtraction;
            if (nodesRef.current.find((item) => item.id === groupId)?.metadata?.imageLayerWorkflow?.total !== total) throw new Error("拆分计划层数已变化，请重新确认");
            if (
                live?.phase !== layer?.phase ||
                (removing &&
                    (intent !== "remove-background" || !canContinueLayerRemoval(liveMeta) || live?.extractionTaskId !== layer?.extractionTaskId || live?.backgroundRemovalModel !== config.model || live?.removalSource?.storageKey !== reference.storageKey))
            )
                throw new Error("去背景授权、提取原件或阶段已变化，请重新确认");
            currentImageLayerOrderConfig(settings, canvas, !layer);
        };
        const context = original && !nextStage ? await createGenerationRetryContext(original.id, original.attemptGroupId || meta.attemptGroupId) : { clientOperationId: await layerStageOperationId(projectId, node.id, stage, layer?.extractionTaskId) };
        beforeTaskCreate();
        await runCanvasGenerationTaskToConsumer(
            {
                projectId,
                nodeId: node.id,
                mode: "image",
                prompt,
                config,
                referenceImages: [reference],
                signal,
                beforeTaskCreate,
                ...context,
                metadata: {
                    sourceNodeId: split.sourceNodeId,
                    ...(layer ? { edit: removing ? "layer-background-removal" : "layer-extraction", ...imageLayerProviderMetadata(config, layer.index) } : { edit: "layer-decomposition", layerDecomposition: true }),
                },
            },
            {
                bindTask: (task) => {
                    signal.throwIfAborted();
                    receipt.bind(task.id, (first) => {
                        if (first)
                            setNodes((items) =>
                                items.map((item) =>
                                    item.id !== node.id
                                        ? item
                                        : {
                                              ...item,
                                              metadata: {
                                                  ...resetGenerationTaskMetadata(item.metadata, "loading"),
                                                  ...buildImageGenerationMetadata("edit", config, 1, [reference]),
                                                  ...canvasGenerationPromptMetadata(prompt, prompt),
                                                  taskId: task.id,
                                                  ...(layer
                                                      ? { layerExtraction: { ...layer, phase: removing ? "remove-background" : "extract", rejectedTaskId: undefined, ...(!removing ? { extractionTaskId: undefined, removalSource: undefined } : {}) } }
                                                      : { layerDecomposition: { ...split, rejectedTaskId: undefined } }),
                                              },
                                          },
                                ),
                            );
                        bindGenerationTask(node.id, task);
                    });
                },
                consumeTask: consume,
            },
        );
        check();
        return receipt.id;
    } catch (error) {
        if (!signal.aborted) setNodes((items) => items.map((item) => (item.id === node.id ? markImageLayerFailure(item, receipt.id, error) : item)));
        throw error;
    }
}

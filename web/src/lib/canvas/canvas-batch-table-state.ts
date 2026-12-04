import { nanoid } from "nanoid";

import { NODE_DEFAULT_SIZE } from "@/constant/canvas";
import type { BatchGenerationSettings } from "@/components/canvas/batch-generation-settings-dialog";
import type { Asset } from "@/stores/use-asset-store";
import type { AiConfig } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasBatchRow, type CanvasBatchTableData, type CanvasConnection, type CanvasGenerationBatchItem, type CanvasNodeData } from "@/types/canvas";
import { createCanvasBatchInputSnapshot } from "./canvas-batch-input-snapshot";
import { batchRowInputSignature } from "./canvas-batch-references";
import { batchGenerationRows, batchOperationLabel, batchPromptForRow, batchRowReady, isBoundImageBatch } from "./canvas-batch-table";
import { DETAIL_PAGE_ALL_SLOTS } from "./product-detail-page";
import { boundBatchInputsCurrent, failedBatchRow, type FailedBatchRow } from "./canvas-batch-receipt";
import { isFashionBatchType } from "./fashion-batch";
import { isStudioModel, studioTools, studioViews } from "./commerce-studio";
import { batchImageNeeds, freezePrintInput, freezeStudioSettings } from "./commerce-image-edits.mjs";
import { batchRowsOwnImageCount, confirmedBatchImageConfig, reviewBatchImageOrder } from "./canvas-batch-image-model";
import { assertConfirmedImageRequestSpec } from "../image-request-size.mjs";
import { createCanvasNode } from "./canvas-project-domain";
import { findAvailableGenerationGroupPosition } from "./canvas-generation-layout";
import { assertCanvasImageReferenceLimit, resetGenerationTaskMetadata } from "./canvas-project-generation";

export type CanvasBatchGenerationTarget = Pick<CanvasGenerationBatchItem, "rowId" | "nodeId" | "inputSnapshot">;

function sameIds(before: string[] | undefined, after: string[] | undefined) {
    return (before?.length || 0) === (after?.length || 0) && (before || []).every((id, index) => id === after?.[index]);
}

/** Preserve completed results while marking changes to the inputs they were generated from. */
export function patchCanvasBatchTableData(previous: CanvasBatchTableData | undefined, patch: Partial<CanvasBatchTableData>): CanvasBatchTableData {
    const previousRows = new Map(previous?.rows.map((row) => [row.id, row]));
    const table = { operation: "try_on" as const, concurrency: 10, rows: [], ...previous, ...patch };
    if (patch.generationSettings) table.generationSettings = { ...previous?.generationSettings, ...patch.generationSettings };
    const rows = table.rows.map((row) => {
        const old = previousRows.get(row.id);
        const changed = old?.prompt !== row.prompt || previous?.globalPrompt !== table.globalPrompt || previous?.operation !== table.operation || !sameIds(old?.inputNodeIds, row.inputNodeIds) || !sameIds(old?.textNodeIds, row.textNodeIds);
        return row.outputNodeId && changed ? { ...row, inputChanged: true } : row;
    });
    return { ...table, rows };
}

/** Build and validate the complete candidate before the editor publishes any output or row changes. */
export function prepareCanvasBatchTableGeneration({
    nodes,
    connections,
    sourceNodeId,
    rows,
    config,
    settings,
    assets,
    replacement,
}: {
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    sourceNodeId: string;
    rows: CanvasBatchRow[];
    config: AiConfig;
    settings: BatchGenerationSettings;
    assets: Asset[];
    replacement?: FailedBatchRow;
}) {
    const sourceNode = nodes.find((node) => node.id === sourceNodeId);
    const table = sourceNode?.metadata?.batchTable;
    if (!sourceNode || !table || sourceNode.metadata?.locked) throw new Error("批量创作表已变化或锁定，请重新选择");
    const detail = sourceNode.type === CanvasNodeType.ProductDetailPage;
    const bound = isBoundImageBatch(sourceNode.type);
    if (bound || replacement) {
        if (!boundBatchInputsCurrent(sourceNode, nodes, connections)) throw new Error("原图已断开或换版，请重新核对");
    }
    const inputNodes = new Map(nodes.map((node) => [node.id, node]));
    if (replacement) {
        const row = table.rows.find((candidate) => candidate.id === replacement.rowId);
        if (!row || !batchRowReady(row, table, inputNodes) || JSON.stringify(failedBatchRow(sourceNode, row, inputNodes)) !== JSON.stringify(replacement)) throw new Error("原结果或任务状态已变化，请重新打开模型设置");
        rows = [row];
    } else if (bound) {
        const current = batchGenerationRows(
            sourceNode,
            nodes,
            rows.map((row) => row.id),
        );
        if (!current.length || current.length !== rows.length) throw new Error("所选行已提交或不再是可生成的草稿");
        rows = current;
    }
    const imageSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
    const nextNodes = [...nodes];
    let nextConnections = [...connections];
    const outputByRowId = new Map<string, string>();
    const lastResultSignatureByRowId = new Map<string, string | undefined>();
    const targets: CanvasBatchGenerationTarget[] = [];
    const count = batchRowsOwnImageCount(sourceNode.type) ? "1" : replacement ? String(replacement.count) : settings.count;
    const selection = freezeStudioSettings({ ...settings, count }, true);
    const model = selection.model;
    const mergedConfig = { ...config, ...selection, taskWorkflowProvider: "model" as const };
    const needs = batchImageNeeds(sourceNode.type, rows);
    const review = reviewBatchImageOrder(mergedConfig, needs);
    if (!review.spec) throw new Error(review.issue);
    assertConfirmedImageRequestSpec(settings.spec, review.spec);

    const angleViews = table.studioOptions?.views ?? (["front", "threeQuarter", "side"] as const);
    rows.forEach((row, index) => {
        const slot = detail ? DETAIL_PAGE_ALL_SLOTS.find((item) => item.id === row.id || row.id.startsWith(`${item.id}:`)) : undefined;
        const customSlotTitle = detail ? row.cells?.slotTitle?.trim() : "";
        const positionIndex = bound ? table.rows.indexOf(row) : index;
        const title = detail
            ? `${positionIndex + 1} · ${customSlotTitle || slot?.title || `第 ${positionIndex + 1} 屏`}`
            : isStudioModel(sourceNode.type)
              ? `${studioTools[sourceNode.type].title} · ${sourceNode.type === "studio-angles" ? studioViews[angleViews[positionIndex % Math.max(1, angleViews.length)]] : positionIndex + 1}`
              : isFashionBatchType(sourceNode.type)
                ? `${sourceNode.type === CanvasNodeType.PoseVariation ? "姿势" : sourceNode.type === CanvasNodeType.ActionVariation ? "动作关键帧" : "模特"} ${positionIndex + 1}`
                : `${batchOperationLabel(table.operation)} · ${index + 1}`;
        const existingIndex = row.outputNodeId && !replacement?.preserveOutput ? nextNodes.findIndex((node) => node.id === row.outputNodeId && node.type === CanvasNodeType.Image) : -1;
        const existingOutput = existingIndex >= 0 ? nextNodes[existingIndex] : undefined;
        lastResultSignatureByRowId.set(row.id, existingOutput?.metadata?.batchResultInputSignature || row.generatedInputSignature);
        const studioHeroCopy = sourceNode.type === "studio-hero" ? table.studioOptions?.brief?.trim() : undefined;
        const prompt = studioHeroCopy
            ? `以图1的商品为主体生成一张清晰的电商主图照片。完整呈现商品，保留商品本身的颜色、结构、材质和印字。背景简洁，光线自然，主体四周留出空间。构图可以突出这些已核实的卖点：${studioHeroCopy}。\n只输出商品照片。海报标题和卖点文案会在后续排版时添加，画面中请移除参考图原有的广告文字，避免任何新增文字、标注和水印。`
            : batchPromptForRow(table, row).trim();
        const metadata = {
            ...(existingIndex >= 0 ? resetGenerationTaskMetadata(nextNodes[existingIndex].metadata) : {}),
            generationSpec: undefined,
            logicalModelId: undefined,
            channelId: undefined,
            channelModelKey: undefined,
            prompt,
            composerContent: [
                prompt,
                ...(row.textNodeIds || []).map((textNodeId) => {
                    const textNode = inputNodes.get(textNodeId);
                    return textNode?.metadata?.content || textNode?.metadata?.prompt || "";
                }),
            ]
                .filter(Boolean)
                .join("\n\n"),
            model,
            studioHeroCopy,
            ...(sourceNode.type === "print-extraction" && { printInput: freezePrintInput(inputNodes.get(row.inputNodeIds[0]), table.studioOptions?.printRegion) }),
            size: mergedConfig.size,
            imageResolution: mergedConfig.imageResolution,
            imageParameters: selection.imageParameters,
            quality: mergedConfig.quality,
            transparentBackground: mergedConfig.transparentBackground,
            count: Number(selection.count),
            generationMode: "image" as const,
            generationType: "edit" as const,
            workflowKind: "final" as const,
            workflowTitle: bound ? title : `${batchOperationLabel(table.operation)}任务 ${index + 1}`,
            ...(bound ? { manualTitle: true, hidePrompt: true } : {}),
            status: "loading" as const,
            taskStatus: "queued" as const,
            taskCreatedAt: new Date().toISOString(),
            batchSourceNodeId: sourceNodeId,
            functionResultKind: sourceNode.type,
            batchRowId: row.id,
            batchOperation: table.operation,
            batchInputNodeIds: row.inputNodeIds,
            generationResultPlacement: "replace-node" as const,
            batchInputSignature: batchRowInputSignature(table, row, inputNodes),
            batchResultInputSignature: undefined,
            cameraControl: settings.cameraControl,
        };
        let output: CanvasNodeData;
        if (existingIndex >= 0) {
            output = { ...nextNodes[existingIndex], metadata };
        } else {
            const outputPosition = { x: sourceNode.position.x + sourceNode.width + 120, y: sourceNode.position.y + positionIndex * (imageSpec.height + 32) };
            const availablePosition = replacement?.preserveOutput ? findAvailableGenerationGroupPosition(nextNodes, outputPosition, imageSpec) : outputPosition;
            const baseX = availablePosition.x + imageSpec.width / 2;
            const baseY = availablePosition.y + imageSpec.height / 2;
            const siblingOutputs = nextNodes.filter((n) => n.type === CanvasNodeType.Image && n.metadata?.batchSourceNodeId === sourceNode.id);
            const occupied = (x: number, y: number) => siblingOutputs.some((n) => Math.abs(n.position.x + n.width / 2 - x) < imageSpec.width * 0.65 && Math.abs(n.position.y + n.height / 2 - y) < imageSpec.height * 0.65);
            let targetX = baseX;
            let targetY = baseY;
            let step = 0;
            while (occupied(targetX, targetY) && step < 40) {
                step += 1;
                const col = Math.floor(step / 4);
                const rowSlot = step % 4;
                targetX = baseX + col * (imageSpec.width + 44);
                targetY = sourceNode.position.y + (positionIndex + rowSlot) * (imageSpec.height + 32) + imageSpec.height / 2;
            }
            output = createCanvasNode(CanvasNodeType.Image, { x: targetX, y: targetY }, metadata);
        }
        output.title = title;
        if (existingIndex >= 0) nextNodes[existingIndex] = output;
        else nextNodes.push(output);
        nextConnections = nextConnections.filter((connection) => connection.toNodeId !== output.id);
        row.inputNodeIds.filter(Boolean).forEach((inputNodeId) => nextConnections.push({ id: nanoid(), fromNodeId: inputNodeId, toNodeId: output.id }));
        nextConnections.push({ id: nanoid(), fromNodeId: sourceNode.id, toNodeId: output.id, relation: "batch-output", storyboardRowId: row.id });
        outputByRowId.set(row.id, output.id);
        targets.push({ rowId: row.id, nodeId: output.id });
    });
    const sourceIndex = nextNodes.findIndex((node) => node.id === sourceNode.id);
    const { spec: _spec, ...confirmedSettings } = settings;
    const generationSettings = replacement ? { ...confirmedSettings, count: table.generationSettings?.count } : confirmedSettings;
    nextNodes[sourceIndex] = {
        ...sourceNode,
        metadata: {
            ...sourceNode.metadata,
            batchTable: { ...table, generationSettings, rows: table.rows.map((row) => (outputByRowId.has(row.id) ? { ...row, outputNodeId: outputByRowId.get(row.id), generatedInputSignature: lastResultSignatureByRowId.get(row.id) } : row)) },
        },
    };
    const nodeById = new Map(nextNodes.map((node) => [node.id, node]));
    // A failure in any row discards this candidate, including previously prepared rows.
    const preparedTargets = targets.map((target, i) => {
        const output = nodeById.get(target.nodeId)!;
        const inputSnapshot = createCanvasBatchInputSnapshot(output, nextNodes, nextConnections, assets);
        inputSnapshot.studioSettings = { ...selection };
        inputSnapshot.studioSpec = structuredClone(settings.spec);
        if (bound) {
            if (output.metadata?.printInput) inputSnapshot.printInput = structuredClone(output.metadata.printInput);
            const refs = inputSnapshot.context.referenceImages;
            if (refs.length !== rows[i].inputNodeIds.length || !refs.every((ref, index) => ref.id === rows[i].inputNodeIds[index] && ref.storageKey === inputNodes.get(ref.id)?.metadata?.storageKey)) throw new Error("参考图必须与已确认的原件及图序一致");
            assertCanvasImageReferenceLimit({ ...mergedConfig, model, taskWorkflowProvider: "model" }, refs);
        }
        confirmedBatchImageConfig(config, output, nextNodes[sourceIndex], inputSnapshot);
        return { ...target, inputSnapshot };
    });
    return { nodes: nextNodes, connections: nextConnections, targets: preparedTargets };
}

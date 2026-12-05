import { resourceFileUrl, resourceIdFromStorageKey } from "@/services/api/resources";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";
import { findAvailableGenerationGroupPosition } from "./canvas-generation-layout";
import { fitImageNodeSize } from "./canvas-node-size";
import { createCanvasNode } from "./canvas-project-domain";
import { assertPixelSize } from "./image-operation-plan";
import { printExtractionSignature, printSourceKey } from "./print-extraction";

/** 取出的是当次保存的成品快照；改原图、重新提取或改结果图都不能覆盖此前的图片。 */
export function resolvePrintResultImage(nodes: CanvasNodeData[], connections: CanvasConnection[], toolId: string, expectedKey: string): CanvasNodeData {
    const tool = nodes.find((n) => n.id === toolId && n.type === CanvasNodeType.PrintExtraction);
    const meta = tool?.metadata;
    const draft = meta?.printExtraction;
    const resourceId = resourceIdFromStorageKey(expectedKey);
    if (!tool || meta?.locked || !draft || !resourceId || meta.storageKey !== expectedKey || meta.mimeType !== "image/png" || !meta.naturalWidth || !meta.naturalHeight) throw new Error("请先保存当前印花 PNG，并解锁节点");
    const inputs = new Set(connections.filter((c) => c.toNodeId === toolId && c.relation !== "batch-output").map((c) => c.fromNodeId));
    const input = inputs.size === 1 ? nodes.find((n) => inputs.has(n.id) && n.type === CanvasNodeType.Image) : undefined;
    if (!input || !draft.source || draft.source !== printSourceKey(input.id, input.metadata?.storageKey, input.metadata?.content) || meta.printExtractionResult !== printExtractionSignature(draft)) throw new Error("印花输入或设置已变更，请重新提取并保存");
    assertPixelSize({ width: meta.naturalWidth, height: meta.naturalHeight });
    const existing = nodes.find((n) => n.type === CanvasNodeType.Image && n.metadata?.copiedFromNodeId === toolId && n.metadata.storageKey === expectedKey && n.metadata.workflowKind !== "character");
    if (existing) return existing;
    const size = fitImageNodeSize(meta.naturalWidth, meta.naturalHeight);
    const position = findAvailableGenerationGroupPosition(nodes, { x: tool.position.x + tool.width + 64, y: tool.position.y }, size);
    const node = createCanvasNode(CanvasNodeType.Image, position, {
        copiedFromNodeId: tool.id,
        functionResultKind: tool.type,
        status: "success",
        content: resourceFileUrl(resourceId),
        storageKey: expectedKey,
        naturalWidth: meta.naturalWidth,
        naturalHeight: meta.naturalHeight,
        bytes: meta.bytes,
        mimeType: "image/png",
    });
    return { ...node, ...size, position, title: `${tool.title} · PNG` };
}

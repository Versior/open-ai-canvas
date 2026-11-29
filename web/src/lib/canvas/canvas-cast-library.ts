import { nanoid } from "nanoid";
import { CanvasNodeType as T, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";
import type { AiConfig } from "@/stores/use-config-store";
import { canvasConnectionError } from "./canvas-connection-policy";
import { findAvailableGenerationGroupPosition } from "./canvas-generation-layout";
import { getNodeMaxInputCount } from "./node-registry";
import { isFashionBatchType, isFashionOriginal, MAX_FASHION_VARIANTS } from "./fashion-batch";

export type CastLibrary = "model" | "pose";

/** A picker only owns the wire for its explicit role. Replacing that wire leaves the old photo on the canvas. */
export function canvasCastSlot(node: CanvasNodeData, library: CastLibrary, inputs: CanvasNodeData[]) {
    const { type, metadata: m } = node,
        table = m?.batchTable,
        o = table?.studioOptions;
    const fixed = type === T.PoseVariation || type === T.ActionVariation;
    const multiple = (fixed && library === "pose") || (type === T.MultiModel && library === "model");
    if (!multiple && !(library === "model" && (fixed || type === T.ModelTryOn || type === "studio-try-on" || type === "studio-recast" || type === T.StudioFaceSwap)) && type !== "studio-on-model") return;
    const roles = [table?.poseSubjectId, table?.multiModel?.garmentId, m?.tryOnPersonId, o?.leadId, o?.modelId, o?.poseId];
    const bound = multiple ? undefined : fixed ? table?.poseSubjectId : type === T.ModelTryOn ? m?.tryOnPersonId : library === "model" ? o?.modelId : o?.poseId;
    const replace = inputs.find((n) => n.id === bound)?.id;
    const capacity = (getNodeMaxInputCount(type) || 0) - inputs.length + Number(!!replace);
    const limit = m?.locked || table?.rows.length ? 0 : Math.max(0, Math.min(multiple ? MAX_FASHION_VARIANTS : 1, capacity));
    return { limit, replace, roles };
}

export function canvasCastRequest(node: CanvasNodeData, library: CastLibrary, inputs: CanvasNodeData[]) {
    const slot = canvasCastSlot(node, library, inputs);
    if (!slot?.limit || !inputs.every(isFashionOriginal)) throw Error("当前节点或输入已变化，请检查原图和剩余位置");
    return { id: node.id, type: node.type, library, limit: slot.limit, replace: slot.replace, signature: JSON.stringify([slot.roles, inputs.map((n) => [n.id, n.metadata?.storageKey])]) };
}

export function connectCanvasCast(request: ReturnType<typeof canvasCastRequest>, nodes: CanvasNodeData[], connections: CanvasConnection[], images: CanvasNodeData[], config: AiConfig) {
    const target = nodes.find((n) => n.id === request.id);
    if (!target || target.type !== request.type) throw Error("目标节点已变化，请重新打开图库");
    const incoming = connections.filter((e) => e.toNodeId === target.id && e.relation !== "batch-output");
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const inputs = incoming.map((e) => byId.get(e.fromNodeId)).filter((n): n is CanvasNodeData => !!n);
    const current = canvasCastRequest(target, request.library, inputs);
    if (inputs.length !== incoming.length || current.signature !== request.signature || !images.length || images.length > current.limit) throw Error("输入或剩余位置已变化，请重新选择");
    const nextNodes = [...nodes],
        edges = connections.filter((e) => !(e.toNodeId === target.id && e.fromNodeId === current.replace));
    for (const image of images) {
        if (!isFashionOriginal(image) || nextNodes.some((n) => n.id === image.id)) throw Error("需要不同的图片原件");
        const edge = { id: nanoid(), fromNodeId: image.id, toNodeId: target.id };
        const issue = canvasConnectionError(config, [...nextNodes, image], edges, edge);
        if (issue) throw Error(issue);
        const position = findAvailableGenerationGroupPosition(nextNodes, { x: target.position.x - image.width - 64, y: target.position.y }, image);
        nextNodes.push({ ...image, position });
        edges.push(edge);
    }
    const id = images[0].id,
        m = { ...target.metadata },
        t = m.batchTable;
    if (target.type === T.ModelTryOn) m.tryOnPersonId = id;
    else if (isFashionBatchType(target.type)) {
        if (target.type !== T.MultiModel && request.library === "model" && t) m.batchTable = { ...t, poseSubjectId: id };
    } else if (t) {
        const o = { ...t.studioOptions, [request.library === "model" ? "modelId" : "poseId"]: id, consent: false };
        if (target.type === "studio-try-on") o.leadId = id;
        m.batchTable = { ...t, studioOptions: o };
    }
    nextNodes[nextNodes.indexOf(target)] = { ...target, metadata: m };
    return { nodes: nextNodes, connections: edges };
}

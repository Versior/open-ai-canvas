import { CanvasNodeType, type CanvasNodeData, type CanvasNodeTypeId } from "@/types/canvas";

/** 已有媒体但没有生成配置的图片是输入素材，不提供原地生成入口。 */
export function isCanvasImageSourceNode(node: CanvasNodeData | null | undefined): boolean {
    if (node?.type === CanvasNodeType.Image && node.metadata?.fileUpload) return true;
    return (
        node?.type === CanvasNodeType.Image && Boolean(node.metadata?.content) && !node.metadata?.generationType && !node.metadata?.taskId && !node.metadata?.generationResultPlacement && !node.metadata?.copiedFromNodeId && !node.metadata?.versionOfNodeId
    );
}

export type CanvasNodeLookup = readonly CanvasNodeData[] | ReadonlyMap<string, CanvasNodeData>;

function findNode(id: string | undefined, nodes?: CanvasNodeLookup) {
    if (!id || !nodes) return;
    return "get" in nodes ? nodes.get(id) : nodes.find((candidate) => candidate.id === id);
}

function directFunctionImageResultKind(node: CanvasNodeData | null | undefined, nodes?: CanvasNodeLookup): CanvasNodeTypeId | undefined {
    if (node?.type !== CanvasNodeType.Image) return;
    const meta = node.metadata;
    if (meta?.functionResultKind) return meta.functionResultKind;
    if (meta?.batchSourceNodeId && meta.batchRowId) return CanvasNodeType.BatchTable;
    if (meta?.transferNodeId) return CanvasNodeType.ObjectTransfer;
    if (meta?.tryOnNodeId) return CanvasNodeType.ModelTryOn;
    if (meta?.imageLayerWorkflow?.psdInput) return CanvasNodeType.StudioPsd;
    if (meta?.mimeType === "image/png" && findNode(meta.copiedFromNodeId, nodes)?.type === CanvasNodeType.PrintExtraction) return CanvasNodeType.PrintExtraction;
}

function knownFunctionImageResultKind(node: CanvasNodeData, nodes?: CanvasNodeLookup): CanvasNodeTypeId | undefined {
    const direct = directFunctionImageResultKind(node, nodes);
    if (direct) return direct;
    const root = findNode(node.metadata?.batchRootId, nodes);
    if (root?.metadata?.batchChildIds?.includes(node.id)) return directFunctionImageResultKind(root, nodes);
}

export function canvasFunctionImageResultKind(node: CanvasNodeData | null | undefined, nodes?: CanvasNodeLookup): CanvasNodeTypeId | undefined {
    if (node?.type !== CanvasNodeType.Image) return;
    const known = knownFunctionImageResultKind(node, nodes);
    const storageKey = node.metadata?.storageKey;
    let sourceId = node.metadata?.copiedFromNodeId;
    if (known || !nodes || !storageKey || !sourceId) return known;

    // 旧副本只记录上一个节点；重新出图后仍可能有复制关系，所以每一步都核对原件。
    const visited = new Set([node.id]);
    while (sourceId && !visited.has(sourceId)) {
        const source = findNode(sourceId, nodes);
        if (source?.type !== CanvasNodeType.Image) return;
        const meta = source.metadata;
        if (meta?.storageKey !== storageKey && !meta?.mediaVersions?.some(({ media }) => media.storageKey === storageKey)) return;
        const kind = knownFunctionImageResultKind(source, nodes);
        if (kind) return kind;
        visited.add(sourceId);
        sourceId = meta?.copiedFromNodeId;
    }
}

/** 功能产出图保存订单参数供恢复，编辑入口在创建它的功能节点。 */
export function isCanvasFunctionImageResult(node: CanvasNodeData | null | undefined, nodes?: CanvasNodeLookup): boolean {
    return Boolean(canvasFunctionImageResultKind(node, nodes));
}

export function createPortraitTextureNode(source: CanvasNodeData, id: string): CanvasNodeData {
    return {
        id,
        type: CanvasNodeType.Image,
        title: `${source.title || "图片"} · 人物质感`,
        position: { x: source.position.x + source.width + 96, y: source.position.y },
        width: source.width,
        height: source.height,
        metadata: {
            prompt: "@图片1",
            composerContent: "@图片1",
            generationType: "edit",
            portraitTexture: source.metadata?.portraitTexture,
        },
    };
}
export function createNineGridNode(source: CanvasNodeData, id: string, toolId: number, label: string, type: string, icon: string): CanvasNodeData {
    return {
        id,
        type: CanvasNodeType.Image,
        title: `${source.title || "图片"} · ${label}`,
        position: { x: source.position.x + source.width + 96, y: source.position.y },
        width: source.width,
        height: source.height,
        metadata: {
            prompt: `@[node:${source.id}] @[tool:${type}:${toolId}:${encodeURIComponent(label)}:${icon}]`,
            composerContent: `@[node:${source.id}] @[tool:${type}:${toolId}:${encodeURIComponent(label)}:${icon}]`,
            generationType: "edit",
        },
    };
}

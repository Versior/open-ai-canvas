import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

/** 已有媒体但没有生成配置的图片是输入素材，不提供原地生成入口。 */
export function isCanvasImageSourceNode(node: CanvasNodeData | null | undefined): boolean {
    if (node?.type === CanvasNodeType.Image && node.metadata?.fileUpload) return true;
    return (
        node?.type === CanvasNodeType.Image && Boolean(node.metadata?.content) && !node.metadata?.generationType && !node.metadata?.taskId && !node.metadata?.generationResultPlacement && !node.metadata?.copiedFromNodeId && !node.metadata?.versionOfNodeId
    );
}

/** 功能产出图保存订单参数供恢复，编辑入口在创建它的功能节点。 */
export function isCanvasFunctionImageResult(node: CanvasNodeData | null | undefined, nodes?: readonly CanvasNodeData[]): boolean {
    if (node?.type !== CanvasNodeType.Image) return false;
    const meta = node.metadata;
    if (meta?.functionResultKind || (meta?.batchSourceNodeId && meta.batchRowId) || meta?.transferNodeId || meta?.tryOnNodeId) return true;
    if (meta?.copiedFromNodeId && meta.mimeType === "image/png" && nodes?.some((source) => source.id === meta.copiedFromNodeId && source.type === CanvasNodeType.PrintExtraction)) return true;
    const root = meta?.batchRootId ? nodes?.find((candidate) => candidate.id === meta.batchRootId) : undefined;
    return Boolean(root?.metadata?.batchChildIds?.includes(node.id) && isCanvasFunctionImageResult(root));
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

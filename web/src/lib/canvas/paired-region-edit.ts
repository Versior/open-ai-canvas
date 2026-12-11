import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";
import type { ReferenceImage } from "@/types/image";
import { isFashionOriginal } from "./fashion-batch";

export type PairedEditKind = CanvasNodeType.ModelTryOn | CanvasNodeType.ObjectTransfer;
export function isPairedEditKind(type: CanvasNodeData["type"]): type is PairedEditKind {
    return type === CanvasNodeType.ModelTryOn || type === CanvasNodeType.ObjectTransfer;
}
export const pairedTargetField = (kind: PairedEditKind) => (kind === CanvasNodeType.ObjectTransfer ? "transferTargetId" : "tryOnPersonId");
type Original = { id: string; storageKey: string; title: string; mimeType?: string };
/** 图 1 是唯一合成底图。会话和授权不写入画布，刷新、复制、重新打开均须重认。 */
export type PairedEditSession = { kind: PairedEditKind; toolId: string; target: Original; sources: (Original & { subject: string })[] };

export function readPairedEditInputs(kind: PairedEditKind, tool: CanvasNodeData | undefined, inputs: CanvasNodeData[]) {
    const transfer = kind === CanvasNodeType.ObjectTransfer;
    const targetId = tool?.metadata?.[pairedTargetField(kind)];
    // 兼容旧节点的连线顺序；明确指定的迁移底图断开后不能自动用来源图顶替。
    const target = inputs.find((node) => node.id === targetId) ?? (transfer ? (targetId ? undefined : inputs[1]) : inputs[0]);
    const names = tool?.metadata?.transferSubjects;
    const sources = inputs
        .filter((node) => node.id !== target?.id)
        .map((node, index) => ({
            node,
            subject: transfer ? (names ? (names[node.id] ?? "") : index === 0 ? (tool?.metadata?.transferSubject ?? "") : "") : "",
        }));
    const missingSubject = transfer ? sources.findIndex(({ subject }) => !subject.trim()) : -1;
    const originalsReady = inputs.every((node) => isFashionOriginal(node) && (!node.metadata?.imageLayerGroup?.compositeStatus || node.metadata.imageLayerGroup.compositeStatus === "ready"));
    let issue = "";
    if (tool?.type !== kind || tool.metadata?.locked) issue = "节点已锁定或移除";
    else if (inputs.length < 2 || (!transfer && inputs.length !== 2) || !originalsReady) issue = transfer ? "请连接一张目标底图和至少一张已保存的来源图" : "请连接一张人物原图和一张服装原图";
    else if (new Set(inputs.map((item) => item.metadata?.storageKey)).size !== inputs.length) issue = "不能重复连接同一张原图";
    else if (!target) issue = "请重新选择目标底图";
    else if (missingSubject >= 0) issue = `请填写图 ${missingSubject + 2} 中要迁移的对象`;
    return { target, sources, issue };
}

export function freezePairedEditInputs(kind: PairedEditKind, tool: CanvasNodeData, inputs: CanvasNodeData[], confirmed: boolean): PairedEditSession {
    const { target, sources, issue } = readPairedEditInputs(kind, tool, inputs);
    if (issue || !confirmed) throw new Error(issue || "请确认所用原图的使用权");
    const original = (node: CanvasNodeData): Original => ({ id: node.id, storageKey: node.metadata!.storageKey!, title: node.title, mimeType: node.metadata?.mimeType });
    return { kind, toolId: tool.id, target: original(target!), sources: sources.map(({ node, subject }) => ({ ...original(node), subject: subject.trim() })) };
}

export function currentPairedEditInputs(session: PairedEditSession, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    const linked = new Set(connections.filter((edge) => edge.toNodeId === session.toolId && edge.relation !== "batch-output").map((edge) => edge.fromNodeId));
    // 与画布输入编号使用同一节点顺序，而不是连线的创建顺序。
    const inputs = nodes.filter((node) => linked.has(node.id));
    const { target, sources, issue } = readPairedEditInputs(
        session.kind,
        nodes.find((node) => node.id === session.toolId),
        inputs,
    );
    const sameOriginal = (node: CanvasNodeData, original: Original) => node.id === original.id && node.metadata?.storageKey === original.storageKey;
    if (
        issue ||
        !target ||
        !sameOriginal(target, session.target) ||
        sources.length !== session.sources.length ||
        session.sources.some((original, index) => {
            const { node, subject } = sources[index];
            return !sameOriginal(node, original) || subject.trim() !== original.subject;
        })
    )
        throw new Error("原图、连线或迁移对象已变化，请重新确认后再生成");
    return { target };
}

/** 底图固定为图 1；其余图只从冻结的原件键读取，不携带展示 URL。 */
export function pairedEditReferences(target: ReferenceImage, session: PairedEditSession): ReferenceImage[] {
    return [
        target,
        ...session.sources.map((source, index) => ({
            id: source.id,
            name: session.kind === CanvasNodeType.ModelTryOn ? "garment" : `transfer-source-${index + 2}`,
            type: source.mimeType || "image/png",
            storageKey: source.storageKey,
            dataUrl: "",
        })),
    ];
}

export function transferSourceInstructions(sources: readonly { subject: string }[]) {
    return sources.map(({ subject }, index) => `图 ${index + 2}：只取「${subject}」`).join("；");
}

export function pairedReferenceIssue(count: number, maxImages: number) {
    return count > maxImages ? `本次需要 ${count} 张参考图（含底图），当前型号最多支持 ${maxImages} 张。` : "";
}

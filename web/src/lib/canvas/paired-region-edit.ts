import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";
import type { ReferenceImage } from "@/types/image";
import { isFashionOriginal } from "./fashion-batch";

export type PairedEditKind = CanvasNodeType.ModelTryOn | CanvasNodeType.ObjectTransfer;
export type ObjectTransferMode = "ai" | "transparent";
export function isPairedEditKind(type: CanvasNodeData["type"]): type is PairedEditKind {
    return type === CanvasNodeType.ModelTryOn || type === CanvasNodeType.ObjectTransfer;
}
export const pairedTargetField = (kind: PairedEditKind) => (kind === CanvasNodeType.ObjectTransfer ? "transferTargetId" : "tryOnPersonId");
type Original = { id: string; storageKey: string; title: string; mimeType?: string };
/** 图 1 是唯一合成底图。会话和授权不写入画布，刷新、复制、重新打开均须重认。 */
export type PairedEditSession = { kind: PairedEditKind; toolId: string; target: Original; source: Original; subject: string; boundSubject?: string; objectTransferMode?: ObjectTransferMode };

export function pairedEditIssue(kind: PairedEditKind, tool: CanvasNodeData | undefined, inputs: CanvasNodeData[], mode: ObjectTransferMode = "ai") {
    const transfer = kind === CanvasNodeType.ObjectTransfer;
    if (tool?.type !== kind || tool.metadata?.locked) return "节点已锁定或移除";
    if (inputs.length !== 2 || !inputs.every(isFashionOriginal)) return transfer ? "请连接一张目标底图和一张来源图" : "请连接一张人物原图和一张服装原图";
    if (inputs[0].id === inputs[1].id || inputs[0].metadata?.storageKey === inputs[1].metadata?.storageKey) return "必须是两张不同的原件";
    if (!inputs.some((n) => n.id === tool.metadata?.[pairedTargetField(kind)])) return transfer ? "请选择要接收物件的目标底图" : "请指定哪张是人物原图";
    if (transfer && mode === "ai" && !tool.metadata?.transferSubject?.trim()) return "AI 迁移需要填写来源图中的迁移对象";
    return "";
}

export function freezePairedEditInputs(kind: PairedEditKind, tool: CanvasNodeData, inputs: CanvasNodeData[], confirmed: boolean, objectTransferMode: ObjectTransferMode = "ai"): PairedEditSession {
    const issue = pairedEditIssue(kind, tool, inputs, objectTransferMode);
    if (issue || !confirmed) throw new Error(issue || "请确认两张原图的使用权");
    const original = (n: CanvasNodeData): Original => ({ id: n.id, storageKey: n.metadata!.storageKey!, title: n.title, mimeType: n.metadata?.mimeType });
    const targetId = tool.metadata![pairedTargetField(kind)];
    return {
        kind,
        toolId: tool.id,
        target: original(inputs.find((n) => n.id === targetId)!),
        source: original(inputs.find((n) => n.id !== targetId)!),
        subject: kind === CanvasNodeType.ObjectTransfer ? tool.metadata?.transferSubject?.trim() || "" : "",
        objectTransferMode: kind === CanvasNodeType.ObjectTransfer ? objectTransferMode : undefined,
    };
}

export function currentPairedEditInputs(session: PairedEditSession, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    const tool = nodes.find((n) => n.id === session.toolId);
    const edges = connections.filter((e) => e.toNodeId === session.toolId);
    const inputs = nodes.filter((n) => edges.some((e) => e.fromNodeId === n.id));
    const target = inputs.find((n) => n.id === session.target.id);
    const source = inputs.find((n) => n.id === session.source.id);
    if (
        edges.length !== 2 ||
        pairedEditIssue(session.kind, tool, inputs, "transparent") ||
        tool?.metadata?.[pairedTargetField(session.kind)] !== session.target.id ||
        (session.kind === CanvasNodeType.ObjectTransfer && ((tool.metadata.transferSubject?.trim() || "") !== (session.boundSubject ?? session.subject) || (session.objectTransferMode !== "transparent" && !session.subject.trim()))) ||
        !target ||
        target.metadata?.storageKey !== session.target.storageKey ||
        !source ||
        source.metadata?.storageKey !== session.source.storageKey
    )
        throw new Error("原件已断开、换版或节点已变化，请关闭后重新确认两张原图");
    return { target, source };
}

/** 不携带展示 URL，任务层只可使用这份持久原件，或上传该键的本地字节。 */
export function pairedSourceReference(session: PairedEditSession): ReferenceImage {
    return { id: session.source.id, name: session.kind === CanvasNodeType.ObjectTransfer ? "transfer-source" : "garment", type: session.source.mimeType || "image/png", storageKey: session.source.storageKey, dataUrl: "" };
}

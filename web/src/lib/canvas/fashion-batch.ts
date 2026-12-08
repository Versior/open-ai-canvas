import { fashionImagePrompt } from "@/lib/fashion/workflow";
import { CanvasNodeType, type CanvasBatchTableData, type CanvasNodeData } from "@/types/canvas";

export const MAX_FASHION_VARIANTS = 6;
export type FashionBatchType = CanvasNodeType.PoseVariation | CanvasNodeType.MultiModel | CanvasNodeType.ActionVariation;

export function isFashionBatchType(type?: string): type is FashionBatchType {
    return type === CanvasNodeType.PoseVariation || type === CanvasNodeType.MultiModel || type === CanvasNodeType.ActionVariation;
}

export function orderedActionSteps(inputs: CanvasNodeData[], order: string[] = []) {
    const byId = new Map(inputs.map((n) => [n.id, n]));
    return Array.from(new Set([...order, ...byId.keys()])).flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
}

export function isFashionOriginal(node?: CanvasNodeData) {
    return node?.type === CanvasNodeType.Image && !!node.metadata?.storageKey && node.metadata.workflowKind !== "character";
}

export function fashionBatchProblem(type: FashionBatchType, anchor: CanvasNodeData | undefined, variants: CanvasNodeData[]) {
    const pose = type === CanvasNodeType.PoseVariation;
    if (!anchor) return type === CanvasNodeType.MultiModel ? "请先指定一张同款服装原图" : "请先指定一张目标模特原图";
    if (variants.length < (pose ? 1 : 2) || variants.length > MAX_FASHION_VARIANTS)
        return pose ? "请再连接 1 至 6 张姿势参考图" : type === CanvasNodeType.ActionVariation ? "请连接 2 至 6 张不同的动作参考图，按动作先后排序" : "请连接 2 至 6 张不同的模特原图";
    const all = [anchor, ...variants];
    if (!all.every(isFashionOriginal)) return "请选择已保存的普通图片原件，不使用预览图或角色卡";
    if (new Set(all.map((n) => n.id)).size !== all.length || new Set(all.map((n) => n.metadata?.storageKey)).size !== all.length)
        return pose ? "模特和每张姿势图必须使用不同的原件" : type === CanvasNodeType.ActionVariation ? "人物和各步动作必须使用不同的原件" : "服装和每张模特图必须使用不同的原件";
    return "";
}

export function createFashionBatchDraft(type: FashionBatchType, anchor: CanvasNodeData, variants: CanvasNodeData[], confirmed = false): CanvasBatchTableData {
    const issue = fashionBatchProblem(type, anchor, variants);
    if (issue) throw new Error(issue);
    const fixedPerson = type !== CanvasNodeType.MultiModel;
    const action = type === CanvasNodeType.ActionVariation;
    if (!fixedPerson && !confirmed) throw new Error("请先确认这组模特及服装素材的使用权");
    const bindings = [anchor, ...variants].map((n) => ({ id: n.id, storageKey: n.metadata!.storageKey! }));
    const prompt = fashionImagePrompt(fixedPerson ? "pose" : "multi-model");
    return {
        operation: fixedPerson ? "creative" : "try_on",
        concurrency: Math.min(10, Math.max(4, variants.length)),
        ...(fixedPerson ? { poseSubjectId: anchor.id, poseInputs: bindings } : { multiModel: { garmentId: anchor.id, confirmedInputs: bindings } }),
        ...(action ? { actionStepIds: variants.map((n) => n.id) } : {}),
        rows: variants.map((v, i) => ({
            id: `${type}:${i + 1}`,
            enabled: true,
            inputNodeIds: fixedPerson ? [anchor.id, v.id] : [v.id, anchor.id],
            prompt: action ? `动作序列第 ${i + 1}/${variants.length} 帧。只输出这一瞬间的一张静态图，不要拼图、残影或多个人物；采用图1的机位和画幅。\n${prompt}` : prompt,
        })),
    };
}

/** 固定输入总在绑定首位，但供应商图序不同：姿势以模特开头，多模特以当行人物开头。 */
export function fashionBatchInputsMatch(type: FashionBatchType, table: CanvasBatchTableData | undefined, inputs: CanvasNodeData[]) {
    const fixedPerson = type !== CanvasNodeType.MultiModel;
    const bindings = fixedPerson ? table?.poseInputs : table?.multiModel?.confirmedInputs;
    const anchorId = fixedPerson ? table?.poseSubjectId : table?.multiModel?.garmentId;
    const variantCount = (bindings?.length || 0) - 1;
    if (
        !table ||
        table.operation !== (fixedPerson ? "creative" : "try_on") ||
        !bindings?.length ||
        bindings.length < (type === CanvasNodeType.PoseVariation ? 2 : 3) ||
        bindings.length > MAX_FASHION_VARIANTS + 1 ||
        inputs.length !== bindings.length ||
        table.rows.length < variantCount
    )
        return false;
    if (type === CanvasNodeType.ActionVariation && (table.actionStepIds?.length !== variantCount || !table.actionStepIds.every((id, i) => id === bindings[i + 1].id))) return false;
    const current = new Map(inputs.map((n) => [n.id, n]));
    const isSingleRound = table.rows.length === variantCount;
    const variantIds = new Set(bindings.slice(1).map((b) => b.id));
    const latestRoundStart = table.rows.length - variantCount;
    return (
        anchorId === bindings[0].id &&
        new Set(bindings.map((b) => b.id)).size === bindings.length &&
        new Set(bindings.map((b) => b.storageKey)).size === bindings.length &&
        bindings.every((b) => isFashionOriginal(current.get(b.id)) && current.get(b.id)?.metadata?.storageKey === b.storageKey) &&
        table.rows.every((r, i) => {
            if (r.inputNodeIds.length !== 2 || r.inputNodeIds[fixedPerson ? 0 : 1] !== anchorId) return false;
            const variantNodeId = r.inputNodeIds[fixedPerson ? 1 : 0];
            if (i >= latestRoundStart) {
                const slotIndex = i - latestRoundStart;
                const idOk = isSingleRound ? r.id === `${type}:${slotIndex + 1}` : r.id.startsWith(`${type}:`);
                return idOk && variantNodeId === bindings[slotIndex + 1].id;
            }
            return r.id.startsWith(`${type}:`) && variantIds.has(variantNodeId);
        })
    );
}

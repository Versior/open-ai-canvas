import { isFashionOriginal } from "./fashion-batch";
import { currentPrintCrop, studioImageRows } from "./commerce-image-edits.mjs";
import { needsStudioConsent, studioTools, type StudioType, type StudioOptions, type StudioModel } from "./commerce-studio";
import type { CanvasBatchTableData, CanvasNodeData } from "@/types/canvas";

/** 指定的图库人物/姿势不能因为先接线就变成服装。未指定图库时仍按原有连线顺序。 */
export function studioLead(kind: StudioType, inputs: CanvasNodeData[], o: StudioOptions) {
    const candidates = inputs.filter((n) => kind === "studio-try-on" || (n.id !== o.poseId && n.id !== o.modelId));
    return candidates.find((n) => n.id === o.leadId) ?? candidates[0];
}

export function orderedStudioInputs(kind: StudioType, inputs: CanvasNodeData[], o: StudioOptions) {
    const lead = studioLead(kind, inputs, o);
    return [...(lead ? [lead] : []), ...inputs.filter((n) => n !== lead && n.id !== o.poseId), ...inputs.filter((n) => n !== lead && n.id === o.poseId)];
}

export function studioInputIssue(kind: StudioType, inputs: CanvasNodeData[], o: StudioOptions = {}) {
    const { min, max, source } = studioTools[kind];
    if (inputs.length < min || inputs.length > max) return min === max && min === 1 ? `请连接${source}` : `请连接 ${min === max ? min : `${min}–${max}`} 张不同的原图`;
    if (!inputs.every(isFashionOriginal)) return "需要已保存的普通图片原件，不接受预览或角色卡";
    if (new Set(inputs.map((n) => n.id)).size !== inputs.length || new Set(inputs.map((n) => n.metadata?.storageKey)).size !== inputs.length) return "每个输入须为不同的原件";
    if (kind === "studio-hero") {
        const trimmed = o.brief?.trim() || "";
        if (o.execution === "local" && (!trimmed || Array.from(trimmed).length > 60)) return "本地排字请填写 1–60 字主标题或卖点";
        if (Array.from(trimmed).length > 120) return "卖点说明不能超过 120 字";
    }
    if (kind === "studio-scene" && inputs.length === 1 && !o.brief?.trim()) return "请描述新场景，或连接一张场景参考图";
    if (kind === "studio-on-model") {
        if (!studioLead(kind, inputs, o) || inputs[0].id === o.modelId || inputs[0].id === o.poseId) return "请连接并指定服装平铺图";
        if ((o.modelId && inputs[1]?.id !== o.modelId) || (o.poseId && inputs.at(-1)?.id !== o.poseId) || (o.modelId && o.modelId === o.poseId)) return "请重新指定模特与姿势参考";
        if (inputs.length === 3 && !o.poseId) return "请指定哪张原图只参考姿势";
    }
    if (o.modelId && (((kind === "studio-recast" || kind === "studio-face-swap") && inputs[1]?.id !== o.modelId) || (kind === "studio-try-on" && inputs[0].id !== o.modelId))) return "请重新指定模特原图";
    return "";
}

export function studioDraft(kind: StudioModel, inputs: CanvasNodeData[], options: StudioOptions): CanvasBatchTableData {
    const issue = studioInputIssue(kind, inputs, options);
    if (issue) throw Error(issue);
    if (needsStudioConsent(kind, inputs.length) && !options.consent) throw Error("请先确认人物及服装素材的使用权");
    const printRegion = kind === "print-extraction" && currentPrintCrop(options.printRegion, inputs[0].id, inputs[0].metadata?.storageKey) ? options.printRegion : undefined;
    const rows = studioImageRows(
        kind,
        inputs.map((n) => n.id),
        options,
    );
    return {
        operation: "creative",
        concurrency: Math.min(10, Math.max(4, rows.length)),
        studioInputs: inputs.map((n) => ({ id: n.id, storageKey: n.metadata!.storageKey! })),
        studioOptions: { ...options, execution: "model", printRegion, leadId: inputs[0].id },
        rows,
    };
}

export function studioBindingsCurrent(kind: StudioModel, table: CanvasBatchTableData | undefined, inputs: CanvasNodeData[]) {
    const bindings = table?.studioInputs;
    if (!table || !bindings || !table.studioOptions || inputs.length !== bindings.length || bindings[0]?.id !== table.studioOptions.leadId) return false;
    const ordered = bindings.map((b) => inputs.find((n) => n.id === b.id && n.metadata?.storageKey === b.storageKey));
    if (ordered.some((n) => !n)) return false;
    try {
        const expected = studioDraft(kind, ordered as CanvasNodeData[], table.studioOptions);
        if (table.globalPrompt || table.operation !== expected.operation || !table.rows.length) return false;
        const bindingIdSet = new Set(bindings.map((b) => b.id));
        const rowMatchesExpected = (row: CanvasBatchTableData["rows"][number], exp: CanvasBatchTableData["rows"][number], strictId: boolean) =>
            (strictId ? exp.id === row.id : row.id.startsWith(`${kind}:`)) && exp.prompt === row.prompt && !row.textNodeIds?.length && exp.inputNodeIds.length === row.inputNodeIds.length && exp.inputNodeIds.every((id, j) => id === row.inputNodeIds[j]);
        if (table.rows.length === expected.rows.length) {
            return expected.rows.every((r, i) => rowMatchesExpected(table.rows[i], r, true));
        }
        // 多轮并发生成时，前面保留的活跃历史行已绑定输出节点，末尾最新一轮行必须与当前配置一致。
        if (table.rows.length < expected.rows.length) return false;
        const split = table.rows.length - expected.rows.length;
        const archivedActive = table.rows.slice(0, split);
        const latestRound = table.rows.slice(split);
        return (
            archivedActive.every((row) => row.id.startsWith(`${kind}:`) && Boolean(row.outputNodeId) && !row.textNodeIds?.length && row.inputNodeIds.length === bindings.length && row.inputNodeIds.every((id) => bindingIdSet.has(id))) &&
            expected.rows.every((r, i) => rowMatchesExpected(latestRound[i], r, false))
        );
    } catch {
        return false;
    }
}

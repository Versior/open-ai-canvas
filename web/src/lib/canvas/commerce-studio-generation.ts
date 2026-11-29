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
    const { max, source } = studioTools[kind];
    const min = kind === "studio-scene" && o.execution === "local" ? 2 : studioTools[kind].min;
    if (inputs.length < min || inputs.length > max) return min === max && min === 1 ? `请连接${source}` : `请连接 ${min === max ? min : `${min}–${max}`} 张不同的原图`;
    if (!inputs.every(isFashionOriginal)) return "需要已保存的普通图片原件，不接受预览或角色卡";
    if (new Set(inputs.map((n) => n.id)).size !== inputs.length || new Set(inputs.map((n) => n.metadata?.storageKey)).size !== inputs.length) return "每个输入须为不同的原件";
    if (kind === "studio-hero" && (!o.brief?.trim() || Array.from(o.brief.trim()).length > 60)) return "请填写 1–60 字已核实的卖点";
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
    if (options.execution === "local") throw Error("本地处理不能提交图片模型任务");
    const issue = studioInputIssue(kind, inputs, options);
    if (issue) throw Error(issue);
    if (needsStudioConsent(kind, inputs.length) && !options.consent) throw Error("请先确认人物及服装素材的使用权");
    const printRegion = kind === "print-extraction" && currentPrintCrop(options.printRegion, inputs[0].id, inputs[0].metadata?.storageKey) ? options.printRegion : undefined;
    return {
        operation: "creative",
        concurrency: 1,
        studioInputs: inputs.map((n) => ({ id: n.id, storageKey: n.metadata!.storageKey! })),
        studioOptions: { ...options, execution: "model", printRegion, leadId: inputs[0].id },
        rows: studioImageRows(
            kind,
            inputs.map((n) => n.id),
            options,
        ),
    };
}

export function studioBindingsCurrent(kind: StudioModel, table: CanvasBatchTableData | undefined, inputs: CanvasNodeData[]) {
    const bindings = table?.studioInputs;
    if (!table || !bindings || !table.studioOptions || inputs.length !== bindings.length || bindings[0]?.id !== table.studioOptions.leadId) return false;
    const ordered = bindings.map((b) => inputs.find((n) => n.id === b.id && n.metadata?.storageKey === b.storageKey));
    if (ordered.some((n) => !n)) return false;
    try {
        const expected = studioDraft(kind, ordered as CanvasNodeData[], table.studioOptions);
        return (
            !table.globalPrompt &&
            table.operation === expected.operation &&
            expected.rows.length === table.rows.length &&
            expected.rows.every((r, i) => {
                const row = table.rows[i];
                return r.id === row.id && r.prompt === row.prompt && !row.textNodeIds?.length && row.inputNodeIds.length === r.inputNodeIds.length && r.inputNodeIds.every((id, j) => id === row.inputNodeIds[j]);
            })
        );
    } catch {
        return false;
    }
}

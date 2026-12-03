import { Button } from "antd";
import { useLayoutEffect, useState } from "react";
import { Play } from "lucide-react";
import { FunctionCard, FunctionOriginalPicker, FunctionSource } from "./function-card";
import { CanvasOriginalImageDialog } from "../canvas-original-image-dialog";
import { ImageCropDialog } from "@/components/image-crop-dialog";
import { FULL_PRINT_CROP } from "@/lib/canvas/print-extraction";
import { readCanvasOriginalBlob } from "@/services/canvas-original-image";
import { CastLibraryButtons } from "./cast-library-buttons";
import type { CastLibrary } from "@/lib/canvas/canvas-cast-library";
import { CanvasFileDownload } from "./canvas-file-download";
import { batchRowReceipt, batchReceiptLabel, failedBatchRow } from "@/lib/canvas/canvas-batch-receipt";
import { needsStudioConsent, studioTools, studioViews, type StudioModel, type StudioOptions, type StudioView } from "@/lib/canvas/commerce-studio";
import { orderedStudioInputs, studioLead, studioBindingsCurrent, studioDraft, studioInputIssue } from "@/lib/canvas/commerce-studio-generation";
import { requiresTransparentPng } from "@/lib/canvas/commerce-image-edits.mjs";
import { nodeBatchImageSelection } from "@/lib/canvas/canvas-batch-image-model";
import { useGenerationBatchLimit } from "@/lib/generation-batch-limit";
import { renderStudioFile } from "@/services/canvas-commerce-studio";
import type { CanvasBatchTableData, CanvasNodeData } from "@/types/canvas";
import { CanvasFunctionGenerationSettings } from "../canvas-function-generation-settings";
import { useEffectiveConfig } from "@/stores/use-config-store";

type Props = {
    kind: StudioModel;
    node: CanvasNodeData;
    inputs: CanvasNodeData[];
    originals: readonly CanvasNodeData[];
    nodeById: ReadonlyMap<string, CanvasNodeData>;
    onConnect: (sourceId: string) => void;
    onPick: (library: CastLibrary) => void;
    onPatch: (patch: Partial<CanvasBatchTableData>) => void;
    onGenerate: (ids?: string[], draft?: CanvasBatchTableData) => void;
    onRetry: (batch: string, item: string) => void;
};

function Range({ label, value, min, max, unit, onChange }: { label: string; value: number; min: number; max: number; unit: string; onChange: (n: number) => void }) {
    return (
        <label className="studio-range">
            <span>{label}</span>
            <input aria-label={label} type="range" min={min} max={max} value={value} onChange={(e) => onChange(+e.target.value)} />
            <output>
                {value}
                {unit}
            </output>
        </label>
    );
}
export function CommerceStudioNode({ kind, node, inputs, originals, nodeById, onConnect, onPick, onPatch, onGenerate, onRetry }: Props) {
    const globalConfig = useEffectiveConfig();
    const countLimit = Math.min(4, useGenerationBatchLimit());
    const tool = studioTools[kind],
        table = node.metadata?.batchTable,
        o = table?.studioOptions ?? {},
        locked = !!node.metadata?.locked;
    const lead = studioLead(kind, inputs, o);
    const ordered = orderedStudioInputs(kind, inputs, o);
    const keys = ordered.map((n) => n.metadata?.storageKey || ""),
        rows = table?.rows ?? [],
        frozen = !!rows.length,
        consent = needsStudioConsent(kind, inputs.length);
    const [signed, setSigned] = useState("");
    const [cropSource, setCropSource] = useState("");
    const printSource = lead?.metadata?.storageKey ? `${lead.id}:${lead.metadata.storageKey}` : "";
    const crop = o.printRegion?.source === printSource ? o.printRegion.crop : undefined;
    const signature = JSON.stringify([o.poseId, o.modelId, ...ordered.map((n) => [n.id, n.metadata?.storageKey])]);
    // Even A → B → A is a new selection, not a grant to reuse the earlier confirmation.
    useLayoutEffect(() => setSigned(""), [signature, frozen]);
    const brief = o.brief || "",
        views = o.views ?? ["front", "threeQuarter", "side"],
        angles = kind === "studio-angles";
    const issue = studioInputIssue(kind, ordered, o) || (consent && !frozen && signed !== signature ? "请确认人物及服装的使用权" : "") || (angles && !views.length ? "请选择拍摄角度" : "");
    const set = (patch: Partial<StudioOptions>) => onPatch({ studioOptions: { ...o, ...patch } });
    const transparent = requiresTransparentPng(kind);
    const countSelectable = !angles && kind !== "studio-outfit";
    const generationSettings = nodeBatchImageSelection(globalConfig, { ...o, count: o.count === undefined ? undefined : String(o.count), ...table?.generationSettings }, transparent);
    const count = countSelectable ? Number(generationSettings.count) : 1;
    const countValid = Number.isInteger(count) && count >= 1 && count <= countLimit;
    const outputCount = angles ? views.length : countValid ? count : 1;
    const leads = tool.max === 2 || kind === "studio-on-model",
        otherLabel = kind === "studio-scene" ? "场景底图" : kind === "studio-try-on" ? "指定服装" : "新模特参考";
    const second = ordered.find((n) => n !== lead && n.id !== o.poseId);
    const current = frozen && studioBindingsCurrent(kind, table, inputs);
    const receipts = rows.map((row) => ({ row, receipt: batchRowReceipt(node, row, nodeById.get(row.outputNodeId || "")) }));
    const pending = receipts.filter((i) => i.row.enabled && i.receipt.state === "draft").map((i) => i.row.id);
    const canReviseHero = kind === "studio-hero" && current && receipts.every(({ receipt }) => receipt.state === "done");
    const busyInputs = JSON.stringify([node.id, signature, o, locked]);
    return (
        <FunctionCard
            tool={kind}
            title={tool.title}
            detail={tool.detail}
            actions={
                frozen ? (
                    <>
                        {(pending.length === rows.length || canReviseHero) && !locked && <Button onClick={() => onPatch({ rows: [], studioInputs: undefined, studioOptions: { ...o, consent: false } })}>{canReviseHero ? "再做一版" : "调整素材"}</Button>}
                        {pending.length > 0 && (
                            <Button type="primary" icon={<Play size={16} />} disabled={locked || !current} onClick={() => onGenerate(pending)}>
                                生成 {pending.length} 张
                            </Button>
                        )}
                    </>
                ) : (
                    <>
                        {issue && <span role="status">{issue}</span>}
                        <Button type="primary" icon={<Play size={16} />} disabled={locked || !!issue || !countValid} onClick={() => onGenerate(undefined, studioDraft(kind, ordered, { ...o, ...generationSettings, count, consent: signed === signature }))}>
                            生成 {outputCount} 张
                        </Button>
                        {kind === "studio-mesh" && (
                            <CanvasFileDownload
                                key={`download:${busyInputs}`}
                                label="下载 GLB"
                                filename={`薄壳-${lead?.title || "商品"}.glb`}
                                disabled={locked || !!issue}
                                makeFile={async (signal) => (await renderStudioFile("studio-mesh", keys, { ...o, execution: "local" }, signal)).blob}
                            />
                        )}
                    </>
                )
            }
        >
            {!frozen || pending.length > 0 ? (
                <CanvasFunctionGenerationSettings
                    config={globalConfig}
                    values={generationSettings}
                    referenceCount={Math.max(1, ordered.length)}
                    orderReferenceCounts={!issue && countValid ? Array(frozen ? pending.length : outputCount).fill(ordered.length) : undefined}
                    oneImagePerRow
                    requireTransparent={transparent}
                    showCount={countSelectable && !frozen}
                    countLimit={countLimit}
                    disabled={locked}
                    cameraControl={table?.generationSettings?.cameraControl}
                    onCameraControlChange={(cameraControl) => onPatch({ generationSettings: { cameraControl } })}
                    onChange={(patch) => onPatch({ generationSettings: patch })}
                />
            ) : null}
            <FunctionSource label={tool.source} input={lead} alt={`${tool.source}预览`} empty="连接原图，或从画布选择">
                {leads && ordered.length > 1 && !frozen ? (
                    <select
                        aria-label={`指定${tool.source}`}
                        value={lead?.id || ""}
                        disabled={locked}
                        onMouseDown={(e) => e.stopPropagation()}
                        data-canvas-no-zoom
                        onChange={(e) => set({ leadId: e.target.value, modelId: kind === "studio-try-on" ? e.target.value : o.modelId === e.target.value ? undefined : o.modelId, poseId: o.poseId === e.target.value ? undefined : o.poseId })}
                    >
                        {!lead && <option value="">请选择{tool.source}</option>}
                        {inputs.map((n) => (
                            <option value={n.id} key={n.id}>
                                {n.title}
                            </option>
                        ))}
                    </select>
                ) : (
                    <p className="truncate">{lead?.title || "等待原件"}</p>
                )}
            </FunctionSource>
            {kind === "print-extraction" && (
                <div className="studio-choices" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                    <span>{crop ? "仅发送框选区域" : "使用整张原图"}</span>
                    {!frozen && (
                        <Button size="small" disabled={locked || !printSource} onClick={() => setCropSource(printSource)}>
                            选择区域
                        </Button>
                    )}
                    {!frozen && crop && (
                        <Button size="small" disabled={locked} onClick={() => set({ printRegion: undefined })}>
                            使用整图
                        </Button>
                    )}
                    {node.metadata?.storageKey && <CanvasFileDownload key={node.metadata.storageKey} label="下载上次保存的 PNG" filename={`${tool.title}.png`} disabled={false} makeFile={() => readCanvasOriginalBlob(node.metadata!.storageKey!)} />}
                    {cropSource && cropSource === printSource && lead && !locked && !frozen && (
                        <CanvasOriginalImageDialog key={printSource} node={lead} title="选择印花区域" onClose={() => setCropSource("")}>
                            {(url) => (
                                <ImageCropDialog
                                    open
                                    dataUrl={url}
                                    title="选择印花区域"
                                    confirmText="应用选区"
                                    initialCrop={crop ?? FULL_PRINT_CROP}
                                    onClose={() => setCropSource("")}
                                    onConfirm={(rect) => {
                                        set({ printRegion: rect.width === 1 && rect.height === 1 ? undefined : { source: printSource, crop: rect } });
                                        setCropSource("");
                                    }}
                                />
                            )}
                        </CanvasOriginalImageDialog>
                    )}
                </div>
            )}
            {leads && (
                <FunctionSource
                    label={otherLabel}
                    input={kind === "studio-try-on" ? ordered[1] : second}
                    alt={`${otherLabel}预览`}
                    empty={kind === "studio-on-model" ? "可选，不指定则生成虚构模特" : kind === "studio-scene" ? "可选，也可以直接描述新场景" : `连接${otherLabel}`}
                />
            )}
            {kind === "studio-on-model" && (
                <FunctionSource label="姿势参考" input={inputs.find((n) => n.id === o.poseId)} alt="姿势参考预览" empty="可选，只参考动作">
                    {!frozen && inputs.length > 1 && (
                        <select
                            data-canvas-no-zoom
                            aria-label="指定姿势参考"
                            value={o.poseId || ""}
                            disabled={locked}
                            onMouseDown={(e) => e.stopPropagation()}
                            onChange={(e) => set({ poseId: e.target.value || undefined, modelId: o.modelId === e.target.value ? undefined : o.modelId })}
                        >
                            <option value="">不指定姿势</option>
                            {inputs
                                .filter((n) => n !== lead)
                                .map((n) => (
                                    <option key={n.id} value={n.id}>
                                        {n.title}
                                    </option>
                                ))}
                        </select>
                    )}
                </FunctionSource>
            )}
            {!frozen && <CastLibraryButtons node={node} inputs={inputs} onPick={onPick} />}
            {kind === "studio-outfit" && ordered.length > 1 && (
                <ol aria-label="同套搭配的其他单品" className="studio-items">
                    {ordered.slice(1).map((n, i) => (
                        <li key={n.id}>
                            {i + 2} · {n.title}
                        </li>
                    ))}
                </ol>
            )}
            {!frozen && inputs.length < tool.max && <FunctionOriginalPicker originals={originals} inputs={inputs} disabled={locked} onConnect={onConnect} />}
            {frozen ? (
                <>
                    <ol className="studio-receipts">
                        {receipts.map(({ row, receipt }, i) => (
                            <li key={row.id}>
                                <span>{angles ? studioViews[views[i]] : `方案 ${i + 1}`}</span>
                                <span>{batchReceiptLabel[receipt.state]}</span>
                                <span className="flex flex-wrap justify-end gap-1">
                                    {receipt.state === "retry" && (
                                        <Button size="small" disabled={locked || !current} onClick={() => onRetry(receipt.batchId, receipt.itemId)}>
                                            按原参数重试
                                        </Button>
                                    )}
                                    {failedBatchRow(node, row, nodeById) && (
                                        <Button size="small" disabled={!current} onClick={() => onGenerate([row.id])}>
                                            更换模型
                                        </Button>
                                    )}
                                </span>
                            </li>
                        ))}
                    </ol>
                    {!current && <p role="status">原件或连线已变化。请核对草稿，不能用替换后的图片自动提交。</p>}
                </>
            ) : (
                <fieldset className="studio-controls" disabled={locked} data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                    <label>
                        {kind === "studio-hero" ? "已核实的卖点" : kind === "studio-detail" ? "特写部位" : kind === "studio-lineart" ? "线稿要求" : kind === "studio-scene" ? "新场景" : "拍摄要求（可选）"}
                        <input
                            value={brief}
                            maxLength={kind === "studio-hero" ? 60 : 500}
                            onChange={(e) => set({ brief: e.target.value })}
                            placeholder={
                                kind === "studio-hero"
                                    ? "例如：双侧拉链口袋"
                                    : kind === "studio-detail"
                                      ? "例如：袖口双排明线与包边"
                                      : kind === "studio-lineart"
                                        ? "例如：细黑线，强调裁片和接缝"
                                        : kind === "studio-scene"
                                          ? "例如：临窗陈列桌，柔和侧光"
                                          : "背景、光线或展示风格"
                            }
                        />
                    </label>
                    {angles && (
                        <div className="studio-choices" role="group" aria-label="拍摄角度">
                            {(Object.entries(studioViews) as [StudioView, string][]).map(([v, label]) => (
                                <button type="button" key={v} aria-pressed={views.includes(v)} onClick={() => set({ views: views.includes(v) ? views.filter((a) => a !== v) : [...views, v] })}>
                                    {label}
                                </button>
                            ))}
                        </div>
                    )}
                    {consent && (
                        <label className="canvas-function-consent">
                            <input type="checkbox" checked={signed === signature} onChange={(e) => setSigned(e.target.checked ? signature : "")} />
                            我有权使用这组人物及服装素材。
                        </label>
                    )}
                    {kind === "studio-mesh" && <Range label="薄壳厚度" value={o.strength ?? 8} min={1} max={40} unit=" mm" onChange={(strength) => set({ strength })} />}
                </fieldset>
            )}
        </FunctionCard>
    );
}

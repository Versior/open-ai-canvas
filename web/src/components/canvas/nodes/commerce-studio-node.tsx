import { Button } from "antd";
import { useLayoutEffect, useRef, useState } from "react";
import { ArrowRight, Link2, Settings2 } from "lucide-react";
import { FunctionCard, FunctionSource } from "./function-card";
import { ProductVariationNodeContent } from "./product-variation-node";
import { PrintExtractionNodeContent } from "./print-extraction-node";
import { CanvasOriginalImageDialog } from "../canvas-original-image-dialog";
import { ImageCropDialog } from "@/components/image-crop-dialog";
import { FULL_PRINT_CROP } from "@/lib/canvas/print-extraction";
import { readCanvasOriginalBlob } from "@/services/canvas-original-image";
import { CastLibraryButtons } from "./cast-library-buttons";
import type { CastLibrary } from "@/lib/canvas/canvas-cast-library";
import { CanvasFileDownload } from "./canvas-file-download";
import { isFashionOriginal } from "@/lib/canvas/fashion-batch";
import { batchRowReceipt, batchReceiptLabel } from "@/lib/canvas/canvas-batch-receipt";
import { isStudioModel, needsStudioConsent, studioFileMode, studioTools, studioViews, type StudioType, type StudioOptions, type StudioView } from "@/lib/canvas/commerce-studio";
import { orderedStudioInputs, studioLead, studioBindingsCurrent, studioDraft, studioInputIssue } from "@/lib/canvas/commerce-studio-generation";
import { studioNodeExecution } from "@/lib/canvas/commerce-image-edits.mjs";
import { renderStudioFile } from "@/services/canvas-commerce-studio";
import type { CanvasBatchTableData, CanvasNodeData } from "@/types/canvas";
import { CanvasFunctionGenerationSettings } from "../canvas-function-generation-settings";
import { useEffectiveConfig } from "@/stores/use-config-store";

type Props = {
    kind: Exclude<StudioType, "studio-psd">;
    node: CanvasNodeData;
    inputs: CanvasNodeData[];
    nodeById: ReadonlyMap<string, CanvasNodeData>;
    onConnect: (id: string) => void;
    onPick: (library: CastLibrary) => void;
    onPatch: (patch: Partial<CanvasBatchTableData>) => void;
    onGenerate: (ids: string[]) => void;
    onRetry: (batch: string, item: string) => void;
    onPlace: (signal: AbortSignal) => Promise<void>;
};
function PlacePNG({ disabled, run }: { disabled: boolean; run: Props["onPlace"] }) {
    const active = useRef<AbortController | null>(null),
        [busy, setBusy] = useState(false),
        [error, setError] = useState("");
    useLayoutEffect(() => () => active.current?.abort(), []);
    async function place() {
        if (active.current || disabled) return;
        const c = new AbortController();
        active.current = c;
        setBusy(true);
        setError("");
        try {
            await run(c.signal);
        } catch (e) {
            if (!c.signal.aborted) setError(e instanceof Error ? e.message : "未能添加成品");
        } finally {
            if (!c.signal.aborted) {
                active.current = null;
                setBusy(false);
            }
        }
    }
    return (
        <>
            <Button type="primary" icon={<ArrowRight size={16} />} loading={busy} disabled={disabled} onClick={() => void place()}>
                生成到画布
            </Button>
            {error && (
                <p role="alert" className="basis-full text-destructive">
                    {error}
                </p>
            )}
        </>
    );
}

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
export function CommerceStudioNode({ kind, node, inputs, nodeById, onConnect, onPick, onPatch, onGenerate, onRetry, onPlace }: Props) {
    const globalConfig = useEffectiveConfig();
    const tool = studioTools[kind],
        table = node.metadata?.batchTable,
        o = table?.studioOptions ?? {},
        execution = studioNodeExecution(kind, node.metadata),
        file = studioFileMode(kind, o),
        model = !file && isStudioModel(kind) ? kind : undefined,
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
    const generationSettings = {
        model: table?.generationSettings?.model || o.model,
        imageModel: table?.generationSettings?.imageModel || o.imageModel,
        imageResolution: table?.generationSettings?.imageResolution || o.imageResolution,
        imageParameters: table?.generationSettings?.imageParameters || o.imageParameters,
        quality: table?.generationSettings?.quality || o.quality,
        size: table?.generationSettings?.size || o.size,
        transparentBackground: table?.generationSettings?.transparentBackground || o.transparentBackground,
        count: table?.generationSettings?.count ?? (o.count === undefined ? undefined : String(o.count)),
    };
    const studioGenerationOptions: Partial<StudioOptions> = {
        model: generationSettings.model,
        imageModel: generationSettings.imageModel,
        imageResolution: generationSettings.imageResolution,
        imageParameters: generationSettings.imageParameters,
        quality: generationSettings.quality,
        size: generationSettings.size,
        transparentBackground: generationSettings.transparentBackground,
        count: generationSettings.count === undefined ? undefined : Number(generationSettings.count),
    };
    const leads = tool.max === 2 || kind === "studio-on-model",
        otherLabel = kind === "studio-scene" ? "场景底图" : kind === "studio-try-on" ? "指定服装" : "新模特参考";
    const second = ordered.find((n) => n !== lead && n.id !== o.poseId);
    const canConnect = Array.from(nodeById.values()).filter((n) => isFashionOriginal(n) && !inputs.some((v) => v.metadata?.storageKey === n.metadata?.storageKey));
    const current = model && frozen && studioBindingsCurrent(model, table, inputs);
    const receipts = rows.map((row) => ({ row, receipt: batchRowReceipt(node, row, nodeById.get(row.outputNodeId || "")) }));
    const pending = receipts.filter((i) => i.row.enabled && i.receipt.state === "draft").map((i) => i.row.id);
    const busyInputs = JSON.stringify([node.id, signature, o, locked]);
    const executionControl = tool.mode === "hybrid" && !frozen && (kind === "studio-mesh" || execution === "local" || !!node.metadata?.printExtraction || !!node.metadata?.productScenes) && (
        <fieldset className="studio-controls" disabled={locked} data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
            <label>
                处理方式
                <select value={execution} onChange={(e) => set({ execution: e.target.value === "local" ? "local" : "model" })}>
                    <option value="model">图片模型生成</option>
                    <option value="local">本地 · {tool.local}</option>
                </select>
            </label>
        </fieldset>
    );
    if (execution === "local" && kind === "product-variation") return <ProductVariationNodeContent node={node} contentReadOnly={locked} executionControl={executionControl} />;
    if (execution === "local" && kind === "print-extraction") return <PrintExtractionNodeContent node={node} contentReadOnly={locked} executionControl={executionControl} />;
    return (
        <FunctionCard
            tool={kind}
            title={tool.title}
            detail={tool.detail}
            actions={
                model ? (
                    frozen ? (
                        <>
                            {pending.length === rows.length && !locked && <Button onClick={() => onPatch({ rows: [], studioInputs: undefined, studioOptions: { ...o, consent: false } })}>修改草稿</Button>}
                            <Button type="primary" icon={<Settings2 size={16} />} disabled={locked || !current || !pending.length} onClick={() => onGenerate(pending)}>
                                配置生成 {pending.length} 张
                            </Button>
                        </>
                    ) : (
                        <>
                            <span role="status">{issue || "草稿不扣费"}</span>
                            <Button type="primary" disabled={locked || !!issue} onClick={() => onPatch(studioDraft(model, ordered, { ...o, ...studioGenerationOptions, consent: signed === signature }))}>
                                保存生成草稿
                            </Button>
                        </>
                    )
                ) : file ? (
                    <>
                        {issue && <span role="status">{issue}</span>}
                        <CanvasFileDownload
                            key={`download:${busyInputs}`}
                            primary={kind === "studio-mesh"}
                            label={kind === "studio-mesh" ? "下载 GLB" : "下载 PNG"}
                            filename={`${tool.title}-${lead?.title || "商品"}.${kind === "studio-mesh" ? "glb" : "png"}`}
                            disabled={locked || !!issue}
                            makeFile={async (signal) => (await renderStudioFile(file, keys, o, signal)).blob}
                        />
                        {kind !== "studio-mesh" && <PlacePNG key={busyInputs} disabled={locked || !!issue} run={onPlace} />}
                    </>
                ) : null
            }
        >
            {executionControl}
            {model && !frozen ? (
                <CanvasFunctionGenerationSettings
                    config={globalConfig}
                    values={generationSettings}
                    referenceCount={Math.max(1, ordered.length)}
                    onChange={(patch) => {
                        const next = { ...generationSettings, ...patch };
                        const nextStudioOptions: Partial<StudioOptions> = { ...studioGenerationOptions, ...patch, count: patch.count === undefined ? studioGenerationOptions.count : Number(patch.count) };
                        onPatch({ generationSettings: next, studioOptions: { ...o, ...nextStudioOptions } });
                    }}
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
                    empty={kind === "studio-on-model" ? "可选，不指定则生成虚构模特" : kind === "studio-scene" && model ? "可选，也可以直接描述新场景" : `连接${otherLabel}`}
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
            {!frozen && ordered.length < tool.max && (
                <label className="canvas-function-connect" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                    <Link2 aria-hidden size={16} />
                    <select aria-label="从画布连接原图" disabled={locked || !canConnect.length} value="" onChange={(e) => e.target.value && onConnect(e.target.value)}>
                        <option value="">从画布添加原图</option>
                        {canConnect.map((n) => (
                            <option key={n.id} value={n.id}>
                                {n.title}
                            </option>
                        ))}
                    </select>
                </label>
            )}
            {frozen ? (
                <>
                    <ol className="studio-receipts">
                        {receipts.map(({ row, receipt }, i) => (
                            <li key={row.id}>
                                <span>{angles ? studioViews[views[i]] : `方案 ${i + 1}`}</span>
                                <span>{batchReceiptLabel[receipt.state]}</span>
                                {receipt.state === "retry" && (
                                    <Button size="small" disabled={locked || !current} onClick={() => onRetry(receipt.batchId, receipt.itemId)}>
                                        按原参数重试
                                    </Button>
                                )}
                            </li>
                        ))}
                    </ol>
                    {!current && <p role="status">原件或连线已变化。请核对草稿，不能用替换后的图片自动提交。</p>}
                </>
            ) : (
                <fieldset className="studio-controls" disabled={locked} data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                    {(model || kind === "studio-hero") && (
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
                    )}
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
                    {file === "studio-expand" && (
                        <>
                            <label>
                                扩图方式
                                <select value={o.extendMode ?? "subject"} onChange={(e) => set({ extendMode: e.target.value === "mirror" ? "mirror" : "subject" })}>
                                    <option value="subject">主体保护 · 延展背景</option>
                                    <option value="mirror">边缘镜像</option>
                                </select>
                            </label>
                            <label>
                                画幅倍率
                                <select value={o.scale ?? 1.5} onChange={(e) => set({ scale: +e.target.value })}>
                                    {[1.25, 1.5, 2].map((v) => (
                                        <option key={v} value={v}>
                                            {v}×
                                        </option>
                                    ))}
                                </select>
                            </label>
                        </>
                    )}
                    {file === "studio-detail" && (
                        <>
                            <Range label="取样范围" value={o.scale ?? 40} min={10} max={90} unit="%" onChange={(scale) => set({ scale })} />
                            <Range label="水平位置" value={o.x ?? 50} min={0} max={100} unit="%" onChange={(x) => set({ x })} />
                            <Range label="垂直位置" value={o.y ?? 50} min={0} max={100} unit="%" onChange={(y) => set({ y })} />
                        </>
                    )}
                    {file === "studio-scene" && <Range label="商品占比" value={o.scale ?? 78} min={25} max={100} unit="%" onChange={(scale) => set({ scale })} />}
                    {file === "studio-retouch" && <Range label="精修强度" value={o.strength ?? 60} min={0} max={100} unit="%" onChange={(strength) => set({ strength })} />}
                    {file === "studio-mesh" && <Range label="薄壳厚度" value={o.strength ?? 8} min={1} max={40} unit=" mm" onChange={(strength) => set({ strength })} />}
                </fieldset>
            )}
        </FunctionCard>
    );
}

import { Button } from "antd";
import { useLayoutEffect, useRef, useState } from "react";
import { ArrowRight, ArrowUpDown, Cpu, HardDrive, Sparkles } from "lucide-react";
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
import { batchRowReceipt, batchReceiptLabel } from "@/lib/canvas/canvas-batch-receipt";
import {
    isStudioModel,
    studioFileMode,
    studioHeroLanguages,
    studioHeroPlatforms,
    studioMeshStyles,
    studioTools,
    studioViews,
    type StudioHeroLanguage,
    type StudioHeroPlatform,
    type StudioMeshStyle,
    type StudioOptions,
    type StudioType,
    type StudioView,
} from "@/lib/canvas/commerce-studio";
import { orderedStudioInputs, studioLead, studioBindingsCurrent, studioDraft, studioInputIssue } from "@/lib/canvas/commerce-studio-generation";
import { requiresTransparentPng, studioNodeExecution } from "@/lib/canvas/commerce-image-edits.mjs";
import { renderStudioFile } from "@/services/canvas-commerce-studio";
import type { CanvasBatchTableData, CanvasNodeData } from "@/types/canvas";
import { CanvasFunctionGenerationSettings } from "../canvas-function-generation-settings";
import { CanvasFunctionTextAssist } from "../canvas-function-text-assist";
import { batchImageModelIssue, nodeBatchImageSelection } from "@/lib/canvas/canvas-batch-image-model";
import { useGenerationBatchLimit } from "@/lib/generation-batch-limit";
import { useEffectiveConfig } from "@/stores/use-config-store";

type Props = {
    kind: Exclude<StudioType, "studio-psd">;
    node: CanvasNodeData;
    inputs: CanvasNodeData[];
    originals?: readonly CanvasNodeData[];
    nodeById: ReadonlyMap<string, CanvasNodeData>;
    onConnect?: (sourceId: string) => void;
    onPick: (library: CastLibrary) => void;
    onPatch: (patch: Partial<CanvasBatchTableData>) => void;
    onGenerate: (ids?: string[], draftPatch?: Partial<CanvasBatchTableData>) => void;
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
            <Button type="primary" icon={<ArrowRight size={15} />} loading={busy} disabled={disabled} onClick={() => void place()}>
                生成到画布
            </Button>
            {error && (
                <p role="alert" className="basis-full text-xs text-destructive">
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

export function CommerceStudioNode({ kind, node, inputs, nodeById, onPick, onPatch, onGenerate, onRetry, onPlace }: Props) {
    const globalConfig = useEffectiveConfig();
    const accountBatchLimit = useGenerationBatchLimit();
    const tool = studioTools[kind],
        table = node.metadata?.batchTable,
        rawOptions = table?.studioOptions ?? {},
        inputIdSet = new Set(inputs.map((n) => n.id)),
        rows = table?.rows ?? [],
        // 未冻结原件角色绑定，支持随时调整参数并连续多轮并发生成。
        o: StudioOptions = {
            ...rawOptions,
            leadId: rawOptions.leadId && inputIdSet.has(rawOptions.leadId) ? rawOptions.leadId : undefined,
            modelId: rawOptions.modelId && inputIdSet.has(rawOptions.modelId) ? rawOptions.modelId : undefined,
            poseId: rawOptions.poseId && inputIdSet.has(rawOptions.poseId) ? rawOptions.poseId : undefined,
        },
        execution = studioNodeExecution(kind, node.metadata),
        file = studioFileMode(kind, o),
        model = !file && isStudioModel(kind) ? kind : undefined,
        locked = !!node.metadata?.locked;
    const lead = studioLead(kind, inputs, o);
    const ordered = orderedStudioInputs(kind, inputs, o);
    const keys = ordered.map((n) => n.metadata?.storageKey || "");
    const [draftError, setDraftError] = useState("");
    const [cropSource, setCropSource] = useState("");
    const printSource = lead?.metadata?.storageKey ? `${lead.id}:${lead.metadata.storageKey}` : "";
    const crop = o.printRegion?.source === printSource ? o.printRegion.crop : undefined;
    const signature = JSON.stringify([o.poseId, o.modelId, ...ordered.map((n) => [n.id, n.metadata?.storageKey])]);
    useLayoutEffect(() => {
        setDraftError("");
    }, [signature]);
    const brief = o.brief || "",
        heroLanguage: StudioHeroLanguage = o.heroLanguage && Object.hasOwn(studioHeroLanguages, o.heroLanguage) ? o.heroLanguage : "zh-CN",
        heroPlatform: StudioHeroPlatform = o.heroPlatform && Object.hasOwn(studioHeroPlatforms, o.heroPlatform) ? o.heroPlatform : "general",
        meshStyle: StudioMeshStyle = o.meshStyle && Object.hasOwn(studioMeshStyles, o.meshStyle) ? o.meshStyle : "ghost",
        views = o.views ?? ["front", "threeQuarter", "side"],
        angles = kind === "studio-angles",
        allowsMultiCount = Boolean(model && !angles && kind !== "studio-outfit");
    const briefMeta = (() => {
        if (kind === "studio-hero") {
            return heroLanguage === "none" && model
                ? { label: "视觉方向（可选）", placeholder: "例如：暖色家居柔光，上方留白排字" }
                : { label: "卖点方向 / 文案参考（可选）", placeholder: heroLanguage === "en-US" ? "留空由 AI 自动识图提炼，也可填重点方向" : "留空由 AI 自动识图提炼卖点与版式，或填重点方向" };
        }
        switch (kind) {
            case "studio-detail":
                return { label: "特写部位", placeholder: "例如：领口罗纹、袖口双排明线或胸前织花" };
            case "studio-lineart":
                return { label: "线稿要求（可选）", placeholder: "例如：细黑线，强调裁片接缝与门襟结构" };
            case "studio-scene":
                return { label: "新场景", placeholder: "例如：临窗木质陈列桌，午后柔和自然侧光" };
            case "studio-mesh":
                return { label: "立体效果说明（可选）", placeholder: "例如：浅灰棚拍背景，强调肩袖立体轮廓" };
            case "studio-expand":
                return { label: "画外延展描述（可选）", placeholder: "例如：延续室内暖调浅灰墙面与木地板" };
            case "studio-cutout":
                return { label: "抠图范围说明（可选）", placeholder: "例如：保留完整毛衣与领口，去除人物与背景" };
            case "print-extraction":
                return { label: "印花保留说明（可选）", placeholder: "例如：保留胸前完整猫咪图案与蝴蝶结细节" };
            case "studio-flatlay":
                return { label: "平铺整理要求（可选）", placeholder: "例如：双袖自然垂放微向内收，纯白无影底" };
            case "studio-on-model":
                return { label: "模特与场景要求（可选）", placeholder: "例如：年轻亚洲女模特，韩系浅灰棚拍全身" };
            case "studio-angles":
                return { label: "灯光与背景要求（可选）", placeholder: "例如：纯白棚拍无影背景，柔和均匀布光" };
            default:
                return { label: "拍摄要求（可选）", placeholder: "背景、光线或展示风格" };
        }
    })();
    const issue = studioInputIssue(kind, ordered, o) || (angles && !views.length ? "请选择拍摄角度" : "");
    const set = (patch: Partial<StudioOptions>) => {
        if (locked) return;
        setDraftError("");
        onPatch({ studioOptions: { ...o, ...patch } });
    };
    const rawCount = table?.generationSettings?.count ?? (o.count === undefined ? undefined : String(o.count));
    const normalizedCount = allowsMultiCount ? (rawCount === undefined ? undefined : String(Math.max(1, Math.min(accountBatchLimit, Math.floor(Number(rawCount)) || 1)))) : "1";
    const rawGenerationSettings = {
        model: table?.generationSettings?.model || o.model,
        imageModel: table?.generationSettings?.imageModel || o.imageModel,
        imageResolution: table?.generationSettings?.imageResolution || o.imageResolution,
        imageParameters: table?.generationSettings?.imageParameters || o.imageParameters,
        quality: table?.generationSettings?.quality || o.quality,
        size: table?.generationSettings?.size || o.size,
        transparentBackground: table?.generationSettings?.transparentBackground || o.transparentBackground,
        count: normalizedCount,
    };
    const generationSettings = Object.fromEntries(Object.entries(rawGenerationSettings).filter(([, v]) => v !== undefined && v !== "")) as Partial<typeof rawGenerationSettings>;
    const studioGenerationOptions: Partial<StudioOptions> = {
        ...generationSettings,
        count: allowsMultiCount ? (normalizedCount === undefined ? undefined : Number(normalizedCount)) : 1,
    };
    const leads = tool.max === 2 || kind === "studio-on-model",
        otherLabel = kind === "studio-scene" ? "场景底图" : kind === "studio-try-on" ? "指定服装" : "新模特参考";
    const second = ordered.find((n) => n !== lead && n.id !== o.poseId);
    const resolvedModelSelection = model ? nodeBatchImageSelection(globalConfig, generationSettings, requiresTransparentPng(kind)) : undefined;
    const activeModel = resolvedModelSelection?.model || generationSettings.model || generationSettings.imageModel || globalConfig.imageModel || globalConfig.model || "";
    const modelBlockIssue =
        model && ordered.length > 0
            ? batchImageModelIssue({ ...globalConfig, ...resolvedModelSelection, ...generationSettings, model: activeModel, imageModel: activeModel, taskWorkflowProvider: "model" }, activeModel, {
                  references: Math.max(1, ordered.length),
                  transparent: requiresTransparentPng(kind),
              })
            : "";
    const current = model && rows.length > 0 && studioBindingsCurrent(model, table, inputs);
    const receipts = rows.map((row) => ({ row, receipt: batchRowReceipt(node, row, nodeById.get(row.outputNodeId || "")) }));
    const activeCount = receipts.filter((i) => i.receipt.state === "running").length;
    const retryableReceipts = receipts.filter((i): i is { row: (typeof receipts)[number]["row"]; receipt: Extract<(typeof receipts)[number]["receipt"], { state: "retry" }> } => i.receipt.state === "retry");
    const busyInputs = JSON.stringify([node.id, signature, o, locked]);
    const executionControl = tool.mode === "hybrid" && (kind === "studio-mesh" || execution === "local" || !!node.metadata?.printExtraction || !!node.metadata?.productScenes) && (
        <div className="canvas-function-mode-switch" role="group" aria-label="处理方式" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
            <button type="button" disabled={locked} aria-pressed={execution === "model"} onClick={() => set({ execution: "model" })}>
                <Cpu className="size-3.5 shrink-0" aria-hidden />
                <span>AI 模型生成</span>
            </button>
            <button type="button" disabled={locked} aria-pressed={execution === "local"} onClick={() => set({ execution: "local" })}>
                <HardDrive className="size-3.5 shrink-0" aria-hidden />
                <span>本地 · {tool.local}</span>
            </button>
        </div>
    );
    if (execution === "local" && kind === "product-variation") return <ProductVariationNodeContent node={node} contentReadOnly={locked} executionControl={executionControl} />;
    if (execution === "local" && kind === "print-extraction") return <PrintExtractionNodeContent node={node} contentReadOnly={locked} executionControl={executionControl} />;
    return (
        <FunctionCard
            tool={kind}
            title={tool.title}
            detail={tool.detail}
            badge={model ? "AI 模型" : "本地处理"}
            badgeTone={model ? "ai" : "local"}
            readOnly={locked}
            actions={
                model ? (
                    <>
                        <span role="status">{draftError || issue || modelBlockIssue || (activeCount > 0 ? `生成中 ${activeCount} 张 · 可继续发起新一轮` : "选好模型即可直接生成")}</span>
                        <Button
                            type="primary"
                            icon={<Sparkles size={15} />}
                            disabled={locked || !!issue || !!modelBlockIssue}
                            onClick={() => {
                                try {
                                    setDraftError("");
                                    const draft = studioDraft(model, ordered, { ...o, ...studioGenerationOptions, consent: true });
                                    onGenerate(undefined, { ...draft, generationSettings });
                                } catch (cause) {
                                    setDraftError(cause instanceof Error ? cause.message : "生成任务准备失败");
                                }
                            }}
                        >
                            {(() => {
                                const plannedCount = angles ? views.length : allowsMultiCount ? Math.max(1, Number(normalizedCount) || 1) : 1;
                                return plannedCount > 1 ? `开始生成 ${plannedCount} 张` : "开始生成";
                            })()}
                        </Button>
                    </>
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

            <FunctionSource label={tool.source} input={lead} alt={`${tool.source}预览`} empty="连接画布原图即可自动识别" badge={leads ? "图 1" : undefined}>
                <p className={`canvas-function-source-title truncate ${lead ? "" : "is-empty"}`}>{lead?.title || "等待连入原图"}</p>
            </FunctionSource>

            {leads && Boolean(lead) && Boolean(kind === "studio-try-on" ? ordered[1] : second) && !locked && (
                <div className="canvas-function-flow-swap" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                    <span className="canvas-function-flow-indicator">已自动分配图 1 与图 2</span>
                    <button
                        type="button"
                        className="canvas-function-swap-btn"
                        onClick={() => {
                            const nextLead = kind === "studio-try-on" ? ordered[1] : second;
                            if (!nextLead || !lead) return;
                            set({
                                leadId: nextLead.id,
                                modelId: kind === "studio-try-on" ? nextLead.id : kind === "studio-on-model" ? lead.id : o.modelId === nextLead.id ? undefined : o.modelId,
                                poseId: o.poseId === nextLead.id ? undefined : o.poseId,
                            });
                        }}
                    >
                        <ArrowUpDown className="size-3" aria-hidden />
                        <span>互换图 1 / 图 2</span>
                    </button>
                </div>
            )}

            {kind === "print-extraction" && (
                <div className="studio-choices" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                    <span className="text-xs text-muted-foreground">{crop ? "仅发送框选区域" : "使用整张原图"}</span>
                    <Button size="small" disabled={locked || !printSource} onClick={() => setCropSource(printSource)}>
                        选择区域
                    </Button>
                    {crop && (
                        <Button size="small" disabled={locked} onClick={() => set({ printRegion: undefined })}>
                            使用整图
                        </Button>
                    )}
                    {node.metadata?.storageKey && <CanvasFileDownload key={node.metadata.storageKey} label="下载上次保存的 PNG" filename={`${tool.title}.png`} disabled={false} makeFile={() => readCanvasOriginalBlob(node.metadata!.storageKey!)} />}
                    {cropSource && cropSource === printSource && lead && !locked && (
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
                    badge="图 2"
                    input={kind === "studio-try-on" ? ordered[1] : second}
                    alt={`${otherLabel}预览`}
                    empty={kind === "studio-on-model" ? "可选，不指定则生成虚构模特" : kind === "studio-scene" && model ? "可选，也可以直接描述新场景" : `连接${otherLabel}`}
                />
            )}

            {kind === "studio-on-model" && (
                <FunctionSource label="姿势参考" badge="可选" input={inputs.find((n) => n.id === o.poseId)} alt="姿势参考预览" empty="可选，只参考动作">
                    {inputs.length > 1 && (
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

            <CastLibraryButtons node={node} inputs={inputs} onPick={onPick} />

            {kind === "studio-outfit" && ordered.length > 1 && (
                <ol aria-label="同套搭配的其他单品" className="studio-items">
                    {ordered.slice(1).map((n, i) => (
                        <li key={n.id}>
                            {i + 2} · {n.title}
                        </li>
                    ))}
                </ol>
            )}

            {ordered.length < tool.max ? (
                <div className="canvas-function-wire-hint">
                    <span>从图片节点连线至左侧输入口</span>
                    <span>
                        {ordered.length} / {tool.max}
                    </span>
                </div>
            ) : null}

            {retryableReceipts.length > 0 && current && (
                <ol className="studio-receipts">
                    {retryableReceipts.map(({ row, receipt }, i) => (
                        <li key={row.id}>
                            <span>{`失败任务 ${i + 1}`}</span>
                            <span>{batchReceiptLabel[receipt.state]}</span>
                            <Button size="small" disabled={locked} onClick={() => onRetry(receipt.batchId, receipt.itemId)}>
                                按原参数重试
                            </Button>
                        </li>
                    ))}
                </ol>
            )}

            <fieldset className="studio-controls" disabled={locked} data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                {model === "studio-hero" && (
                    <div className="studio-controls-row">
                        <label>
                            <span>文字语言</span>
                            <select aria-label="主图文字语言" value={heroLanguage} onChange={(e) => set({ heroLanguage: e.target.value as StudioHeroLanguage })}>
                                {(Object.entries(studioHeroLanguages) as [StudioHeroLanguage, string][]).map(([value, label]) => (
                                    <option key={value} value={value}>
                                        {label}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label>
                            <span>投放平台</span>
                            <select aria-label="主图投放平台" value={heroPlatform} onChange={(e) => set({ heroPlatform: e.target.value as StudioHeroPlatform })}>
                                {(Object.entries(studioHeroPlatforms) as [StudioHeroPlatform, string][]).map(([value, label]) => (
                                    <option key={value} value={value}>
                                        {label}
                                    </option>
                                ))}
                            </select>
                        </label>
                    </div>
                )}
                {model === "studio-mesh" && (
                    <label>
                        <span>3D 呈现形态</span>
                        <select aria-label="3D 呈现形态" value={meshStyle} onChange={(e) => set({ meshStyle: e.target.value as StudioMeshStyle })}>
                            {(Object.entries(studioMeshStyles) as [StudioMeshStyle, string][]).map(([value, label]) => (
                                <option key={value} value={value}>
                                    {label}
                                </option>
                            ))}
                        </select>
                    </label>
                )}
                {(model || kind === "studio-hero") && (
                    <>
                        <CanvasFunctionTextAssist
                            nodeId={node.id}
                            referenceNodes={ordered}
                            textModel={o.textModel}
                            onTextModelChange={(textModel) => set({ textModel })}
                            assistContext={{
                                scene: "studio",
                                kind,
                                heroLanguage,
                                heroPlatform,
                                meshStyle,
                                currentValue: brief,
                            }}
                            maxLength={kind === "studio-hero" ? 120 : 500}
                            onApplyText={(text) => set({ brief: text })}
                            title="AI 识图填文案"
                            disabled={locked}
                        />
                        <label>
                            {briefMeta.label}
                            <input value={brief} maxLength={kind === "studio-hero" ? 120 : 500} onChange={(e) => set({ brief: e.target.value })} placeholder={briefMeta.placeholder} />
                        </label>
                    </>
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

            {model ? (
                <CanvasFunctionGenerationSettings
                    disabled={locked}
                    config={globalConfig}
                    values={generationSettings}
                    referenceCount={Math.max(1, ordered.length)}
                    orderReferenceCounts={Array.from({ length: angles ? Math.max(1, views.length) : 1 }, () => Math.max(1, ordered.length))}
                    oneImagePerRow={angles}
                    showCount={allowsMultiCount}
                    countLimit={allowsMultiCount ? accountBatchLimit : 1}
                    requireTransparent={requiresTransparentPng(kind)}
                    onChange={(patch) => {
                        if (locked) return;
                        setDraftError("");
                        const next = { ...generationSettings, ...patch };
                        const nextCount = allowsMultiCount ? (patch.count === undefined ? studioGenerationOptions.count : Math.max(1, Math.min(accountBatchLimit, Math.floor(Number(patch.count)) || 1))) : 1;
                        const nextStudioOptions: Partial<StudioOptions> = { ...studioGenerationOptions, ...patch, count: nextCount };
                        onPatch({ generationSettings: next, studioOptions: { ...o, ...nextStudioOptions } });
                    }}
                />
            ) : null}
        </FunctionCard>
    );
}

import { useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Button, Checkbox, Input, Tag } from "antd";
import { Layers3, RotateCcw, X } from "lucide-react";

import { ModelPicker } from "@/components/model-picker";
import { SegmentedControl } from "@/components/ui/base/segmented-control";
import { AppModal } from "@/components/ui/product/app-modal";
import { resolveModelRequestConfig, selectableModelsByCapability, type AiConfig } from "@/stores/use-config-store";
import { defaultImageParamsForModel } from "@/lib/model-selection";
import { modelCapabilityConfigFor } from "@/lib/model-capabilities";
import { preserveImageSettings } from "@/lib/media-settings";
import { imageQualityLabel } from "@/lib/image-quality";
import { imageLayerOutput, imageLayerPlannerError, imageLayerTierSelection } from "@/lib/canvas/canvas-image-layer-plan";
import { assertImageLayerPixelBudget, initialLayerModel } from "@/lib/canvas/canvas-image-layer-run.mjs";
import { layerDecompositionConfig, supportsExperimentalLayerExtraction, supportsLayerDecomposition } from "@/lib/canvas/canvas-image-layers";
import { navigateToSettings } from "@/lib/settings-navigation";
import type { CanvasNodeData } from "@/types/canvas";

export type CanvasImageLayerDecompositionPayload = {
    prompt: string;
    plannerModel?: string;
    foregrounds?: string;
    regions?: Array<[number, number, number, number]>;
    backgroundRemovalModel?: string;
    independentMaterials?: boolean;
    confirmedWire?: ReturnType<typeof imageLayerOutput>["wire"] | null;
    generationConfig?: Partial<Pick<AiConfig, "model" | "imageModel" | "size" | "quality" | "imageResolution" | "imageParameters">>;
};

const DEFAULT_PROMPT = "拆出完整不透明背景和必要的独立前景。背景移除已拆内容并修补，保留其他环境与设计结构；框内完整照片或场景保留内部内容，不拆碎。前景保持原始比例、位置和细节，使用真实透明背景；不扩展原图画幅。";
const SOURCE_INPUT = { input: { textCount: 0, imageCount: 1, videoCount: 0, audioCount: 0, characterCount: 0 } };

export function CanvasNodeLayerDecompositionDialog({
    dataUrl,
    open,
    config,
    sourceSize,
    forPsd = false,
    onClose,
    onConfirm,
}: {
    dataUrl: string;
    sourceNode?: CanvasNodeData;
    open: boolean;
    config: AiConfig;
    sourceSize?: { width: number; height: number };
    forPsd?: boolean;
    onClose: () => void;
    onConfirm: (payload: CanvasImageLayerDecompositionPayload) => void;
}) {
    const [prompt, setPrompt] = useState(DEFAULT_PROMPT);
    const [measured, setMeasured] = useState<{ url: string; size?: { width: number; height: number } }>();
    const [selection, setSelection] = useState(() => ({ model: "", ...defaultImageParamsForModel(config, "") }));
    const [requestedTier, setRequestedTier] = useState<string>();
    const [plannerModel, setPlannerModel] = useState("");
    const [allowRemoval, setAllowRemoval] = useState(false);
    const [regions, setRegions] = useState<Array<[number, number, number, number]>>([]);
    const [drawing, setDrawing] = useState<{ x: number; y: number } | null>(null);
    const [draft, setDraft] = useState<[number, number, number, number] | null>(null);
    const imageFrameRef = useRef<HTMLDivElement>(null);
    const outputId = useId();
    const configRef = useRef(config);
    configRef.current = config;

    useEffect(() => {
        if (!open) return;
        const current = configRef.current;
        const models = selectableModelsByCapability(current, "image");
        const preferred = [current.imageModel || "", current.model];
        const model = initialLayerModel(models, preferred, (value) => supportsLayerDecomposition(current, value)) || initialLayerModel(models, preferred, (value) => supportsExperimentalLayerExtraction(current, value));
        const modelProfile = modelCapabilityConfigFor(current, model).image;
        const defaults = defaultImageParamsForModel(current, model);
        const preserved = modelProfile
            ? preserveImageSettings(
                  modelProfile,
                  {
                      size: current.size || defaults.size,
                      quality: current.quality || defaults.quality,
                      imageResolution: current.imageResolution || defaults.imageResolution,
                      imageParameters: current.imageParameters || defaults.imageParameters,
                      transparentBackground: defaults.transparentBackground,
                      count: "1",
                  },
                  resolveModelRequestConfig(current, model).interfaceType,
              )
            : defaults;
        setSelection({ model, ...defaults, ...preserved });
        setRequestedTier(preserved.imageResolution && preserved.imageResolution !== "auto" ? preserved.imageResolution : undefined);
        setPlannerModel(initialLayerModel(selectableModelsByCapability(current, "text"), [current.textModel || ""], (value) => !imageLayerPlannerError(current, value)));
        setAllowRemoval(false);
        setPrompt(DEFAULT_PROMPT);
        setRegions([]);
        setDrawing(null);
        setDraft(null);
    }, [dataUrl, forPsd, open]);

    const selectedModel = selection.model;
    const baseConfig = useMemo(() => layerDecompositionConfig(config, selectedModel, selection), [config, selectedModel, selection]);
    const supported = supportsLayerDecomposition(config, selectedModel) || supportsExperimentalLayerExtraction(config, selectedModel);
    const plannerError = imageLayerPlannerError(config, plannerModel);
    const dedicated = supportsLayerDecomposition(config, selectedModel);
    const profile = supported ? modelCapabilityConfigFor(config, selectedModel).image : undefined;
    const dimensions = sourceSize ?? (measured?.url === dataUrl ? measured.size : undefined);
    const tier = useMemo(() => imageLayerTierSelection(baseConfig, supported ? dimensions : undefined, requestedTier), [baseConfig, supported, dimensions, requestedTier]);
    const generationConfig = tier.value !== undefined ? { ...baseConfig, [tier.field]: tier.value } : baseConfig;
    let output: ReturnType<typeof imageLayerOutput> | undefined;
    let outputError = measured?.url === dataUrl && !measured.size ? "原图无法解码，请重新选择图片" : "";
    if (supported && dimensions && !outputError) {
        try {
            assertImageLayerPixelBudget(dimensions, 2, forPsd);
            output = imageLayerOutput(generationConfig, selectedModel, dimensions);
        } catch (error) {
            outputError = error instanceof Error ? error.message : "无法确定此型号的请求尺寸";
        }
    }

    const point = (event: ReactPointerEvent<HTMLDivElement>) => {
        const rect = imageFrameRef.current?.getBoundingClientRect();
        if (!rect) return null;
        return {
            x: Math.max(0, Math.min(1000, ((event.clientX - rect.left) / Math.max(1, rect.width)) * 1000)),
            y: Math.max(0, Math.min(1000, ((event.clientY - rect.top) / Math.max(1, rect.height)) * 1000)),
        };
    };
    const finishBox = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (!drawing) return;
        const next = point(event);
        const box = next ? [Math.min(drawing.x, next.x), Math.min(drawing.y, next.y), Math.max(drawing.x, next.x), Math.max(drawing.y, next.y)] : draft;
        if (box && box[2] - box[0] >= 2 && box[3] - box[1] >= 2) setRegions((current) => [...current, box.map(Math.round) as [number, number, number, number]]);
        setDrawing(null);
        setDraft(null);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    };

    const handleConfirmClick = () => {
        if (!output) return;
        const scopePrompt = `${prompt.trim()}\n自动拆分：根据实际图像结构选择必要图层，不固定题材或层数；保留完整底图，避免过度拆碎。`;
        const selectedPrompt = regions.length ? `${scopePrompt}\n\n重点处理用户框选的区域。选区坐标（图像 0-1000 坐标系）：${regions.map((region, index) => `区域${index + 1} <bbox>${region.join(" ")}</bbox>`).join("；")}` : scopePrompt;
        onConfirm({
            prompt: selectedPrompt,
            plannerModel,
            backgroundRemovalModel: allowRemoval && !dedicated ? selectedModel : undefined,
            regions,
            independentMaterials: false,
            confirmedWire: output.wire ?? null,
            generationConfig: {
                model: selectedModel,
                imageModel: selectedModel,
                size: output.size,
                quality: generationConfig.quality,
                imageResolution: generationConfig.imageResolution,
                imageParameters: generationConfig.imageParameters,
            },
        });
    };

    return (
        <AppModal flush open={open && Boolean(dataUrl)} onCancel={onClose} footer={null} centered width={1120} title={null} closable={false}>
            <div className="flex max-h-[86vh] flex-col overflow-hidden" data-canvas-no-zoom>
                <header className="flex items-center justify-between gap-4 border-b border-border/60 px-6 py-4">
                    <div className="flex min-w-0 items-center gap-3">
                        <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-amber-500/25 bg-amber-500/10 text-amber-500">
                            <Layers3 className="size-4.5" />
                        </span>
                        <div className="min-w-0">
                            <div className="flex items-center gap-2">
                                <h2 className="m-0 truncate text-base font-semibold tracking-tight text-foreground">AI 图层拆分</h2>
                                <span className="rounded-full border border-border/70 bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{forPsd ? "PSD 分层" : "智能拆层"}</span>
                            </div>
                            <p className="m-0 mt-0.5 truncate text-xs text-muted-foreground">使用视觉规划模型自动分析原图结构，拆分为独立前景与完整背景层{forPsd ? "，拆完可直接导出 PSD" : ""}</p>
                        </div>
                    </div>
                    <button type="button" aria-label="关闭弹窗" onClick={onClose} className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground">
                        <X className="size-4" />
                    </button>
                </header>
                <div className="grid min-h-0 flex-1 gap-6 overflow-y-auto p-6 md:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
                    <div className="grid min-h-[260px] place-items-center overflow-hidden rounded-xl bg-black/5 p-3 dark:bg-white/[0.04] md:min-h-[480px]">
                        <div
                            ref={imageFrameRef}
                            aria-label="框选重点区域"
                            className="relative inline-block max-h-[60vh] max-w-full touch-none select-none"
                            onPointerDown={(event) => {
                                if (event.button !== 0) return;
                                const next = point(event);
                                if (!next) return;
                                event.preventDefault();
                                event.currentTarget.setPointerCapture(event.pointerId);
                                setDrawing(next);
                                setDraft([next.x, next.y, next.x, next.y]);
                            }}
                            onPointerMove={(event) => {
                                if (!drawing) return;
                                const next = point(event);
                                if (next) setDraft([Math.min(drawing.x, next.x), Math.min(drawing.y, next.y), Math.max(drawing.x, next.x), Math.max(drawing.y, next.y)]);
                            }}
                            onPointerUp={finishBox}
                            onPointerCancel={() => {
                                setDrawing(null);
                                setDraft(null);
                            }}
                        >
                            <img
                                key={dataUrl}
                                src={dataUrl}
                                alt="待拆分图片"
                                className="block max-h-[60vh] max-w-full object-contain"
                                draggable={false}
                                onLoad={(event) => setMeasured({ url: dataUrl, size: { width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight } })}
                                onError={() => setMeasured({ url: dataUrl })}
                            />
                            <div className="pointer-events-none absolute inset-0">
                                {regions.map((region, index) => (
                                    <RegionBox key={`${region.join("-")}-${index}`} region={region} label={index + 1} />
                                ))}
                                {draft ? <RegionBox region={draft} label={regions.length + 1} draft /> : null}
                            </div>
                        </div>
                    </div>
                    <div className="flex min-w-0 flex-col gap-4">
                        <label className="grid gap-2 text-sm font-medium">
                            拆层要求
                            <Input.TextArea rows={3} value={prompt} placeholder="描述需要拆分的内容" onChange={(event) => setPrompt(event.target.value)} />
                        </label>
                        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                            {regions.length ? (
                                <>
                                    <Tag>已框选 {regions.length} 处</Tag>
                                    <Button size="small" icon={<RotateCcw className="size-3.5" />} onClick={() => setRegions([])}>
                                        清除选区
                                    </Button>
                                </>
                            ) : (
                                "可在原图上框选重点区域；不框选则由视觉模型自动规划拆分。"
                            )}
                        </div>
                        <div className="space-y-2">
                            <div className="text-sm font-medium opacity-75">视觉规划模型</div>
                            <ModelPicker
                                config={config}
                                value={plannerModel}
                                capability="text"
                                fullWidth
                                showSelectedPrice
                                showConfiguredModelName
                                requirements={SOURCE_INPUT}
                                placeholder="选择视觉规划模型"
                                modelFilter={(model) => !imageLayerPlannerError(config, model)}
                                onMissingConfig={() => navigateToSettings({ continueCreation: true })}
                                onChange={setPlannerModel}
                            />
                            {plannerError ? (
                                <p role="alert" className="text-xs text-red-500">
                                    {plannerError}
                                </p>
                            ) : null}
                        </div>
                        <div className="space-y-2">
                            <div className="text-sm font-medium opacity-75">图层拆分模型</div>
                            <ModelPicker
                                config={output ? { ...generationConfig, size: output.size } : generationConfig}
                                value={selectedModel}
                                capability="image"
                                fullWidth
                                showSelectedPrice={Boolean(output)}
                                exactModel
                                requirements={SOURCE_INPUT}
                                placeholder="选择图层拆分模型"
                                modelFilter={(model) => supportsLayerDecomposition(config, model) || supportsExperimentalLayerExtraction(config, model)}
                                onMissingConfig={() => navigateToSettings({ continueCreation: true })}
                                onChange={(model) => {
                                    setAllowRemoval(false);
                                    setRequestedTier(undefined);
                                    setSelection({ model, ...defaultImageParamsForModel(config, model) });
                                }}
                            />
                            {!supported ? (
                                <p role="alert" className="text-xs text-red-500">
                                    请选择可编辑参考图的图片模型或专用拆层模型
                                </p>
                            ) : null}
                        </div>
                        {profile ? (
                            <div className="grid gap-3 rounded-xl border border-border bg-muted/30 p-3 text-sm" aria-describedby={outputId}>
                                {tier.options.length > 0 && (
                                    <div className="grid gap-1.5">
                                        <span className="font-medium">分辨率</span>
                                        <SegmentedControl ariaLabel="分辨率" value={tier.value} options={tier.options} onChange={setRequestedTier} />
                                    </div>
                                )}
                                {profile.quality.supported && tier.field !== "quality" && profile.quality.values.length > 0 && (
                                    <div className="grid gap-1.5">
                                        <span className="font-medium">画质</span>
                                        <SegmentedControl
                                            ariaLabel="画质"
                                            value={selection.quality}
                                            options={profile.quality.values.map((value) => ({ value, label: imageQualityLabel(value) }))}
                                            onChange={(quality) => setSelection((current) => ({ ...current, quality }))}
                                        />
                                    </div>
                                )}
                                {outputError ? (
                                    <p id={outputId} role="alert" className="m-0 text-destructive">
                                        {outputError}
                                    </p>
                                ) : (
                                    <output id={outputId} aria-live="polite" className="flex flex-wrap items-baseline justify-between gap-2 tabular-nums">
                                        <span className="text-muted-foreground">{output?.wire?.parameter === "aspect_ratio" ? "请求画幅" : "请求尺寸"}</span>
                                        <strong>{!dimensions ? "正在读取原图…" : output?.wire?.parameter === "size" ? `${output.wire.value.replace("x", " × ")} px` : output?.wire?.value || "由模型决定"}</strong>
                                    </output>
                                )}
                            </div>
                        ) : null}
                        {supported && !dedicated && (
                            <Checkbox checked={allowRemoval} onChange={(event) => setAllowRemoval(event.target.checked)}>
                                前景不透明时，用所选型号和规格去背景（每个不透明前景另计 1 次生成）
                            </Checkbox>
                        )}
                        <div className="mt-auto flex justify-end gap-2 pt-2">
                            <Button onClick={onClose}>取消</Button>
                            <Button
                                type="primary"
                                icon={<Layers3 className="size-4" />}
                                disabled={!prompt.trim() || Boolean(plannerError) || !output || !dataUrl || Boolean(drawing)}
                                aria-describedby={outputError && profile ? outputId : undefined}
                                onClick={handleConfirmClick}
                            >
                                开始拆分
                            </Button>
                        </div>
                    </div>
                </div>
            </div>
        </AppModal>
    );
}

function RegionBox({ region, label, draft = false }: { region: [number, number, number, number]; label: number; draft?: boolean }) {
    const [x1, y1, x2, y2] = region;
    return (
        <div
            className={`absolute rounded-sm border-2 ${draft ? "border-dashed border-blue-500 bg-blue-500/10" : "border-solid border-amber-400 bg-amber-400/10"}`}
            style={{ left: `${x1 / 10}%`, top: `${y1 / 10}%`, width: `${(x2 - x1) / 10}%`, height: `${(y2 - y1) / 10}%` }}
        >
            <span className="absolute -left-0.5 -top-0.5 grid size-5 -translate-y-1/2 -translate-x-1/2 place-items-center rounded-full bg-amber-400 text-[var(--fs-label)] font-semibold text-black shadow">{label}</span>
        </div>
    );
}

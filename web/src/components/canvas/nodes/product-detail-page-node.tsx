import { useEffect, useRef, useState } from "react";
import { App, Button, Input, Popconfirm } from "antd";
import { ArrowLeft, Plus, ScanSearch, Sparkles, Trash2 } from "lucide-react";
import { nanoid } from "nanoid";
import { FunctionCard, FunctionSource } from "./function-card";
import { isFashionOriginal } from "@/lib/canvas/fashion-batch";
import {
    buildCanvasDetailPagePlanPrompt,
    createDetailPageDraft,
    DETAIL_PAGE_ALL_SLOTS,
    DETAIL_PAGE_SCREEN_PRESETS,
    detailPageInputMatches,
    detailPageSlots,
    detailPageSlotsForCount,
    parseCanvasDetailPagePlan,
    type DetailPageScreenCount,
} from "@/lib/canvas/product-detail-page";
import { studioHeroLanguages, studioHeroPlatforms, type StudioHeroLanguage, type StudioHeroPlatform } from "@/lib/canvas/commerce-studio";
import { pickDefaultVisionTextModel } from "@/lib/canvas/canvas-function-text-assist";
import { batchReceiptLabel, batchRowReceipt, failedBatchRow } from "@/lib/canvas/canvas-batch-receipt";
import { getActiveUserScope } from "@/lib/user-scope";
import { exportDetailPage } from "@/services/canvas-detail-page-export";
import { buildEcommerceAnalysisGeneration } from "@/lib/ecommerce/ecommerce-analysis-generation";
import { isGenerationTaskCancelled, runBackendGenerationTask } from "@/services/api/generation-task";
import { studioAnalysisMetadata, STUDIO_DOSSIER_CAPABILITY } from "@/lib/ecommerce-studio/dossier-tasks";
import { CanvasFileDownload } from "./canvas-file-download";
import type { CanvasBatchRow, CanvasBatchTableData, CanvasNodeData } from "@/types/canvas";
import { CanvasFunctionGenerationSettings } from "../canvas-function-generation-settings";
import { CanvasFunctionTextAssist } from "../canvas-function-text-assist";
import { modelCapabilityConfigFor } from "@/lib/model-capabilities";
import { useEffectiveConfig } from "@/stores/use-config-store";

type Props = {
    node: CanvasNodeData;
    inputs: CanvasNodeData[];
    nodeById: ReadonlyMap<string, CanvasNodeData>;
    readOnly?: boolean;
    onPatch?: (patch: Partial<CanvasBatchTableData>) => void;
    onRow?: (id: string, patch: Partial<CanvasBatchRow>) => void;
    onGenerate?: (ids?: string[], draftPatch?: Partial<CanvasBatchTableData>) => void;
    onRetry?: (batchId: string, itemId: string) => void;
};

export function SharedProductDetailPage({ node }: { node: CanvasNodeData }) {
    const screens = node.metadata?.sharedDetailScreens || [];
    return (
        <FunctionCard tool={node.type} title="一键详情页" detail="只读预览" badge="只读预览" badgeTone="neutral" readOnly>
            {screens.length ? (
                <ol className="grid gap-2">
                    {screens.map((screen, i) => (
                        <li key={screen.id} className="canvas-function-well">
                            <span className="text-xs text-muted-foreground">
                                {String(i + 1).padStart(2, "0")} · {DETAIL_PAGE_ALL_SLOTS.find((slot) => slot.id === screen.id)?.title || detailPageSlots.find((slot) => slot.id === screen.id)?.title || `第 ${i + 1} 屏`}
                            </span>
                            <p className="mt-1 break-words text-xs font-medium">{screen.headline || "未设置标题"}</p>
                        </li>
                    ))}
                </ol>
            ) : (
                <p className="text-xs text-muted-foreground">暂无可展示的分屏。</p>
            )}
        </FunctionCard>
    );
}

export function ProductDetailPageNodeContent({ node, inputs, nodeById, readOnly, onPatch, onRow, onGenerate, onRetry }: Props) {
    const { message } = App.useApp();
    const globalConfig = useEffectiveConfig();
    const table = node.metadata?.batchTable;
    const effectiveReadOnly = Boolean(readOnly || node.metadata?.locked);
    const input = inputs.length === 1 && isFashionOriginal(inputs[0]) ? inputs[0] : undefined;
    const current = detailPageInputMatches(table, input);

    const [selectedTextModel, setSelectedTextModel] = useState<string>(table?.studioOptions?.textModel || "");
    const activeTextModel = pickDefaultVisionTextModel(globalConfig, selectedTextModel || table?.studioOptions?.textModel);
    const savedScreenCount = table?.studioOptions?.detailScreenCount;
    const initialScreenCount: DetailPageScreenCount = DETAIL_PAGE_SCREEN_PRESETS.some((p) => p.count === savedScreenCount) ? (savedScreenCount as DetailPageScreenCount) : 5;
    const [screenCount, setScreenCount] = useState<DetailPageScreenCount>(initialScreenCount);
    const [platform, setPlatform] = useState<StudioHeroPlatform>((table?.studioOptions?.heroPlatform as StudioHeroPlatform) || "taobao");
    const [language, setLanguage] = useState<StudioHeroLanguage>((table?.studioOptions?.heroLanguage as StudioHeroLanguage) || "zh-CN");
    const [sellerNotes, setSellerNotes] = useState<string>(table?.productLock || "");
    const [planning, setPlanning] = useState(false);
    const planningRef = useRef(false);
    const planAbortRef = useRef<AbortController | null>(null);

    useEffect(
        () => () => {
            planAbortRef.current?.abort();
        },
        [],
    );

    const rows = (table?.rows || []).map((row, index) => {
        const title = row.cells?.slotTitle?.trim() || DETAIL_PAGE_ALL_SLOTS.find((s) => s.id === row.id || row.id.startsWith(`${s.id}:`))?.title || `第 ${index + 1} 屏`;
        const output = nodeById.get(row.outputNodeId || "");
        return { row, title, output, screen: batchRowReceipt(node, row, output) };
    });
    const chosen = rows.filter(({ row, screen }) => screen.state === "draft" && row.enabled);
    const enabledRows = rows.filter(({ row }) => row.enabled);
    const canGenerate = current && !!table?.productLock?.trim() && chosen.length > 0 && chosen.every(({ row }) => row.prompt.trim());
    const canRegenerateRound = current && !!table?.productLock?.trim() && enabledRows.length > 0 && enabledRows.every(({ row }) => row.prompt.trim());
    const ready = rows.flatMap(({ row, screen, output, title }) => (screen.state === "done" && output?.metadata?.storageKey ? [{ id: row.id, title, headline: row.cells?.headline || "", storageKey: output.metadata.storageKey }] : []));
    const complete = current && enabledRows.length > 0 && enabledRows.every(({ row }) => ready.some((item) => item.id === row.id));
    const generationSettings = table?.generationSettings || {};

    const previewSlots = detailPageSlotsForCount(screenCount);

    const runAiPlan = async () => {
        if (!input || planningRef.current || planning || effectiveReadOnly) return;
        if (!activeTextModel) {
            message.warning("当前没有可用的文字分析模型，已为你按模板编排");
            onPatch?.(createDetailPageDraft(input, { screenCount, platform, language, productLock: sellerNotes.trim() || input.title || "商品原图实拍" }));
            return;
        }
        planningRef.current = true;
        planAbortRef.current?.abort();
        const controller = new AbortController();
        planAbortRef.current = controller;
        setPlanning(true);
        try {
            const textCapabilities = modelCapabilityConfigFor(globalConfig, activeTextModel).text;
            const supportsVision = (textCapabilities?.references.maxImages ?? 0) > 0;
            if (!supportsVision && !sellerNotes.trim()) {
                message.warning("当前所选文字模型不支持识图，请换用支持识图的文字模型或先填写商品信息");
                return;
            }
            const generation = buildEcommerceAnalysisGeneration(globalConfig, activeTextModel, { textCount: 1, imageCount: supportsVision ? 1 : 0, videoCount: 0, audioCount: 0, characterCount: 0 });
            const prompt = buildCanvasDetailPagePlanPrompt({ platform, language, screenCount, sellerNotes });
            const result = await runBackendGenerationTask({
                mode: "text",
                expectedUserScope: getActiveUserScope(),
                signal: controller.signal,
                prompt,
                config: generation,
                referenceImages: supportsVision
                    ? [
                          {
                              id: input.id,
                              name: input.title || "product.png",
                              type: input.metadata?.mimeType || "image/png",
                              storageKey: input.metadata?.storageKey,
                              dataUrl: "",
                          },
                      ]
                    : [],
                streamText: true,
                metadata: {
                    ...studioAnalysisMetadata(node.id, "plan", { platform, productName: input.title }, STUDIO_DOSSIER_CAPABILITY),
                    source: "canvas-detail-page",
                },
            });
            if (controller.signal.aborted) return;
            const plan = parseCanvasDetailPagePlan(result.text || "", screenCount);
            onPatch?.({
                ...createDetailPageDraft(input, { screenCount, plan, platform, language }),
                studioOptions: { ...table?.studioOptions, heroPlatform: platform, heroLanguage: language, detailScreenCount: screenCount, textModel: activeTextModel },
            });
            message.success(`AI 已完成商品分析并策划 ${plan.screens.length} 屏详情页`);
        } catch (error) {
            if (isGenerationTaskCancelled(error, controller.signal)) return;
            message.error(error instanceof Error ? error.message : "AI 分析策划失败，请重试或直接套用模板");
        } finally {
            if (planAbortRef.current === controller) {
                planAbortRef.current = null;
                planningRef.current = false;
                if (!controller.signal.aborted) setPlanning(false);
            }
        }
    };

    const addCustomScreen = () => {
        if (!input || !table || effectiveReadOnly) return;
        const nextIndex = table.rows.length + 1;
        const nextRow: CanvasBatchRow = {
            id: `detail-custom-${nanoid(5)}`,
            enabled: true,
            inputNodeIds: [input.id],
            prompt: "电商详情页补充展示屏：围绕图1商品展示真实质感与使用氛围，商业棚拍柔和光线，主体突出且预留干净留白。",
            cells: { headline: "", slotTitle: `补充屏 ${nextIndex}` },
        };
        onPatch?.({ rows: [...table.rows, nextRow] });
    };

    const removeScreen = (rowId: string) => {
        if (!table || effectiveReadOnly || table.rows.length <= 1) return;
        onPatch?.({ rows: table.rows.filter((item) => item.id !== rowId) });
    };

    return (
        <FunctionCard
            tool={node.type}
            title="一键详情页"
            detail={rows.length ? `已策划 ${rows.length} 屏 · 750 px 电商长图` : "AI 识图策划 · 支持 3–10 屏自由编排"}
            badge="AI 详情页"
            badgeTone="ai"
            readOnly={effectiveReadOnly}
            actions={
                !rows.length ? (
                    <>
                        <span role="status">{planning ? "文字模型正在看图策划详情页…" : input ? `已接入原图 · 将策划 ${screenCount} 屏` : "等待接入商品原图"}</span>
                        <Button disabled={effectiveReadOnly || !input || planning} onClick={() => input && onPatch?.(createDetailPageDraft(input, { screenCount, platform, language, productLock: sellerNotes.trim() }))}>
                            按模板编排
                        </Button>
                        <Button type="primary" icon={<ScanSearch className="size-3.5" />} loading={planning} disabled={effectiveReadOnly || !input} onClick={() => void runAiPlan()}>
                            AI 分析并策划 {screenCount} 屏
                        </Button>
                    </>
                ) : (
                    !effectiveReadOnly && (
                        <>
                            <Popconfirm
                                title="确认返回重选吗？"
                                description="当前已策划的分屏列表和修改内容将被清空，已生成的画布图片节点仍会保留。"
                                okText="返回重选"
                                cancelText="取消"
                                okButtonProps={{ danger: true }}
                                onConfirm={() => {
                                    setSellerNotes(table?.productLock || "");
                                    onPatch?.({ rows: [] });
                                }}
                            >
                                <Button icon={<ArrowLeft className="size-3.5" />}>返回重选</Button>
                            </Popconfirm>
                            <CanvasFileDownload
                                key={JSON.stringify([getActiveUserScope(), node.id, input?.metadata?.storageKey, complete, ready])}
                                disabled={!complete}
                                label="下载详情页 ZIP"
                                makeFile={(signal) => exportDetailPage(ready, signal)}
                                filename={`${node.title || "画布"}.zip`}
                            />
                            {chosen.length > 0 ? (
                                <Button type="primary" icon={<Sparkles className="size-3.5" />} disabled={!canGenerate} onClick={() => onGenerate?.(chosen.map(({ row }) => row.id))}>
                                    开始生成 {chosen.length} 屏
                                </Button>
                            ) : (
                                <Button
                                    type="primary"
                                    icon={<Sparkles className="size-3.5" />}
                                    disabled={!canRegenerateRound}
                                    onClick={() => {
                                        const enabledIds = new Set(enabledRows.map(({ row }) => row.id));
                                        onGenerate?.(
                                            enabledRows.map(({ row }) => row.id),
                                            {
                                                rows: (table?.rows || []).map((row) => (enabledIds.has(row.id) ? { ...row, outputNodeId: undefined, generatedInputSignature: undefined, inputChanged: undefined } : row)),
                                                generationSettings,
                                            },
                                        );
                                    }}
                                >
                                    再生成 {enabledRows.length} 屏
                                </Button>
                            )}
                        </>
                    )
                )
            }
        >
            {!rows.length ? (
                <>
                    <FunctionSource label="商品原图" alt="详情页商品预览" input={input} empty="请接入一张已保存的商品原图" />
                    <fieldset className="studio-controls" disabled={effectiveReadOnly || planning} data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                        <div className="studio-controls-row">
                            <label>
                                <span>投放平台</span>
                                <select
                                    aria-label="详情页投放平台"
                                    value={platform}
                                    onChange={(e) => {
                                        const next = e.target.value as StudioHeroPlatform;
                                        setPlatform(next);
                                        onPatch?.({ studioOptions: { ...table?.studioOptions, heroPlatform: next } });
                                    }}
                                >
                                    {(Object.entries(studioHeroPlatforms) as [StudioHeroPlatform, string][]).map(([value, label]) => (
                                        <option key={value} value={value}>
                                            {label}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <label>
                                <span>文字语言</span>
                                <select
                                    aria-label="详情页文字语言"
                                    value={language}
                                    onChange={(e) => {
                                        const next = e.target.value as StudioHeroLanguage;
                                        setLanguage(next);
                                        onPatch?.({ studioOptions: { ...table?.studioOptions, heroLanguage: next } });
                                    }}
                                >
                                    {(Object.entries(studioHeroLanguages) as [StudioHeroLanguage, string][]).map(([value, label]) => (
                                        <option key={value} value={value}>
                                            {label}
                                        </option>
                                    ))}
                                </select>
                            </label>
                        </div>

                        <div className="grid gap-1.5">
                            <span className="text-[11.5px] font-medium text-muted-foreground">策划屏数</span>
                            <div className="studio-choices" role="group" aria-label="详情页屏数">
                                {DETAIL_PAGE_SCREEN_PRESETS.map((preset) => (
                                    <button
                                        type="button"
                                        key={preset.count}
                                        aria-pressed={screenCount === preset.count}
                                        onClick={() => {
                                            setScreenCount(preset.count);
                                            onPatch?.({ studioOptions: { ...table?.studioOptions, detailScreenCount: preset.count } });
                                        }}
                                    >
                                        {preset.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        <CanvasFunctionTextAssist
                            variant="card"
                            nodeId={node.id}
                            referenceNodes={input ? [input] : []}
                            textModel={activeTextModel}
                            onTextModelChange={(textModel) => {
                                setSelectedTextModel(textModel);
                                onPatch?.({ studioOptions: { ...table?.studioOptions, textModel } });
                            }}
                            assistContext={{ scene: "detail-notes", platform, currentValue: sellerNotes }}
                            maxLength={300}
                            actionLabel="AI 提炼卖点"
                            title="AI 分析策划文本模型"
                            disabled={effectiveReadOnly || planning}
                            onApplyText={(text) => {
                                setSellerNotes(text);
                                onPatch?.({ productLock: text });
                            }}
                        />

                        <label>
                            补充商品信息（可选）
                            <input
                                value={sellerNotes}
                                maxLength={300}
                                placeholder="例如：100% 美利奴羊毛、宽松落肩版型、秋冬通勤穿搭"
                                onChange={(e) => {
                                    setSellerNotes(e.target.value);
                                    onPatch?.({ productLock: e.target.value });
                                }}
                            />
                        </label>
                    </fieldset>
                    <ol className="canvas-function-sheet" aria-label="分屏顺序">
                        {previewSlots.map((slot, index) => (
                            <li key={slot.id}>
                                <span>{String(index + 1).padStart(2, "0")}</span>
                                {slot.title}
                            </li>
                        ))}
                    </ol>
                </>
            ) : (
                <>
                    {!current && !effectiveReadOnly && (
                        <p role="status" className="text-xs text-muted-foreground">
                            商品原图已断开或换版。请恢复原图，或点击「返回重选」基于新图重新策划。
                        </p>
                    )}
                    <label className="grid gap-1.5 text-xs font-medium text-muted-foreground" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                        已核实的商品事实（AI 识别可微调）
                        <Input.TextArea
                            aria-label="已核实的商品事实"
                            placeholder="如：实拍款号、可见结构与核心卖点。未核实的价格、认证不要填。"
                            rows={2}
                            maxLength={1200}
                            disabled={effectiveReadOnly}
                            value={table?.productLock || ""}
                            onChange={(e) => onPatch?.({ productLock: e.target.value })}
                        />
                    </label>
                    <div className="grid gap-2" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                        {rows.map(({ row, screen, title }, i) => (
                            <div key={row.id} className="canvas-function-well space-y-2">
                                <div className="flex items-center gap-2">
                                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-xs font-semibold">
                                        <input
                                            type="checkbox"
                                            className="accent-primary"
                                            disabled={effectiveReadOnly || !current || (screen.state !== "draft" && screen.state !== "retry")}
                                            checked={row.enabled}
                                            onChange={(e) => onRow?.(row.id, { enabled: e.target.checked })}
                                        />
                                        <span className="truncate">
                                            {String(i + 1).padStart(2, "0")} · {title}
                                        </span>
                                    </label>
                                    <span className="rounded-full bg-foreground/5 px-2 py-0.5 text-[11px] text-muted-foreground">{batchReceiptLabel[screen.state]}</span>
                                    {!effectiveReadOnly && rows.length > 1 && screen.state === "draft" && (
                                        <button type="button" aria-label={`删除第 ${i + 1} 屏`} className="grid size-5 place-items-center rounded text-muted-foreground hover:bg-foreground/10 hover:text-destructive" onClick={() => removeScreen(row.id)}>
                                            <Trash2 className="size-3" />
                                        </button>
                                    )}
                                </div>
                                <Input
                                    size="small"
                                    aria-label={`${title}本地标题`}
                                    placeholder="可选标题 · 导出时本地排字"
                                    maxLength={60}
                                    readOnly={effectiveReadOnly}
                                    value={row.cells?.headline || ""}
                                    onChange={(e) => onRow?.(row.id, { cells: { ...row.cells, headline: e.target.value } })}
                                />
                                <details className="text-xs text-muted-foreground">
                                    <summary className="cursor-pointer select-none">画面说明（点击可编辑）</summary>
                                    <Input.TextArea className="mt-1.5" aria-label={`${title}画面说明`} rows={2} maxLength={600} readOnly={effectiveReadOnly} value={row.prompt} onChange={(e) => onRow?.(row.id, { prompt: e.target.value })} />
                                </details>
                                {screen.state === "retry" && !effectiveReadOnly && (
                                    <Button size="small" disabled={!row.enabled || !current} onClick={() => onRetry?.(screen.batchId, screen.itemId)}>
                                        重试此屏（原参数）
                                    </Button>
                                )}
                                {!effectiveReadOnly && failedBatchRow(node, row, nodeById) && (
                                    <Button size="small" disabled={!current} onClick={() => onGenerate?.([row.id])}>
                                        更换模型
                                    </Button>
                                )}
                            </div>
                        ))}
                        {!effectiveReadOnly && input && (
                            <Button size="small" type="dashed" icon={<Plus className="size-3.5" />} onClick={addCustomScreen}>
                                添加一屏
                            </Button>
                        )}
                    </div>
                </>
            )}

            <CanvasFunctionGenerationSettings
                disabled={effectiveReadOnly}
                config={globalConfig}
                values={generationSettings}
                referenceCount={1}
                showCount={false}
                onChange={(patch) => !effectiveReadOnly && onPatch?.({ generationSettings: { ...generationSettings, ...patch } })}
            />
        </FunctionCard>
    );
}

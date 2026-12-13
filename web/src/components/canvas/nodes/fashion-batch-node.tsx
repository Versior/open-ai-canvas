import { Button, Popconfirm } from "antd";
import { ArrowUp, ArrowUpDown, Images, RotateCcw, Sparkles } from "lucide-react";
import { CachedResourceImage } from "@/components/cached-resource-image";
import { FunctionCard, FunctionSource } from "./function-card";
import { CastLibraryButtons } from "./cast-library-buttons";
import type { CastLibrary } from "@/lib/canvas/canvas-cast-library";
import { batchReceiptLabel, batchRowReceipt, failedBatchRow } from "@/lib/canvas/canvas-batch-receipt";
import { createFashionBatchDraft, fashionBatchInputsMatch, fashionBatchProblem, MAX_FASHION_VARIANTS, orderedActionSteps } from "@/lib/canvas/fashion-batch";
import { CanvasNodeType, type CanvasBatchRow, type CanvasBatchTableData, type CanvasNodeData } from "@/types/canvas";
import { CanvasFunctionGenerationSettings } from "../canvas-function-generation-settings";
import { nodeBatchImageSelection } from "@/lib/canvas/canvas-batch-image-model";
import { useEffectiveConfig } from "@/stores/use-config-store";

type Props = {
    node: CanvasNodeData;
    inputs: CanvasNodeData[];
    originals?: readonly CanvasNodeData[];
    nodeById: ReadonlyMap<string, CanvasNodeData>;
    onPatch: (patch: Partial<CanvasBatchTableData>) => void;
    onRow: (id: string, patch: Partial<CanvasBatchRow>) => void;
    onPick: (library: CastLibrary) => void;
    onConnect?: (sourceId: string) => void;
    onGenerate: (ids?: string[], draftPatch?: Partial<CanvasBatchTableData>) => void;
    onRetry: (batchId: string, itemId: string) => void;
};

export function FashionBatchNodeContent({ node, inputs, nodeById, onPatch, onRow, onPick, onGenerate, onRetry }: Props) {
    const globalConfig = useEffectiveConfig();
    const pose = node.type === CanvasNodeType.PoseVariation;
    const action = node.type === CanvasNodeType.ActionVariation;
    const fixedPerson = pose || action;
    const kind = action ? CanvasNodeType.ActionVariation : pose ? CanvasNodeType.PoseVariation : CanvasNodeType.MultiModel;
    const title = action ? "动作裂变" : pose ? "姿势裂变" : "一图多模";
    const anchorLabel = fixedPerson ? "目标模特" : "同款服装";
    const variantLabel = action ? "关键帧" : pose ? "姿势" : "模特";
    const table = node.metadata?.batchTable;
    const storedAnchorId = fixedPerson ? table?.poseSubjectId : table?.multiModel?.garmentId;
    // 连线即自动认领第 1 张原图为主图（锚点），其余连入的画布图片自动进入参考列表，不再强迫下拉手选。
    const anchor = inputs.find((n) => n.id === storedAnchorId) ?? inputs[0];
    const others = inputs.filter((n) => n.id !== anchor?.id);
    const variants = action ? orderedActionSteps(others, table?.actionStepIds) : others;
    const issue = fashionBatchProblem(kind, anchor, variants);
    const locked = Boolean(node.metadata?.locked);
    const current = fashionBatchInputsMatch(kind, table, inputs);
    const rows = (table?.rows || []).map((row) => ({ row, receipt: batchRowReceipt(node, row, nodeById.get(row.outputNodeId || "")) }));
    const chosen = rows.filter(({ row, receipt }) => receipt.state === "draft" && row.enabled);
    const generationSettings = table?.generationSettings || {};
    const { count } = nodeBatchImageSelection(globalConfig, generationSettings);
    const excluded = new Set(table?.excludedVariantIds);
    const enabledVariants = variants.filter((variant) => !excluded.has(variant.id));
    const promoteToAnchor = (id: string) => {
        if (locked) return;
        onPatch(fixedPerson ? { poseSubjectId: id } : { multiModel: { garmentId: id } });
    };
    const triggerGenerate = () => {
        if (!anchor || issue || locked || !enabledVariants.length) return;
        const draft = createFashionBatchDraft(kind, anchor, variants, true);
        onGenerate(undefined, {
            ...draft,
            excludedVariantIds: undefined,
            rows: draft.rows.map((row, index) => ({ ...row, enabled: !excluded.has(variants[index].id) })),
            generationSettings,
        });
    };
    return (
        <FunctionCard
            tool={kind}
            title={title}
            detail={action ? "同一人物，按画布或姿势库动作生成多帧" : pose ? "同一模特，按画布或姿势库图批量换姿势" : "同一件服装，按画布或模特库图批量上身"}
            badge="AI 批量"
            badgeTone="ai"
            readOnly={locked}
            actions={
                rows.length ? (
                    !locked && (
                        <>
                            <span role="status">{chosen.length ? `还有 ${chosen.length} / ${rows.length} 项待生成` : `已提交 ${rows.length} 项任务 · 可继续并发生成`}</span>
                            <Popconfirm
                                title="确认返回编排吗？"
                                description="当前批量任务清单将被重置，已生成的画布图片节点仍会保留。"
                                okText="返回编排"
                                cancelText="取消"
                                okButtonProps={{ danger: true }}
                                onConfirm={() => onPatch({ rows: [], poseInputs: undefined, multiModel: table?.multiModel ? { garmentId: table.multiModel.garmentId } : undefined })}
                            >
                                <Button icon={<RotateCcw className="size-3.5" />}>返回编排</Button>
                            </Popconfirm>
                            {chosen.length > 0 ? (
                                <Button type="primary" icon={<Sparkles className="size-3.5" />} disabled={!current} onClick={() => onGenerate(chosen.map(({ row }) => row.id))}>
                                    继续生成 {chosen.length * (Number(count) || 1)} 张
                                </Button>
                            ) : (
                                <Button type="primary" icon={<Sparkles className="size-3.5" />} disabled={!anchor || !!issue || !enabledVariants.length} onClick={triggerGenerate}>
                                    再生成 {enabledVariants.length * (Number(count) || 1)} 张
                                </Button>
                            )}
                        </>
                    )
                ) : (
                    <>
                        <span role="status">{issue || `已就绪 · 将并发生成 ${enabledVariants.length * (Number(count) || 1)} 张`}</span>
                        <Button type="primary" icon={<Sparkles className="size-3.5" />} disabled={locked || !!issue || !enabledVariants.length} onClick={triggerGenerate}>
                            {enabledVariants.length > 0 ? `开始生成 ${enabledVariants.length * (Number(count) || 1)} 张` : "开始生成"}
                        </Button>
                    </>
                )
            }
        >
            {rows.length ? (
                <>
                    <FunctionSource label={anchorLabel} input={anchor} alt={`${anchorLabel}预览`} empty="原图已断开" badge="主图" />
                    {!current && (
                        <p role="status" className="text-xs text-muted-foreground">
                            原图已断开或换版。可恢复连线，或点「返回编排」按新连线直接重新生成。
                        </p>
                    )}
                    <ol className="grid gap-1.5" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                        {rows.map(({ row, receipt }, i) => (
                            <li key={row.id} className="canvas-function-check-card flex-wrap">
                                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                                    <input type="checkbox" disabled={locked || !current || (receipt.state !== "draft" && receipt.state !== "retry")} checked={row.enabled} onChange={(e) => onRow(row.id, { enabled: e.target.checked })} />
                                    <span className="truncate">
                                        {String(i + 1).padStart(2, "0")} · {nodeById.get(row.inputNodeIds[fixedPerson ? 1 : 0])?.title || `${variantLabel}原图已断开`}
                                    </span>
                                </label>
                                <span className="rounded-full bg-foreground/5 px-2 py-0.5 text-[11px] text-muted-foreground">{batchReceiptLabel[receipt.state]}</span>
                                {receipt.state === "retry" && !locked && (
                                    <Button size="small" disabled={!current || !row.enabled} onClick={() => onRetry(receipt.batchId, receipt.itemId)}>
                                        按原参数重试
                                    </Button>
                                )}
                                {failedBatchRow(node, row, nodeById) && (
                                    <Button size="small" disabled={!current} onClick={() => onGenerate([row.id])}>
                                        更换模型
                                    </Button>
                                )}
                            </li>
                        ))}
                    </ol>
                </>
            ) : (
                <>
                    <FunctionSource label={`${anchorLabel}（主图）`} badge="自动识别" input={anchor} alt={`${anchorLabel}预览`} empty={`从画布连线 1 张${anchorLabel}图，自动识别为主图`}>
                        <p className={`canvas-function-source-title truncate ${anchor ? "" : "is-empty"}`}>{anchor?.title || `等待连入${anchorLabel}`}</p>
                    </FunctionSource>
                    <div className="canvas-function-batch">
                        <header>
                            <strong>{action ? "动作参考图（画布连线 / 姿势库）" : pose ? "姿势参考图（画布连线 / 姿势库）" : "目标模特图（画布连线 / 模特库）"}</strong>
                            <span>
                                {variants.length} / {MAX_FASHION_VARIANTS}
                            </span>
                        </header>
                        {variants.length > 0 ? (
                            <ul className="grid gap-1.5 text-xs text-muted-foreground" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                                {variants.map((variant, i) => (
                                    <li key={variant.id} className="flex items-center gap-2">
                                        <input
                                            type="checkbox"
                                            aria-label={`生成 ${variant.title}`}
                                            className="accent-primary"
                                            disabled={locked}
                                            checked={!excluded.has(variant.id)}
                                            onChange={(event) => {
                                                const checked = event.target.checked;
                                                const excludedVariantIds = variants.filter(({ id }) => (id === variant.id ? !checked : excluded.has(id))).map(({ id }) => id);
                                                onPatch({ excludedVariantIds });
                                            }}
                                        />
                                        <span className="canvas-function-variant-thumb">
                                            <CachedResourceImage storageKey={variant.metadata?.storageKey} src={variant.metadata?.content} variant="thumbnail" alt="" draggable={false} className="size-full object-contain" />
                                        </span>
                                        <span className="min-w-0 flex-1 truncate text-foreground">
                                            {i + 1}. {variant.title}
                                        </span>
                                        {!locked && (
                                            <button type="button" title={`将「${variant.title}」设为${anchorLabel}`} className="canvas-function-swap-btn" onClick={() => promoteToAnchor(variant.id)}>
                                                <ArrowUpDown className="size-3" aria-hidden />
                                                <span>设为主图</span>
                                            </button>
                                        )}
                                        {action && i > 0 && (
                                            <Button
                                                size="small"
                                                icon={<ArrowUp className="size-3.5" />}
                                                aria-label={`上移第 ${i + 1} 帧`}
                                                disabled={locked}
                                                onClick={() => {
                                                    const order = variants.map((n) => n.id);
                                                    [order[i - 1], order[i]] = [order[i], order[i - 1]];
                                                    onPatch({ actionStepIds: order });
                                                }}
                                            />
                                        )}
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <div className="canvas-function-batch-empty">
                                <Images aria-hidden className="size-5 opacity-70" />
                                <p className="m-0">
                                    {action ? "直接从画布拖线连接 2–6 张自有动作参考图，或从下方姿势库添加。" : pose ? "直接从画布拖线连接 1–6 张自有姿势参考图，或从下方姿势库添加。" : "直接从画布拖线连接 2–6 张自有模特图，或从下方模特库添加。"}
                                </p>
                            </div>
                        )}
                        <CastLibraryButtons node={node} inputs={inputs} onPick={onPick} />
                        <div className="canvas-function-wire-hint">
                            <span>支持直接拖线画布任意图片（库里没有也能用）</span>
                            <span>
                                {inputs.length} / {MAX_FASHION_VARIANTS + 1}
                            </span>
                        </div>
                    </div>
                </>
            )}

            <CanvasFunctionGenerationSettings
                disabled={locked}
                config={globalConfig}
                values={generationSettings}
                referenceCount={2}
                showCount
                cameraControl={generationSettings?.cameraControl}
                onCameraControlChange={(cameraControl) => !locked && onPatch({ generationSettings: { ...generationSettings, cameraControl } })}
                onChange={(patch) => !locked && onPatch({ generationSettings: { ...generationSettings, ...patch } })}
            />
        </FunctionCard>
    );
}

import { Button } from "antd";
import { ArrowUp, Images, Play } from "lucide-react";
import { useLayoutEffect, useState } from "react";
import { CachedResourceImage } from "@/components/cached-resource-image";
import { FunctionCard, FunctionOriginalPicker, FunctionSource } from "./function-card";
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
    originals: readonly CanvasNodeData[];
    nodeById: ReadonlyMap<string, CanvasNodeData>;
    onPatch: (patch: Partial<CanvasBatchTableData>) => void;
    onRow: (id: string, patch: Partial<CanvasBatchRow>) => void;
    onPick: (library: CastLibrary) => void;
    onConnect: (sourceId: string) => void;
    onGenerate: (ids?: string[], draft?: CanvasBatchTableData) => void;
    onRetry: (batchId: string, itemId: string) => void;
};

export function FashionBatchNodeContent({ node, inputs, originals, nodeById, onPatch, onRow, onPick, onConnect, onGenerate, onRetry }: Props) {
    const globalConfig = useEffectiveConfig();
    const pose = node.type === CanvasNodeType.PoseVariation;
    const action = node.type === CanvasNodeType.ActionVariation;
    const fixedPerson = pose || action;
    const kind = action ? CanvasNodeType.ActionVariation : pose ? CanvasNodeType.PoseVariation : CanvasNodeType.MultiModel;
    const title = action ? "动作裂变" : pose ? "姿势裂变" : "一图多模";
    const anchorLabel = fixedPerson ? "目标模特" : "同款服装";
    const variantLabel = action ? "关键帧" : pose ? "姿势" : "模特";
    const table = node.metadata?.batchTable;
    const anchor = inputs.find((n) => n.id === (fixedPerson ? table?.poseSubjectId : table?.multiModel?.garmentId));
    const others = inputs.filter((n) => n.id !== anchor?.id);
    const variants = action ? orderedActionSteps(others, table?.actionStepIds) : others;
    const issue = fashionBatchProblem(kind, anchor, variants);
    const locked = Boolean(node.metadata?.locked);
    const current = fashionBatchInputsMatch(kind, table, inputs);
    const rows = (table?.rows || []).map((row) => ({ row, receipt: batchRowReceipt(node, row, nodeById.get(row.outputNodeId || "")) }));
    const chosen = rows.filter(({ row, receipt }) => receipt.state === "draft" && row.enabled);
    const generationSettings = table?.generationSettings;
    const { count } = nodeBatchImageSelection(globalConfig, generationSettings);
    const excluded = new Set(table?.excludedVariantIds);
    const [confirmed, setConfirmed] = useState(false);
    const inputVersions = JSON.stringify([anchor?.id, ...inputs.map((n) => [n.id, n.metadata?.storageKey])]);
    useLayoutEffect(() => setConfirmed(false), [inputVersions]);
    const enabledVariants = variants.filter((variant) => !excluded.has(variant.id));
    const taskRows = rows.length ? chosen.length : enabledVariants.length;
    const canGenerate = rows.length ? current : Boolean(anchor && !issue && (fixedPerson || confirmed));
    const generate = () => {
        if (rows.length) return onGenerate(chosen.map(({ row }) => row.id));
        if (!anchor || !canGenerate) return;
        const draft = createFashionBatchDraft(kind, anchor, variants, confirmed);
        onGenerate(undefined, { ...draft, excludedVariantIds: undefined, rows: draft.rows.map((row, index) => ({ ...row, enabled: !excluded.has(variants[index].id) })) });
    };
    return (
        <FunctionCard
            tool={kind}
            title={title}
            detail={action ? "同一人物，每个动作一张关键帧" : pose ? "同一模特，每个姿势一张图" : "同一件服装，每位模特一张图"}
            actions={
                !locked &&
                (!rows.length || taskRows > 0) && (
                    <Button type="primary" icon={<Play className="size-4" />} disabled={!canGenerate || !taskRows} onClick={generate}>
                        {taskRows > 0 ? `生成 ${taskRows * (Number(count) || 1)} 张` : "生成"}
                    </Button>
                )
            }
        >
            <CanvasFunctionGenerationSettings
                config={globalConfig}
                values={generationSettings}
                referenceCount={2}
                orderReferenceCounts={canGenerate ? Array(taskRows).fill(2) : undefined}
                disabled={locked}
                cameraControl={generationSettings?.cameraControl}
                onCameraControlChange={(cameraControl) => onPatch({ generationSettings: { cameraControl } })}
                onChange={(patch) => onPatch({ generationSettings: patch })}
            />
            {rows.length ? (
                <>
                    <FunctionSource label={anchorLabel} input={anchor} alt={`${anchorLabel}预览`} empty="原图已断开" />
                    {!current && (
                        <p role="status" className="text-muted-foreground">
                            原图已断开或换版。请恢复原连线与版本；不同的素材请另建节点。
                        </p>
                    )}
                    <ol className="grid gap-2" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                        {rows.map(({ row, receipt }, i) => (
                            <li key={row.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2">
                                <label className="flex min-w-0 flex-1 items-center gap-2">
                                    <input
                                        type="checkbox"
                                        className="accent-primary"
                                        disabled={locked || !current || (receipt.state !== "draft" && receipt.state !== "retry")}
                                        checked={row.enabled}
                                        onChange={(e) => onRow(row.id, { enabled: e.target.checked })}
                                    />
                                    <span className="truncate">
                                        {String(i + 1).padStart(2, "0")} · {nodeById.get(row.inputNodeIds[fixedPerson ? 1 : 0])?.title || `${variantLabel}原图已断开`}
                                    </span>
                                </label>
                                <span className="text-muted-foreground">{batchReceiptLabel[receipt.state]}</span>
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
                    <p className="text-muted-foreground">
                        {action
                            ? "每帧只参考同一人物和这一步动作。一帧一张，可分开生成；不会插帧或合成视频。"
                            : pose
                              ? "每行只送两张原图：图 1 是同一模特及服装，图 2 只参考动作。出图后请对照脸型、衣纹和手部。"
                              : "每行只送图 1 当行模特、图 2 同款服装。请对照领袖、图案、色差；效果图不代表真实合身度。"}
                    </p>
                </>
            ) : (
                <>
                    <FunctionSource label={`${anchorLabel}原图`} input={anchor} alt={`${anchorLabel}预览`}>
                        <select
                            data-canvas-no-zoom
                            onMouseDown={(e) => e.stopPropagation()}
                            aria-label={`${anchorLabel}原图`}
                            className="rounded-md border border-border bg-background px-2 py-1.5 text-foreground"
                            value={anchor?.id || ""}
                            disabled={locked || !inputs.length}
                            onChange={(e) => onPatch(fixedPerson ? { poseSubjectId: e.target.value } : { multiModel: { garmentId: e.target.value } })}
                        >
                            <option value="">{inputs.length ? `选择${anchorLabel}` : "先连接画布上的原图"}</option>
                            {inputs.map((input) => (
                                <option key={input.id} value={input.id}>
                                    {input.title}
                                </option>
                            ))}
                        </select>
                    </FunctionSource>
                    <div className="canvas-function-batch">
                        <header>
                            <strong>{action ? "动作顺序" : pose ? "姿势参考" : "本组模特"}</strong>
                            <span>
                                {anchor ? variants.length : 0} / {MAX_FASHION_VARIANTS}
                            </span>
                        </header>
                        {anchor && variants.length > 0 ? (
                            <ul className="grid gap-1 text-muted-foreground">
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
                                        <span className="min-w-0 flex-1 truncate">
                                            {i + 1}. {variant.title}
                                        </span>
                                        {action && i > 0 && (
                                            <Button
                                                size="small"
                                                icon={<ArrowUp className="size-3.5" />}
                                                aria-label={`上移第 ${i + 1} 帧`}
                                                disabled={locked}
                                                data-canvas-no-zoom
                                                onMouseDown={(e) => e.stopPropagation()}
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
                                <Images aria-hidden className="size-5" />
                                <p>{action ? "连接 2–6 张动作原图，可调整顺序。" : pose ? "从姿势库选择，或连接画布上的姿势图。" : "连接 2–6 位不同模特的原图。"}</p>
                            </div>
                        )}
                        <CastLibraryButtons node={node} inputs={inputs} onPick={onPick} />
                        {inputs.length < MAX_FASHION_VARIANTS + 1 && <FunctionOriginalPicker originals={originals} inputs={inputs} disabled={locked} onConnect={onConnect} />}
                    </div>
                    {!fixedPerson && (
                        <label className="canvas-function-consent">
                            <input type="checkbox" className="mt-0.5 accent-primary" checked={confirmed} disabled={locked || !!issue} onChange={(event) => setConfirmed(event.target.checked)} />
                            我有权使用所选服装和模特图。
                        </label>
                    )}
                    {issue && anchor && (
                        <p role="status" className="text-muted-foreground">
                            {issue}
                        </p>
                    )}
                </>
            )}
        </FunctionCard>
    );
}

import { ArrowDown, ArrowUpDown, Crop, Sparkles } from "lucide-react";
import { FunctionCard, FunctionSource } from "./function-card";
import { CastLibraryButtons } from "./cast-library-buttons";
import type { CastLibrary } from "@/lib/canvas/canvas-cast-library";
import { Button } from "antd";
import { freezePairedEditInputs, pairedTargetField, type PairedEditKind, type PairedEditSession } from "@/lib/canvas/paired-region-edit";
import { isFashionOriginal } from "@/lib/canvas/fashion-batch";
import { CanvasNodeType, type CanvasNodeData, type CanvasNodeMetadata } from "@/types/canvas";
import { CanvasFunctionGenerationSettings, type CanvasFunctionImageSettings } from "../canvas-function-generation-settings";
import { CanvasFunctionTextAssist } from "../canvas-function-text-assist";
import { useEffectiveConfig } from "@/stores/use-config-store";

type Props = {
    kind: PairedEditKind;
    node: CanvasNodeData;
    inputs: CanvasNodeData[];
    originals?: readonly CanvasNodeData[];
    onConnect?: (sourceId: string) => void;
    onTarget: (id: string) => void;
    onSubject: (subject: string) => void;
    onPick: (library: CastLibrary) => void;
    onOpen: (session: PairedEditSession) => void;
    onSettingsChange?: (patch: Partial<CanvasFunctionImageSettings>) => void;
    onDirectGenerate?: (payload: { target: CanvasNodeData; source: CanvasNodeData; subject: string }) => void;
    onPatch?: (patch: Partial<CanvasNodeMetadata>) => void;
};

export function PairedRegionEditNodeContent({ kind, node, inputs, onTarget, onSubject, onPick, onOpen, onSettingsChange, onDirectGenerate, onPatch }: Props) {
    const globalConfig = useEffectiveConfig();
    const transfer = kind === CanvasNodeType.ObjectTransfer;
    const subject = transfer ? node.metadata?.transferSubject?.trim() || "" : "";
    const title = transfer ? "万物迁移" : "模特换装";
    const storedTargetId = node.metadata?.[pairedTargetField(kind)];
    // 连线后自动认领：万物迁移默认「图1=来源物件，图2=目标底图」；模特换装默认「图1=目标模特，图2=指定服装」。
    const resolvedTarget = inputs.find((n) => n.id === storedTargetId) ?? (transfer ? (inputs.length >= 2 ? inputs[1] : undefined) : inputs[0]);
    const resolvedSource = inputs.find((n) => n.id !== resolvedTarget?.id) ?? (transfer ? inputs[0] : inputs[1]);
    const effectiveNode: CanvasNodeData = resolvedTarget && storedTargetId !== resolvedTarget.id ? { ...node, metadata: { ...node.metadata, [pairedTargetField(kind)]: resolvedTarget.id } } : node;
    const locked = Boolean(node.metadata?.locked);
    const inputProblem = (() => {
        if (locked) return "节点已锁定";
        if (inputs.length !== 2 || !inputs.every(isFashionOriginal)) return transfer ? "请连接 2 张已保存图片（来源图 + 目标底图）" : "请连接 2 张已保存图片（人物原图 + 指定服装）";
        if (inputs[0].id === inputs[1].id || inputs[0].metadata?.storageKey === inputs[1].metadata?.storageKey) return "请连接两张不同的原图";
        if (!resolvedTarget || !resolvedSource) return "请连接两张不同的原图";
        return "";
    })();
    const aiIssue = inputProblem || (transfer && !subject ? "请填写要迁移的对象，如：毛衣、手提包" : "");
    const generationSettings = {
        model: node.metadata?.model,
        imageModel: node.metadata?.model,
        imageResolution: node.metadata?.imageResolution,
        imageParameters: node.metadata?.imageParameters,
        quality: node.metadata?.quality,
        size: node.metadata?.size,
        transparentBackground: node.metadata?.transparentBackground,
        count: node.metadata?.count === undefined ? undefined : String(node.metadata.count),
    };
    const swapRoles = () => {
        if (locked || !resolvedSource || !resolvedTarget) return;
        onTarget(resolvedSource.id);
    };
    const plannedCount = Math.max(1, Math.min(15, Math.floor(Number(generationSettings.count)) || 1));
    return (
        <FunctionCard
            tool={kind}
            title={title}
            detail={transfer ? "把来源图中的指定物件自然融合到目标底图" : "保留目标模特，一键换上指定服装"}
            badge={transfer ? "AI 迁移" : "AI 换装"}
            badgeTone="ai"
            readOnly={locked}
            actions={
                <>
                    <span role="status">{aiIssue || (transfer ? `将「${subject}」从来源图迁入目标底图` : "选好模型即可一键生成")}</span>
                    <Button
                        icon={<Crop className="size-3.5" />}
                        disabled={locked || !!aiIssue}
                        onClick={() => {
                            if (resolvedTarget && storedTargetId !== resolvedTarget.id) onTarget(resolvedTarget.id);
                            onOpen(freezePairedEditInputs(kind, effectiveNode, inputs, true));
                        }}
                    >
                        框选位置
                    </Button>
                    <Button
                        type="primary"
                        icon={<Sparkles className="size-3.5" />}
                        disabled={locked || !!aiIssue}
                        onClick={() => {
                            if (!resolvedTarget || !resolvedSource) return;
                            if (storedTargetId !== resolvedTarget.id) onTarget(resolvedTarget.id);
                            if (onDirectGenerate) {
                                onDirectGenerate({ target: resolvedTarget, source: resolvedSource, subject });
                            } else {
                                onOpen(freezePairedEditInputs(kind, effectiveNode, inputs, true));
                            }
                        }}
                    >
                        {transfer ? (plannedCount > 1 ? `AI 迁移 ${plannedCount} 张` : "AI 开始迁移") : plannedCount > 1 ? `开始换装 ${plannedCount} 张` : "AI 开始换装"}
                    </Button>
                </>
            }
        >
            <fieldset className="studio-controls" disabled={locked} data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                {!transfer && <CastLibraryButtons node={node} inputs={inputs} onPick={onPick} />}
                <div className="canvas-function-wire-hint">
                    <span>直接连线 2 张画布图片即可自动识别角色</span>
                    <span>已连接 {inputs.length} / 2</span>
                </div>

                {/* 清晰的从上到下迁移流向：先来源提取，再指向目标接收 */}
                <FunctionSource
                    label={transfer ? "提取来源图（迁出物件）" : "指定服装（穿这套）"}
                    badge={transfer ? "来源" : "服装"}
                    input={resolvedSource}
                    alt={transfer ? "迁移来源图预览" : "指定服装预览"}
                    empty={transfer ? "连接包含待迁移物件的图片" : "连接目标服装图"}
                >
                    <p className={`canvas-function-source-title truncate ${resolvedSource ? "" : "is-empty"}`}>{resolvedSource?.title || (transfer ? "等待连入来源图" : "等待连入服装图")}</p>
                </FunctionSource>

                <div className="canvas-function-flow-swap">
                    <span className="canvas-function-flow-indicator">
                        <ArrowDown className="size-3.5" aria-hidden />
                        <span>{transfer ? "提取物件迁移至下方底图" : "穿到下方目标人物身上"}</span>
                    </span>
                    {inputs.length === 2 && !locked ? (
                        <button type="button" className="canvas-function-swap-btn" onClick={swapRoles}>
                            <ArrowUpDown className="size-3" aria-hidden />
                            <span>互换方向</span>
                        </button>
                    ) : null}
                </div>

                <FunctionSource
                    label={transfer ? "目标底图（接收物件）" : "目标人物（换装主体）"}
                    badge={transfer ? "目标" : "人物"}
                    input={resolvedTarget}
                    alt={transfer ? "目标底图预览" : "目标人物预览"}
                    empty={transfer ? "连接要放入物件的目标图" : "连接要换装的人物原图"}
                >
                    <p className={`canvas-function-source-title truncate ${resolvedTarget ? "" : "is-empty"}`}>{resolvedTarget?.title || (transfer ? "等待连入目标底图" : "等待连入人物原图")}</p>
                </FunctionSource>

                {transfer && (
                    <>
                        <CanvasFunctionTextAssist
                            nodeId={node.id}
                            referenceNodes={[resolvedSource, resolvedTarget].filter((item): item is CanvasNodeData => Boolean(item))}
                            textModel={node.metadata?.textModel}
                            onTextModelChange={(textModel) => onPatch?.({ textModel })}
                            assistContext={{ scene: "object-transfer", currentValue: node.metadata?.transferSubject || "" }}
                            maxLength={120}
                            actionLabel="AI 识别物件"
                            title="AI 识图识别迁移物件"
                            disabled={locked}
                            onApplyText={(text) => onSubject(text)}
                        />
                        <label>
                            要迁移的物件
                            <input maxLength={120} placeholder="写清物体名称即可，例如：灰色猫咪针织毛衣、红色手提包" value={node.metadata?.transferSubject || ""} onChange={(e) => onSubject(e.target.value)} />
                        </label>
                    </>
                )}
            </fieldset>

            <CanvasFunctionGenerationSettings
                disabled={locked}
                config={globalConfig}
                values={generationSettings}
                referenceCount={2}
                showCount
                countLimit={15}
                onChange={(patch) => {
                    if (locked) return;
                    if (onPatch) {
                        const { count, imageModel: _imageModel, ...rest } = patch;
                        onPatch({ ...rest, ...(count === undefined ? {} : { count: Math.max(1, Math.min(15, Number(count) || 1)) }), ...(patch.model ? { model: patch.model } : {}) });
                    } else {
                        onSettingsChange?.(patch);
                    }
                }}
            />
        </FunctionCard>
    );
}

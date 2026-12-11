import { Fragment } from "react";
import { ArrowDown, ArrowUpDown, Crop, Sparkles } from "lucide-react";
import { Button } from "antd";
import { FunctionCard, FunctionOriginalPicker, FunctionSource } from "./function-card";
import { CastLibraryButtons } from "./cast-library-buttons";
import type { CastLibrary } from "@/lib/canvas/canvas-cast-library";
import { freezePairedEditInputs, pairedReferenceIssue, pairedTargetField, readPairedEditInputs, type PairedEditKind, type PairedEditSession } from "@/lib/canvas/paired-region-edit";
import { modelCapabilityConfigFor } from "@/lib/model-capabilities";
import { useGenerationBatchLimit } from "@/lib/generation-batch-limit";
import { CanvasNodeType, type CanvasNodeData, type CanvasNodeMetadata } from "@/types/canvas";
import { CanvasFunctionGenerationSettings } from "../canvas-function-generation-settings";
import { CanvasFunctionTextAssist } from "../canvas-function-text-assist";
import { useEffectiveConfig } from "@/stores/use-config-store";

type Props = {
    kind: PairedEditKind;
    node: CanvasNodeData;
    inputs: CanvasNodeData[];
    originals: readonly CanvasNodeData[];
    onConnect: (sourceId: string) => void;
    onTarget: (id: string) => void;
    onPick: (library: CastLibrary) => void;
    onOpen: (session: PairedEditSession) => void;
    onDirectGenerate: (session: PairedEditSession) => void;
    onPatch: (patch: Partial<CanvasNodeMetadata>) => void;
};

export function PairedRegionEditNodeContent({ kind, node, inputs, originals, onConnect, onTarget, onPick, onOpen, onDirectGenerate, onPatch }: Props) {
    const globalConfig = useEffectiveConfig();
    const countLimit = Math.min(15, useGenerationBatchLimit());
    const transfer = kind === CanvasNodeType.ObjectTransfer;
    const title = transfer ? "万物迁移" : "模特换装";
    const { target, sources, issue } = readPairedEditInputs(kind, node, inputs);
    const locked = Boolean(node.metadata?.locked);
    const referenceCount = transfer ? Math.max(2, inputs.length) : 2;
    const selectedModel = node.metadata?.model || globalConfig.imageModel || globalConfig.model;
    const modelIssue = transfer && selectedModel ? pairedReferenceIssue(referenceCount, modelCapabilityConfigFor(globalConfig, selectedModel).image?.references.maxImages ?? 0) : "";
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
    const plannedCount = Math.max(1, Math.min(countLimit, Math.floor(Number(generationSettings.count)) || 1));
    const capture = () => {
        const session = freezePairedEditInputs(kind, node, inputs, true);
        if (node.metadata?.[pairedTargetField(kind)] !== session.target.id) onTarget(session.target.id);
        return session;
    };
    const sourceNames = { ...node.metadata?.transferSubjects, ...Object.fromEntries(sources.map(({ node, subject }) => [node.id, subject])) };
    const chooseTarget = (id: string) => {
        if (transfer) onPatch({ transferTargetId: id, transferSubjects: sourceNames, transferSubject: undefined });
        else onTarget(id);
    };
    const setSubject = (id: string, subject: string) => onPatch({ transferSubjects: { ...sourceNames, [id]: subject }, transferSubject: undefined });
    const singleSource = sources.length === 1 ? sources[0] : undefined;
    const status = issue || modelIssue || (transfer ? `将 ${sources.length} 张来源图中的物件放入同一张底图` : "选好模型即可一键生成");

    return (
        <FunctionCard
            tool={kind}
            title={title}
            detail={transfer ? "把一张或多张来源图中的物件融入同一张底图" : "保留目标模特，一键换上指定服装"}
            badge={transfer ? "AI 迁移" : "AI 换装"}
            badgeTone="ai"
            readOnly={locked}
            actions={
                <>
                    <span role="status">{status}</span>
                    <Button icon={<Crop className="size-3.5" />} disabled={!!issue} onClick={() => onOpen(capture())}>
                        框选位置
                    </Button>
                    <Button type="primary" icon={<Sparkles className="size-3.5" />} disabled={!!issue || !!modelIssue} onClick={() => onDirectGenerate(capture())}>
                        {transfer ? (plannedCount > 1 ? `AI 迁移 ${plannedCount} 张` : "AI 开始迁移") : plannedCount > 1 ? `开始换装 ${plannedCount} 张` : "AI 开始换装"}
                    </Button>
                </>
            }
        >
            <fieldset className="studio-controls" disabled={locked} data-canvas-no-zoom onMouseDown={(event) => event.stopPropagation()}>
                {transfer ? <FunctionOriginalPicker originals={originals} inputs={inputs} onConnect={onConnect} /> : <CastLibraryButtons node={node} inputs={inputs} onPick={onPick} />}
                <div className="canvas-function-wire-hint">
                    <span>{transfer ? "连入一张底图和一张或多张来源图" : "直接连线 2 张画布图片即可自动识别角色"}</span>
                    <span>
                        已连接 {inputs.length}
                        {transfer ? " 张" : " / 2"}
                    </span>
                </div>

                {transfer && sources.length ? (
                    sources.map(({ node: source, subject }, index) => (
                        <Fragment key={source.id}>
                            <FunctionSource label={`来源图 ${index + 1}`} badge={`图 ${index + 2}`} input={source} alt={`来源图 ${index + 1} 预览`} />
                            <label>
                                要迁移的物件
                                <input aria-label={`图 ${index + 2} 要迁移的物件`} maxLength={120} placeholder="例如：台灯（放在桌面左侧）" value={subject} onChange={(event) => setSubject(source.id, event.target.value)} />
                            </label>
                        </Fragment>
                    ))
                ) : (
                    <FunctionSource
                        label={transfer ? "提取来源图" : "指定服装（穿这套）"}
                        badge={transfer ? "来源" : "服装"}
                        input={singleSource?.node}
                        alt={transfer ? "迁移来源图预览" : "指定服装预览"}
                        empty={transfer ? "连接包含待迁移物件的图片" : "连接目标服装图"}
                    />
                )}

                {transfer && singleSource ? (
                    <CanvasFunctionTextAssist
                        nodeId={node.id}
                        referenceNodes={target ? [singleSource.node, target] : [singleSource.node]}
                        textModel={node.metadata?.textModel}
                        onTextModelChange={(textModel) => onPatch({ textModel })}
                        assistContext={{ scene: "object-transfer", currentValue: singleSource.subject }}
                        maxLength={120}
                        actionLabel="AI 识别物件"
                        title="AI 识图识别迁移物件"
                        disabled={locked}
                        onApplyText={(text) => setSubject(singleSource.node.id, text)}
                    />
                ) : null}

                <div className="canvas-function-flow-swap">
                    <span className="canvas-function-flow-indicator">
                        <ArrowDown className="size-3.5" aria-hidden />
                        <span>{transfer ? "迁入同一张目标底图" : "穿到下方目标人物身上"}</span>
                    </span>
                    {target && singleSource && !locked ? (
                        <button type="button" className="canvas-function-swap-btn" onClick={() => chooseTarget(singleSource.node.id)}>
                            <ArrowUpDown className="size-3" aria-hidden />
                            <span>互换方向</span>
                        </button>
                    ) : null}
                </div>

                {transfer && inputs.length >= 2 && (!target || sources.length > 1) ? (
                    <label>
                        目标底图
                        <select value={target?.id ?? ""} onChange={(event) => chooseTarget(event.target.value)}>
                            {!target && (
                                <option value="" disabled>
                                    请选择目标底图
                                </option>
                            )}
                            {inputs.map((input) => (
                                <option key={input.id} value={input.id}>
                                    {input.title}
                                </option>
                            ))}
                        </select>
                    </label>
                ) : null}
                <FunctionSource
                    label={transfer ? "目标底图（接收物件）" : "目标人物（换装主体）"}
                    badge={transfer ? "图 1" : "人物"}
                    input={target}
                    alt={transfer ? "目标底图预览" : "目标人物预览"}
                    empty={transfer ? "连接要放入物件的目标图" : "连接要换装的人物原图"}
                />
            </fieldset>

            <CanvasFunctionGenerationSettings
                disabled={locked}
                config={globalConfig}
                values={generationSettings}
                referenceCount={referenceCount}
                orderReferenceCounts={transfer ? [referenceCount] : undefined}
                showCount
                countLimit={countLimit}
                onChange={(patch) => {
                    if (locked) return;
                    const { count, imageModel: _imageModel, ...rest } = patch;
                    onPatch({ ...rest, ...(count === undefined ? {} : { count: Number(count) }) });
                }}
            />
        </FunctionCard>
    );
}

import { useMemo, useState } from "react";
import { FunctionCard, FunctionOriginalPicker, FunctionSource } from "./function-card";
import { CastLibraryButtons } from "./cast-library-buttons";
import type { CastLibrary } from "@/lib/canvas/canvas-cast-library";
import { Button } from "antd";
import { supportsStrictEdit } from "@/lib/canvas/image-region-edit";
import { freezePairedEditInputs, pairedEditIssue, pairedTargetField, type PairedEditKind, type PairedEditSession } from "@/lib/canvas/paired-region-edit";
import { modelCapabilityConfigFor } from "@/lib/model-capabilities";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import { CanvasFunctionGenerationSettings, type CanvasFunctionImageSettings } from "../canvas-function-generation-settings";
import { normalizeModelOptionValue, selectableModelsByCapability, useEffectiveConfig } from "@/stores/use-config-store";

type Props = {
    kind: PairedEditKind;
    node: CanvasNodeData;
    inputs: CanvasNodeData[];
    originals: readonly CanvasNodeData[];
    onConnect: (sourceId: string) => void;
    onTarget: (id: string) => void;
    onSubject: (subject: string) => void;
    onPick: (library: CastLibrary) => void;
    onOpen: (session: PairedEditSession) => void;
    onSettingsChange: (patch: Partial<CanvasFunctionImageSettings>) => void;
};

export function PairedRegionEditNodeContent({ kind, node, inputs, originals, onConnect, onTarget, onSubject, onPick, onOpen, onSettingsChange }: Props) {
    const globalConfig = useEffectiveConfig();
    const [confirmedSubject, setConfirmedSubject] = useState<string | null>(null);
    const transfer = kind === CanvasNodeType.ObjectTransfer;
    const subject = transfer ? node.metadata?.transferSubject?.trim() || "" : "";
    const confirmed = confirmedSubject === subject;
    const title = transfer ? "万物迁移" : "模特换装";
    const target = inputs.find((n) => n.id === node.metadata?.[pairedTargetField(kind)]);
    const source = target && inputs.find((n) => n.id !== target.id);
    const inputIssue = pairedEditIssue(kind, node, inputs, "transparent");
    const aiIssue = pairedEditIssue(kind, node, inputs);
    const verifiedModels = useMemo(() => selectableModelsByCapability(globalConfig, "image").filter((model) => supportsStrictEdit(modelCapabilityConfigFor(globalConfig, model).image?.references, true)), [globalConfig]);
    const selectedModel = normalizeModelOptionValue(node.metadata?.model || globalConfig.imageModel || globalConfig.model, globalConfig.channels);
    const modelIssue = !verifiedModels.length ? "当前没有通过双图蒙版实测的可用型号。" : !verifiedModels.includes(selectedModel) ? "请选择通过双图蒙版实测的型号。" : "";
    const selectClass = "w-full rounded-md border border-border bg-background px-2 py-1.5 text-foreground";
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
    return (
        <FunctionCard
            tool={kind}
            title={title}
            detail={transfer ? "将来源物件放入目标底图的选区" : "只替换选区内的衣物"}
            actions={
                <>
                    <label className="canvas-function-consent">
                        <input type="checkbox" checked={confirmed} disabled={node.metadata?.locked || !!inputIssue} onChange={(e) => setConfirmedSubject(e.target.checked ? subject : null)} />
                        我确认有权使用这两张原图进行本次{transfer ? "迁移" : "试穿"}。
                    </label>
                    <Button
                        type="primary"
                        disabled={node.metadata?.locked || !!aiIssue || !!modelIssue || !confirmed}
                        onClick={() => {
                            onOpen(freezePairedEditInputs(kind, node, inputs, confirmed));
                            setConfirmedSubject(null);
                        }}
                    >
                        {transfer ? "AI 迁移" : "框选换装区域"}
                    </Button>
                    {transfer && (
                        <Button
                            disabled={node.metadata?.locked || !!inputIssue || !confirmed}
                            onClick={() => {
                                onOpen(freezePairedEditInputs(kind, node, inputs, confirmed, "transparent"));
                                setConfirmedSubject(null);
                            }}
                        >
                            透明素材贴入
                        </Button>
                    )}
                </>
            }
        >
            <CanvasFunctionGenerationSettings
                config={globalConfig}
                values={generationSettings}
                referenceCount={2}
                modelDisabledReason={(model) => (verifiedModels.includes(model) ? "" : "未通过双图蒙版实测")}
                disabled={node.metadata?.locked}
                onChange={onSettingsChange}
            />
            <fieldset className="grid gap-2" disabled={node.metadata?.locked} data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                {!transfer && <CastLibraryButtons node={node} inputs={inputs} onPick={onPick} />}
                <div className="flex items-center justify-end text-xs text-muted-foreground">已连接 {inputs.length} / 2 张原图</div>
                {inputs.length < 2 && <FunctionOriginalPicker originals={originals} inputs={inputs} label={transfer ? "从画布连接迁移原图" : "从画布连接换装原图"} onConnect={onConnect} />}
                <FunctionSource label={transfer ? "目标底图 · 图 1" : "人物原图"} input={target} alt={transfer ? "目标底图预览" : "人物原图预览"}>
                    <select aria-label={transfer ? "目标底图 · 图 1" : "人物原图"} className={selectClass} value={target?.id || ""} onChange={(e) => onTarget(e.target.value)}>
                        <option value="">{transfer ? "选择接收物件的图片" : "选择要试穿的人物"}</option>
                        {inputs.map((n) => (
                            <option key={n.id} value={n.id}>
                                {n.title}
                            </option>
                        ))}
                    </select>
                </FunctionSource>
                <FunctionSource label={transfer ? "来源图 · 图 2" : "指定服装 · 图 2"} input={source} alt={transfer ? "迁移来源图预览" : "指定服装预览"} empty="等待另一张原图" />
                {transfer && (
                    <label className="grid gap-1">
                        迁移对象
                        <input
                            className={selectClass}
                            maxLength={120}
                            placeholder="仅 AI 迁移必填，如：左侧的红色手提包"
                            value={node.metadata?.transferSubject || ""}
                            onChange={(e) => {
                                setConfirmedSubject(null);
                                onSubject(e.target.value);
                            }}
                        />
                    </label>
                )}
            </fieldset>
            <p className="text-muted-foreground" role="status">
                {inputIssue || (modelIssue ? `${modelIssue}${transfer ? " 可使用透明素材贴入。" : ""}` : transfer ? "AI 迁移可指定物件。透明素材贴入在本地合成，带背景的 PNG 可先去背。" : "框住要换的衣物，并将要保留的手或脸标为保护区。")}
            </p>
        </FunctionCard>
    );
}

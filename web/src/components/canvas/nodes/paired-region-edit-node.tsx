import { useState } from "react";
import { FunctionCard, FunctionSource } from "./function-card";
import { CastLibraryButtons } from "./cast-library-buttons";
import type { CastLibrary } from "@/lib/canvas/canvas-cast-library";
import { Button } from "antd";
import { Link2 } from "lucide-react";
import { isFashionOriginal } from "@/lib/canvas/fashion-batch";
import { freezePairedEditInputs, pairedEditIssue, pairedTargetField, type PairedEditKind, type PairedEditSession } from "@/lib/canvas/paired-region-edit";
import { CanvasNodeType, type CanvasNodeData, type CanvasNodeMetadata } from "@/types/canvas";
import { CanvasFunctionGenerationSettings } from "../canvas-function-generation-settings";
import { useEffectiveConfig } from "@/stores/use-config-store";

type Props = {
    kind: PairedEditKind;
    node: CanvasNodeData;
    inputs: CanvasNodeData[];
    nodeById: ReadonlyMap<string, CanvasNodeData>;
    onTarget: (id: string) => void;
    onSubject: (subject: string) => void;
    onConnect: (id: string) => void;
    onPick: (library: CastLibrary) => void;
    onOpen: (session: PairedEditSession) => void;
    onPatch?: (patch: Partial<CanvasNodeMetadata>) => void;
};

export function PairedRegionEditNodeContent({ kind, node, inputs, nodeById, onTarget, onSubject, onConnect, onPick, onOpen, onPatch }: Props) {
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
                        disabled={node.metadata?.locked || !!aiIssue || !confirmed}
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
                onChange={(patch) => {
                    const { count, imageModel: _imageModel, ...rest } = patch;
                    onPatch?.({ ...rest, ...(count === undefined ? {} : { count: Math.max(1, Number(count) || 1) }), ...(patch.model ? { model: patch.model } : {}) });
                }}
            />
            <fieldset className="grid gap-2" disabled={node.metadata?.locked} data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                {!transfer && <CastLibraryButtons node={node} inputs={inputs} onPick={onPick} />}
                <div className="canvas-function-connect">
                    <Link2 aria-hidden className="size-4" />
                    <select aria-label={transfer ? "从画布连接迁移原图" : "从画布连接换装原图"} value="" disabled={inputs.length >= 2} onChange={(e) => e.target.value && onConnect(e.target.value)}>
                        <option value="">从画布添加原图</option>
                        {Array.from(nodeById.values())
                            .filter((n) => isFashionOriginal(n) && !inputs.some((i) => i.metadata?.storageKey === n.metadata?.storageKey))
                            .map((n) => (
                                <option key={n.id} value={n.id}>
                                    {n.title}
                                </option>
                            ))}
                    </select>
                    <span className="ml-auto text-muted-foreground">{inputs.length} / 2</span>
                </div>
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
                {inputIssue || (transfer ? "AI 迁移使用双图蒙版模型；贴入只需已抠好的透明 PNG，不调用模型。" : "模型、画质和输出数量按后台默认配置执行；框住衣物后，可把搭在衣服上的手单独标为保护区。")}
            </p>
        </FunctionCard>
    );
}

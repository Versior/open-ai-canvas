import { Palette, RotateCcw } from "lucide-react";
import { Button } from "antd";
import { FunctionCard, FunctionSource } from "./function-card";

import { CachedResourceImage } from "@/components/cached-resource-image";
import { useUpstreamNodes } from "@/components/canvas/canvas-node-graph-context";
import { useCanvasNodeActions } from "@/components/canvas/canvas-node-action-context";
import { colorGradeCssFilter, DEFAULT_COLOR_GRADE, isNeutralColorGrade, type CanvasColorGrade } from "@/lib/canvas/canvas-color-grade";
import { findColorGradeInput } from "@/lib/canvas/canvas-project-generation";
import type { CanvasNodeData } from "@/types/canvas";

type ColorGradeNodeContentProps = {
    node: CanvasNodeData;
    contentReadOnly?: boolean;
};

const SLIDERS: Array<{ key: keyof CanvasColorGrade; label: string; min: number; max: number }> = [
    { key: "brightness", label: "亮度", min: 0, max: 200 },
    { key: "contrast", label: "对比", min: 0, max: 200 },
    { key: "saturate", label: "饱和", min: 0, max: 200 },
    { key: "hueRotate", label: "色相", min: -180, max: 180 },
];

/**
 * 调色节点：吃上游图片，本地预览调色结果，并作为图片素材喂给下游。
 */
export function ColorGradeNodeContent({ node, contentReadOnly }: ColorGradeNodeContentProps) {
    const { updateMetadata } = useCanvasNodeActions();
    const upstream = useUpstreamNodes(node.id);
    const input = findColorGradeInput(upstream);
    const grade = node.metadata?.colorGrade || DEFAULT_COLOR_GRADE;

    const readOnly = !!contentReadOnly || !!node.metadata?.locked || !updateMetadata;

    return (
        <FunctionCard
            icon={Palette}
            title="调色"
            badge="实时调色"
            badgeTone="local"
            readOnly={readOnly}
            detail={input ? input.node.title : "连接一张图片即可实时调色并输出至下游"}
            actions={
                input && !readOnly ? (
                    <>
                        <span role="status">{isNeutralColorGrade(grade) ? "原始色彩" : "已调整参数"}</span>
                        <Button size="small" disabled={isNeutralColorGrade(grade)} icon={<RotateCcw className="size-3.5" />} onClick={() => updateMetadata(node.id, { colorGrade: DEFAULT_COLOR_GRADE })}>
                            复位
                        </Button>
                    </>
                ) : undefined
            }
        >
            {input ? (
                <div className="canvas-function-photo">
                    <CachedResourceImage
                        storageKey={input.image.storageKey}
                        src={input.image.dataUrl}
                        variant="thumbnail"
                        alt="调色预览"
                        draggable={false}
                        style={{ filter: colorGradeCssFilter(grade) }}
                        fallback={<span>预览不可用</span>}
                        loadingFallback={null}
                    />
                </div>
            ) : (
                <FunctionSource label="输入原图" alt="调色原图预览" empty="从图片节点连线至左侧输入口" />
            )}
            {input && !readOnly && (
                <fieldset className="canvas-function-sliders" aria-label="调色参数" data-canvas-no-zoom onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
                    {SLIDERS.map(({ key, label, min, max }) => (
                        <label key={key}>
                            <span>
                                {label}
                                <output>
                                    {grade[key]}
                                    {key === "hueRotate" ? "°" : "%"}
                                </output>
                            </span>
                            <input type="range" aria-label={label} min={min} max={max} value={grade[key]} onChange={(e) => updateMetadata(node.id, { colorGrade: { ...grade, [key]: Number(e.target.value) } })} />
                        </label>
                    ))}
                </fieldset>
            )}
        </FunctionCard>
    );
}

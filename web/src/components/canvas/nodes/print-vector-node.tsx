import { Shapes } from "lucide-react";
import { FunctionCard, FunctionSource } from "./function-card";
import { isFashionOriginal } from "@/lib/canvas/fashion-batch";
import { getActiveUserScope } from "@/lib/user-scope";
import { exportPrintVector } from "@/services/canvas-print-vector";
import type { CanvasNodeData } from "@/types/canvas";
import { useCanvasNodeActions } from "../canvas-node-action-context";
import { useNodeInputs } from "../canvas-node-graph-context";
import { CanvasFileDownload } from "./canvas-file-download";

export function PrintVectorNodeContent({ node, contentReadOnly }: { node: CanvasNodeData; contentReadOnly?: boolean }) {
    const { updateMetadata } = useCanvasNodeActions();
    const inputs = useNodeInputs(node.id);
    if (!updateMetadata)
        return (
            <FunctionCard icon={Shapes} title="印花矢量描摹" detail="按实色生成可编辑路径。这里不展示原件或提供下载。" badge="只读预览" badgeTone="neutral" readOnly>
                <p className="text-xs text-muted-foreground">平色印花 → 可编辑的 SVG 路径。</p>
            </FunctionCard>
        );
    const input = inputs.length === 1 && isFashionOriginal(inputs[0]) ? inputs[0] : undefined;
    const key = input?.metadata?.storageKey;
    const dropWhite = node.metadata?.printVectorDropWhite === true;
    const locked = Boolean(contentReadOnly || node.metadata?.locked);
    return (
        <FunctionCard
            icon={Shapes}
            title="印花矢量描摹"
            detail="平色印花 → 可编辑的 SVG 路径"
            badge="本地矢量"
            badgeTone="local"
            readOnly={locked}
            actions={
                <>
                    <span role="status">描摹版 · 非 AI/CDR 源稿</span>
                    {!locked && (
                        <CanvasFileDownload
                            primary
                            key={JSON.stringify([getActiveUserScope(), input?.id, key, dropWhite])}
                            disabled={!key}
                            label="下载 SVG"
                            filename={`${input?.title || "印花"}-描摹.svg`}
                            makeFile={(signal) => exportPrintVector(key!, dropWhite, signal)}
                        />
                    )}
                </>
            }
        >
            <FunctionSource label="平色印花 PNG" input={key ? input : undefined} alt="印花原件预览" empty="请连接已保存的平色印花 PNG" />
            <p className="text-[11.5px] text-muted-foreground">最多 16 种实色，每色一条路径。保留透明孔，不平滑像素边缘。</p>
            <label className="canvas-function-consent" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                <input type="checkbox" aria-label="移除所有纯白色" checked={dropWhite} disabled={locked} onChange={(e) => updateMetadata(node.id, { printVectorDropWhite: e.target.checked })} />
                <span>
                    <strong className="block font-medium text-foreground">移除所有纯白色</strong>
                    <span className="text-muted-foreground">包括印花内部的白色，不只是背景。</span>
                </span>
            </label>
        </FunctionCard>
    );
}

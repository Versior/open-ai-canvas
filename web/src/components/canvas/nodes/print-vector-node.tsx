import { Shapes } from "lucide-react";
import { FunctionCard } from "./function-card";
import { CachedResourceImage } from "@/components/cached-resource-image";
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
            <section aria-label="印花矢量描摹只读预览" className="space-y-2 p-4 text-xs text-foreground">
                <strong>印花矢量描摹 · 只读预览</strong>
                <p className="text-muted-foreground">按实色生成可编辑路径。这里不展示原件或提供下载。</p>
            </section>
        );
    const input = inputs.length === 1 && isFashionOriginal(inputs[0]) ? inputs[0] : undefined;
    const key = input?.metadata?.storageKey;
    const dropWhite = node.metadata?.printVectorDropWhite === true;
    const locked = contentReadOnly || node.metadata?.locked;
    return (
        <FunctionCard icon={Shapes} title="印花矢量描摹" detail="平色印花 → 可编辑的 SVG 路径">
            <div className="flex items-center gap-2.5 rounded-lg border border-border p-2">
                {key && <CachedResourceImage alt="印花原件预览" storageKey={key} src={input?.metadata?.content} variant="thumbnail" draggable={false} className="size-12 shrink-0 rounded object-contain" />}
                <div className="min-w-0">
                    <p className="truncate font-medium">{key ? input?.title : "请连接已保存的平色印花 PNG"}</p>
                    <p className="text-muted-foreground">最多 16 种实色，每色一条路径。保留透明孔，不平滑像素边缘。</p>
                </div>
            </div>
            <label className="flex items-start gap-2 rounded-lg border border-border p-2.5 has-checked:border-primary/50 has-checked:bg-primary/5" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                <input type="checkbox" aria-label="移除所有纯白色" className="mt-0.5 accent-primary" checked={dropWhite} disabled={locked} onChange={(e) => updateMetadata(node.id, { printVectorDropWhite: e.target.checked })} />
                <span>
                    <strong className="font-medium">移除所有纯白色</strong>
                    <span className="block text-muted-foreground">包括印花内部的白色，不只是背景。</span>
                </span>
            </label>
            <div className="mt-auto flex flex-wrap items-center gap-2" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                <span className="mr-auto text-muted-foreground">描摹版 · 非 AI/CDR 源稿</span>
                {!locked && (
                    <CanvasFileDownload
                        key={JSON.stringify([getActiveUserScope(), input?.id, key, dropWhite])}
                        disabled={!key}
                        label="下载 SVG"
                        filename={`${input?.title || "印花"}-描摹.svg`}
                        makeFile={(signal) => exportPrintVector(key!, dropWhite, signal)}
                    />
                )}
            </div>
        </FunctionCard>
    );
}

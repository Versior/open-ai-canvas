import { FunctionCard, FunctionSource } from "./function-card";
import { PRODUCT_SCENES } from "@/lib/canvas/product-variation";
import { getActiveUserScope } from "@/lib/user-scope";
import { exportProductScenes } from "@/services/canvas-product-variation";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import { useCanvasNodeActions } from "../canvas-node-action-context";
import { useNodeInputs } from "../canvas-node-graph-context";
import { CanvasFileDownload } from "./canvas-file-download";

export function ProductVariationNodeContent({ node, contentReadOnly, executionControl }: { node: CanvasNodeData; contentReadOnly?: boolean; executionControl?: React.ReactNode }) {
    const { updateMetadata } = useCanvasNodeActions();
    const inputs = useNodeInputs(node.id);
    if (!updateMetadata)
        return (
            <FunctionCard tool={node.type} title="商品裂变" detail="此节点不展示导出设置或提供下载。" badge="只读预览" badgeTone="neutral" readOnly>
                <p className="text-xs text-muted-foreground">保留商品原像素，批量更换背景。</p>
            </FunctionCard>
        );
    const input = inputs.length === 1 && inputs[0].type === CanvasNodeType.Image && inputs[0].metadata?.workflowKind !== "character" ? inputs[0] : undefined;
    const key = input?.metadata?.storageKey;
    const selected = node.metadata?.productScenes ?? [];
    const locked = !!contentReadOnly || !!node.metadata?.locked;
    return (
        <FunctionCard
            tool={node.type}
            title="商品裂变"
            detail="保留商品原像素，批量更换背景"
            badge="本地换景"
            badgeTone="local"
            readOnly={locked}
            actions={
                <>
                    <span role="status">{selected.length ? `已选 ${selected.length} 个背景 · PNG` : "请至少选择一个背景"}</span>
                    {!locked && (
                        <CanvasFileDownload
                            primary
                            key={JSON.stringify([getActiveUserScope(), input?.id, key, selected])}
                            disabled={!key || !selected.length}
                            filename={`${input?.title || "商品"}-保真换景.zip`}
                            label="下载换景 ZIP"
                            makeFile={(signal) => exportProductScenes(key!, selected, signal)}
                        />
                    )}
                </>
            }
        >
            {executionControl}
            <FunctionSource label="透明底商品原图" input={key ? input : undefined} alt="商品原件预览" empty="连接透明底原图，不会自动抠图" />
            <fieldset disabled={locked} className="grid gap-1.5 border-0 p-0" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                <legend className="mb-1 text-xs font-medium text-muted-foreground">导出背景</legend>
                {PRODUCT_SCENES.map((scene) => (
                    <label key={scene.id} className="canvas-function-check-card">
                        <span aria-hidden className="size-5 shrink-0 rounded border border-black/15 shadow-xs" style={{ background: `linear-gradient(rgb(${scene.top.join(" ")}), rgb(${scene.bottom.join(" ")}))` }} />
                        <span className="truncate font-medium">{scene.label}</span>
                        <input
                            className="ml-auto"
                            type="checkbox"
                            checked={selected.includes(scene.id)}
                            onChange={(e) => updateMetadata(node.id, { productScenes: PRODUCT_SCENES.filter((s) => (s.id === scene.id ? e.target.checked : selected.includes(s.id))).map((s) => s.id) })}
                        />
                    </label>
                ))}
            </fieldset>
        </FunctionCard>
    );
}

import { DEFAULT_SKU_DELIVERY, SKU_FORMATS, type SkuDeliverySettings } from "@/lib/canvas/sku-delivery";
import { isFashionOriginal } from "@/lib/canvas/fashion-batch";
import { getActiveUserScope } from "@/lib/user-scope";
import { exportSkuDelivery } from "@/services/canvas-sku-delivery";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import { useCanvasNodeActions } from "../canvas-node-action-context";
import { useNodeInputs } from "../canvas-node-graph-context";
import { CanvasFileDownload } from "./canvas-file-download";
import { FunctionCard, FunctionSource } from "./function-card";

export function SkuDeliveryNodeContent({ node, contentReadOnly }: { node: CanvasNodeData; contentReadOnly?: boolean }) {
    const { updateMetadata } = useCanvasNodeActions();
    const inputs = useNodeInputs(node.id);
    const input = inputs.length === 1 && isFashionOriginal(inputs[0]) ? inputs[0] : undefined;
    const key = input?.metadata?.storageKey;
    const settings = node.metadata?.skuDelivery ?? DEFAULT_SKU_DELIVERY;
    const readOnly = Boolean(contentReadOnly || node.metadata?.locked || !updateMetadata);
    const change = (patch: Partial<SkuDeliverySettings>) => {
        if (!readOnly) updateMetadata?.(node.id, { skuDelivery: { ...settings, ...patch } });
    };
    const selected = SKU_FORMATS.filter((f) => settings.sizes.includes(f.id));
    return (
        <FunctionCard
            tool={node.type}
            title="SKU 多规格交付"
            detail="等比排入多种画幅，打包为 PNG"
            badge="本地交付"
            badgeTone="local"
            readOnly={readOnly}
            actions={
                updateMetadata && (
                    <>
                        <span role="status">{selected.length ? `已选 ${selected.length} 个规格` : "请至少选择一个规格"}</span>
                        {!readOnly && (
                            <CanvasFileDownload
                                primary
                                key={JSON.stringify([getActiveUserScope(), node.id, input?.id, key, settings])}
                                disabled={!key || !selected.length}
                                filename={`${input?.title || "SKU"}-多规格.zip`}
                                label="下载规格 ZIP"
                                makeFile={(signal) => exportSkuDelivery(key!, settings, signal)}
                            />
                        )}
                    </>
                )
            }
        >
            {!updateMetadata ? (
                <p className="text-xs text-muted-foreground">只读节点 · 完整原图等比排入多种画幅，不裁切商品。</p>
            ) : (
                <>
                    <FunctionSource label="商品原图" input={key ? input : undefined} alt="SKU 原图预览" empty="请接入一张已保存的商品原图" />
                    <fieldset disabled={readOnly} className="grid gap-1.5 border-0 p-0" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                        <legend className="mb-1 text-xs font-medium text-muted-foreground">交付尺寸</legend>
                        {SKU_FORMATS.map((f) => (
                            <label key={f.id} className="canvas-function-check-card">
                                <input type="checkbox" checked={settings.sizes.includes(f.id)} onChange={(e) => change({ sizes: SKU_FORMATS.filter((s) => (s.id === f.id ? e.target.checked : settings.sizes.includes(s.id))).map((s) => s.id) })} />
                                <span className="font-medium">{f.label}</span>
                                <span className="ml-auto text-xs tabular-nums text-muted-foreground">
                                    {f.width} × {f.height}
                                </span>
                            </label>
                        ))}
                    </fieldset>
                    <fieldset disabled={readOnly} className="grid grid-cols-2 gap-2 border-0 p-0" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                        <legend className="mb-1 text-xs font-medium text-muted-foreground">底色</legend>
                        {(
                            [
                                ["white", "白底"],
                                ["transparent", "透明底"],
                            ] as const
                        ).map(([id, label]) => (
                            <label key={id} className="canvas-function-check-card justify-center">
                                <input type="radio" name={`sku-bg-${node.id}`} checked={settings.background === id} onChange={() => change({ background: id })} />
                                <span>{label}</span>
                            </label>
                        ))}
                    </fieldset>
                </>
            )}
        </FunctionCard>
    );
}

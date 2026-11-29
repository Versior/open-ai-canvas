import { Button } from "antd";
import { Layers3, Link2 } from "lucide-react";
import { psdInputBinding, psdLayerSnapshot, psdResultRoot } from "@/lib/canvas/layered-psd-plan.mjs";
import { isFashionOriginal } from "@/lib/canvas/fashion-batch";
import { studioTools } from "@/lib/canvas/commerce-studio";
import { exportCanvasLayeredPsd } from "@/services/canvas-layered-psd";
import type { CanvasConnection, CanvasNodeData, PsdInputBinding } from "@/types/canvas";
import { CanvasFileDownload } from "./canvas-file-download";
import { FunctionCard, FunctionSource } from "./function-card";

export function LayeredPsdNode({
    node,
    byId,
    edges,
    onConnect,
    onOpen,
}: {
    node: CanvasNodeData;
    byId: ReadonlyMap<string, CanvasNodeData>;
    edges: CanvasConnection[];
    onConnect: (id: string) => void;
    onOpen: (source: CanvasNodeData, binding: PsdInputBinding) => void;
}) {
    const input = edges.find((e) => e.toNodeId === node.id);
    const source = input && byId.get(input.fromNodeId);
    const binding = psdInputBinding(node, byId, edges);
    const root = psdResultRoot(node, binding, byId, edges);
    const busy = root?.metadata?.status === "loading";
    const group = root?.metadata?.imageLayerGroup;
    let plan: ReturnType<typeof psdLayerSnapshot> | undefined;
    let status = !source ? "先连接一张商品原图" : node.metadata?.locked ? "节点已锁定" : !binding ? "请只连接一张已保存的普通原图" : "可框选主体，或描述需要拆出的部分";
    if (root && group) {
        try {
            plan = psdLayerSnapshot(root, byId);
            status = `${plan.layers.length} 个独立像素层 · ${plan.width} × ${plan.height}`;
        } catch (error) {
            status = group.compositeError || (error instanceof Error ? error.message : "图层不可用");
        }
    } else if (root) {
        status = root.metadata?.errorDetails || root.metadata?.experimentalLayerPlan?.progress || (root.metadata?.imageLayerWorkflow?.stage === "planning" ? "正在规划图层…" : "正在提取图层…");
    }
    const tool = studioTools["studio-psd"];
    return (
        <FunctionCard
            tool="studio-psd"
            title={tool.title}
            detail={tool.detail}
            actions={
                <>
                    <Button type={plan ? "default" : "primary"} icon={<Layers3 size={16} />} disabled={!binding || busy} onClick={() => binding && source && onOpen(source, binding)}>
                        {root ? "重新配置拆分" : "配置图层拆分"}
                    </Button>
                    {plan && (
                        <CanvasFileDownload key={JSON.stringify([binding, root?.id, plan])} primary label="下载分层 PSD" filename={`${source?.title || "商品"}-分层.psd`} disabled={false} makeFile={(signal) => exportCanvasLayeredPsd(plan!, signal)} />
                    )}
                </>
            }
        >
            <FunctionSource label={tool.source} input={source} alt="待拆原图预览" empty="连接原图，或从画布选择" />
            {!input && (
                <label className="canvas-function-connect" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                    <Link2 aria-hidden size={16} />
                    <select aria-label="从画布连接原图" value="" disabled={node.metadata?.locked} onChange={(e) => e.target.value && onConnect(e.target.value)}>
                        <option value="">从画布添加原图</option>
                        {Array.from(byId.values())
                            .filter(isFashionOriginal)
                            .map((n) => (
                                <option value={n.id} key={n.id}>
                                    {n.title}
                                </option>
                            ))}
                    </select>
                </label>
            )}
            <p role="status">{status}</p>
        </FunctionCard>
    );
}

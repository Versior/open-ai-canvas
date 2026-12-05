import { Button } from "antd";
import { Layers3 } from "lucide-react";
import { psdInputBinding, psdLayerSnapshot, psdResultRoot } from "@/lib/canvas/layered-psd-plan.mjs";
import { studioTools } from "@/lib/canvas/commerce-studio";
import { supportsExperimentalLayerExtraction, supportsLayerDecomposition } from "@/lib/canvas/canvas-image-layers";
import { getActiveUserScope } from "@/lib/user-scope";
import { exportCanvasLayeredPsd } from "@/services/canvas-layered-psd";
import { useEffectiveConfig } from "@/stores/use-config-store";
import type { CanvasConnection, CanvasNodeData, CanvasNodeMetadata, PsdInputBinding } from "@/types/canvas";
import { CanvasFunctionGenerationSettings } from "../canvas-function-generation-settings";
import { CanvasFileDownload } from "./canvas-file-download";
import { FunctionCard, FunctionOriginalPicker, FunctionSource } from "./function-card";

export function LayeredPsdNode({
    node,
    byId,
    edges,
    originals,
    onConnect,
    onOpen,
    onPatch,
}: {
    node: CanvasNodeData;
    byId: ReadonlyMap<string, CanvasNodeData>;
    edges: CanvasConnection[];
    originals?: readonly CanvasNodeData[];
    onConnect?: (sourceId: string) => void;
    onOpen: (source: CanvasNodeData, binding: PsdInputBinding) => void;
    onPatch?: (patch: Partial<CanvasNodeMetadata>) => void;
}) {
    const globalConfig = useEffectiveConfig();
    const input = edges.find((e) => e.toNodeId === node.id);
    const source = input && byId.get(input.fromNodeId);
    const binding = psdInputBinding(node, byId, edges);
    const root = psdResultRoot(node, binding, byId, edges);
    const busy = root?.metadata?.status === "loading";
    const locked = Boolean(node.metadata?.locked);
    const group = root?.metadata?.imageLayerGroup;
    let plan: ReturnType<typeof psdLayerSnapshot> | undefined;
    let status = !source ? "先连接一张商品原图" : locked ? "节点已锁定" : !binding ? "请只连接一张已保存的普通原图" : "点击下方配置即可自动规划并拆分图层";
    if (root && group) {
        try {
            plan = psdLayerSnapshot(root, byId);
            status = `${plan.layers.length} 个独立像素层 · ${plan.width} × ${plan.height}`;
        } catch (error) {
            status = group.compositeError || (error instanceof Error ? error.message : "图层不可用");
        }
    } else if (root) {
        status = root.metadata?.errorDetails || root.metadata?.experimentalLayerPlan?.progress || (root.metadata?.imageLayerWorkflow?.stage === "planning" ? "正在准备拆分…" : "正在提取图层…");
    }
    const generationSettings = {
        model: node.metadata?.model,
        imageModel: node.metadata?.model,
        imageResolution: node.metadata?.imageResolution,
        imageParameters: node.metadata?.imageParameters,
        quality: node.metadata?.quality,
        size: node.metadata?.size,
        transparentBackground: node.metadata?.transparentBackground,
    };
    const tool = studioTools["studio-psd"];
    return (
        <FunctionCard
            tool="studio-psd"
            title={tool.title}
            detail={tool.detail}
            badge="AI 图层"
            badgeTone="ai"
            readOnly={locked}
            actions={
                <>
                    <span role="status" className="line-clamp-2 max-w-full break-words" title={status}>
                        {status}
                    </span>
                    <Button type={plan ? "default" : "primary"} icon={<Layers3 size={15} />} disabled={!binding || busy || locked} onClick={() => binding && source && onOpen(source, binding)}>
                        {root ? "重新配置拆分" : "配置图层拆分"}
                    </Button>
                    {plan && (
                        <CanvasFileDownload
                            key={JSON.stringify([getActiveUserScope(), binding, root?.id, plan])}
                            primary
                            label="下载分层 PSD"
                            filename={`${source?.title || "商品"}-分层.psd`}
                            disabled={false}
                            makeFile={(signal) => exportCanvasLayeredPsd(plan!, signal)}
                        />
                    )}
                </>
            }
        >
            <FunctionSource label={tool.source} input={source} alt="待拆原图预览" empty="连接原图，或从画布选择" />
            {!input && originals?.length && onConnect ? (
                <FunctionOriginalPicker originals={originals} disabled={locked} onConnect={onConnect} />
            ) : !input ? (
                <div className="canvas-function-wire-hint">
                    <span>从图片节点连线至左侧输入口</span>
                    <span>0 / 1</span>
                </div>
            ) : null}
            <CanvasFunctionGenerationSettings
                title="拆分模型与规格"
                disabled={locked || !onPatch}
                config={globalConfig}
                values={generationSettings}
                referenceCount={1}
                showCount={false}
                showTransparent={false}
                modelFilter={(model) => supportsLayerDecomposition(globalConfig, model) || supportsExperimentalLayerExtraction(globalConfig, model)}
                onChange={(patch) => {
                    if (locked || !onPatch) return;
                    const { count: _count, imageModel: _imageModel, ...rest } = patch;
                    onPatch({ ...rest, ...(patch.model ? { model: patch.model } : {}) });
                }}
            />
        </FunctionCard>
    );
}

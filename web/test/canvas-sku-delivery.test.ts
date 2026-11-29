import { expect, test } from "bun:test";
import { skuContainRect, skuDeliveryFormats } from "@/lib/canvas/sku-delivery";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { canvasConnectionError } from "@/lib/canvas/canvas-connection-policy";
import { getNodeDefinition } from "@/lib/canvas/node-registry";
import { defaultConfig } from "@/stores/use-config-store";
import { CanvasNodeType } from "@/types/canvas";

test("SKU 交付按宽高等比完整放入画幅，横竖图、奇数补边和极细图都不出界", () => {
    expect(skuContainRect(640, 360, 800, 800)).toEqual({ x: 0, y: 175, width: 800, height: 450 });
    expect(skuContainRect(360, 640, 800, 800)).toEqual({ x: 175, y: 0, width: 450, height: 800 });
    expect(skuContainRect(7, 3, 9, 9)).toEqual({ x: 0, y: 2, width: 9, height: 4 });
    expect(skuContainRect(1, 4000, 800, 800)).toEqual({ x: 399, y: 0, width: 1, height: 800 });
    expect(() => skuContainRect(0, 360, 800, 800)).toThrow();
});

test("SKU 是单原图节点；选择为空或含非法规格时不能代为挑选尺寸", () => {
    const node = createCanvasNode(CanvasNodeType.SkuDelivery, { x: 0, y: 0 });
    const input = createCanvasNode(CanvasNodeType.Image, { x: 0, y: 0 }, { storageKey: "resource:sku-a" });
    const second = { ...input, id: "b" };
    const existing = [{ id: "one", fromNodeId: input.id, toNodeId: node.id }];
    const error = (source = second, connections = existing, target = node) => canvasConnectionError(defaultConfig, [input, source, target], connections, { fromNodeId: source.id, toNodeId: target.id });
    expect(getNodeDefinition(node.type)?.showInCreateMenu).toBe(true);
    expect(node.metadata?.skuDelivery).toEqual({ sizes: ["800x800"], background: "white" });
    expect(error(second, [])).toBe("");
    expect(error()).toContain("1");
    expect(error({ ...second, type: CanvasNodeType.Text }, [])).not.toBe("");
    expect(error({ ...second, metadata: { content: "preview-only" } }, [])).not.toBe("");
    expect(error(second, [], { ...node, metadata: { locked: true } })).not.toBe("");
    expect(skuDeliveryFormats([])).toEqual([]);
    expect(skuDeliveryFormats(["1600x900", "800x800", "800x800"]).map((s) => s.id)).toEqual(["800x800", "1600x900"]);
    expect(() => skuDeliveryFormats(["1x1"])).toThrow();
});

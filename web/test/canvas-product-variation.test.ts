import { expect, test } from "bun:test";
import { canvasConnectionError } from "@/lib/canvas/canvas-connection-policy";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { getNodeDefinition } from "@/lib/canvas/node-registry";
import { defaultConfig } from "@/stores/use-config-store";
import { CanvasNodeType } from "@/types/canvas";

test("商品裂变是单原件独立节点；拒绝预览、锁定、第二张及非普通商品图", () => {
    expect(getNodeDefinition("product-variation")).toMatchObject({ label: "商品裂变", maxInputCount: 1, showInCreateMenu: true });
    const node = createCanvasNode(CanvasNodeType.ProductVariation, { x: 0, y: 0 });
    expect(node.metadata?.productScenes?.length).toBeGreaterThan(0);
    const image = createCanvasNode(CanvasNodeType.Image, { x: 0, y: 0 }, { storageKey: "resource:sku" });
    const another = { ...image, id: "second" };
    const error = (source = image, target = node, count = 0) => canvasConnectionError(defaultConfig, [source, another, target], count ? [{ id: "first", fromNodeId: another.id, toNodeId: target.id }] : [], { fromNodeId: source.id, toNodeId: target.id });
    expect(error()).toBe("");
    expect(error(image, node, 1)).not.toBe("");
    expect(error(image, { ...node, metadata: { locked: true } })).not.toBe("");
    expect(error({ ...image, type: CanvasNodeType.Video })).not.toBe("");
    expect(error({ ...image, metadata: { content: "preview" } })).not.toBe("");
    expect(error({ ...image, metadata: { ...image.metadata, workflowKind: "character" } })).not.toBe("");
});

test("保真换景只接受有外缘透明区的商品，不把实拍背景、透明内孔或空图当蒙版", async () => {
    const { assertProductCutout } = await import("@/lib/canvas/product-variation");
    const pixels = new Uint8ClampedArray(3 * 3 * 4).fill(255);
    expect(() => assertProductCutout(pixels, 3, 3)).toThrow(/透明/);
    pixels[4 * 4 + 3] = 0;
    expect(() => assertProductCutout(pixels, 3, 3)).toThrow(/透明/);
    pixels[3] = 0;
    expect(() => assertProductCutout(pixels, 3, 3)).not.toThrow();
    expect(() => assertProductCutout(new Uint8ClampedArray(36), 3, 3)).toThrow(/商品/);
    expect(() => assertProductCutout(pixels, 4, 3)).toThrow();
});

test("原尺寸混合：不透明 SKU 色值完全不变，alpha 128 用标准混色，重复出图不污染原件", async () => {
    const { productScenes, renderProductScene } = await import("@/lib/canvas/product-variation");
    const source = new Uint8ClampedArray([10, 20, 30, 255, 64, 96, 192, 128, 99, 99, 99, 0, 2, 7, 39, 255]);
    const before = source.slice();
    const [white] = productScenes(["white", "white"]);
    expect([...renderProductScene(source, 2, 2, white)]).toEqual([10, 20, 30, 255, 159, 175, 223, 255, 255, 255, 255, 255, 2, 7, 39, 255]);
    const [mist] = productScenes(["mist"]);
    const bottom = renderProductScene(source, 2, 2, mist).slice(8, 11);
    expect([...bottom]).toEqual([...mist.bottom]);
    expect(source).toEqual(before);
    expect(productScenes([])).toEqual([]);
    expect(() => productScenes(["unknown"])).toThrow();
});

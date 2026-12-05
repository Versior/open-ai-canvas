import { expect, test } from "bun:test";
import { removePrintBackground } from "../src/lib/canvas/print-extraction";
import { resolvePrintResultImage } from "../src/lib/canvas/canvas-print-result";
import { isCanvasFunctionImageResult } from "../src/lib/canvas/canvas-image-source";
import { getNodeDefinition } from "../src/lib/canvas/node-registry";
import { canvasConnectionError } from "../src/lib/canvas/canvas-connection-policy";
import { createCanvasNode } from "../src/lib/canvas/canvas-project-domain";
import { defaultConfig } from "../src/stores/use-config-store";
import { CanvasNodeType } from "../src/types/canvas";

function sample(rows: string[], colors: Record<string, number[]> = {}) {
    const palette = { b: [240, 239, 238, 255], f: [25, 30, 35, 255], t: [0, 0, 0, 0], ...colors };
    return new Uint8ClampedArray(
        rows
            .join("")
            .split("")
            .flatMap((char) => palette[char as keyof typeof palette]),
    );
}

test("印花：只删除与平整底色相似的像素，保留前景及半透明边缘", () => {
    const data = sample(["bbb", "bef", "bbb"], { e: [30, 40, 50, 128] });
    removePrintBackground(data, 3, 3, 12);
    expect([...data.slice(16, 24)]).toEqual([30, 40, 50, 128, 25, 30, 35, 255]);
    expect([...data].filter((_, i) => i % 4 === 3 && data[i] === 0)).toHaveLength(7);
});

test("印花：已透明底图不再按前景颜色抠一遍", () => {
    const data = sample(["ttt", "tft", "tft"]);
    const before = data.slice();
    removePrintBackground(data, 3, 3, 24);
    expect(data).toEqual(before);
});

test("印花：默认只清除外缘连通的布底，封闭同色文字和近底色半透明墨线保持 RGBA", () => {
    const rows = ["bbbbb", "bfffb", "bfbfb", "bfffb", "bbebb"];
    const data = sample(rows, { e: [239, 239, 238, 128] });
    removePrintBackground(data, 5, 5, 12);
    expect([...data.slice(12 * 4, 13 * 4)]).toEqual([240, 239, 238, 255]);
    expect([...data.slice(22 * 4, 23 * 4)]).toEqual([239, 239, 238, 128]);
    expect(data.filter((v, i) => i % 4 === 3 && v === 0)).toHaveLength(15);
    const all = sample(rows, { e: [239, 239, 238, 128] });
    removePrintBackground(all, 5, 5, 12, false);
    expect(all[12 * 4 + 3]).toBe(0);
});

test("印花：四邻域阻止底色从对角线漏入；真正相通的色块用原始底色而非逐格色差判断", () => {
    const diagonal = sample(["bbbbb", "bbffb", "bfbfb", "bfffb", "bbbbb"]);
    removePrintBackground(diagonal, 5, 5, 0);
    expect(diagonal[6 * 4 + 3]).toBe(0);
    expect(diagonal[12 * 4 + 3]).toBe(255);
    const open = sample(["bbbbb", "bfffb", "bnqfb", "bfffb", "bbbbb"], { n: [231, 239, 238, 255], q: [222, 239, 238, 255] });
    removePrintBackground(open, 5, 5, 10);
    expect(open[11 * 4 + 3]).toBe(0);
    expect(open[12 * 4 + 3]).toBe(255);
});

test("印花：全空、纯色、四角底色不一致、无有效容差均拒绝导出", () => {
    for (const rows of [
        ["tt", "tt"],
        ["bb", "bb"],
        ["bf", "fb"],
    ])
        expect(() => removePrintBackground(sample(rows), 2, 2, 12)).toThrow();
    expect(() => removePrintBackground(sample(["bb", "bf"]), 2, 2, NaN)).toThrow();
});

test("印花独立草稿用于单张原始图片，不接文本、调色代理或第二张图，不提交生成", () => {
    const tool = createCanvasNode("print-extraction", { x: 0, y: 0 });
    expect(getNodeDefinition(tool.type)).toMatchObject({ label: "印花提取", showInCreateMenu: true, maxInputCount: 1 });
    expect(getNodeDefinition(tool.type)?.generationMode).toBeUndefined();
    const sources = [CanvasNodeType.Image, CanvasNodeType.Image, CanvasNodeType.Text, CanvasNodeType.ColorGrade].map((type, i) => createCanvasNode(type, { x: 0, y: 0 }, { storageKey: `resource:source-${i}` }));
    const nodes = [...sources, tool];
    const link = (n: number) => ({ fromNodeId: sources[n].id, toNodeId: tool.id });
    expect(canvasConnectionError(defaultConfig, nodes, [], link(0))).toBe("");
    for (const i of [2, 3]) expect(canvasConnectionError(defaultConfig, nodes, [], link(i))).not.toBe("");
    expect(canvasConnectionError(defaultConfig, nodes, [{ ...link(0), id: "first" }], link(1))).not.toBe("");
});

function savedPrint() {
    const original = createCanvasNode(CanvasNodeType.Image, { x: 0, y: 0 }, { storageKey: "resource:shirt" });
    const source = `${original.id}:resource:shirt`;
    const tool = createCanvasNode(
        CanvasNodeType.PrintExtraction,
        { x: 900, y: 0 },
        {
            printExtraction: { source, crop: { x: 0, y: 0, width: 1, height: 1 }, tolerance: 24 },
            printExtractionResult: JSON.stringify([source, 0, 0, 1, 1, 24, true]),
            storageKey: "resource:ink",
            content: "blob:temporary-preview",
            mimeType: "image/png",
            naturalWidth: 400,
            naturalHeight: 200,
            bytes: 800,
            taskId: "not-an-output-task",
            assetId: "not-an-output-asset",
        },
    );
    const edges = [{ id: "input", fromNodeId: original.id, toNodeId: tool.id }];
    const nodes = [original, tool];
    return { original, tool, nodes, edges, place: () => resolvePrintResultImage(nodes, edges, tool.id, "resource:ink") };
}

test("已保存印花取为独立图片：引用成品而非原图或临时预览，重复使用定位同一图片，两种交付节点都能接入", () => {
    const { original, tool, nodes, place } = savedPrint();
    const image = place();
    expect(image.type).toBe(CanvasNodeType.Image);
    expect(image.id).not.toBe(tool.id);
    expect(image.width / image.height).toBe(2);
    expect(image.position.x).toBeGreaterThan(tool.position.x + tool.width);
    expect(image.metadata).toMatchObject({ status: "success", copiedFromNodeId: tool.id, storageKey: "resource:ink", naturalWidth: 400, naturalHeight: 200, bytes: 800, mimeType: "image/png" });
    expect(image.metadata?.functionResultKind).toBe(CanvasNodeType.PrintExtraction);
    expect(isCanvasFunctionImageResult(image)).toBe(true);
    const legacyImage = { ...image, metadata: { ...image.metadata, functionResultKind: undefined } };
    expect(isCanvasFunctionImageResult(legacyImage, nodes)).toBe(true);
    expect(isCanvasFunctionImageResult({ ...legacyImage, metadata: { ...legacyImage.metadata, copiedFromNodeId: original.id } }, nodes)).toBe(false);
    expect(image.metadata?.content).toMatch(/\/resources\/ink\/file$/);
    for (const key of ["printExtraction", "printExtractionResult", "assetId", "taskId", "previewContent"]) expect(image.metadata).not.toHaveProperty(key);
    nodes.push(image);
    expect(place()).toBe(image);
    for (const type of [CanvasNodeType.PrintVector, CanvasNodeType.SkuDelivery]) {
        const target = createCanvasNode(type, { x: 0, y: 0 });
        expect(canvasConnectionError(defaultConfig, [...nodes, target], [], { fromNodeId: image.id, toNodeId: target.id })).toBe("");
    }
    image.metadata!.storageKey = "resource:edited-output";
    expect(place().id).not.toBe(image.id);
});

test("未保存、已换原图或参数、断线、资源换版、尺寸错误、锁定的印花不能当作本轮成品", () => {
    for (const invalidate of [
        ({ tool }: ReturnType<typeof savedPrint>) => delete tool.metadata!.printExtractionResult,
        ({ original }: ReturnType<typeof savedPrint>) => (original.metadata!.storageKey = "resource:other"),
        ({ tool }: ReturnType<typeof savedPrint>) => (tool.metadata!.printExtraction!.edgesOnly = false),
        ({ edges }: ReturnType<typeof savedPrint>) => edges.pop(),
        ({ tool }: ReturnType<typeof savedPrint>) => (tool.metadata!.storageKey = "resource:new-result"),
        ({ tool }: ReturnType<typeof savedPrint>) => (tool.metadata!.naturalWidth = 0),
        ({ tool }: ReturnType<typeof savedPrint>) => (tool.metadata!.locked = true),
    ]) {
        const fixture = savedPrint();
        invalidate(fixture);
        expect(fixture.place).toThrow();
        expect(fixture.nodes).toHaveLength(2);
    }
});

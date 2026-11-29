import { expect, test } from "bun:test";
import { canvasConnectionError } from "@/lib/canvas/canvas-connection-policy";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { getNodeDefinition } from "@/lib/canvas/node-registry";
import { defaultConfig } from "@/stores/use-config-store";
import { CanvasNodeType } from "@/types/canvas";

test("旧画布的印花描摹仍接收单原件；不再提供新建入口", () => {
    expect(getNodeDefinition("print-vector")).toMatchObject({ label: "印花矢量描摹", maxInputCount: 1, showInCreateMenu: false });
    const node = createCanvasNode(CanvasNodeType.PrintVector, { x: 0, y: 0 });
    const source = createCanvasNode(CanvasNodeType.Image, { x: 0, y: 0 }, { storageKey: "resource:logo" });
    const connect = (s = source, n = node, existing = false) => canvasConnectionError(defaultConfig, [s, n], existing ? [{ id: "first", fromNodeId: "first-print", toNodeId: n.id }] : [], { fromNodeId: s.id, toNodeId: n.id });
    expect(connect()).toBe("");
    expect(connect(source, node, true)).not.toBe("");
    expect(connect(source, { ...node, metadata: { locked: true } })).not.toBe("");
    expect(connect({ ...source, metadata: { content: "preview" } })).not.toBe("");
    expect(connect({ ...source, metadata: { ...source.metadata, workflowKind: "character" } })).not.toBe("");
});

test("同色连续区域合并为路径，保留内部透明孔；明确选择后才删除所有纯白油墨", async () => {
    const { tracePrintSVG } = await import("@/lib/canvas/print-vector");
    const W = [255, 255, 255, 255],
        R = [200, 30, 18, 255],
        T = [44, 55, 66, 0];
    const data = Uint8ClampedArray.from([W, R, R, W, W, R, R, W, W, R, T, W, W, W, W, W].flat());
    const kept = tracePrintSVG(data, 4, 4, false);
    expect(kept.match(/<path /g)?.length).toBe(2);
    expect(kept).toContain('viewBox="0 0 4 4"');
    expect(kept).toContain('fill="#ffffff"');
    expect(kept).toContain('fill="#c81e12"');
    expect(kept).not.toMatch(/<image\b|data:image|\bhref=/);
    expect(tracePrintSVG(data, 4, 4, true)).not.toContain('fill="#ffffff"');
    const solid = tracePrintSVG(Uint8ClampedArray.from(Array(20).fill(R).flat()), 4, 5, false);
    expect(solid.match(/M\d+/g)?.length).toBe(1);
    expect(() => tracePrintSVG(Uint8ClampedArray.from(W), 1, 1, true)).toThrow(/可描摹/);
});

test("拒绝半透明、多色照片、超尺寸和过于零碎的图，不偷偷量化、缩图或塞入位图", async () => {
    const { tracePrintSVG } = await import("@/lib/canvas/print-vector");
    expect(() => tracePrintSVG(Uint8ClampedArray.of(1, 2, 3, 128), 1, 1, false)).toThrow(/半透明/);
    expect(() => tracePrintSVG(Uint8ClampedArray.from(Array.from({ length: 17 }, (_, i) => [128, i, 0, 255]).flat()), 17, 1, false)).toThrow(/16/);
    expect(() => tracePrintSVG(new Uint8ClampedArray(4), 4097, 1, false)).toThrow(/尺寸/);
    expect(() => tracePrintSVG(new Uint8ClampedArray(8), 1, 1, false)).toThrow(/像素/);
    const noisy = new Uint8ClampedArray(256 * 256 * 4);
    for (let i = 0; i < 256 * 256; i++) if ((i + (i >> 8)) % 2) noisy[i * 4 + 3] = 255;
    expect(() => tracePrintSVG(noisy, 256, 256, false)).toThrow(/碎片/);
});

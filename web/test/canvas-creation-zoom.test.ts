import { expect, test } from "bun:test";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { ensureMediaNodeMinimumSize, inheritCanvasNodeSize } from "@/lib/canvas/canvas-node-size";
import { canvasFunctionScale, canvasPanelScale } from "@/lib/canvas/canvas-panel-layout.mjs";
import { getNodeResizeMinSize } from "@/lib/canvas/node-registry";
import { CanvasNodeType as T } from "@/types/canvas";

test("新建时按实时缩放保留屏幕大小、中心与比例；重开不重复缩放", () => {
    for (const type of [T.Image, T.Video, T.Text, T.PoseVariation]) {
        const node = createCanvasNode(type, { x: 100, y: 240 });
        for (const zoom of [0.54, 1, 1.6]) {
            const next = inheritCanvasNodeSize(node, [], { zoom });
            expect(next.width * zoom).toBeCloseTo(node.width);
            expect(next.height * zoom).toBeCloseTo(node.height);
            expect(next.position.x + next.width / 2).toBeCloseTo(100);
            expect(next.position.y + next.height / 2).toBeCloseTo(240);
            expect(ensureMediaNodeMinimumSize(next).width).toBeCloseTo(next.width);
            expect(inheritCanvasNodeSize(node, [next], { zoom: 1 }).width).toBe(node.width);
        }
    }
});

test("拖角下限使用创建时的坐标系，不因开始拖动跳回 100%", () => {
    for (const type of [T.Image, T.Video, T.Text, T.Script, T.PoseVariation]) {
        const base = createCanvasNode(type, { x: 0, y: 0 });
        const minimum = getNodeResizeMinSize(base);
        for (const zoom of [0.54, 1.6]) {
            const limit = getNodeResizeMinSize(inheritCanvasNodeSize(base, [], { zoom }));
            expect(limit.width * zoom).toBeCloseTo(minimum.width);
            expect(limit.height * zoom).toBeCloseTo(minimum.height);
        }
    }
});

test("继承最近手调功能卡的尺寸也继承其内容比例，不叠加当前倍率", () => {
    const base = createCanvasNode(T.PoseVariation, { x: 0, y: 0 });
    const first = inheritCanvasNodeSize(base, [], { zoom: 1.6 });
    const manual = { ...first, width: first.width + 12, height: first.height + 12, metadata: { ...first.metadata, manualSize: true } };
    const next = inheritCanvasNodeSize(base, [manual], { zoom: 0.54 });
    expect([next.width, next.height]).toEqual([manual.width, manual.height]);
    const contentScale = (n: typeof base) => canvasFunctionScale(n.width, n.height, base, n.metadata?.creationZoom);
    expect(contentScale(next)).toBeCloseTo(contentScale(manual));
});

test("功能节点支持手动等比缩小至 100% 以下，且低倍率创建的节点手调后解锁紧凑下限", () => {
    const base = createCanvasNode(T.StudioHero, { x: 0, y: 0 });
    expect(canvasPanelScale({ ...base, width: base.width * 0.6, height: base.height * 0.6 }, base)).toBeCloseTo(0.6);
    const lowZoomNode = inheritCanvasNodeSize(base, [], { zoom: 0.35 });
    const unlockedLimit = getNodeResizeMinSize({ ...lowZoomNode, metadata: { ...lowZoomNode.metadata, manualSize: true } });
    expect(unlockedLimit).toEqual(getNodeResizeMinSize(base));
});

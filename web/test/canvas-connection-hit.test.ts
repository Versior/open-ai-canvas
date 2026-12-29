import { expect, test } from "bun:test";
import { createCanvasConnectionHitIndexCache, resolveCanvasConnectionTarget } from "../src/lib/canvas/canvas-connection-hit";
import { CanvasNodeType, type CanvasNodeData } from "../src/types/canvas";

const front: CanvasNodeData = { id: "front", title: "前景", type: CanvasNodeType.Text, position: { x: 100, y: 200 }, width: 400, height: 300 };
const back = { ...front, id: "back" };
const options = { nodes: [front, back], current: { nodeId: "source", handleType: "source" as const }, point: { x: 300, y: 350 }, radius: 56, bodyNodeId: front.id, scriptScrollTopById: {}, canConnect: () => true };

test("visible node wins regardless of creation order and geometric overlap", () => {
    for (const nodes of [
        [front, back],
        [back, front],
    ]) {
        expect(resolveCanvasConnectionTarget({ ...options, nodes }).nodeId).toBe(front.id);
    }
});

test("an invalid visible body blocks the rear node and the create menu", () => {
    const result = resolveCanvasConnectionTarget({ ...options, canConnect: (node) => node.id !== front.id });
    expect(result.nodeId).toBeNull();
    expect(result.isNearNode).toBe(true);
});

test("port snapping keeps its screen-space radius and blank canvas opens creation", () => {
    for (const scale of [0.25, 1, 4]) {
        const radius = 56 / scale;
        const base = { ...options, nodes: [front], bodyNodeId: null, radius, allowPortSnap: true };
        expect(resolveCanvasConnectionTarget({ ...base, point: { x: 100 - radius, y: 350 } }).nodeId).toBe(front.id);
        expect(resolveCanvasConnectionTarget({ ...base, point: { x: 100 - radius - 1, y: 350 } })).toEqual({ nodeId: null, isNearNode: false });
    }
});

test("visible body wins over another node's nearby port in either direction", () => {
    const adjacent = { ...back, position: { x: 520, y: 200 } };
    for (const handleType of ["source", "target"] as const) {
        expect(resolveCanvasConnectionTarget({ ...options, nodes: [front, adjacent], current: { nodeId: "source", handleType }, point: { x: 490, y: 350 } }).nodeId).toBe(front.id);
    }
});

test("an obscured geometric body is not selected without a visible DOM hit", () => {
    expect(resolveCanvasConnectionTarget({ ...options, bodyNodeId: null })).toEqual({ nodeId: null, isNearNode: false });
});

test("script headers without row ports block fall-through to the node behind", () => {
    const result = resolveCanvasConnectionTarget({ ...options, nodes: [{ ...front, type: CanvasNodeType.Script }, back], point: { x: 300, y: 210 } });
    expect(result.nodeId).toBeNull();
    expect(result.isNearNode).toBe(true);
});

test("indexed candidates include the exact snap-radius boundary without a result cap", () => {
    const nodes = Array.from({ length: 800 }, (_, index) => ({ ...front, id: `node-${index}` }));
    const cache = createCanvasConnectionHitIndexCache();
    const point = { x: front.position.x - options.radius, y: front.position.y + front.height / 2 };
    const candidateNodes = cache.query(nodes, point, options.radius);

    expect(candidateNodes).toHaveLength(nodes.length);
    expect(resolveCanvasConnectionTarget({ ...options, nodes, candidateNodes, bodyNodeId: null, point, allowPortSnap: true }).nodeId).toBe(nodes.at(-1)?.id);
});

test("connection hit index returns the latest node objects", () => {
    const cache = createCanvasConnectionHitIndexCache();
    cache.query([front], options.point, options.radius);
    const latest = { ...front, title: "latest" };

    expect(cache.query([latest], options.point, options.radius)).toEqual([latest]);
    expect(cache.query([latest], options.point, options.radius)[0]).toBe(latest);
});

test("connection hit index always includes the DOM body node", () => {
    const cache = createCanvasConnectionHitIndexCache();

    expect(cache.query([front], { x: 10_000, y: 10_000 }, options.radius, front.id)).toEqual([front]);
});

test("DOM body priority and hidden-node checks keep using the complete node list", () => {
    const hiddenRoot = { ...front, id: "root", position: { x: 10_000, y: 10_000 }, metadata: { imageBatchExpanded: false } };
    const hiddenChild = { ...front, id: "child", metadata: { batchRootId: hiddenRoot.id } };
    expect(resolveCanvasConnectionTarget({ ...options, nodes: [front, back], candidateNodes: [back, front] }).nodeId).toBe(front.id);
    expect(resolveCanvasConnectionTarget({ ...options, nodes: [hiddenRoot, hiddenChild], candidateNodes: [hiddenChild], bodyNodeId: null })).toEqual({ nodeId: null, isNearNode: false });
});

test("damaged node geometry falls back to the complete node list", () => {
    const nodes = [front, { ...back, width: Number.NaN }];
    const cache = createCanvasConnectionHitIndexCache();

    expect(cache.query(nodes, options.point, options.radius)).toBe(nodes);
});

test("G11 world-space port boundary includes the exact 80-unit circle at every zoom", () => {
    const target = { ...front, position: { x: 300, y: 350 }, width: 100, height: 100 };
    const base = { ...options, nodes: [target], bodyNodeId: null, allowPortSnap: true, radius: 80 };
    for (const [k, screenRadius] of [
        [0.25, 20],
        [0.5, 40],
        [1, 80],
        [4, 320],
    ]) {
        const atOffset = (pixels: number) => resolveCanvasConnectionTarget({ ...base, point: { x: 300 - pixels / k, y: 400 } });
        expect(atOffset(screenRadius)).toMatchObject({ nodeId: target.id, snappedPoint: { x: 300, y: 400 } });
        expect(atOffset(screenRadius + 0.01).nodeId).toBeNull();
    }
    expect(resolveCanvasConnectionTarget({ ...base, current: { nodeId: target.id, handleType: "source" }, point: { x: 250, y: 400 } }).nodeId).toBeNull();
});

test("port search selects the nearest valid target and keeps a farther valid port over an invalid near one", () => {
    const near = { ...front, id: "near", position: { x: 130, y: 0 }, width: 10, height: 100 };
    const far = { ...front, id: "far", position: { x: 180, y: 0 }, width: 10, height: 100 };
    const result = resolveCanvasConnectionTarget({ ...options, nodes: [near, far], bodyNodeId: null, point: { x: 70, y: 50 }, radius: 120, allowPortSnap: true, canConnect: (node) => node.id !== "near" });
    expect(result.nodeId).toBe("far");
    const rejected = resolveCanvasConnectionTarget({ ...options, nodes: [near], bodyNodeId: null, point: { x: 70, y: 50 }, radius: 80, allowPortSnap: true, canConnect: () => false });
    expect(rejected).toMatchObject({ nodeId: null, rejectedNodeId: "near", isNearNode: true });
    const allRejected = resolveCanvasConnectionTarget({ ...options, nodes: [far, near], bodyNodeId: null, point: { x: 70, y: 50 }, radius: 120, allowPortSnap: true, canConnect: () => false });
    expect(allRejected.rejectedNodeId).toBe(near.id);
    expect(allRejected.snappedPoint).toBeUndefined();
});

test("a visible body owns its pins and blocks a nearer geometric port on another node", () => {
    const other = { ...front, id: "other", position: { x: 800, y: 0 } };
    expect(resolveCanvasConnectionTarget({ ...options, nodes: [front, other], point: { x: 390, y: 350 }, allowPortSnap: true, radius: 80, bodyNodeId: front.id }).nodeId).toBe(front.id);
    expect(resolveCanvasConnectionTarget({ ...options, nodes: [front, other], point: { x: 390, y: 350 }, allowPortSnap: true, radius: 80, bodyNodeId: front.id, canConnect: () => false })).toMatchObject({
        nodeId: null,
        rejectedNodeId: front.id,
        isNearNode: true,
    });
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { psdInputBinding, psdResultRoot, psdLayerSnapshot } from "../src/lib/canvas/layered-psd-plan.mjs";
import * as plans from "../src/lib/canvas/layered-psd-plan.mjs";

function fixture() {
    const tool = { id: "a", type: "studio-psd", metadata: {} };
    const source = { id: "src", type: "image", metadata: { storageKey: "resource:1" } };
    const nodes = new Map([tool, source].map((n) => [n.id, n]));
    const edges = [{ id: "input", fromNodeId: "src", toNodeId: "a" }];
    const binding = psdInputBinding(tool, nodes, edges);
    assert.ok(binding);
    tool.metadata.psdRun = { ...binding, groupId: "g" };
    const root = {
        id: "g",
        type: "image",
        metadata: { imageLayerWorkflow: { sourceNodeId: "src" }, status: "success", imageLayerGroup: { width: 4, height: 3, compositeStatus: "ready", layers: ["base", "shirt"].map((nodeId) => ({ nodeId, x: 0, y: 0, visible: true })) } },
    };
    nodes.set(root.id, root);
    for (const id of ["base", "shirt"]) nodes.set(id, { id, title: id, type: "image", metadata: { status: "success", storageKey: `resource:${id}`, imageLayer: { groupId: root.id } } });
    edges.push({ id: "result", fromNodeId: "a", toNodeId: root.id });
    return { tool, source, nodes, edges, root };
}

test("同原图上的两个 PSD 工具不能串取拆层组；断线重接、锁定、换版均不复用结果", () => {
    const { tool, source, nodes, edges, root } = fixture();
    const current = () => psdResultRoot(tool, psdInputBinding(tool, nodes, edges), nodes, edges);
    assert.equal(current(), root);
    const other = { ...tool, id: "b" };
    const otherEdges = [...edges, { id: "other-input", fromNodeId: source.id, toNodeId: other.id }];
    assert.equal(psdResultRoot(other, psdInputBinding(other, nodes, otherEdges), nodes, otherEdges), undefined);
    edges[0].id = "new-wire";
    assert.equal(current(), undefined);
    edges[0].id = "input";
    tool.metadata.locked = true;
    assert.equal(current(), undefined);
    tool.metadata.locked = false;
    source.metadata.storageKey = "resource:2";
    assert.equal(current(), undefined);
    source.metadata.storageKey = "resource:1";
    edges.pop();
    assert.equal(current(), undefined);
});

test("导出快照拒绝未完成、错组、重复原件和过大画幅，在读取原图之前拦截", () => {
    const { root, nodes } = fixture();
    assert.deepEqual(
        psdLayerSnapshot(root, nodes).layers.map((l) => l.name),
        ["base", "shirt"],
    );
    root.metadata.imageLayerGroup.incomplete = { completed: 1, total: 2 };
    assert.throws(() => psdLayerSnapshot(root, nodes));
    delete root.metadata.imageLayerGroup.incomplete;
    nodes.get("shirt").metadata.imageLayer.groupId = "other";
    assert.throws(() => psdLayerSnapshot(root, nodes));
    nodes.get("shirt").metadata.imageLayer.groupId = root.id;
    nodes.get("shirt").metadata.storageKey = "resource:base";
    assert.throws(() => psdLayerSnapshot(root, nodes));
    nodes.get("shirt").metadata.storageKey = "resource:shirt";
    root.metadata.imageLayerGroup.width = 30001;
    assert.throws(() => psdLayerSnapshot(root, nodes), /尺寸/);
});

test("PSD 工具重试保留同一条原件绑定；单纯图片拆分仍可独立重试", () => {
    const { tool, root, nodes, edges } = fixture();
    const binding = psdInputBinding(tool, nodes, edges);
    root.metadata.imageLayerWorkflow.psdInput = binding;
    assert.deepEqual(plans.psdRetryInput(root, nodes, edges), binding);
    tool.metadata.psdRun.groupId = "other";
    assert.throws(() => plans.psdRetryInput(root, nodes, edges));
    tool.metadata.psdRun.groupId = root.id;
    edges.pop();
    assert.throws(() => plans.psdRetryInput(root, nodes, edges));
    assert.equal(plans.psdRetryInput({ id: "regular", metadata: { imageLayerWorkflow: {} } }, nodes, edges), undefined);
});

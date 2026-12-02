import assert from "node:assert/strict";
import test from "node:test";
import { batchTableContentScale, canvasPanelBase, canvasPanelScale, storyboardLayout, storyboardHandleAtY, storyboardHandleY, storyboardRowTop } from "../src/lib/canvas/canvas-panel-layout.mjs";

const rows = Array.from({ length: 12 }, (_, i) => ({ id: `${i + 1}` }));
const script = (width, height, creationZoom = 1) => ({ type: "script", width, height, position: { x: 30, y: 70 }, metadata: { creationZoom, storyboard: { rows } } });

test("批量创作表在创建时的画布倍率下保持可读字号", () => {
    for (const creationZoom of [0.3, 1, 1.6]) {
        const node = { type: "batch-table", width: 1280 / creationZoom, height: 560 / creationZoom, metadata: { creationZoom } };
        const scale = batchTableContentScale(node);
        assert.ok(Math.abs(11 * scale * creationZoom - 11) < 1e-9);
        assert.equal(batchTableContentScale({ ...node, width: node.width + 500 }), scale);
    }
    assert.equal(batchTableContentScale({ type: "batch-table" }), 1);
});

test("分镜屏幕上每个可见端口，滚动后仍能反算回同一行；上下留白不能连到最后一行", () => {
    for (const [w, h, zoom] of [
        [920, 360, 1],
        [1840, 720, 1],
        [460, 180, 2],
        [1850, 440, 1],
        [920, 800, 1],
    ]) {
        const node = script(w, h, zoom);
        const { scale, tableHeight } = storyboardLayout(node);
        const scroll = 73;
        assert.equal(scale, canvasPanelScale(node, canvasPanelBase(node)));
        assert.equal(storyboardRowTop(2, scroll), 112 + 2 * 48 + 24 - scroll);
        for (const [index, row] of rows.entries()) {
            const top = storyboardRowTop(index, scroll);
            if (top < 112 + 4 || top > 112 + tableHeight - 4) continue;
            const worldY = node.position.y + top * scale;
            assert.equal(storyboardHandleY(node, `row:${row.id}`, scroll), worldY);
            assert.equal(storyboardHandleAtY(node, worldY, scroll), `row:${row.id}`);
        }
        assert.equal(storyboardHandleAtY(node, node.position.y + 90 * scale, scroll), undefined);
        assert.equal(storyboardHandleAtY(node, node.position.y + (112 + tableHeight + 8) * scale, scroll), undefined);
        const contextY = node.position.y + node.height - 52 * scale;
        assert.equal(storyboardHandleY(node, "storyboard:context", scroll), contextY);
        assert.equal(storyboardHandleAtY(node, contextY, scroll), "storyboard:context");
    }
    const short = script(920, 700);
    short.metadata.storyboard.rows = rows.slice(0, 1);
    assert.equal(storyboardHandleAtY(short, 70 + 112 + 80), undefined);
});

test("跨画布缩放创建的分镜、角色卡、世界引擎与功能卡等比放大，而普通正文和媒体不二次缩放", () => {
    for (const [type, metadata, base] of [
        ["script", {}, [920, 360]],
        ["text", { workflowKind: "character", characterAssetId: "a" }, [264, 352]],
        ["video", { previsSceneId: "scene" }, [520, 340]],
    ]) {
        const node = { type, metadata, width: base[0] * 2, height: base[1] * 2 };
        assert.deepEqual(canvasPanelBase(node), { width: base[0], height: base[1] });
        assert.equal(canvasPanelScale(node, canvasPanelBase(node)), 2);
        assert.equal(canvasPanelScale({ ...node, width: base[0] / 2, height: base[1] / 2, metadata: { ...metadata, creationZoom: 2 } }, canvasPanelBase(node)), 0.5);
    }
    const card = { type: "studio-cutout", width: 800, height: 820 };
    assert.equal(canvasPanelScale(card, canvasPanelBase(card, { width: 400, height: 410 })), 2);
    assert.equal(canvasPanelBase({ type: "text" }), undefined);
    assert.equal(canvasPanelBase({ type: "image", metadata: { workflowKind: "character", characterView: "multi" } }), undefined);
});

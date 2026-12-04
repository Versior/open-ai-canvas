import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "bun:test";

import { ART_CRITIQUE_NODE_TYPE } from "@/lib/art-critique/contracts";
import { filterBatchCellConnections } from "@/lib/canvas/canvas-batch-references";
import { canvasConnectionError, connectionInputSummary } from "@/lib/canvas/canvas-connection-policy";
import { createCanvasNode, filterVisibleCanvasNodes } from "@/lib/canvas/canvas-project-domain";
import { nodeReferenceImage } from "@/lib/canvas/canvas-project-generation";
import { buildCanvasSpatialIndex, canvasNodeBounds } from "@/lib/canvas/canvas-spatial-index";
import { activeConnectionPath, canvasConnectionPath } from "@/components/canvas/canvas-connections";
import { defaultConfig } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";

// 确保内置插件与节点定义已注册
import "@/lib/plugins/builtin/ai-art-critique";

function makeImage(id: string, extra?: Partial<CanvasNodeData["metadata"]>): CanvasNodeData {
    return {
        ...createCanvasNode(CanvasNodeType.Image, { x: 0, y: 0 }, { storageKey: `resource:${id}`, content: `https://example.invalid/${id}.png`, ...extra }),
        id,
        title: id,
    };
}

describe("canvas audit regression guards", () => {
    test("spatial index falls back cleanly on huge query windows without freezing", () => {
        const nodes = [makeImage("a"), { ...makeImage("b"), position: { x: 100_000, y: 100_000 } }];
        const index = buildCanvasSpatialIndex(nodes.map((node) => ({ id: node.id, bounds: canvasNodeBounds(node), value: node })));
        const startedAt = performance.now();
        const found = index.query({ left: -10_000_000, top: -10_000_000, right: 10_000_000, bottom: 10_000_000 });
        const elapsedMs = performance.now() - startedAt;
        expect(found.map((n) => n.id)).toEqual(["a", "b"]);
        expect(elapsedMs).toBeLessThan(200);
        expect(index.query({ left: -10_000_000, top: -10_000_000, right: 10_000_000, bottom: 10_000_000 }, 1).map((n) => n.id)).toEqual(["a"]);
    });

    test("filterVisibleCanvasNodes hides collapsed frame children and unexpanded batch children in one pass", () => {
        const collapsedFrame: CanvasNodeData = {
            ...createCanvasNode(CanvasNodeType.Frame, { x: 0, y: 0 }, { frame: { collapsed: true } }),
            id: "frame-1",
        };
        const insideFrame: CanvasNodeData = { ...makeImage("in-frame"), parentId: "frame-1" };
        const batchRoot: CanvasNodeData = { ...makeImage("batch-root", { isBatchRoot: true, imageBatchExpanded: false }), id: "batch-root" };
        const batchChild: CanvasNodeData = { ...makeImage("batch-child", { batchRootId: "batch-root" }), id: "batch-child" };
        const visible = makeImage("visible");

        const result = filterVisibleCanvasNodes([collapsedFrame, insideFrame, batchRoot, batchChild, visible]);
        expect(result.map((node) => node.id)).toEqual(["frame-1", "batch-root", "visible"]);
    });

    test("connection policy enforces single image for art critique, panorama, color grade, and rejects character cards on detail page", () => {
        const imgA = makeImage("img-a");
        const imgB = makeImage("img-b");
        const characterImg = makeImage("char-a", { workflowKind: "character" });
        const textNode = { ...createCanvasNode(CanvasNodeType.Text, { x: 0, y: 0 }), id: "text-a" };

        const critique = { ...createCanvasNode(ART_CRITIQUE_NODE_TYPE, { x: 0, y: 0 }), id: "critique-1" };
        expect(canvasConnectionError(defaultConfig, [imgA, critique], [], { fromNodeId: imgA.id, toNodeId: critique.id })).toBe("");
        expect(canvasConnectionError(defaultConfig, [textNode, critique], [], { fromNodeId: textNode.id, toNodeId: critique.id })).not.toBe("");
        expect(
            canvasConnectionError(defaultConfig, [imgA, imgB, critique], [{ id: "e1", fromNodeId: imgA.id, toNodeId: critique.id }], {
                fromNodeId: imgB.id,
                toNodeId: critique.id,
            }),
        ).toContain("最多连接 1 个输入");

        const panorama = { ...createCanvasNode(CanvasNodeType.Panorama, { x: 0, y: 0 }), id: "pano-1" };
        expect(canvasConnectionError(defaultConfig, [imgA, panorama], [], { fromNodeId: imgA.id, toNodeId: panorama.id })).toBe("");
        expect(canvasConnectionError(defaultConfig, [textNode, panorama], [], { fromNodeId: textNode.id, toNodeId: panorama.id })).not.toBe("");
        expect(
            canvasConnectionError(defaultConfig, [imgA, imgB, panorama], [{ id: "e1", fromNodeId: imgA.id, toNodeId: panorama.id }], {
                fromNodeId: imgB.id,
                toNodeId: panorama.id,
            }),
        ).toContain("最多连接 1 个输入");

        const colorGrade = { ...createCanvasNode(CanvasNodeType.ColorGrade, { x: 0, y: 0 }), id: "cg-1" };
        expect(canvasConnectionError(defaultConfig, [imgA, colorGrade], [], { fromNodeId: imgA.id, toNodeId: colorGrade.id })).toBe("");
        expect(canvasConnectionError(defaultConfig, [textNode, colorGrade], [], { fromNodeId: textNode.id, toNodeId: colorGrade.id })).not.toBe("");

        const detailPage = { ...createCanvasNode(CanvasNodeType.ProductDetailPage, { x: 0, y: 0 }), id: "detail-1" };
        expect(canvasConnectionError(defaultConfig, [characterImg, detailPage], [], { fromNodeId: characterImg.id, toNodeId: detailPage.id })).not.toBe("");
        expect(canvasConnectionError(defaultConfig, [imgA, detailPage], [], { fromNodeId: imgA.id, toNodeId: detailPage.id })).toBe("");

        const lockedConversion = { ...createCanvasNode(CanvasNodeType.MediaConversion, { x: 0, y: 0 }, { locked: true }), id: "conv-locked" };
        expect(canvasConnectionError(defaultConfig, [imgA, lockedConversion], [], { fromNodeId: imgA.id, toNodeId: lockedConversion.id })).toContain("锁定");
    });

    test("video media conversion is counted as video and excluded from image references; panorama does not consume image capacity", () => {
        const videoConv: CanvasNodeData = {
            ...createCanvasNode(
                CanvasNodeType.MediaConversion,
                { x: 0, y: 0 },
                {
                    storageKey: "resource:conv-v",
                    mediaConversion: { schemaVersion: 1, operation: "grayscale", status: "completed", outputKind: "video", resultStorageKey: "resource:conv-v" },
                },
            ),
            id: "conv-v",
        };
        const panorama = { ...createCanvasNode(CanvasNodeType.Panorama, { x: 0, y: 0 }), id: "pano-2" };
        const target = { ...createCanvasNode(CanvasNodeType.Image, { x: 0, y: 0 }), id: "target-1" };

        expect(nodeReferenceImage(videoConv)).toBeNull();
        const summary = connectionInputSummary(
            target.id,
            [videoConv, panorama, target],
            [
                { id: "e1", fromNodeId: videoConv.id, toNodeId: target.id },
                { id: "e2", fromNodeId: panorama.id, toNodeId: target.id },
            ],
        );
        expect(summary.videoCount).toBe(1);
        expect(summary.imageCount).toBe(0);
    });

    test("collapsed frame proxy preserves batch-cell connections instead of dropping them", () => {
        const from = makeImage("src-1");
        const proxyFrame: CanvasNodeData = {
            ...createCanvasNode(CanvasNodeType.Frame, { x: 400, y: 120 }, { frame: { collapsed: true } }),
            id: "frame-proxy",
            width: 240,
            height: 144,
        };
        const connection: CanvasConnection = {
            id: "edge-cell-1",
            fromNodeId: from.id,
            toNodeId: "batch-table-hidden",
            toHandleId: "batch-cell:row-1:ref-1",
        };
        const entries = [{ connection, from, to: proxyFrame }];
        expect(filterBatchCellConnections(entries, {}, null)).toHaveLength(1);
        const path = canvasConnectionPath(connection, from, proxyFrame);
        expect(path.pathD).not.toBe("");
        expect(path.endX).toBe(proxyFrame.position.x);
    });

    test("activeConnectionPath uses batch cell anchor for source handles as well", () => {
        const batchNode: CanvasNodeData = {
            ...createCanvasNode(CanvasNodeType.BatchTable, { x: 100, y: 100 }),
            id: "bt-1",
            width: 1080,
            height: 420,
            metadata: {
                batchTable: {
                    operation: "creative",
                    concurrency: 1,
                    referenceColumns: [{ id: "ref-1", label: "参考图 1" }],
                    rows: [{ id: "row-1", enabled: true, prompt: "", inputNodeIds: [""] }],
                },
            },
        };
        const d = activeConnectionPath(batchNode, { nodeId: batchNode.id, handleType: "source", handleId: "batch-cell:row-1:ref-1" }, { x: 1400, y: 200 });
        expect(d).toStartWith("M ");
        // source handleId 为 batch-cell 时，起点 X 应落在单元格锚点而不是节点右边缘 (100 + 1080 = 1180)
        expect(d).not.toStartWith("M 1180 ");
    });

    test("title editing isolates draft until commit, resize binds capture on outer node host, and generation settings support disabled", () => {
        const nodeSource = readFileSync(resolve(import.meta.dir, "../src/components/canvas/canvas-node.tsx"), "utf8");
        const resizeSource = readFileSync(resolve(import.meta.dir, "../src/components/canvas/use-canvas-node-resize.ts"), "utf8");
        const settingsSource = readFileSync(resolve(import.meta.dir, "../src/components/canvas/canvas-function-generation-settings.tsx"), "utf8");
        expect(nodeSource).toContain("useCanvasNodeResize(data, scale, scriptMinHeight, onResize, readOnly, nodeRef)");
        expect(resizeSource).toContain("captureHostRef?.current ?? event.currentTarget");
        expect(nodeSource).toContain("previous.onMediaPlayRequest === next.onMediaPlayRequest");
        expect(settingsSource).toContain("disabled?: boolean");
        expect(settingsSource).toContain("if (disabled) return;");
    });
});

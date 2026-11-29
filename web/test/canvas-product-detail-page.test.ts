import { expect, test } from "bun:test";
import { batchGenerationRows } from "@/lib/canvas/canvas-batch-table";
import { syncBatchColumnReferences, reconcileBatchCellConnections } from "@/lib/canvas/canvas-batch-references";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { getNodeDefinition } from "@/lib/canvas/node-registry";
import { createDetailPageDraft } from "@/lib/canvas/product-detail-page";
import { batchRowReceipt as detailPageScreen, boundBatchInputsCurrent as detailPageReferencesCurrent } from "@/lib/canvas/canvas-batch-receipt";
import { prepareCanvasBatchTableGeneration } from "@/lib/canvas/canvas-batch-table-state";
import { CanvasNodeType, type CanvasNodeData, type CanvasGenerationBatchItem } from "@/types/canvas";
import { batchImageTestConfig as config, confirmBatchImage } from "./helpers/confirmed-batch-image";

function partial() {
    const sku = createCanvasNode(CanvasNodeType.Image, { x: 0, y: 0 }, { storageKey: "resource:sku" });
    const outputs = [1, 2, 3].map((n) =>
        createCanvasNode(
            CanvasNodeType.Image,
            { x: 0, y: 0 },
            {
                batchSourceNodeId: "suite",
                batchRowId: `screen-${n}`,
                status: n === 2 ? "error" : "success",
                taskId: `task-${n}`,
                taskStatus: n === 2 ? "failed" : "succeeded",
                ...(n === 2 ? {} : { assetId: `asset-${n}`, storageKey: `resource:screen-${n}` }),
            },
        ),
    );
    const rows = outputs.map((o, i) => ({ id: `screen-${i + 1}`, enabled: true, inputNodeIds: [sku.id], outputNodeId: o.id, prompt: "展示商品" }));
    const items: CanvasGenerationBatchItem[] = rows.map((r, i) => ({
        id: `attempt-${i + 1}`,
        nodeId: r.outputNodeId,
        rowId: r.id,
        status: i === 1 ? "failed" : "succeeded",
        taskId: `task-${i + 1}`,
        resultStorageKey: outputs[i].metadata?.storageKey,
        costUncertain: false,
        retryCount: 0,
    }));
    const suite: CanvasNodeData = {
        ...sku,
        type: "product-detail-page",
        id: "suite",
        metadata: {
            batchTable: { operation: "product", concurrency: 1, productLock: "已核实：货号 T1", rows },
            generationBatches: [{ id: "batch", projectId: "test", sourceNodeId: "suite", mode: "batch_image", status: "partial_failed", items, createdAt: "", updatedAt: "" }],
        },
    };
    return { sku, suite, outputs, rows, items, nodes: [sku, suite, ...outputs] };
}

test("详情页即使显式选择三屏也不得把成功屏或失败屏作为新单提交；只有未提交的草稿进入首轮", () => {
    const { suite, nodes, rows, sku } = partial();
    const fresh = { id: "new-screen", enabled: true, inputNodeIds: [sku.id], prompt: "新的拍摄方向" };
    suite.metadata!.batchTable!.rows = [...rows, fresh];
    expect(batchGenerationRows(suite, nodes, [...rows.map((r) => r.id), fresh.id]).map((r) => r.id)).toEqual([fresh.id]);
    expect(batchGenerationRows(suite, nodes).map((r) => r.id)).toEqual([fresh.id]);
    suite.type = CanvasNodeType.BatchTable;
    expect(batchGenerationRows(suite, nodes, [rows[0].id])).toHaveLength(1);
});

test("详情页是可创建的独立节点，不借用旧版已下线的电商画布类型", () => {
    expect(getNodeDefinition("product-detail-page")).toMatchObject({ label: "一键详情页", showInCreateMenu: true, maxInputCount: 1 });
});

test("三屏独立保存；第二次只生成勾选的未提交屏，落点不盖住首屏。确认后原图断线或换版不得准备任务", () => {
    const { sku } = partial();
    const draft = createDetailPageDraft(sku);
    const source = createCanvasNode(CanvasNodeType.ProductDetailPage, { x: 0, y: 0 }, { batchTable: draft });
    const edges = [{ id: "sku-in", fromNodeId: sku.id, toNodeId: source.id }];
    expect(draft.rows.map((r) => r.id)).toEqual(["detail-1", "detail-5", "detail-6"]);
    const prepare = (nodes: CanvasNodeData[], rows: typeof draft.rows, connections = edges) => prepareCanvasBatchTableGeneration({ nodes, connections, sourceNodeId: source.id, rows, assets: [], config, settings: confirmBatchImage(config) });
    const nodes = [sku, source];
    expect(syncBatchColumnReferences(nodes, edges)).toBe(nodes); // 普通批量表的参考格不能重写详情页的三屏绑定
    expect(reconcileBatchCellConnections(nodes, edges)).toBe(edges);
    expect(batchGenerationRows(source, nodes)).toEqual([]); // 商品事实还未填写
    draft.productLock = "货号 T1";
    expect(() => prepare(nodes, [draft.rows[0]], [])).toThrow(/原图/);
    expect(detailPageReferencesCurrent(source, [{ ...sku, metadata: { storageKey: "resource:new-sku" } }, source], edges)).toBe(false);
    const a = prepare(nodes, [draft.rows[0]]);
    const b = prepare(a.nodes, [draft.rows[1]], a.connections);
    const first = a.nodes.find((n) => n.id === a.targets[0].nodeId)!;
    const second = b.nodes.find((n) => n.id === b.targets[0].nodeId)!;
    expect(b.nodes.find((n) => n.id === first.id)).toBe(first);
    expect(second.position.y).toBeGreaterThanOrEqual(first.position.y + first.height);
    expect(second.title).toContain("场景");
    expect(b.targets[0].inputSnapshot.context.referenceImages.map((i) => i.storageKey)).toEqual([sku.metadata!.storageKey!]);
    expect(() => prepare(a.nodes, [draft.rows[0]])).toThrow(/已提交|草稿/);
});

test("陈旧输出、仅有成功回执、费用未知和没有原始快照均不可重试或下载", () => {
    const { suite, outputs, items, rows } = partial();
    expect(detailPageScreen(suite, rows[0], outputs[0]).state).toBe("done");
    expect(detailPageScreen(suite, rows[0], { ...outputs[0], metadata: { ...outputs[0].metadata, storageKey: "resource:replaced" } }).state).toBe("review");
    expect(detailPageScreen(suite, rows[0], { ...outputs[0], metadata: { ...outputs[0].metadata, taskStatus: "queued" } }).state).toBe("review");
    expect(detailPageScreen(suite, rows[0], outputs[2]).state).toBe("review");
    expect(detailPageScreen(suite, rows[1], outputs[1]).state).toBe("review");
    outputs[1].metadata!.taskStatus = "succeeded";
    expect(detailPageScreen(suite, rows[1], outputs[1]).state).toBe("review");
    items[0].costUncertain = true;
    expect(detailPageScreen(suite, rows[0], outputs[0]).state).toBe("review");
});

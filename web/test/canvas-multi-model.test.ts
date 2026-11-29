import { expect, test } from "bun:test";
import { boundBatchInputsCurrent } from "@/lib/canvas/canvas-batch-receipt";
import { prepareCanvasBatchTableGeneration } from "@/lib/canvas/canvas-batch-table-state";
import { canvasConnectionError } from "@/lib/canvas/canvas-connection-policy";
import { isolateCopiedNodeMetadata } from "@/lib/canvas/canvas-node-copy";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { getNodeDefinition } from "@/lib/canvas/node-registry";
import { defaultConfig, type AiConfig } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

const image = (id: string) => ({ ...createCanvasNode(CanvasNodeType.Image, { x: 0, y: 0 }, { storageKey: `resource:${id}` }), id, title: id });
const garment = image("sku"),
    a = image("model-a"),
    b = image("model-b");
const config: AiConfig = {
    ...defaultConfig,
    imageModel: "test::gpt-image-2",
    channels: [{ id: "test", scope: "system", name: "测试", apiFormat: "openai", baseUrl: "/api", apiKey: "", models: ["gpt-image-2"], modelCosts: [{ model: "gpt-image-2", capability: "image", billingMode: "fixed_request", unitPriceMicrocredits: 1 }] }],
};

test("一图多模是独立节点；不接角色卡、预览、重复原件及超容量的连线", () => {
    expect(getNodeDefinition("multi-model")).toMatchObject({ label: "一图多模", maxInputCount: 7, showInCreateMenu: true });
    const node = createCanvasNode(CanvasNodeType.MultiModel, { x: 0, y: 0 });
    const error = (input: CanvasNodeData, existing: CanvasNodeData[] = []) =>
        canvasConnectionError(
            defaultConfig,
            [node, ...existing, input],
            existing.map((n) => ({ id: n.id, fromNodeId: n.id, toNodeId: node.id })),
            { fromNodeId: input.id, toNodeId: node.id },
        );
    expect(error(a, [garment])).toBe("");
    expect(error({ ...a, metadata: { content: "preview" } })).not.toBe("");
    expect(error({ ...a, metadata: { ...a.metadata, workflowKind: "character" } })).not.toBe("");
    expect(error({ ...a, metadata: garment.metadata }, [garment])).not.toBe("");
    expect(
        error(
            garment,
            Array.from({ length: 7 }, (_, i) => image(String(i))),
        ),
    ).not.toBe("");
});

test("须主动确认这一组模特素材的使用权；一件服装配 2–6 张不同模特原件", async () => {
    const { createFashionBatchDraft } = await import("@/lib/canvas/fashion-batch");
    const draft = (variants: CanvasNodeData[], confirmed = true) => createFashionBatchDraft(CanvasNodeType.MultiModel, garment, variants, confirmed);
    expect(() => draft([a, b], false)).toThrow(/使用权/);
    expect(() => draft([a])).toThrow();
    expect(() => draft([a, { ...b, metadata: a.metadata }])).toThrow();
    expect(() => draft([a, { ...b, metadata: { content: "preview" } }])).toThrow();
    expect(() => draft([a, garment])).toThrow();
    expect(() => draft(Array.from({ length: 7 }, (_, i) => image(String(i))))).toThrow();
    expect(draft(Array.from({ length: 6 }, (_, i) => image(String(i)))).rows).toHaveLength(6);
});

test("每个模特只拿自己的原图和同款服装，选行不重发；换图、断线、角色互换均阻断，原草稿不受副本影响", async () => {
    const { createFashionBatchDraft } = await import("@/lib/canvas/fashion-batch");
    const table = createFashionBatchDraft(CanvasNodeType.MultiModel, garment, [b, a], true);
    const node = createCanvasNode(CanvasNodeType.MultiModel, { x: 0, y: 0 }, { batchTable: table });
    const inputs = [a, garment, b];
    const nodes = [node, ...inputs];
    const edges = inputs.map((n) => ({ id: n.id, fromNodeId: n.id, toNodeId: node.id }));
    const prepare = (n = nodes, c = edges, rows = table.rows) => prepareCanvasBatchTableGeneration({ nodes: n, connections: c, sourceNodeId: node.id, rows, config, settings: { ...config, quality: "high" }, assets: [] });
    expect(table.rows.map((r) => r.inputNodeIds)).toEqual([
        [b.id, garment.id],
        [a.id, garment.id],
    ]);
    const result = prepare(nodes, edges, [table.rows[1]]);
    const target = result.targets[0];
    expect(target.inputSnapshot?.context.referenceImages.map((r) => r.storageKey)).toEqual([a.metadata?.storageKey, garment.metadata?.storageKey]);
    expect(target.inputSnapshot?.prompt).toContain("图2是同款服装");
    expect(result.nodes.find((n) => n.id === target.nodeId)).toMatchObject({ title: "模特 2", metadata: { model: "test::gpt-image-2", quality: "high", count: 1 } });
    expect(() => prepare(result.nodes, result.connections, [table.rows[1]])).toThrow();
    expect(() => prepare(nodes, edges.slice(1))).toThrow();
    for (const changed of inputs) expect(() => prepare(nodes.map((n) => (n.id === changed.id ? { ...changed, metadata: { storageKey: "resource:other" } } : n)))).toThrow();
    expect(() => prepare([{ ...node, metadata: { batchTable: { ...table, rows: table.rows.map((r) => ({ ...r, inputNodeIds: [...r.inputNodeIds].reverse() })) } } }, ...inputs])).toThrow();
    expect(() => prepare([{ ...node, metadata: { batchTable: { ...table, multiModel: { garmentId: garment.id } } } }, ...inputs])).toThrow();
    const idMap = new Map(nodes.map((n) => [n.id, `${n.id}-copy`]));
    const copy = { ...node, id: idMap.get(node.id)!, metadata: isolateCopiedNodeMetadata(node, idMap) };
    const copyInputs = inputs.map((n) => ({ ...n, id: idMap.get(n.id)! }));
    const copyEdges = copyInputs.map((n) => ({ id: n.id, fromNodeId: n.id, toNodeId: copy.id }));
    expect(boundBatchInputsCurrent(copy, [copy, ...copyInputs], copyEdges)).toBe(true);
    expect(boundBatchInputsCurrent(node, nodes, edges)).toBe(true);
});

import { expect, test } from "bun:test";
import { boundBatchInputsCurrent } from "@/lib/canvas/canvas-batch-receipt";
import { prepareCanvasBatchTableGeneration } from "@/lib/canvas/canvas-batch-table-state";
import { canvasConnectionError } from "@/lib/canvas/canvas-connection-policy";
import { isolateCopiedNodeMetadata } from "@/lib/canvas/canvas-node-copy";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { getNodeDefinition } from "@/lib/canvas/node-registry";
import { defaultConfig, type AiConfig } from "@/stores/use-config-store";
import { CanvasNodeType } from "@/types/canvas";

const image = (id: string) => ({ ...createCanvasNode(CanvasNodeType.Image, { x: 0, y: 0 }, { storageKey: `resource:${id}` }), id, title: id });
const [subject, finish, start] = ["subject", "last-step", "first-step"].map(image);
const kind = CanvasNodeType.ActionVariation;
const config: AiConfig = {
    ...defaultConfig,
    imageModel: "test::gpt-image-2",
    channels: [{ id: "test", scope: "system", name: "测试", apiFormat: "openai", baseUrl: "/api", apiKey: "", models: ["gpt-image-2"], modelCosts: [{ model: "gpt-image-2", capability: "image", billingMode: "fixed_request", unitPriceMicrocredits: 1 }] }],
};

test("动作裂变接一张人物与 2–6 个不同的静态动作原件；不是姿势节点别名或视频入口", async () => {
    expect(getNodeDefinition("action-variation")).toMatchObject({ label: "动作裂变", maxInputCount: 7, acceptsInputKind: "image", showInCreateMenu: true });
    const { createFashionBatchDraft } = await import("@/lib/canvas/fashion-batch");
    const tool = createCanvasNode(kind, { x: 0, y: 0 });
    expect(tool.type).toBe("action-variation");
    const error = (src: typeof subject) => canvasConnectionError(config, [tool, subject, src], [{ id: "s", fromNodeId: subject.id, toNodeId: tool.id }], { fromNodeId: src.id, toNodeId: tool.id });
    expect(error(start)).toBe("");
    expect(error({ ...start, metadata: { content: "preview" } })).not.toBe("");
    expect(error({ ...start, metadata: subject.metadata })).not.toBe("");
    expect(() => createFashionBatchDraft(kind, subject, [start])).toThrow();
    expect(() => createFashionBatchDraft(kind, subject, [start, { ...finish, metadata: start.metadata }])).toThrow();
    expect(() =>
        createFashionBatchDraft(
            kind,
            subject,
            Array.from({ length: 7 }, (_, i) => image(`frame-${i}`)),
        ),
    ).toThrow();
});

test("动作序号来自用户编排，而非画布层级；每个选中帧只冻结主体和自己的动作原件", async () => {
    const { createFashionBatchDraft, orderedActionSteps } = await import("@/lib/canvas/fashion-batch");
    const ordered = orderedActionSteps([finish, start], ["removed", start.id, start.id]);
    expect(ordered.map((n) => n.id)).toEqual([start.id, finish.id]);
    const table = createFashionBatchDraft(kind, subject, ordered);
    expect(table.actionStepIds).toEqual([start.id, finish.id]);
    expect(table.rows.map((r) => r.inputNodeIds)).toEqual([
        [subject.id, start.id],
        [subject.id, finish.id],
    ]);
    expect(table.rows.map((r) => r.prompt)).toEqual([expect.stringContaining("第 1/2 帧"), expect.stringContaining("第 2/2 帧")]);
    const node = createCanvasNode(kind, { x: 20, y: 20 }, { batchTable: table });
    const nodes = [finish, subject, node, start];
    const links = [finish, subject, start].map((n) => ({ id: n.id, fromNodeId: n.id, toNodeId: node.id }));
    expect(boundBatchInputsCurrent(node, nodes, links)).toBe(true);
    expect(boundBatchInputsCurrent(node, nodes, links.slice(1))).toBe(false);
    expect(
        boundBatchInputsCurrent(
            node,
            nodes.map((n) => (n.id === finish.id ? { ...n, metadata: { storageKey: "resource:other" } } : n)),
            links,
        ),
    ).toBe(false);
    const swapped = { ...node, metadata: { ...node.metadata, batchTable: { ...table, actionStepIds: [finish.id, start.id] } } };
    expect(boundBatchInputsCurrent(swapped, nodes, links)).toBe(false);
    const prepare = (rows = [table.rows[1]], ns = nodes, cs = links) => prepareCanvasBatchTableGeneration({ nodes: ns, connections: cs, sourceNodeId: node.id, config, settings: { ...config, quality: "high" }, rows, assets: [] });
    const run = prepare();
    const target = run.targets[0];
    expect(target.inputSnapshot?.context.referenceImages.map((r) => [r.id, r.storageKey])).toEqual([
        [subject.id, "resource:subject"],
        [finish.id, "resource:last-step"],
    ]);
    expect(target.inputSnapshot?.prompt).toContain("第 2/2 帧");
    const result = run.nodes.find((n) => n.id === target.nodeId)!;
    expect(result.title).toBe("动作关键帧 2");
    expect(result.metadata).toMatchObject({ quality: "high", count: 1, model: config.imageModel });
    expect(() => prepare([table.rows[1]], run.nodes, run.connections)).toThrow();
    expect(() => prepare(table.rows, nodes, links.slice(1))).toThrow();
    const copied = isolateCopiedNodeMetadata(
        node,
        new Map([
            [start.id, "new-start"],
            [finish.id, "new-finish"],
            [subject.id, "new-subject"],
        ]),
    );
    expect(copied?.batchTable?.actionStepIds).toEqual(["new-start", "new-finish"]);
    expect(table.actionStepIds).toEqual([start.id, finish.id]);
});

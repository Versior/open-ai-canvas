import { expect, test } from "bun:test";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { getNodeDefinition } from "@/lib/canvas/node-registry";
import { canvasConnectionError } from "@/lib/canvas/canvas-connection-policy";
import { batchGenerationRows } from "@/lib/canvas/canvas-batch-table";
import { isolateCopiedNodeMetadata } from "@/lib/canvas/canvas-node-copy";
import { prepareCanvasBatchTableGeneration } from "@/lib/canvas/canvas-batch-table-state";
import { defaultConfig, type AiConfig } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

const image = (id: string) => ({ ...createCanvasNode(CanvasNodeType.Image, { x: 0, y: 0 }, { storageKey: `resource:${id}` }), id, title: id });
test("整组复制把模特与姿势绑定到副本，原件版本不变且不修改原草稿", async () => {
    const { createPoseVariationDraft, poseInputsMatch } = await import("@/lib/canvas/pose-variation");
    const originals = [image("model"), image("side")];
    const table = createPoseVariationDraft(originals[0], originals.slice(1));
    const source = createCanvasNode(CanvasNodeType.PoseVariation, { x: 0, y: 0 }, { batchTable: table });
    const copies = originals.map((n) => ({ ...n, id: `${n.id}-copy` }));
    const copy = isolateCopiedNodeMetadata(source, new Map(originals.map((n, i) => [n.id, copies[i].id]))).batchTable;
    expect(poseInputsMatch(copy, copies)).toBe(true);
    expect(poseInputsMatch(copy, originals)).toBe(false);
    expect(poseInputsMatch(table, originals)).toBe(true);
});
test("姿势裂变注册为独立节点；预览图、文本和额外的第七个姿势不能接入", () => {
    expect(getNodeDefinition("pose-variation")).toMatchObject({ label: "姿势裂变", showInCreateMenu: true, maxInputCount: 7 });
    const source = createCanvasNode(CanvasNodeType.PoseVariation, { x: 0, y: 0 });
    const refs = Array.from({ length: 8 }, (_, i) => image(`p${i}`));
    const edges = refs.slice(0, 7).map((r) => ({ id: r.id, fromNodeId: r.id, toNodeId: source.id }));
    const error = (input: CanvasNodeData, existing = edges) => canvasConnectionError(defaultConfig, [source, ...refs.slice(0, 7), input], existing, { fromNodeId: input.id, toNodeId: source.id });
    expect(error(refs[7], [])).toBe("");
    expect(error(refs[7])).not.toBe("");
    expect(error({ ...refs[7], metadata: { content: "preview" } }, [])).not.toBe("");
    expect(error({ ...refs[7], type: CanvasNodeType.Text }, [])).not.toBe("");
});

test("姿势不猜模特：拒绝缺图、重复同一原件、未落盘图片、超过六姿势", async () => {
    const { createPoseVariationDraft } = await import("@/lib/canvas/pose-variation");
    const subject = image("subject"),
        pose = image("pose");
    expect(() => createPoseVariationDraft(subject, [])).toThrow();
    expect(() => createPoseVariationDraft(subject, [{ ...subject, id: "same-content" }])).toThrow();
    expect(() => createPoseVariationDraft(subject, [pose, { ...pose, id: "duplicate" }])).toThrow();
    expect(() => createPoseVariationDraft(subject, [{ ...pose, metadata: { content: "preview" } }])).toThrow();
    expect(() =>
        createPoseVariationDraft(
            subject,
            Array.from({ length: 7 }, (_, i) => image(`p${i}`)),
        ),
    ).toThrow();
});

test("每一姿势只冻结两张原图、顺序固定；选行不覆盖既有结果，换图断线后拒绝发单", async () => {
    const { createPoseVariationDraft } = await import("@/lib/canvas/pose-variation");
    const model = image("subject"),
        side = image("side"),
        front = image("front");
    const table = createPoseVariationDraft(model, [side, front]);
    const source = createCanvasNode(CanvasNodeType.PoseVariation, { x: 0, y: 0 }, { batchTable: table });
    expect(table.rows.map((r) => r.inputNodeIds)).toEqual([
        [model.id, side.id],
        [model.id, front.id],
    ]);
    const nodes = [side, source, front, model];
    const links = [front, side, model].map((r) => ({ id: r.id, fromNodeId: r.id, toNodeId: source.id }));
    const config: AiConfig = {
        ...defaultConfig,
        channels: [
            { id: "test", name: "测试", scope: "system", baseUrl: "/api", apiFormat: "openai", apiKey: "", models: ["gpt-image-2"], modelCosts: [{ model: "gpt-image-2", capability: "image", billingMode: "fixed_request", unitPriceMicrocredits: 1 }] },
        ],
        imageModel: "test::gpt-image-2",
    };
    const prepare = (n = nodes, c = links, rows = table.rows) => prepareCanvasBatchTableGeneration({ nodes: n, connections: c, sourceNodeId: source.id, rows, config, settings: { ...config, quality: "high" }, assets: [] });
    expect(() => prepare(nodes, links.slice(1))).toThrow();
    expect(() => prepare(nodes.map((n) => (n.id === side.id ? { ...side, metadata: { storageKey: "resource:replaced" } } : n)))).toThrow();
    const run = prepare(nodes, links, [table.rows[1]]);
    expect(run.targets[0].inputSnapshot?.context.referenceImages.map((r) => r.storageKey)).toEqual(["resource:subject", "resource:front"]);
    expect(run.targets[0].inputSnapshot?.prompt).toContain("图2仅作姿势参考");
    const output = run.nodes.find((n) => n.id === run.targets[0].nodeId)!;
    expect(output.title).toContain("姿势");
    expect(output.metadata?.count).toBe(1);
    expect(output.metadata?.model).toBe("test::gpt-image-2");
    expect(output.metadata?.quality).toBe("high");
    expect(
        batchGenerationRows(
            run.nodes.find((n) => n.id === source.id)!,
            run.nodes,
            table.rows.map((r) => r.id),
        ).map((r) => r.id),
    ).toEqual([table.rows[0].id]);
    expect(() => prepare(run.nodes, run.connections, [table.rows[1]])).toThrow();
    const next = prepare(run.nodes, run.connections, [table.rows[0]]);
    expect(next.nodes.find((n) => n.id === output.id)).toBe(output);
    expect(next.nodes.find((n) => n.id === next.targets[0].nodeId)!.position.y).toBeLessThan(output.position.y);
});

test("图库原图整组连接；重复、模特已换版、已锁、已编排或容量不足时不留下半组节点", async () => {
    const { createPoseVariationDraft, poseInputsMatch } = await import("@/lib/canvas/pose-variation");
    const { canvasCastRequest, connectCanvasCast } = await import("@/lib/canvas/canvas-cast-library");
    const subject = image("subject"),
        side = image("side"),
        front = image("front");
    const node = createCanvasNode(CanvasNodeType.PoseVariation, { x: 500, y: 200 }, { batchTable: { operation: "creative", concurrency: 1, rows: [], poseSubjectId: subject.id } });
    const nodes = [subject, node];
    const edges = [{ id: "subject-link", fromNodeId: subject.id, toNodeId: node.id }];
    const request = canvasCastRequest(node, "pose", [subject]);
    const add = (refs: CanvasNodeData[], current = nodes, links = edges) => connectCanvasCast(request, current, links, refs, defaultConfig);
    const linked = add([side, front]);
    expect(linked.connections.map((e) => e.fromNodeId)).toEqual([subject.id, side.id, front.id]);
    expect(linked.nodes.map((n) => n.id)).toEqual([subject.id, node.id, side.id, front.id]);
    expect(() => add([side, { ...front, metadata: side.metadata }])).toThrow();
    expect(() => add([image("extra"), { ...front, id: "again" }], linked.nodes, linked.connections)).toThrow();
    expect(() => add([side], [{ ...subject, metadata: { storageKey: "resource:revision" } }, node])).toThrow();
    expect(() => add([side], [subject, { ...node, metadata: { ...node.metadata, locked: true } }])).toThrow();
    const table = createPoseVariationDraft(subject, [side]);
    expect(() => add([front], [subject, { ...node, metadata: { batchTable: table } }])).toThrow();
    expect(poseInputsMatch({ ...table, poseSubjectId: side.id }, [subject, side])).toBe(false);
    expect(() => add(Array.from({ length: 7 }, (_, i) => image(`other-${i}`)))).toThrow();
    expect(nodes).toHaveLength(2);
    expect(edges).toHaveLength(1);
});

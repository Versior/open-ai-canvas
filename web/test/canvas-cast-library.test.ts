import { expect, test } from "bun:test";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { canvasCastRequest, connectCanvasCast } from "@/lib/canvas/canvas-cast-library";
import { studioDraft, orderedStudioInputs } from "@/lib/canvas/commerce-studio-generation";
import { createFashionBatchDraft } from "@/lib/canvas/fashion-batch";
import { defaultConfig } from "@/stores/use-config-store";
import { CanvasNodeType as T, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";

const node = (type: string) => createCanvasNode(type, { x: 40, y: 80 });
const img = (id: string) => ({ ...node(T.Image), id, metadata: { storageKey: `resource:${id}` } });
const edge = (a: CanvasNodeData, b: CanvasNodeData) => ({ id: a.id, fromNodeId: a.id, toNodeId: b.id });
const add = (tool: CanvasNodeData, lib: "model" | "pose", inputs: CanvasNodeData[], copies: CanvasNodeData[]) => {
    const req = canvasCastRequest(tool, lib, inputs);
    return connectCanvasCast(
        req,
        [tool, ...inputs],
        inputs.map((i) => edge(i, tool)),
        copies,
        defaultConfig,
    );
};

test("模特库先选或后选均固定试穿人物；模特换装不跳过蒙版", () => {
    const garment = img("coat"),
        person = img("person");
    for (const type of ["studio-try-on", T.ModelTryOn]) {
        const tool = node(type);
        const result = add(tool, "model", [garment], [person]);
        const meta = result.nodes[0].metadata!;
        expect(type === T.ModelTryOn ? meta.tryOnPersonId : meta.batchTable?.studioOptions?.leadId).toBe(person.id);
        expect(meta.batchTable?.rows?.length || 0).toBe(0);
    }
});

test("先选姿势与模特不是服装；平铺转模特同时支持单图旧草稿及三种参考角色", () => {
    const garment = img("garment"),
        person = img("model"),
        pose = img("pose");
    const tool = node("studio-on-model");
    const p = add(tool, "pose", [], [pose]);
    const m = add(p.nodes[0], "model", [pose], [person]);
    const options = { ...m.nodes[0].metadata?.batchTable?.studioOptions, consent: true };
    expect(() => studioDraft("studio-on-model", [pose, person], options)).toThrow();
    const refs = orderedStudioInputs("studio-on-model", [pose, person, garment], options);
    expect(refs.map((i) => i.id)).toEqual([garment.id, person.id, pose.id]);
    const [row] = studioDraft("studio-on-model", refs, options).rows;
    expect(row.inputNodeIds).toEqual([garment.id, person.id, pose.id]);
    expect(row.prompt).toContain("图3");
    expect(row.prompt).not.toContain("虚构");
    expect(studioDraft("studio-on-model", [garment], {}).rows[0].prompt).toContain("虚构");
    expect(() => studioDraft("studio-on-model", refs, { ...options, consent: false })).toThrow(/使用权/);
    const singleRole = { poseId: pose.id, consent: true };
    expect(studioDraft("studio-on-model", [garment, pose], singleRole).rows[0].prompt).toMatch(/图2[^。]*动作/);
});

test("动作与多模可以逐张添加，编排时才要求两张，图序固定", () => {
    const a = img("anchor"),
        b = img("first"),
        c = img("next");
    for (const type of [T.ActionVariation, T.MultiModel] as const) {
        const tool = node(type),
            lib = type === T.MultiModel ? "model" : "pose";
        const first = add(tool, lib, [a], [b]);
        expect(first.connections).toHaveLength(2);
        expect(() => createFashionBatchDraft(type, a, [b], true)).toThrow();
        const next = add(first.nodes[0], lib, [a, b], [c]);
        expect(next.connections).toHaveLength(3);
        expect(createFashionBatchDraft(type, a, [b, c], true).rows.map((r) => r.inputNodeIds)).toEqual(
            type === T.MultiModel
                ? [
                      [b.id, a.id],
                      [c.id, a.id],
                  ]
                : [
                      [a.id, b.id],
                      [a.id, c.id],
                  ],
        );
    }
});

test("异步选图后重新验证锁、容量、节点类型、原件、角色及已有草稿，不做部分写入", () => {
    const tool = node("studio-recast"),
        source = img("source"),
        model = img("new"),
        req = canvasCastRequest(tool, "model", [source]);
    const edges = [edge(source, tool)];
    const commit = (t = tool, s: CanvasNodeData = source, e: CanvasConnection[] = edges, photos: CanvasNodeData[] = [model]) => connectCanvasCast(req, [t, s], e, photos, defaultConfig);
    expect(() => commit({ ...tool, metadata: { locked: true } })).toThrow();
    expect(() => commit({ ...tool, type: "studio-try-on" })).toThrow();
    expect(() => commit(tool, { ...source, metadata: { storageKey: "resource:changed" } })).toThrow();
    expect(() => commit(tool, source, [])).toThrow();
    expect(() => commit(tool, source, edges, [model, img("extra")])).toThrow();
    expect(() => commit(tool, source, edges, [{ ...model, metadata: { content: "thumbnail" } }])).toThrow();
    expect(commit().nodes[0].metadata?.batchTable?.studioOptions?.modelId).toBe(model.id);
    expect(edges).toHaveLength(1);
});

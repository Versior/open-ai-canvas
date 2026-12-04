import { expect, test } from "bun:test";
import { getNodeDefinition } from "@/lib/canvas/node-registry";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { prepareCanvasBatchTableGeneration } from "@/lib/canvas/canvas-batch-table-state";
import { studioBindingsCurrent, studioDraft } from "@/lib/canvas/commerce-studio-generation";
import { isStudioModel, needsStudioConsent } from "@/lib/canvas/commerce-studio";
import { modelCapabilityConfigFor } from "@/lib/model-capabilities";
import type { AiConfig } from "@/stores/use-config-store";
import { batchImageTestConfig as config, confirmBatchImage } from "./helpers/confirmed-batch-image";
import { CanvasNodeType } from "@/types/canvas";

const specs = [
    ["studio-cutout", "AI 抠图", 1],
    ["studio-expand", "智能扩图", 1],
    ["studio-detail", "服装工艺细节", 1],
    ["studio-lineart", "AI 线稿", 1],
    ["studio-psd", "PSD 拆分", 1],
    ["studio-flatlay", "服装平铺生成", 1],
    ["studio-try-on", "虚拟试穿", 2],
    ["studio-on-model", "平铺转模特", 3],
    ["studio-outfit", "多单品搭配融合", 6],
    ["studio-scene", "场景替换", 2],
    ["studio-retouch", "商品精修", 1],
    ["studio-hero", "卖点主图", 1],
    ["studio-mesh", "平铺转3D", 1],
    ["studio-angles", "多角度商品摄影", 1],
    ["studio-recast", "模特替换", 2],
] as const;
for (const [type, label, maxInputCount] of specs)
    test(`${label}：独立功能库入口与连线合同`, () => {
        expect(getNodeDefinition(type)).toMatchObject({ label, maxInputCount, acceptsInputKind: "image", showInCreateMenu: true });
        expect(createCanvasNode(type, { x: 0, y: 0 }).title).toBe(label);
    });

const image = (id: string) => ({ ...createCanvasNode(CanvasNodeType.Image, { x: 0, y: 0 }, { storageKey: `resource:${id}` }), id, title: id });
for (const [kind, count, outputs] of [
    ["studio-detail", 1, 1],
    ["studio-lineart", 1, 1],
    ["studio-expand", 1, 1],
    ["studio-scene", 2, 1],
    ["studio-retouch", 1, 1],
    ["studio-hero", 1, 1],
    ["studio-flatlay", 1, 1],
    ["studio-try-on", 2, 1],
    ["studio-on-model", 1, 1],
    ["studio-outfit", 3, 1],
    ["studio-angles", 1, 3],
    ["studio-recast", 2, 1],
] as const)
    test(`${kind}：真实生成编排、模型设置、冻结素材和防重复提交`, () => {
        const inputs = Array.from({ length: count }, (_, i) => image(`image-${i}`));
        const table = studioDraft(kind, inputs, { consent: true, views: ["front", "side", "back"], brief: "自然棚拍" });
        const tool = createCanvasNode(kind, { x: 0, y: 0 }, { batchTable: table });
        const edges = inputs.map((n) => ({ id: n.id, fromNodeId: n.id, toNodeId: tool.id }));
        const nodes = [tool, ...inputs.toReversed()];
        const prepare = (ns = nodes, es = edges) => prepareCanvasBatchTableGeneration({ nodes: ns, connections: es, sourceNodeId: tool.id, rows: table.rows, config, settings: confirmBatchImage(config), assets: [] });
        const result = prepare();
        expect(result.targets.length).toBe(outputs);
        expect(new Set(result.targets.map((t) => t.inputSnapshot!.prompt)).size).toBe(outputs);
        for (const t of result.targets) {
            expect(t.inputSnapshot!.context.referenceImages.map((r) => r.storageKey)).toEqual(inputs.map((n) => n.metadata!.storageKey));
            expect(result.nodes.find((n) => n.id === t.nodeId)?.metadata).toMatchObject({ model: config.imageModel, quality: "high", count: 1 });
        }
        expect(() => prepare(nodes, edges.slice(1))).toThrow();
        expect(() => prepare(nodes.map((n) => (n.id === inputs[0].id ? { ...n, metadata: { storageKey: "resource:changed" } } : n)))).toThrow();
        expect(() => prepare(result.nodes)).toThrow();
        if (needsStudioConsent(kind, count)) expect(() => studioDraft(kind, inputs, { consent: false })).toThrow(/授权|使用权/);
        if (count > 1) expect(() => studioDraft(kind, [inputs[0], inputs[0]], { consent: true })).toThrow();
    });

test("生成式工艺细节和线稿绑定原件、数量及方向；显式本地取样不能提交订单", () => {
    const inputs = [image("garment")];
    for (const kind of ["studio-detail", "studio-lineart"] as const) {
        expect(isStudioModel(kind)).toBe(true);
        const draft = studioDraft(kind, inputs, { count: 2, brief: "突出袖口包边" });
        expect(draft.rows).toHaveLength(2);
        expect(draft.rows[0].prompt).toContain("突出袖口包边");
        expect(draft.rows[0].inputNodeIds).toEqual(["garment"]);
        expect(studioBindingsCurrent(kind, draft, inputs)).toBe(true);
        expect(studioBindingsCurrent(kind, { ...draft, studioOptions: { ...draft.studioOptions, brief: "不同方案" } }, inputs)).toBe(false);
    }
    expect(studioDraft("studio-detail", inputs, { execution: "local" }).studioOptions?.execution).toBe("model");
    const autoHero = studioDraft("studio-hero", inputs, {});
    expect(autoHero.rows[0].prompt).toContain("自主构思");
    expect(autoHero.rows[0].prompt).toContain("简体中文");
    const textlessHero = studioDraft("studio-hero", inputs, { heroLanguage: "none", heroPlatform: "taobao" });
    expect(textlessHero.rows[0].prompt).toContain("淘宝");
    expect(textlessHero.rows[0].prompt).toContain("严禁绘制任何文字");
    expect(studioBindingsCurrent("studio-hero", textlessHero, inputs)).toBe(true);
    expect(studioBindingsCurrent("studio-hero", { ...textlessHero, studioOptions: { ...textlessHero.studioOptions, heroPlatform: "douyin" } }, inputs)).toBe(false);
    expect(isStudioModel("studio-psd")).toBe(false);
});

test("原商品裂变、印花、抠图的旧草稿明确提交时使用图片模型并校验原件", () => {
    const inputs = [image("original")];
    for (const kind of ["product-variation", "print-extraction", "studio-cutout"] as const) {
        expect(isStudioModel(kind)).toBe(true);
        const draft = studioDraft(kind, inputs, { count: 2 });
        expect(draft.rows).toHaveLength(2);
        expect(draft.rows[0].inputNodeIds).toEqual(["original"]);
        expect(studioBindingsCurrent(kind, draft, inputs)).toBe(true);
        expect(studioBindingsCurrent(kind, draft, [{ ...inputs[0], metadata: { storageKey: "resource:replacement" } }])).toBe(false);
        expect(studioDraft(kind, inputs, { execution: "local" }).studioOptions?.execution).toBe("model");
    }
});

test("多单品的 2–6 件边界：6 件只生成一行，拒绝少件、超件或拆成多张", () => {
    const garments = Array.from({ length: 7 }, (_, i) => image(`sku-${i}`));
    for (const n of [2, 6]) {
        const rows = studioDraft("studio-outfit", garments.slice(0, n), {}).rows;
        expect(rows).toHaveLength(1);
        expect(rows[0].inputNodeIds).toEqual(garments.slice(0, n).map((g) => g.id));
    }
    expect(() => studioDraft("studio-outfit", garments.slice(0, 1), {})).toThrow(/原图/);
    expect(() => studioDraft("studio-outfit", garments, {})).toThrow(/原图/);
    expect(() => studioDraft("studio-outfit", garments.slice(0, 3), { count: 2 })).toThrow(/张数/);
});

test("单参考图型号不能静默吞掉搭配里的另外两件单品", () => {
    const inputs = [image("top"), image("pants"), image("bag")];
    const table = studioDraft("studio-outfit", inputs, {});
    const tool = createCanvasNode("studio-outfit", { x: 0, y: 0 }, { batchTable: table });
    const model = config.channels[0].modelCosts![0];
    const cap = modelCapabilityConfigFor(config, config.imageModel);
    const imageCap = cap.image!;
    const single: AiConfig = { ...config, channels: [{ ...config.channels[0], modelCosts: [{ ...model, capabilityConfig: { ...cap, image: { ...imageCap, references: { ...imageCap.references, maxImages: 1 } } } }] }] };
    const nodes = [tool, ...inputs];
    const connections = inputs.map((n) => ({ id: n.id, fromNodeId: n.id, toNodeId: tool.id }));
    expect(() => prepareCanvasBatchTableGeneration({ nodes, connections, sourceNodeId: tool.id, rows: table.rows, config: single, settings: confirmBatchImage(config), assets: [] })).toThrow(/最多支持 1 张参考图/);
    expect(tool.metadata?.batchTable?.rows[0].outputNodeId).toBeUndefined();
});

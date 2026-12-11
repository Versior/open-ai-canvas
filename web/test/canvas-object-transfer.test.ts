import { expect, test } from "bun:test";
import { canvasConnectionError } from "@/lib/canvas/canvas-connection-policy";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { createCanvasNodeGraph } from "@/lib/canvas/canvas-node-graph";
import { isolateCopiedNodeMetadata } from "@/lib/canvas/canvas-node-copy";
import { currentPairedEditInputs, freezePairedEditInputs, pairedEditReferences, pairedReferenceIssue, readPairedEditInputs } from "@/lib/canvas/paired-region-edit";
import { buildRegionEditPrompt, regionEditIssue } from "@/lib/canvas/image-region-edit";
import { getNodeDefinition } from "@/lib/canvas/node-registry";
import { createModelChannel, defaultConfig } from "@/stores/use-config-store";
import { defaultModelCapabilityConfig } from "@/lib/model-capabilities";
import { defaultImageParamsForModel } from "@/lib/model-selection";
import { runBackendCanvasGenerationTask } from "@/lib/canvas/canvas-project-generation";
import type { CreateTaskInput } from "@/services/api/task-center";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import { assertTransparentTransferSource, compositeTransparentTransfer } from "@/lib/canvas/object-transfer";
import { decode, encode } from "fast-png";

const kind = CanvasNodeType.ObjectTransfer;
const image = (id: string) => ({ ...createCanvasNode(CanvasNodeType.Image, { x: 0, y: 0 }, { storageKey: `resource:${id}` }), id });
const target = image("target"),
    source = image("source");
const tool: CanvasNodeData = { ...target, id: "tool", type: "object-transfer", metadata: { transferTargetId: target.id, transferSubject: "红色手提包" } };
const edges = [source, target].map((n) => ({ id: n.id, fromNodeId: n.id, toNodeId: tool.id }));
const size = { width: 640, height: 360 };

test("万物迁移允许第三张原图，不接同一原件或预览；模特换装仍限制两张", () => {
    expect(getNodeDefinition(tool.type)).toMatchObject({ label: "万物迁移", paletteGroup: "电商", showInCreateMenu: true });
    const error = (n: CanvasNodeData, connections = edges.slice(1)) => canvasConnectionError(defaultConfig, [...[tool, target, source].filter((existing) => existing.id !== n.id), n], connections, { fromNodeId: n.id, toNodeId: tool.id });
    expect(error(source)).toBe("");
    expect(error({ ...target, id: "same" })).not.toBe("");
    expect(error({ ...source, metadata: { content: "preview-only" } })).not.toBe("");
    const third = image("third");
    expect(error(third, edges)).toBe("");
    expect(canvasConnectionError(defaultConfig, [{ ...tool, type: CanvasNodeType.ModelTryOn }, target, source, third], edges, { fromNodeId: third.id, toNodeId: tool.id })).toMatch(/最多连接 2/);
});

test("旧双图读取原有物件名称，提交前重验原图、对象、授权和连线", () => {
    expect(() => freezePairedEditInputs(kind, tool, [source, target], false)).toThrow(/使用权/);
    expect(() => freezePairedEditInputs(kind, { ...tool, metadata: { ...tool.metadata, transferSubject: "  " } }, [source, target], true)).toThrow(/要迁移的对象/);
    expect(() => freezePairedEditInputs(kind, tool, [source, { ...target, metadata: source.metadata }], true)).toThrow();
    const session = freezePairedEditInputs(kind, tool, [source, target], true);
    const nodes = [source, tool, target];
    expect(session).toMatchObject({ kind, target: { id: "target" }, sources: [{ id: "source", subject: "红色手提包" }] });
    expect(currentPairedEditInputs(session, nodes, edges)).toEqual({ target });
    expect(pairedEditReferences({ id: target.id, name: "base", type: "image/png", storageKey: target.metadata?.storageKey, dataUrl: "" }, session).map(({ storageKey }) => storageKey)).toEqual(["resource:target", "resource:source"]);
    for (const changed of [source, target])
        expect(() =>
            currentPairedEditInputs(
                session,
                nodes.map((n) => (n.id === changed.id ? { ...n, metadata: { storageKey: "resource:revision" } } : n)),
                edges,
            ),
        ).toThrow();
    for (const change of [{ transferTargetId: source.id }, { transferSubject: "蓝包" }, { locked: true }]) expect(() => currentPairedEditInputs(session, [source, target, { ...tool, metadata: { ...tool.metadata, ...change } }], edges)).toThrow();
    expect(() => currentPairedEditInputs(session, nodes, edges.slice(1))).toThrow();
});

test("多物件在同一个请求中保持图 1 底图和逐图物件顺序", async () => {
    const extra = image("extra");
    const next = { ...tool, metadata: { transferTargetId: target.id, transferSubjects: { [source.id]: "红色手提包（桌面左侧）", [extra.id]: "蓝色台灯（右侧）" } } };
    const nodes = [source, target, extra, next];
    const links = [{ id: extra.id, fromNodeId: extra.id, toNodeId: next.id }, ...edges];
    const inputs = createCanvasNodeGraph(nodes, links).getInputNodes(next.id);
    const session = freezePairedEditInputs(kind, next, inputs, true);
    const refs = pairedEditReferences({ id: target.id, name: "base", type: "image/png", storageKey: target.metadata?.storageKey, dataUrl: "" }, session);
    expect(refs.map((item) => [item.id, item.storageKey])).toEqual([
        ["target", "resource:target"],
        ["source", "resource:source"],
        ["extra", "resource:extra"],
    ]);
    expect(refs.slice(1).every((item) => item.dataUrl === "")).toBe(true);
    expect(currentPairedEditInputs(session, nodes, links).target.id).toBe(target.id);
    expect(() => currentPairedEditInputs(session, nodes, links.slice(1))).toThrow(/已变化/);
    expect(() =>
        currentPairedEditInputs(
            session,
            nodes.map((node) => (node.id === next.id ? { ...next, metadata: { ...next.metadata, transferSubjects: { [source.id]: "白色茶杯", [extra.id]: "蓝色台灯" } } } : node)),
            links,
        ),
    ).toThrow(/已变化/);
    expect(readPairedEditInputs(kind, next, [source, extra]).issue).toMatch(/重新选择目标底图/);
    expect(readPairedEditInputs(kind, tool, inputs).issue).toMatch(/图 3/);
    expect(pairedReferenceIssue(refs.length, 2)).toMatch(/需要 3 张参考图/);
    expect(pairedReferenceIssue(refs.length, 3)).toBe("");
    const capability = { maxImages: 3, maskSupported: true, strictRegionVerified: true };
    const constraints = { pairedKind: kind, pairedReferenceCount: refs.length };
    expect(regionEditIssue("reference", { ...capability, maxImages: 2 }, size, constraints)).toMatch(/需要 3 张参考图/);
    expect(regionEditIssue("reference", capability, size, constraints)).toBe("");
    expect(regionEditIssue("strict", capability, size, constraints)).toMatch(/暂不支持严格蒙版/);
    const prompt = buildRegionEditPrompt({ prompt: "@区域1 放两个物件", size, regions: [{ index: 1, x: 2, y: 2, width: 80, height: 90 }], mask: false, annotatedReference: false, pairedEdit: session });
    expect(prompt).toContain("第一张参考图是唯一目标底图");
    expect(prompt).toContain("图 2：只取「红色手提包（桌面左侧）」；图 3：只取「蓝色台灯（右侧）」");
    expect(prompt).toContain("【区域1】");

    const copied = isolateCopiedNodeMetadata(
        next,
        new Map([
            [source.id, "source-copy"],
            [extra.id, "extra-copy"],
            [target.id, "target-copy"],
        ]),
    );
    expect(copied.transferTargetId).toBe("target-copy");
    expect(copied.transferSubjects).toEqual({ "source-copy": "红色手提包（桌面左侧）", "extra-copy": "蓝色台灯（右侧）" });

    const model = "fixture::editor";
    const capabilityConfig = defaultModelCapabilityConfig("gemini-image");
    capabilityConfig.image!.references.maxImages = 3;
    const channel = createModelChannel({
        id: "fixture",
        models: ["editor"],
        modelCosts: [{ model: "editor", capability: "image", protocol: "gemini-image", capabilityConfig, billingMode: "fixed_request", unitPriceMicrocredits: 0 }],
    });
    const config = { ...defaultConfig, model, imageModel: model, channels: [channel] };
    const sent: CreateTaskInput[] = [];
    await expect(
        runBackendCanvasGenerationTask(
            {
                projectId: "transfer-project",
                nodeId: "output",
                mode: "image",
                prompt,
                referenceImages: refs,
                config: { ...config, ...defaultImageParamsForModel(config, model), count: "1" },
                beforeTaskCreate: () => void currentPairedEditInputs(session, nodes, links),
            },
            {
                createTask: async (order) => {
                    sent.push(order);
                    throw new Error("stop at submission boundary");
                },
            },
        ),
    ).rejects.toThrow("stop at submission boundary");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ model, prompt, input: { config: { count: "1" }, referenceImages: [{ storageKey: "resource:target" }, { storageKey: "resource:source" }, { storageKey: "resource:extra" }] } });
    expect(sent[0].input.referenceImages).toHaveLength(3);
});

test("双参考图型号可按选区迁移，严格模式需要实测蒙版", () => {
    const refs = { strictRegionVerified: true, maskSupported: true, maxImages: 2 };
    for (const bad of [
        { ...refs, maxImages: 1 },
        { ...refs, strictRegionVerified: false },
        { ...refs, maskSupported: false },
    ])
        expect(regionEditIssue("strict", bad, size, { pairedKind: kind })).not.toBe("");
    expect(regionEditIssue("reference", { ...refs, strictRegionVerified: false }, size, { pairedKind: kind })).toBe("");
    expect(regionEditIssue("reference", { ...refs, maxImages: 1 }, size, { pairedKind: kind })).toMatch(/两张参考图/);
    expect(regionEditIssue("reference", refs, size, { pairedKind: kind, hasProtection: true })).toMatch(/保护区/);
    expect(regionEditIssue("strict", refs, size, { pairedKind: kind })).toBe("");
    const prompt = buildRegionEditPrompt({ prompt: "@区域1 放在桌上", size, regions: [{ index: 1, x: 2, y: 2, width: 80, height: 90 }], mask: true, annotatedReference: false, pairedEdit: { kind, sources: [{ subject: "红色手提包" }] } });
    for (const text of ["第一张参考图是目标底图", "第二张参考图是来源图", "红色手提包", "【区域1】"]) expect(prompt).toContain(text);
    expect(prompt).not.toMatch(/试穿|指定服装|编号矩形框/);
});

test("透明素材贴入只合成到目标框，保护区和框外 RGBA 原样保留", () => {
    const target = new Uint8ClampedArray(8 * 8 * 4);
    for (let i = 0; i < target.length; i += 4) {
        target[i] = 11;
        target[i + 1] = 22;
        target[i + 2] = 33;
        target[i + 3] = 255;
    }
    const source = new Uint8ClampedArray(3 * 3 * 4);
    for (let i = 0; i < source.length; i += 4) {
        source[i] = 240;
        source[i + 1] = 80;
        source[i + 2] = 40;
        source[i + 3] = 255;
    }
    for (let i = 0; i < source.length; i += 4) source[i + 3] = 0;
    source[4 * 4 + 3] = 255;
    assertTransparentTransferSource(source, { width: 3, height: 3 });

    const result = compositeTransparentTransfer(target, { width: 8, height: 8 }, source, { width: 3, height: 3 }, [
        { index: 1, x: 2, y: 2, width: 4, height: 4 },
        { index: 2, x: 3, y: 3, width: 1, height: 1, protect: true },
    ]);

    for (let y = 0; y < 8; y++)
        for (let x = 0; x < 8; x++) {
            const offset = (y * 8 + x) * 4;
            const protectedPixel = x === 3 && y === 3;
            const insideDestination = x >= 2 && x < 6 && y >= 2 && y < 6;
            if (protectedPixel || !insideDestination) expect(Array.from(result.slice(offset, offset + 4))).toEqual(Array.from(target.slice(offset, offset + 4)));
        }
    expect(Array.from(result.slice((4 * 8 + 4) * 4, (4 * 8 + 4) * 4 + 4))).toEqual([240, 80, 40, 255]);
});

test("透明素材贴入拒绝无透明外缘、全透明和完全被保护的输入", () => {
    const opaque = new Uint8ClampedArray(4 * 4 * 4).fill(255);
    expect(() => assertTransparentTransferSource(opaque, { width: 4, height: 4 })).toThrow(/图 2 完全不透明/);
    opaque[(4 + 1) * 4 + 3] = 0;
    expect(() => assertTransparentTransferSource(opaque, { width: 4, height: 4 })).toThrow(/图 2 没有透明外缘/);
    const empty = new Uint8ClampedArray(4 * 4 * 4);
    expect(() => assertTransparentTransferSource(empty, { width: 4, height: 4 })).toThrow(/完全透明/);
    const target = new Uint8ClampedArray(4 * 4 * 4).fill(255);
    const source = new Uint8ClampedArray(2 * 2 * 4).fill(255);
    source[3] = source[7] = source[11] = 0;
    expect(() =>
        compositeTransparentTransfer(target, { width: 4, height: 4 }, source, { width: 2, height: 2 }, [
            { index: 1, x: 0, y: 0, width: 2, height: 2 },
            { index: 2, x: 0, y: 0, width: 2, height: 2, protect: true },
        ]),
    ).toThrow(/可贴入的像素/);
});

const pngBlob = (data: Uint8Array, width: number, height: number, channels = 4) => new Blob([Uint8Array.from(encode({ data, width, height, channels }))], { type: "image/png" });

function pngChunk(tag: string, values: number[]) {
    const chunk = new Uint8Array(12 + values.length * 4);
    const view = new DataView(chunk.buffer);
    view.setUint32(0, values.length * 4);
    chunk.set(new TextEncoder().encode(tag), 4);
    values.forEach((value, index) => view.setUint32(8 + index * 4, value));
    view.setUint32(chunk.length - 4, Bun.hash.crc32(chunk.subarray(4, chunk.length - 4)));
    return chunk;
}

test("交付 PNG 解码后，透明底色和低 alpha 不取整，保护优先，半透明材质按 source-over 合成", async () => {
    const { checkTransferSource, renderTransferPNG } = await import("@/lib/canvas/object-transfer-raster");
    const size = { width: 5, height: 3 };
    const base = new Uint8Array(60);
    for (let i = 0; i < base.length; i += 4) base.set([13, 57, 91, i % 8 ? 9 : 0], i);
    const stamp = new Uint8Array(3 * 2 * 4);
    stamp.set([189, 71, 5, 128], 4);
    stamp.set([196, 23, 51, 255], 16);
    const regions = [
        { index: 1, x: 1, y: 0, width: 3, height: 2 },
        { index: 2, x: 2, y: 1, width: 1, height: 1, protect: true },
    ];
    const standardColor = [pngChunk("gAMA", [45455]), pngChunk("cHRM", [31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000])];
    const tagged = (blob: Blob) => new Blob([blob.slice(0, 33), ...standardColor, blob.slice(33)], { type: "image/png" });
    const taggedStamp = tagged(pngBlob(stamp, 3, 2));
    await expect(checkTransferSource(taggedStamp)).resolves.toBeUndefined();
    const blob = await renderTransferPNG(tagged(pngBlob(base, 5, 3)), taggedStamp, size, regions);
    expect(blob.type).toBe("image/png");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(Array.from(bytes.slice(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const decoded = decode(bytes, { checkCrc: true });
    expect([decoded.width, decoded.height, decoded.depth, decoded.channels]).toEqual([5, 3, 8, 4]);
    const expected = base.slice();
    expected.set([189, 71, 5, 128], 8);
    expect([...decoded.data]).toEqual([...expected]);
});

test("只处理实际 PNG 素材及选区对应的原图尺寸，拒绝截断字节、不受支持的精度和不透明照片", async () => {
    const { checkTransferSource, renderTransferPNG } = await import("@/lib/canvas/object-transfer-raster");
    const base = pngBlob(new Uint8Array(12), 2, 2, 3),
        stamp = new Uint8Array(16);
    stamp.set([250, 128, 67, 255], 4);
    const valid = pngBlob(stamp, 2, 2);
    const size = { width: 2, height: 2 },
        regions = [{ index: 1, x: 0, y: 0, ...size }];
    const sixteen = new Blob([Uint8Array.from(encode({ data: new Uint16Array(16), depth: 16, width: 2, height: 2, channels: 4 }))]);
    await expect(renderTransferPNG(base, valid, { ...size, height: 3 }, regions)).rejects.toThrow(/尺寸/);
    await expect(renderTransferPNG(base, new Blob(["not PNG"], { type: "image/png" }), size, regions)).rejects.toThrow(/PNG/);
    await expect(renderTransferPNG(base, valid.slice(0, valid.size - 5), size, regions)).rejects.toThrow();
    await expect(renderTransferPNG(sixteen, valid, size, regions)).rejects.toThrow(/8 位/);
    await expect(checkTransferSource(base)).rejects.toThrow(/图 2 完全不透明/);
    await expect(renderTransferPNG(base, base, size, regions)).rejects.toThrow(/图 2 完全不透明/);
    const animated = new Blob([valid.slice(0, 33), pngChunk("acTL", [1, 0]), valid.slice(33)], { type: "image/png" });
    await expect(renderTransferPNG(base, animated, size, regions)).rejects.toThrow(/透明来源图.*动画/);
    await expect(renderTransferPNG(animated, valid, size, regions)).rejects.toThrow(/目标底图.*动画/);
});

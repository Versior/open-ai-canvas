import { expect, test } from "bun:test";
import { canvasConnectionError } from "@/lib/canvas/canvas-connection-policy";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { buildRegionEditPrompt, regionEditIssue } from "@/lib/canvas/image-region-edit";
import { getNodeDefinition } from "@/lib/canvas/node-registry";
import { defaultConfig } from "@/stores/use-config-store";
import { CanvasNodeType } from "@/types/canvas";

const person = { ...createCanvasNode(CanvasNodeType.Image, { x: 0, y: 0 }, { storageKey: "resource:portrait" }), id: "person" };
const garment = { ...person, id: "garment", metadata: { storageKey: "resource:sku", content: "preview-only" } };
const tool = { ...person, id: "tool", type: "model-try-on", metadata: { tryOnPersonId: person.id } };
const edges = [person, garment].map((n) => ({ id: n.id, fromNodeId: n.id, toNodeId: tool.id }));
const size = { width: 640, height: 360 };

test("模特换装只收两张不同的已保存图片，不把角色卡或预览当作服装", () => {
    expect(getNodeDefinition(tool.type)).toMatchObject({ label: "模特换装", acceptsInputKind: "image", maxInputCount: 2, showInCreateMenu: true });
    const error = (n: typeof person, connections = edges.slice(0, 1)) => canvasConnectionError(defaultConfig, [tool, person, garment, n], connections, { fromNodeId: n.id, toNodeId: tool.id });
    expect(error(garment)).toBe("");
    expect(error({ ...person, id: "duplicate" })).not.toBe("");
    expect(error({ ...person, id: "preview", metadata: { content: "thumbnail" } })).not.toBe("");
    expect(error({ ...person, id: "character", metadata: { storageKey: "resource:other", workflowKind: "character" } })).not.toBe("");
    expect(error({ ...person, id: "extra", metadata: { storageKey: "resource:extra" } }, edges)).not.toBe("");
});

test("本次授权冻结两张原件和图序；编辑期间换版、断线、换角色或锁定工具均阻断", async () => {
    const { freezePairedEditInputs, currentPairedEditInputs, pairedEditReferences } = await import("@/lib/canvas/paired-region-edit");
    expect(() => freezePairedEditInputs(CanvasNodeType.ModelTryOn, tool, [garment, person], false)).toThrow(/使用权/);
    const session = freezePairedEditInputs(CanvasNodeType.ModelTryOn, tool, [garment, person], true);
    const nodes = [tool, garment, person];
    expect(currentPairedEditInputs(session, nodes, edges)).toEqual({ target: person });
    const targetRef = { id: person.id, name: "person", type: "image/png", storageKey: "resource:portrait", dataUrl: "" };
    expect(pairedEditReferences(targetRef, session)).toEqual([targetRef, { id: garment.id, name: "garment", type: "image/png", storageKey: "resource:sku", dataUrl: "" }]);
    for (const original of [person, garment])
        expect(() =>
            currentPairedEditInputs(
                session,
                nodes.map((n) => (n.id === original.id ? { ...original, metadata: { storageKey: "resource:revision" } } : n)),
                edges,
            ),
        ).toThrow();
    expect(() => currentPairedEditInputs(session, nodes, edges.slice(1))).toThrow();
    expect(() => currentPairedEditInputs(session, [{ ...tool, metadata: { tryOnPersonId: garment.id } }, garment, person], edges)).toThrow();
    expect(() => currentPairedEditInputs(session, [{ ...tool, metadata: { ...tool.metadata, locked: true } }, garment, person], edges)).toThrow();
    expect(() => freezePairedEditInputs(CanvasNodeType.ModelTryOn, tool, [person, { ...garment, metadata: person.metadata }], true)).toThrow();
});

test("参考换装需要两张参考图，严格换装还需要实测蒙版；图二不是编号图", () => {
    const refs = { strictRegionVerified: true, maxImages: 2, maskSupported: true };
    const options = { pairedKind: CanvasNodeType.ModelTryOn } as const;
    expect(regionEditIssue("reference", { ...refs, strictRegionVerified: false, maskSupported: false }, size, options)).toBe("");
    expect(regionEditIssue("reference", { ...refs, maxImages: 1 }, size, options)).toContain("两张");
    expect(regionEditIssue("reference", refs, size, { ...options, hasProtection: true })).toContain("保护区");
    expect(regionEditIssue("strict", refs, size, options)).toBe("");
    expect(regionEditIssue("strict", { ...refs, maxImages: 1 }, size, options)).toContain("两张");
    expect(regionEditIssue("strict", { ...refs, strictRegionVerified: false }, size, options)).toContain("实测");
    expect(regionEditIssue("strict", { ...refs, maskSupported: false }, size, options)).toContain("蒙版");
    const prompt = buildRegionEditPrompt({ prompt: "@区域1 换裤子", size, regions: [{ index: 1, x: 0, y: 50, width: 80, height: 85 }], mask: true, annotatedReference: false, pairedEdit: { kind: CanvasNodeType.ModelTryOn, subject: "" } });
    expect(prompt).toContain("第二张参考图是指定服装");
    expect(prompt).not.toContain("编号矩形框");
    expect(prompt).toContain("【区域1】");
});

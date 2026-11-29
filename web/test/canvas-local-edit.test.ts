import { expect, test } from "bun:test";
import { canvasConnectionError } from "@/lib/canvas/canvas-connection-policy";
import { regionEditIssue } from "@/lib/canvas/image-region-edit";
import { getNodeDefinition } from "@/lib/canvas/node-registry";
import { defaultConfig } from "@/stores/use-config-store";
import type { CanvasNodeData } from "@/types/canvas";

const tool: CanvasNodeData = { id: "local", type: "local-edit", title: "局部修改", position: { x: 0, y: 0 }, width: 350, height: 300 };
const image: CanvasNodeData = { ...tool, id: "pants", type: "image", metadata: { storageKey: "resource:original" } };
const edges = [{ id: "link", fromNodeId: image.id, toNodeId: tool.id }];
const binding = { toolId: tool.id, sourceId: image.id, storageKey: "resource:original" };
const regions = [
    { index: 1, x: 1, y: 2, width: 20, height: 19 },
    { index: 2, x: 7, y: 8, width: 6, height: 3, protect: true },
];
const size = { width: 32, height: 32 };

test("裁片重绘不借用严格验收，保护框可用且只有独立单图局改能选；草稿记住主动选择", async () => {
    const { createLocalEditDraft, canRestoreLocalEditDraft } = await import("@/lib/canvas/local-edit");
    const refs = { maxImages: 1, maskSupported: false },
        crop = { x: 0, y: 0, width: 16, height: 20 };
    expect(regionEditIssue("crop", refs, size, { localEdit: true, hasProtection: true, crop })).toBe("");
    for (const opts of [{ crop }, { localEdit: true }, { localEdit: true, crop: { x: 0, y: 0, ...size } }, { localEdit: true, crop, pairedKind: "object-transfer" as const }]) expect(regionEditIssue("crop", refs, size, opts)).not.toBe("");
    expect(regionEditIssue("crop", { ...refs, maxImages: 0 }, size, { localEdit: true, crop })).not.toBe("");
    expect(regionEditIssue("strict", refs, size, { localEdit: true, crop })).not.toBe("");
    const draft = createLocalEditDraft(binding, size, regions, "换蓝色", {}, undefined, "crop");
    expect(JSON.parse(JSON.stringify(draft)).editMode).toBe("crop");
    expect(canRestoreLocalEditDraft(draft, binding, size)).toBe(true);
    expect(canRestoreLocalEditDraft({ ...draft, editMode: "reference" as never }, binding, size)).toBe(false);
});

test("1200 万像素原件：未验型号也能往返草稿，不放宽编号、数量或边界", async () => {
    const { createLocalEditDraft, canRestoreLocalEditDraft } = await import("@/lib/canvas/local-edit");
    const large = { width: 4000, height: 3000 };
    const boxes = [{ index: 1, x: 1300, y: 1100, width: 1608, height: 1673 }, regions[1]];
    const draft = createLocalEditDraft(binding, large, boxes, "裤子换深蓝色", { model: "untested" });
    expect(canRestoreLocalEditDraft(JSON.parse(JSON.stringify(draft)), binding, large)).toBe(true);
    expect(draft.regions).toEqual(boxes);
    for (const invalid of [[...boxes, boxes[0]], [{ ...boxes[0], y: 2800 }], [{ ...boxes[0], x: 0.2 }], Array.from({ length: 129 }, (_, i) => ({ ...boxes[0], index: i + 1 }))]) {
        expect(() => createLocalEditDraft(binding, large, invalid, "", {})).toThrow();
    }
});

test("独立局改只连接一张原件，不接受角色、即时预览或参考重绘", () => {
    expect(getNodeDefinition(tool.type)).toMatchObject({ label: "局部修改", maxInputCount: 1, showInCreateMenu: true });
    const issue = (source: CanvasNodeData) => canvasConnectionError(defaultConfig, [tool, source], [], { fromNodeId: source.id, toNodeId: tool.id });
    expect(issue(image)).toBe("");
    expect(issue({ ...image, metadata: { content: "preview" } })).not.toBe("");
    expect(issue({ ...image, metadata: { ...image.metadata, workflowKind: "character" } })).not.toBe("");
    const refs = { maxImages: 1, maskSupported: true, strictRegionVerified: true };
    expect(regionEditIssue("reference", refs, size, { localEdit: true })).toMatch(/严格/);
    expect(regionEditIssue("strict", { ...refs, strictRegionVerified: false }, size, { localEdit: true })).not.toMatch(/切换/);
    expect(regionEditIssue("strict", refs, size, { localEdit: true })).toMatch(/框选/);
    expect(regionEditIssue("strict", refs, size, { localEdit: true, crop: { x: 0, y: 0, width: 12, height: 16 } })).toBe("");
});

test("保存与发单前重新校验同一工具、原件、版本、连线和锁", async () => {
    const { currentLocalEditInput } = await import("@/lib/canvas/local-edit");
    const current = (nodes = [tool, image], links = edges) => currentLocalEditInput(binding, nodes, links);
    expect(current()).toEqual(image);
    expect(() => current([tool, { ...image, metadata: { storageKey: "resource:replaced" } }])).toThrow();
    expect(() => current([{ ...tool, metadata: { locked: true } }, image])).toThrow();
    expect(() => current([{ ...tool, type: "image" }, image])).toThrow();
    expect(() => current([tool])).toThrow();
    expect(() => current(undefined, [])).toThrow();
    expect(() => current(undefined, [...edges, { id: "other", fromNodeId: "x", toNodeId: tool.id }])).toThrow();
});

test("草稿只持久化坐标、要求和图像规格；原件换版、尺寸变化或坏保护框时不套用", async () => {
    const { createLocalEditDraft, canRestoreLocalEditDraft } = await import("@/lib/canvas/local-edit");
    const options = { ...defaultConfig, apiKey: "test-only-not-a-key", quality: "high", count: "2" };
    const draft = createLocalEditDraft(binding, size, regions, "@区域1 裤子换深蓝色", options);
    expect(draft.settings).toMatchObject({ count: "2", quality: "high" });
    expect(draft.regions[1]).toEqual(regions[1]);
    expect(JSON.stringify(draft)).not.toMatch(/apiKey|test-only-not-a-key|channels|baseUrl|data:image/);
    const ok = (d = draft, b = binding, s = size) => canRestoreLocalEditDraft(d, b, s);
    expect(ok()).toBe(true);
    expect(ok(undefined, { ...binding, storageKey: "resource:new" })).toBe(false);
    expect(ok(undefined, { ...binding, sourceId: "another" })).toBe(false);
    expect(ok(undefined, undefined, { width: 30, height: 32 })).toBe(false);
    for (const bad of [{ x: -1 }, { y: NaN }, { index: 1 }, { protect: "yes" }, { height: 28 }]) expect(ok({ ...draft, regions: [regions[0], { ...regions[1], ...bad }] } as typeof draft)).toBe(false);
    expect(ok({ ...draft, regions: null } as unknown as typeof draft)).toBe(false);
});

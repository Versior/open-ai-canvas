import { describe, expect, test } from "bun:test";

import { canvasNodeMaterialSummary, canvasNodeSearchContext, canvasNodeSearchTimes, canvasNodeSearchType, searchCanvasNodes } from "@/lib/canvas/canvas-node-search";
import { normalizeCanvasNodeTimestamps, stampCanvasNodeChanges, updateCanvasNodes } from "@/lib/canvas/canvas-node-timestamps";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

function node(id: string, patch: Partial<CanvasNodeData> = {}): CanvasNodeData {
    return {
        id,
        type: CanvasNodeType.Image,
        title: id,
        position: { x: 0, y: 0 },
        width: 320,
        height: 180,
        metadata: {},
        ...patch,
    };
}

describe("canvas node timestamps", () => {
    test("legacy nodes receive the project timestamp baseline", () => {
        const normalized = normalizeCanvasNodeTimestamps([node("legacy")], {
            createdAt: "2026-08-01T01:00:00.000Z",
            updatedAt: "2026-08-20T02:00:00.000Z",
        });
        expect(normalized[0]?.createdAt).toBe("2026-08-01T01:00:00.000Z");
        expect(normalized[0]?.updatedAt).toBe("2026-08-20T02:00:00.000Z");
    });

    test("new nodes and meaningful edits receive timestamps without touching unchanged nodes", () => {
        const created = stampCanvasNodeChanges([], [node("new")], "2026-08-28T01:00:00.000Z");
        expect(created[0]).toMatchObject({ createdAt: "2026-08-28T01:00:00.000Z", updatedAt: "2026-08-28T01:00:00.000Z" });

        const unchanged = created[0]!;
        const edited = { ...unchanged, title: "新标题" };
        const updated = stampCanvasNodeChanges(created, [edited], "2026-08-28T02:00:00.000Z");
        expect(updated[0]?.createdAt).toBe("2026-08-28T01:00:00.000Z");
        expect(updated[0]?.updatedAt).toBe("2026-08-28T02:00:00.000Z");
    });

    test("media hydration does not pretend to be a user edit", () => {
        const previous = node("image", {
            createdAt: "2026-08-28T01:00:00.000Z",
            updatedAt: "2026-08-28T01:00:00.000Z",
            metadata: { storageKey: "resource:1", content: "resource:1" },
        });
        const hydrated = { ...previous, metadata: { ...previous.metadata, content: "blob:preview", naturalWidth: 1920, naturalHeight: 1080 } };
        const updated = stampCanvasNodeChanges([previous], [hydrated], "2026-08-28T02:00:00.000Z");
        expect(updated[0]?.updatedAt).toBe("2026-08-28T01:00:00.000Z");
    });

    test("batches media metadata updates while preserving untouched node references", () => {
        const first = node("first");
        const second = node("second");
        const nodes = [first, second];
        const next = updateCanvasNodes(
            nodes,
            new Map([
                ["first", (current) => ({ ...current, metadata: { ...current.metadata, naturalWidth: 1920 } })],
                ["second", (current) => ({ ...current, metadata: { ...current.metadata, naturalHeight: 1080 } })],
            ]),
            "2026-08-28T03:00:00.000Z",
        );
        expect(next).not.toBe(nodes);
        expect(next[0]).not.toBe(first);
        expect(next[1]).not.toBe(second);
        expect(next[0].metadata?.naturalWidth).toBe(1920);
        expect(next[1].metadata?.naturalHeight).toBe(1080);
    });
});

describe("canvas node search", () => {
    test("defaults to recently edited order and searches model or tags", () => {
        const older = node("older", { updatedAt: "2026-08-20T01:00:00.000Z", metadata: { model: "wan-video", assetTags: ["夜景"] } });
        const newer = node("newer", { updatedAt: "2026-08-28T01:00:00.000Z", metadata: { model: "seedance" } });
        expect(searchCanvasNodes([older, newer], "").map((item) => item.id)).toEqual(["newer", "older"]);
        expect(searchCanvasNodes([older, newer], "夜景").map((item) => item.id)).toEqual(["older"]);
        expect(searchCanvasNodes([older, newer], "seedance").map((item) => item.id)).toEqual(["newer"]);
    });

    test("summaries expose useful media metadata without leaking data URLs into context", () => {
        const image = node("image", {
            createdAt: "2026-08-28T01:00:00.000Z",
            updatedAt: "2026-08-28T02:00:00.000Z",
            metadata: { content: "data:image/png;base64,AAAA", naturalWidth: 1920, naturalHeight: 1080, bytes: 2 * 1024 * 1024, model: "image-model" },
        });
        expect(canvasNodeMaterialSummary(image)).toContain("1920×1080");
        expect(canvasNodeSearchContext(image)).toBe("图片节点");
        expect(canvasNodeSearchTimes(image)).toMatchObject({ createdAt: image.createdAt, updatedAt: image.updatedAt });
    });

    test("hides function image prompts while keeping titles, models, tags and ordinary prompts searchable", () => {
        const internal = "共用提示词";
        const marked = node("hero", { title: "卖点主图成品", metadata: { functionResultKind: CanvasNodeType.StudioHero, prompt: internal, model: "hero-model", assetTags: ["服装成品"] } });
        const root = node("batch-root", { metadata: { batchSourceNodeId: "table", batchRowId: "row", batchChildIds: ["batch-child"] } });
        const child = node("batch-child", { metadata: { batchRootId: root.id, composerContent: internal } });
        const printTool = node("print-tool", { type: CanvasNodeType.PrintExtraction });
        const print = node("print-result", { metadata: { copiedFromNodeId: printTool.id, mimeType: "image/png", prompt: internal } });
        const ordinary = node("image", { metadata: { prompt: internal } });
        const nodes = [marked, root, child, printTool, print, ordinary];

        expect(searchCanvasNodes(nodes, internal).map((item) => item.id)).toEqual([ordinary.id]);
        for (const result of [marked, child, print]) expect(canvasNodeSearchContext(result, nodes)).toBe("图片节点");
        expect(canvasNodeSearchContext(ordinary, nodes)).toBe(internal);
        for (const keyword of ["卖点主图成品", "hero-model", "服装成品"]) expect(searchCanvasNodes(nodes, keyword).map((item) => item.id)).toEqual([marked.id]);
    });

    test("recognizes saved copies and archived versions only when they retain the source original", () => {
        const prompt = "可能来自旧副本的提示词";
        const original = node("hero", {
            metadata: {
                functionResultKind: CanvasNodeType.StudioHero,
                storageKey: "resource:hero",
                mediaVersions: [{ id: "v1", number: 1, createdAt: "", source: "generate", media: { storageKey: "resource:older-hero" } }],
            },
        });
        const copy = (id: string, copiedFromNodeId: string, storageKey: string) => node(id, { metadata: { copiedFromNodeId, storageKey, prompt } });
        const saved = copy("saved", original.id, "resource:hero");
        const nested = copy("nested", saved.id, "resource:hero");
        const version = copy("archived", original.id, "resource:older-hero");
        const regenerated = copy("regenerated", original.id, "resource:new-picture");
        const missing = copy("missing", "missing-source", "resource:hero");
        const cycle = [copy("loop-1", "loop-2", "resource:hero"), copy("loop-2", "loop-1", "resource:hero")];
        const nodes = [original, saved, nested, version, regenerated, missing, ...cycle];

        expect(searchCanvasNodes(nodes, prompt).map((item) => item.id)).toEqual([regenerated.id, missing.id, ...cycle.map((item) => item.id)]);
        for (const result of [saved, nested, version]) expect(canvasNodeSearchContext(result, nodes)).toBe("图片节点");
        expect(canvasNodeSearchContext(regenerated, nodes)).toBe(prompt);
    });

    test("search results expose distinct media types", () => {
        expect(canvasNodeSearchType(node("image", { type: CanvasNodeType.Image }))).toEqual({ kind: "image", label: "图片" });
        expect(canvasNodeSearchType(node("video", { type: CanvasNodeType.Video }))).toEqual({ kind: "video", label: "视频" });
        expect(canvasNodeSearchType(node("audio", { type: CanvasNodeType.Audio }))).toEqual({ kind: "audio", label: "音频" });
        expect(canvasNodeSearchType(node("text", { type: CanvasNodeType.Text }))).toEqual({ kind: "text", label: "文本" });
    });
});

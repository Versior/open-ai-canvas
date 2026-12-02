import { expect, test } from "bun:test";
import { batchImageDefaults, nodeBatchImageSelection, reviewBatchImageSettings, confirmedBatchImageConfig } from "@/lib/canvas/canvas-batch-image-model";
import { defaultModelCapabilityConfig } from "@/lib/model-capabilities";
import { modelRequestOptions } from "@/lib/model-selection";
import { createModelChannel, defaultConfig } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasBatchInputSnapshot, type CanvasNodeData } from "@/types/canvas";

function fixture() {
    const channel = (id: string, ratio: string, resolutions: string[]) => {
        const capabilityConfig = defaultModelCapabilityConfig();
        const image = capabilityConfig.image!;
        image.size = { parameter: "aspect_ratio", values: [ratio], default: ratio, allowCustom: false };
        image.quality = { supported: true, values: ["high"], default: "high" };
        image.resolution = { supported: true, values: resolutions, default: "2K" };
        return createModelChannel({ id, name: id, baseUrl: "https://example.invalid", apiKey: "test-only", interfaceType: "gemini-image", models: ["detail"], modelCosts: [{ model: "detail", capability: "image", capabilityConfig }] });
    };
    const a = channel("a", "1:1", ["2K"]);
    const b = channel("b", "3:4", ["1K", "2K", "4K"]);
    return { ...defaultConfig, channels: [a, b], model: "a::detail", imageModel: "a::detail" };
}

test("new studio settings prefer 1K only when the exact selected channel supports it", () => {
    const config = fixture();
    expect(batchImageDefaults(config, "a::detail", false)).toMatchObject({ model: "a::detail", size: "1:1", imageResolution: "2K" });
    expect(batchImageDefaults(config, "b::detail", false)).toMatchObject({ model: "b::detail", size: "3:4", imageResolution: "1K", count: "1" });
});

test("empty saved fields preserve a usable default and saved values keep the exact channel", () => {
    const config = fixture();
    const defaults = nodeBatchImageSelection(config, { model: undefined, count: undefined, imageParameters: undefined });
    expect(defaults).toMatchObject({ model: "a::detail", imageModel: "a::detail", count: "1", imageParameters: "{}" });
    const selected = nodeBatchImageSelection(config, { model: "b::detail", imageResolution: "2K", size: "3:4", quality: "high", count: "3" });
    expect(selected).toMatchObject({ model: "b::detail", imageModel: "b::detail", imageResolution: "2K", quality: "high", count: "3" });
    expect(reviewBatchImageSettings({ ...config, ...selected }, [1]).issue).toBe("");
});

test("bound batch rows use the confirmed channel and reject changed enum values before fallback", () => {
    const config = fixture();
    const selected = { ...batchImageDefaults(config, "b::detail", false), size: "3:4", imageResolution: "2K", quality: "high" };
    const source = { type: "studio-detail" } as CanvasNodeData;
    const output = { type: CanvasNodeType.Image, metadata: { batchRowId: "studio-detail:1" } } as CanvasNodeData;
    const review = reviewBatchImageSettings({ ...config, ...selected }, [1]);
    const snapshot = { studioSettings: selected, studioSpec: review.spec, context: { referenceImages: [{ id: "shirt" }], referenceAudios: [], referenceVideos: [], characterReferences: [] } } as CanvasBatchInputSnapshot;
    expect(review.issue).toBe("");
    expect(modelRequestOptions(confirmedBatchImageConfig(config, output, source, snapshot)!, "image")).toMatchObject({ size: "3:4", imageResolution: "2K", quality: "high", count: 1 });
    for (const invalid of [{ imageResolution: "8K" }, { quality: "low" }, { size: "16:9" }]) {
        expect(reviewBatchImageSettings({ ...config, ...selected, ...invalid }, [1]).issue).toBeTruthy();
        expect(() => confirmedBatchImageConfig(config, output, source, { ...snapshot, studioSettings: { ...selected, ...invalid } })).toThrow();
    }
});

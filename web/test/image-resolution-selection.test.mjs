import assert from "node:assert/strict";
import test from "node:test";
import * as resolution from "../src/lib/image-resolution-selection.mjs";

const { imageResolutionValue, selectableImageResolutions } = resolution;
const profile = (presets, initial = "1K", parameter = "aspect_ratio") => ({
    resolution: { supported: true, values: ["1K", "2K", "4K"], default: initial },
    size: { parameter, presets, values: presets?.map((p) => (parameter === "size" ? p.size : p.ratio)) ?? [] },
});
const mapped = [
    { tier: "2k", ratio: "3:4", size: "1728x2304" },
    { tier: "4K", ratio: "3:4", size: "2448x3264" },
];

test("比较时忽略大小写，选择、报价与发单使用型号声明原值", () => {
    assert.equal(imageResolutionValue(["2K", "4K"], "2k"), "2K");
    assert.equal(imageResolutionValue(["2K", "4K"], "1k"), undefined);
    assert.equal(imageResolutionValue(["2K"], undefined), undefined);
});

test("已有像素映射只开放非空档，但不丢自动；只有比例声明时不凭空添加 1K", () => {
    const limited = profile(mapped);
    limited.resolution.values.unshift("auto");
    assert.deepEqual(selectableImageResolutions(limited), ["auto", "2K", "4K"]);
    const ratiosOnly = profile(undefined);
    ratiosOnly.resolution.values = ["2K", "4K"];
    assert.deepEqual(selectableImageResolutions(ratiosOnly), ["2K", "4K"]);
});

test("独立默认像素可从面板选回，新单和确认使用它的原档；不能给其他像素或比例借档", () => {
    const p = profile([{ tier: "1k", ratio: "1:1", size: "1024x1024" }], "2k", "size");
    Object.assign(p.size, { default: "1920x1080", values: ["1024x1024", "1920x1080", "1280x720"], allowCustom: false });
    assert.deepEqual(selectableImageResolutions(p), ["1K", "2K"]);
    assert.deepEqual(selectableImageResolutions(p, "1920x1080"), ["2K"]);
    assert.deepEqual(resolution.initialBatchImageSize(p, "1920x1080"), { imageResolution: "2K" });
    assert.deepEqual(selectableImageResolutions(p, "1024x1024"), ["1K"]);
    assert.deepEqual(selectableImageResolutions(p, "1280x720"), []);
    assert.deepEqual(selectableImageResolutions(p, "16:9"), []);
    p.size.default = "1024x1024";
    assert.deepEqual(selectableImageResolutions(p), ["1K"]);
});

test("新单只从面板实际开放的档位取值，保留大小写、比例及型号有效默认值", () => {
    assert.deepEqual(resolution.initialBatchImageSize(profile(mapped), "3:4"), { imageResolution: "2K" });
    assert.deepEqual(resolution.initialBatchImageSize(profile(mapped, "4K"), "3:4"), { imageResolution: "4K" });
    assert.deepEqual(resolution.initialBatchImageSize(profile(undefined, "4K"), "3:4"), { imageResolution: "1K" });
    assert.deepEqual(resolution.initialBatchImageSize(profile(mapped, "4K", "none"), "auto"), { imageResolution: "1K" });
});

test("像素协议同档位切换像素、跨档优先保留比例；不能把另一个比例的 1K 与原尺寸拼成一单", () => {
    const square = { tier: "1k", ratio: "1:1", size: "1024x1024" };
    const limited = profile([square, ...mapped], "4K", "size");
    assert.deepEqual(resolution.initialBatchImageSize(limited, "2448x3264"), { imageResolution: "4K", size: "2448x3264" });
    assert.deepEqual(selectableImageResolutions(limited, "1728x2304"), ["2K"]);
    limited.size.presets.push({ tier: "1k", ratio: "3:4", size: "1024x1360" });
    limited.size.values.push("1024x1360");
    assert.deepEqual(resolution.initialBatchImageSize(limited, "2448x3264"), { imageResolution: "1K", size: "1024x1360" });
    assert.deepEqual(resolution.initialBatchImageSize(profile([square, ...mapped], "2K"), "3:4"), { imageResolution: "2K" });
    assert.deepEqual(selectableImageResolutions(profile([square, ...mapped]), "3:4"), ["2K", "4K"]);
});

import assert from "node:assert/strict";
import test from "node:test";
import * as imageSize from "../src/lib/image-request-size.mjs";
import { imagePresetValue, initialBatchImageSize } from "../src/lib/image-resolution-selection.mjs";
const { resolveImageRequestSize } = imageSize;

const profile = (parameter = "aspect_ratio") => ({
    resolution: { supported: true, values: ["2K", "4K"], default: "2K" },
    quality: { supported: true, values: ["low", "high"], default: "high" },
    size: {
        parameter,
        values: ["1:1", "3:4", "auto"],
        default: "auto",
        allowCustom: false,
        presets: [
            { tier: "2k", ratio: "1:1", size: "2048x2048" },
            { tier: "4K", ratio: "3:4", size: "2448x3264" },
        ],
    },
});

test("2K 方图保留渠道的尺寸枚举用于档位报价和订单；只有出网才取 2048x2048", () => {
    const p = profile("size");
    const preset = p.size.presets[0];
    const size = imagePresetValue(p, preset);
    assert.equal(size, "1:1");
    const settings = { size, imageResolution: "2K", quality: "high" };
    assert.equal(imageSize.resolveImageTaskSize(p, settings), "1:1");
    assert.deepEqual(resolveImageRequestSize(p, settings, "openai-image"), { parameter: "size", value: "2048x2048" });
    p.size.values = ["2048x2048", "3:4"];
    p.size.parameter = "aspect_ratio";
    assert.equal(imagePresetValue(p, preset), "2048x2048");
    p.size.parameter = "size";
    p.size.allowCustom = true;
    p.size.values = ["1:1"];
    assert.equal(imagePresetValue(p, preset), "2048x2048");
});

test("新单从已声明的精确像素首选 1K 时，不能写入该档未声明的像素枚举", () => {
    const p = profile("size");
    p.size.values = ["2048x2048", "1:1"];
    p.resolution.values.push("1K");
    p.size.presets.push({ tier: "1k", ratio: "1:1", size: "1024x1024" });
    assert.deepEqual(initialBatchImageSize(p, "2048x2048"), { size: "1:1", imageResolution: "1K" });
});

test("同时声明比例和精确像素的像素协议：编辑新单从 2K 原件选回同画幅 1K", () => {
    // projectImageParameters 对含比例的枚举投影为 aspect_ratio，实际协议仍发送像素。
    const p = profile("aspect_ratio");
    p.parameters = [{ name: "size", encoding: "pixels" }];
    p.size.values = ["1:1", "2048x2048"];
    p.resolution.values = ["1K", "2K"];
    p.size.presets.push({ tier: "1k", ratio: "1:1", size: "1024x1024" });
    const initial = initialBatchImageSize(p, "2048x2048");
    assert.deepEqual(initial, { size: "1:1", imageResolution: "1K" });
    assert.deepEqual(resolveImageRequestSize(p, initial, "openai-image"), { parameter: "size", value: "1024x1024" });
});

test("独立分辨率按型号原档位校验；高画质不冒充 4K，缺省只取分辨率默认值", () => {
    const p = profile();
    assert.deepEqual(resolveImageRequestSize(p, { size: "3:4", imageResolution: "4k", quality: "low" }), { parameter: "aspect_ratio", value: "3:4" });
    assert.deepEqual(resolveImageRequestSize(p, { size: "1:1", quality: "high" }), { parameter: "aspect_ratio", value: "1:1" });
    assert.throws(() => resolveImageRequestSize(p, { size: "1:1", imageResolution: "4K", quality: "low" }), /分辨率/);
});

test("像素型协议优先发送对应档的精确映射；无映射时 2K 不会换算成 1K", () => {
    const p = profile("size");
    assert.equal(resolveImageRequestSize(p, { size: "3:4", quality: "low", imageResolution: "4K" }).value, "2448x3264");
    p.size = { ...p.size, allowCustom: true, presets: undefined };
    p.resolution.values.push("1.5K", "panorama");
    assert.equal(resolveImageRequestSize(p, { size: "1:1", imageResolution: "2K", quality: "low" }).value, "2048x2048");
    assert.equal(resolveImageRequestSize(p, { size: "1:1", imageResolution: "1.5K" }).value, "1536x1536");
    assert.throws(() => resolveImageRequestSize(p, { size: "1:1", imageResolution: "panorama" }), /像素/);
    assert.equal(resolveImageRequestSize(p, { size: "auto", imageResolution: "4K" }), undefined);
});

test("没有精确映射的超宽自定义尺寸与面板一致；未声明档位不冒充有效档位", () => {
    const p = profile("size");
    p.size = { ...p.size, allowCustom: true, presets: undefined };
    p.resolution.values.push("1K");
    assert.equal(resolveImageRequestSize(p, { size: "21:9", imageResolution: "1K" }).value, "2048x880");
    assert.throws(() => resolveImageRequestSize(p, { size: "1:1", imageResolution: "1.5K" }), /分辨率/);
});

test("拆层/去背景按原图画幅取所选型号的档位，不选列表里的第一个像素或沿用其他型号的档位", () => {
    const p = profile("size");
    p.size.values = ["1024x1360", "2448x3264"];
    p.size.presets = [
        { tier: "1K", size: "1024x1360", ratio: "3:4" },
        { tier: "4K", size: "2448x3264", ratio: "3:4" },
    ];
    p.resolution.values = ["1K", "4K"];
    p.resolution.default = "4K";
    const src = { width: 1024, height: 1360 };
    assert.equal(imageSize.imageSizeForSource(p, { imageResolution: "4k", quality: "low" }, src), "2448x3264");
    assert.equal(imageSize.imageSizeForSource(p, {}, src), "2448x3264");
    assert.equal(imageSize.imageSizeForSource(p, { imageResolution: "1k" }, src), "1024x1360");
    assert.equal(imageSize.imageSizeForSource(p, { imageResolution: "4k" }, { width: 800, height: 800 }), "");
});

test("同一比例有多个档时拒绝借用他档精确像素，但保留型号在默认档单独声明的精确像素", () => {
    const p = profile("size");
    p.size.values = ["2048x2048", "2448x3264", "1920x1080"];
    p.size.default = "1920x1080";
    assert.throws(() => resolveImageRequestSize(p, { size: "2448x3264", imageResolution: "2K" }), /分辨率/);
    assert.equal(resolveImageRequestSize(p, { size: "1920x1080", imageResolution: "2K" }).value, "1920x1080");
    assert.throws(() => resolveImageRequestSize(p, { size: "1920x1080", imageResolution: "4K" }), /分辨率/);
    p.size.allowCustom = true;
    assert.throws(() => resolveImageRequestSize(p, { size: "1920x1080", imageResolution: "4K" }), /分辨率/);
});

test("拆层和去背景可为同画幅的原图选择本档独立默认像素，不把它当成跨档比例映射", () => {
    const p = profile();
    p.parameters = [{ name: "size", encoding: "pixels" }];
    p.resolution = { supported: true, values: ["1K", "2K"], default: "2K" };
    p.size = { parameter: "aspect_ratio", values: ["16:9", "1920x1080"], default: "1920x1080", allowCustom: false, presets: [{ tier: "1k", ratio: "16:9", size: "1824x1024" }] };
    const source = { width: 1600, height: 900 };
    assert.equal(imageSize.imageSizeForSource(p, { imageResolution: "2K" }, source), "1920x1080");
    assert.equal(imageSize.imageSizeForSource(p, { imageResolution: "1K" }, source), "16:9");
    assert.equal(imageSize.imageSizeForSource(p, { imageResolution: "2K" }, { width: 900, height: 1600 }), "");
    assert.throws(() => resolveImageRequestSize(p, { size: "16:9", imageResolution: "2K" }), /分辨率/);
    assert.deepEqual(resolveImageRequestSize(p, { size: "1920x1080", imageResolution: "2K" }), { parameter: "size", value: "1920x1080" });
});

test("拆层预览和提交来自同一规格：1K 使用比例枚举下单但发送像素，2K 使用独立默认像素", () => {
    const p = profile();
    p.parameters = [{ name: "size", encoding: "pixels" }];
    p.resolution = { supported: true, values: ["1K", "2K", "4K"], default: "2K" };
    p.size = { parameter: "aspect_ratio", values: ["16:9", "1920x1080"], default: "1920x1080", allowCustom: false, presets: [{ tier: "1k", ratio: "16:9", size: "1824x1024" }] };
    const src = { width: 1600, height: 900 };
    const output = (tier, protocol = "openai-image") => imageSize.resolveSourceImageOutput(p, { imageResolution: tier, quality: "high" }, src, protocol);
    assert.deepEqual(output("1K"), { size: "16:9", wire: { parameter: "size", value: "1824x1024" } });
    assert.deepEqual(output("2K"), { size: "1920x1080", wire: { parameter: "size", value: "1920x1080" } });
    assert.equal(output("4K"), undefined);
    assert.throws(() => output("8K"), /分辨率/);
    assert.deepEqual(output("1K", "gemini-image"), { size: "16:9", wire: { parameter: "aspect_ratio", value: "16:9" } });
    assert.equal(imageSize.resolveSourceImageOutput(p, {}, undefined), undefined);
});

test("拆层不能用自动尺寸掩盖当前画幅缺少的分辨率映射", () => {
    const p = profile(); // 2K 只有方图，4K 只有竖图；型号也声明了 auto 尺寸。
    const square = { width: 900, height: 900 };
    assert.equal(imageSize.resolveSourceImageOutput(p, { imageResolution: "4K" }, square, "gemini-image"), undefined);
    assert.deepEqual(imageSize.resolveSourceImageOutput(p, { imageResolution: "2K" }, square, "gemini-image"), { size: "1:1", wire: { parameter: "aspect_ratio", value: "1:1" } });
    p.size.presets = undefined;
    assert.deepEqual(imageSize.resolveSourceImageOutput(p, { imageResolution: "4K" }, { width: 900, height: 400 }), { size: "auto", wire: undefined });
});

test("拆层不承诺比例协议或自动模式的像素，不因缺失映射静默改档", () => {
    const p = profile("size"),
        src = { width: 2048, height: 256 };
    p.size = { parameter: "size", default: "8:1", values: ["8:1"], allowCustom: false };
    assert.deepEqual(imageSize.resolveSourceImageOutput(p, {}, src, "gemini-image"), { size: "8:1", wire: { parameter: "aspect_ratio", value: "8:1" } });
    p.parameters = [{ name: "size", encoding: "pixels" }];
    assert.throws(() => imageSize.resolveSourceImageOutput(p, {}, src, "openai-image"), /映射/);
    p.size.parameter = "none";
    assert.deepEqual(imageSize.resolveSourceImageOutput(p, {}, src), { size: "auto", wire: undefined });
});

test("旧型号也以声明枚举下单；只有出网时换算像素，自动尺寸不能绕过失效档位", () => {
    const p = profile("size"),
        src = { width: 900, height: 1200 };
    assert.deepEqual(imageSize.resolveSourceImageOutput(p, { imageResolution: "4K" }, src, "openai-image"), { size: "3:4", wire: { parameter: "size", value: "2448x3264" } });
    p.size.parameter = "none";
    assert.throws(() => imageSize.resolveSourceImageOutput(p, { imageResolution: "8K" }, src), /分辨率/);
});

test("分辨率映射识别自定义档；只拒绝未映射组合，不改变比例协议的输出值", () => {
    const p = profile();
    p.resolution.values.push("Wide");
    p.size.presets.push({ tier: "WIDE", ratio: "3:4", size: "1200x1600" });
    assert.equal(resolveImageRequestSize(p, { size: "3:4", imageResolution: "Wide" }).value, "3:4");
    assert.throws(() => resolveImageRequestSize(p, { size: "1:1", imageResolution: "Wide" }), /分辨率/);
    p.size.allowCustom = true;
    assert.equal(resolveImageRequestSize(p, { size: "1:1", imageResolution: "Wide" }).value, "1:1");
});

test("旧协议只在画质确实承载档位时限制比例；普通画质与尺寸预设独立", () => {
    const p = profile();
    p.resolution.supported = false;
    const settings = { size: "1:1", quality: "high", imageResolution: "2K" };
    assert.equal(resolveImageRequestSize(p, settings).value, "1:1");
    p.resolutionUsesQuality = true;
    assert.throws(() => resolveImageRequestSize(p, settings), /分辨率/);
    assert.equal(resolveImageRequestSize(p, { ...settings, quality: "medium" }).value, "1:1");
    p.resolutionUsesQuality = false;
    assert.throws(() => resolveImageRequestSize(p, { ...settings, quality: "4K" }), /分辨率/);
});

test("像素协议的比例枚举是订单值，不是发给模型的字段；不把声明的大尺寸套入旧 OpenAI 上限", () => {
    const p = profile();
    p.parameters = [{ name: "size", encoding: "pixels" }, { name: "imageResolution" }];
    p.resolution.values.push("Wide");
    p.size.values.push("2:1");
    p.size.presets.push({ tier: "wide", ratio: "2:1", size: "8192x4096" });
    const settings = { size: "2:1", imageResolution: "Wide", quality: "low" };
    assert.deepEqual(resolveImageRequestSize(p, settings), { parameter: "size", value: "8192x4096" });
    assert.equal(imageSize.resolveImageTaskSize(p, settings), "2:1");
    p.size.presets = [];
    assert.throws(() => resolveImageRequestSize(p, settings), /映射/);
});

test("混合枚举的独立默认像素必须原样下单、原样出网，不能被还原成通用比例", () => {
    const p = profile();
    p.parameters = [{ name: "size", encoding: "pixels" }, { name: "imageResolution" }];
    p.size.default = "1920x1080";
    p.size.values.push(p.size.default);
    const settings = { size: p.size.default, imageResolution: "2k" };
    assert.equal(resolveImageRequestSize(p, settings).value, p.size.default);
    assert.equal(imageSize.resolveImageTaskSize(p, settings), p.size.default);
    assert.throws(() => imageSize.resolveImageTaskSize(p, { ...settings, imageResolution: "4K" }), /分辨率/);
});

test("真正的比例协议不受像素上限影响；Grok 生图/编辑的尺寸只有 aspect_ratio，自动不发", () => {
    const p = profile("size");
    p.size = { ...p.size, values: ["8192x4096", "8:1", "9:19.5", "auto"], presets: [] };
    p.parameters = [{ name: "size", encoding: "ratio" }];
    assert.deepEqual(resolveImageRequestSize(p, { size: "8:1" }), { parameter: "aspect_ratio", value: "8:1" });
    delete p.parameters;
    assert.deepEqual(resolveImageRequestSize(p, { size: "8192x4096" }, "grok-image"), { parameter: "aspect_ratio", value: "2:1" });
    assert.deepEqual(resolveImageRequestSize(p, { size: "9:19.5" }, "grok-image"), { parameter: "aspect_ratio", value: "9:19.5" });
    assert.equal(resolveImageRequestSize(p, { size: "auto" }, "grok-image"), undefined);
    assert.deepEqual(resolveImageRequestSize(profile(), { size: "3:4", imageResolution: "4K" }, "openai-image"), { parameter: "size", value: "2448x3264" });
});
import * as confirmedSize from "../src/lib/image-request-size.mjs";

test("确认后只能使用当时展示的协议与请求尺寸；不拿今天的映射补写旧订单", () => {
    const selected = { size: "1:1", quality: "high", imageResolution: "2k" };
    const review = (pixels) => ({
        protocol: "openai-image",
        wire: confirmedSize.resolveImageRequestSize(
            {
                size: { parameter: "size", values: ["1:1"], default: "1:1", presets: [{ tier: "2k", ratio: "1:1", size: `${pixels}x${pixels}`, width: pixels, height: pixels }] },
                resolution: { supported: true, values: ["1k", "2k"], default: "1k" },
                quality: { supported: true, values: ["high"], default: "high" },
            },
            selected,
            "openai-image",
        ),
    });
    const confirmed = review(2048);
    assert.deepEqual(confirmed.wire, { parameter: "size", value: "2048x2048" });
    const check = confirmedSize.assertConfirmedImageRequestSpec;
    check(structuredClone(confirmed), review(2048));
    for (const changed of [review(1920), { ...confirmed, protocol: "other" }, { ...confirmed, wire: { parameter: "aspect_ratio", value: "1:1" } }, { ...confirmed, wire: undefined }]) {
        assert.throws(() => check(confirmed, changed), /重新确认/);
    }
    check({ protocol: "auto" }, { protocol: "auto", wire: undefined });
    assert.throws(() => check(undefined, confirmed), /重新确认/);
});

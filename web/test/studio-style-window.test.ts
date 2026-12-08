import { expect, test } from "bun:test";
import { studioImageInput, studioImageInputCount, studioImageReferenceSummary } from "@/lib/ecommerce-studio/generation-input";
import { studioRunRatio } from "@/lib/ecommerce-studio/brief";
import { createStudioProduct, normalizeStudioProduct } from "@/lib/ecommerce-studio/product";
import { studioDetailPlanRoles } from "@/lib/ecommerce-studio/detail-plan";
import { parseDetailPlan } from "@/lib/ecommerce-studio/detail-plan-tasks";
import { createStudioRun, appendStudioRun, studioActivePlan } from "@/lib/ecommerce-studio/runs";
import { studioLocateRunShot } from "@/lib/ecommerce-studio/generation-input";
import { createModelChannel, defaultConfig, encodeChannelModel } from "@/stores/use-config-store";
import { defaultImageCapabilityConfig } from "@/lib/model-capabilities";

function sample(maxImages: number, sameLayout = false, sourceHeight = 9000) {
    const product = createStudioProduct("style-window");
    product.name = "毛巾";
    product.photos = [{ id: "photo", resourceId: "towel", view: "front", truth: true, url: "", addedAt: "" }];
    product.references = [{ id: "style", resourceId: "seller-long-photo", view: "other", truth: false, url: "", addedAt: "", width: 750, height: sourceHeight }];
    product.brief = { ...product.brief, outputType: "detail-set", detailScreens: 3, sameLayout, seamlessDetail: true };
    product.brief.detailPlan = parseDetailPlan(
        JSON.stringify({ screens: ["外形", "织纹", "收边"].map((value, index) => ({ role: index === 0 ? "detail-hero" : "detail-closeup", purchaseQuestion: `${value}什么样？`, displayContent: `可见的${value}` })) }),
        product,
        studioDetailPlanRoles(product),
        { id: "plan", model: "planner", createdAt: "" },
        { scope: "detail" },
    ).plan;
    let serial = 0;
    const run = createStudioRun(product, () => `window-${++serial}`);
    const image = defaultImageCapabilityConfig("openai-image", "gpt-image-2");
    image.references.maxImages = maxImages;
    const channel = createModelChannel({
        id: "window",
        interfaceType: "openai-image",
        models: ["gpt-image-2"],
        modelCosts: [{ model: "gpt-image-2", capability: "image", protocol: "openai-image", capabilityConfig: { version: 1, image }, billingMode: "fixed_request", unitPriceMicrocredits: 1 }],
    });
    const model = encodeChannelModel(channel.id, "gpt-image-2");
    const config = { ...defaultConfig, channels: [channel], model, imageModel: model };
    const inputs = run.shots.map((_, index) => studioImageInput(product, studioLocateRunShot(run, index), model, config));
    return { model, product, run, inputs };
}

test("生成保留商品、原长图与衔接，另取各屏阅读位置；局部不是商品图", () => {
    const { inputs } = sample(4);
    expect(inputs).toHaveLength(3);
    expect(inputs.map((input) => input.styleWindow?.sourceResourceId)).toEqual(Array(3).fill("seller-long-photo"));
    expect(inputs[0].styleWindow?.top).toBe(0);
    expect(inputs[2].styleWindow?.bottom).toBe(1);
    expect(inputs[1].styleWindow!.top).toBeGreaterThan(inputs[0].styleWindow!.bottom);
    for (const [index, input] of inputs.entries()) {
        expect(input.compiled.references.map((photo) => photo.resourceId)).toEqual(["towel"]);
        expect(input.compiled.styleReferences.map((photo) => photo.resourceId)).toEqual(["seller-long-photo"]);
        expect(input.compiled.prompt).toContain(`图${index ? 4 : 3}是图2的设计局部`);
        expect(input.compiled.prompt).toMatch(/不复制[^。]*(?:商品|品牌)[^。]*(?:文字|文案)/);
        expect(studioImageReferenceSummary(input).style).toBe(2);
        expect(studioImageInputCount(input)).toBe(index ? 4 : 3);
    }
});

test("不挤掉原参考或接续，同款长图也会切出对应局部，不改短图；刷新只恢复已经记录的局部", () => {
    expect(sample(3).inputs.map((input) => Boolean(input.styleWindow))).toEqual([true, false, false]);
    expect(sample(2).inputs.every((input) => !input.styleWindow)).toBe(true);
    expect(sample(6, true).inputs.every((input) => Boolean(input.styleWindow))).toBe(true);
    expect(sample(6, true).inputs[0].compiled.prompt).toContain("严格复刻");
    expect(sample(6, false, 1200).inputs.every((input) => !input.styleWindow)).toBe(true);
    const { product, run, inputs, model } = sample(4);
    const input = inputs[1];
    input.styleWindow!.resourceId = "uploaded-window";
    run.shots[1].attempts = [{ id: "attempt", status: "submitting", model, tweaks: [], createdAt: "", outputs: [], input }];
    const persisted = JSON.parse(JSON.stringify(appendStudioRun(product, run)));
    expect(normalizeStudioProduct(persisted)?.runs[0].shots[1].attempts[0].input?.styleWindow).toEqual(input.styleWindow);
    delete persisted.runs[0].shots[1].attempts[0].input.styleWindow;
    expect(normalizeStudioProduct(persisted)?.runs[0].shots[1].attempts[0].input?.styleWindow).toBeUndefined();
});

test("按参考图屏数模式下接受参考图实际识别出的屏数，且本屏专属版式不被首屏氛围词污染", () => {
    const product = createStudioProduct("follow-ref-screens");
    product.name = "金色心形手链";
    product.photos = [{ id: "photo", resourceId: "bracelet", view: "front", truth: true, url: "", addedAt: "" }];
    product.references = [{ id: "style", resourceId: "seller-long-photo", view: "other", truth: false, url: "", addedAt: "", width: 790, height: 11190 }];
    product.brief = { ...product.brief, outputType: "detail-set", detailScreens: 10, detailScreensFollowReference: true, sameLayout: false };
    const parsed = parseDetailPlan(
        JSON.stringify({
            artDirection: { visualWorld: "首屏雾蓝渐变配细金砂台面" },
            screens: [
                { role: "detail-hero", purchaseQuestion: "整品外观？", displayContent: "完整手链", styleRegion: [0, 15], visualDirection: "首屏雾蓝渐变与大留白" },
                { role: "detail-closeup", purchaseQuestion: "工艺细节？", displayContent: "心形密排细节", styleRegion: [15, 45], visualDirection: "浅灰白洁净底与圆角双框对比" },
                { role: "detail-model", purchaseQuestion: "佩戴比例？", displayContent: "腕间实戴", styleRegion: [45, 75], visualDirection: "高级灰调棚拍人像" },
                { role: "detail-closing", purchaseQuestion: "规格尺寸？", displayContent: "延长链可调", styleRegion: [75, 100], visualDirection: "纯白清爽参数卡片" },
            ],
        }),
        product,
        studioDetailPlanRoles(product),
        { id: "plan-ref", model: "planner", createdAt: "" },
        { scope: "detail" },
    );
    expect(parsed.plan.screens).toHaveLength(4);
    product.brief.detailPlan = parsed.plan;
    expect(studioActivePlan(product)?.screens).toHaveLength(4);
    let serial = 0;
    const run = createStudioRun(product, () => `ref-${++serial}`);
    expect(run.shots).toHaveLength(4);
    const image = defaultImageCapabilityConfig("openai-image", "gpt-image-2");
    image.references.maxImages = 4;
    const channel = createModelChannel({
        id: "window",
        interfaceType: "openai-image",
        models: ["gpt-image-2"],
        modelCosts: [{ model: "gpt-image-2", capability: "image", protocol: "openai-image", capabilityConfig: { version: 1, image }, billingMode: "fixed_request", unitPriceMicrocredits: 1 }],
    });
    const model = encodeChannelModel(channel.id, "gpt-image-2");
    const config = { ...defaultConfig, channels: [channel], model, imageModel: model };
    const secondInput = studioImageInput(product, studioLocateRunShot(run, 1), model, config);
    expect(secondInput.styleWindow).toEqual({ sourceResourceId: "seller-long-photo", top: 0.15, bottom: 0.45 });
    expect(secondInput.compiled.prompt).toContain("浅灰白洁净底");
    expect(secondInput.compiled.prompt).not.toContain("首屏雾蓝渐变配细金砂台面");
    expect(secondInput.compiled.prompt).not.toContain("圆角双框对比");
    // 同款版式遇到 790x11190 连续长详情参考图时，单屏画幅必须保持标准 3:4，不能被压成 9:16。
    const sameLayoutLong = { ...product, brief: { ...product.brief, sameLayout: true, ratio: "auto" } };
    expect(studioRunRatio("detail-hero", sameLayoutLong)).toBe("3:4");
});

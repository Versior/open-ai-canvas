import { expect, test } from "bun:test";
import { STUDIO_COMPOSITION_IDS, STUDIO_COMPOSITIONS, STUDIO_IMAGE_ZONES, STUDIO_CHANNEL_DESIGN } from "@/lib/ecommerce-studio/art-direction";
import { createStudioProduct, normalizeStudioProduct } from "@/lib/ecommerce-studio/product";
import { studioProductStyle } from "@/lib/ecommerce-studio/shot-specs";
import { isStudioMedicalProduct, studioAutoColorIssue, studioDesignProfile } from "@/lib/ecommerce-studio/design-knowledge";
import { STUDIO_DESIGN_TONES, studioDetailLayoutIds, studioDetailPlanCapacity, studioDetailPlanRoles } from "@/lib/ecommerce-studio/detail-plan";
import { studioScreenArtCue } from "@/lib/ecommerce-studio/detail-art-director";
import { buildDetailPlanPrompt, parseDetailPlan } from "@/lib/ecommerce-studio/detail-plan-tasks";
import { buildDirectionsPrompt, parseDirections } from "@/lib/ecommerce-studio/plan-prep-tasks";
import { createStudioRun } from "@/lib/ecommerce-studio/runs";
import { compileStudioPrompt } from "@/lib/ecommerce-studio/prompt-compiler";
import { ECOMMERCE_PLATFORMS } from "@/lib/ecommerce/ecommerce-platform-specs";
import { checkEcommerceText } from "@/lib/ecommerce/ecommerce-compliance";
import { reviewStudioDelivery } from "@/lib/ecommerce-studio/delivery-review";
import { studioEffectiveFamily } from "@/lib/ecommerce-studio/shot-specs";

function kids() {
    const product = createStudioProduct("kids-glasses");
    product.name = "儿童眼镜";
    product.brief = { ...product.brief, outputType: "detail-set", detailScreens: 2 };
    product.dossier = { name: "儿童眼镜", category: "眼镜", family: "generic", summary: "透明前框", facts: [], invariants: [], questions: [] };
    return product;
}

test("儿童眼镜即使识别为通用品类，也不能自动落到灰白质感", () => {
    const product = createStudioProduct("kids-glasses");
    product.name = "儿童眼镜";
    product.style = "auto";
    product.dossier = { name: "儿童眼镜", category: "眼镜", family: "generic", summary: "透明前框", facts: [], invariants: [], questions: [] };
    expect(["candy", "fresh", "cream", "vivid"]).toContain(studioProductStyle(product).id);
    product.style = "mist";
    expect(studioProductStyle(product).id).toBe("mist");
});

test("图文构图提供实际不同的设计骨架", () => {
    expect(STUDIO_COMPOSITION_IDS.length).toBeGreaterThanOrEqual(16);
    expect(new Set(STUDIO_COMPOSITION_IDS.map((id) => JSON.stringify(STUDIO_IMAGE_ZONES[id]))).size).toBe(STUDIO_COMPOSITION_IDS.length);
    for (const id of STUDIO_COMPOSITION_IDS) {
        const zone = STUDIO_COMPOSITIONS[id].zone;
        for (const [x, y, width, height] of STUDIO_IMAGE_ZONES[id]) {
            expect(x + width).toBeLessThanOrEqual(1);
            expect(y + height).toBeLessThanOrEqual(1);
            const overlap = Math.min(x + width, zone.x + zone.width) > Math.max(x, zone.x) && Math.min(y + height, zone.y + zone.height) > Math.max(y, zone.y);
            expect(overlap).toBe(false);
        }
    }
});

test("品类候选不同，但商品策划不锁定图文模板", () => {
    const product = kids();
    const tech = { ...product, name: "机械键盘", dossier: { ...product.dossier!, name: "机械键盘", category: "键盘", family: "electronics" as const } };
    expect(studioDesignProfile(product).key).toBe("kids");
    expect(studioDesignProfile(tech).key).toBe("electronics");
    expect(studioDesignProfile(product).compositions).not.toEqual(studioDesignProfile(tech).compositions);
    const prompt = buildDetailPlanPrompt(product, studioDetailPlanRoles(product));
    expect(prompt).toContain("图片模型直接看商品原图");
    expect(prompt).toMatch(/图片模型[^。\n]*一次完成成品文案、摄影、排版、艺术字和特效/);
    expect(prompt).not.toContain("- candy（");
    expect(prompt).not.toContain("- mist（");
    expect(prompt).not.toContain("优先信息版式：");
    expect(buildDirectionsPrompt(product, "detail")).toContain("商品设计匹配");
    for (const composition of STUDIO_COMPOSITION_IDS) {
        const parsed = parseDetailPlan(
            JSON.stringify({
                styleId: "candy",
                style: "天空蓝 #BFE3FF 与暖黄 #FFE27A",
                designAnalysis: "透明前框以暖黄背景和清楚边缘展示，儿童场景明亮。",
                screens: [
                    { role: "detail-hero", layout: "color-block", composition, visual: "明亮场景", headline: "清透前框" },
                    { role: "detail-closing", layout: "macro", composition: "macro", visual: "真实局部", headline: "清透前框" },
                ],
            }),
            product,
            studioDetailPlanRoles(product),
            { id: "plan", model: "text", createdAt: "" },
        );
        const restored = normalizeStudioProduct(JSON.parse(JSON.stringify({ ...product, brief: { ...product.brief, detailPlan: parsed.plan } })))!;
        let index = 0;
        const run = createStudioRun(restored, () => `shot-${index++}`);
        const compiled = compileStudioPrompt({ product: restored, shot: run.shots[0], suite: run.suite, brief: restored.brief, model: "gpt-image-2" });
        expect(run.shots[0].composition).toBeUndefined();
        expect(compiled.prompt).not.toContain(STUDIO_COMPOSITIONS[composition].render);
        expect(compiled.prompt).not.toContain("#FFE27A");
        expect(compiled.layoutGuide).toBeUndefined();
        expect(compiled.layers.find((layer) => layer.id === "copy")?.text).toMatch(/必须[^。\n]*可读[^。\n]*简体中文/);
        expect(compiled.layers.find((layer) => layer.id === "visual")?.text).toContain("明亮场景");
    }
});

test("儿童的显式设计方向仍校验灰板，普通详情不采用策划给的色板", () => {
    const product = kids();
    expect(studioAutoColorIssue(product, { styleId: "pure", style: "灰白 #EEEEEE 与冷灰 #AAAAAA" })).toBeDefined();
    expect(studioAutoColorIssue(product, { styleId: "pure", style: "天空蓝 #BFE3FF 与暖黄 #FFE27A" })).toBeUndefined();
    expect(studioAutoColorIssue({ ...product, style: "mist" }, { style: "灰白" })).toBeUndefined();
    expect(studioAutoColorIssue({ ...product, brief: { ...product.brief, extra: "使用灰白极简" } }, { style: "灰白" })).toBeUndefined();
    expect(studioAutoColorIssue({ ...product, brief: { ...product.brief, extra: "不要灰白" } }, { style: "灰白" })).toBeDefined();
    expect(studioAutoColorIssue({ ...product, brief: { ...product.brief, outputType: "white" } }, { style: "灰白" })).toBeUndefined();
    const planned = parseDetailPlan('{"styleId":"pure","style":"灰白","screens":[]}', product, [], { id: "p", model: "m", createdAt: "" });
    expect(planned.plan.style).toBe("");
    expect(planned.plan.styleId).toBeUndefined();
    expect(planned.warnings.some((issue) => issue.field === "style")).toBe(false);
    const directions = ["家长视角", "孩子视角"].map((angle) => ({
        angle,
        positioning: "选购眼镜",
        concept: "阅读",
        palette: [
            { name: "灰白", hex: "#EEEEEE" },
            { name: "灰", hex: "#BBBBBB" },
        ],
    }));
    expect(() => parseDirections(JSON.stringify({ directions }), () => "d", product)).toThrow("儿童商品");
});

test("无材质、操作、参数依据时不开放对应设计，全部平台有自己的方法", () => {
    const product = kids();
    const available = studioDetailLayoutIds(product);
    for (const blocked of ["mechanism", "ingredients", "material-board", "data", "timeline", "proof"]) expect(available).not.toContain(blocked);
    expect(available).toContain("color-block");
    product.dossier!.facts = [
        { id: "material", group: "material", label: "材质", value: "已确认材料", evidence: "confirmed" },
        { id: "usage", group: "usage", label: "操作", value: "已确认步骤", evidence: "confirmed" },
    ];
    expect(studioDetailLayoutIds(product)).toContain("material-board");
    expect(studioDetailLayoutIds(product)).toContain("timeline");
    for (const platform of ECOMMERCE_PLATFORMS) expect(STUDIO_CHANNEL_DESIGN[platform.id]).toBeDefined();
    expect(new Set(Object.values(STUDIO_CHANNEL_DESIGN)).size).toBe(ECOMMERCE_PLATFORMS.length);
});

test("医用敷料优先归入医用临床画像，拒绝暗场发光、水波特效与症状焦虑套路", () => {
    const product = createStudioProduct("medical-dressing");
    product.name = "医用湿性修复贴";
    product.style = "auto";
    product.photos = [{ id: "box", resourceId: "box-front", url: "", truth: true, view: "front", addedAt: "" }];
    product.brief = { ...product.brief, outputType: "detail-set", detailScreens: 6 };
    product.dossier = { name: "医用湿性修复贴", category: "医用敷料", family: "beauty", summary: "二类医疗器械", facts: [], invariants: [], questions: [] };

    expect(isStudioMedicalProduct(product)).toBe(true);
    expect(studioDesignProfile(product).key).toBe("medical");
    expect(studioProductStyle(product).id).toBe("pure");
    expect(STUDIO_DESIGN_TONES.care.render).not.toContain("午夜蓝");
    expect(STUDIO_DESIGN_TONES.care.render).not.toContain("半透明 3D 示意图");
    expect(studioDetailPlanCapacity(product, 6).missingEvidence.some((item) => item.includes("内物/贴片实拍"))).toBe(true);

    expect(studioAutoColorIssue(product, { styleId: "noir", style: "午夜蓝 #0B1A33 与深蓝发光" })).toBeDefined();
    expect(studioAutoColorIssue(product, { style: "临床浅蓝 #F4F9FD 与冷白 #FFFFFF" })).toBeUndefined();
    expect(studioAutoColorIssue({ ...product, brief: { ...product.brief, extra: "使用深蓝暗场" } }, { style: "午夜蓝 #0B1A33" })).toBeUndefined();
    expect(studioAutoColorIssue({ ...product, brief: { ...product.brief, extra: "不要深蓝暗场" } }, { style: "午夜蓝 #0B1A33" })).toBeDefined();

    const planPrompt = buildDetailPlanPrompt(product, studioDetailPlanRoles(product));
    expect(planPrompt).toContain("医用护理与医疗器械专项约束");
    expect(planPrompt).toContain("严禁任意一屏切深蓝暗场");
    expect(planPrompt).toContain("不策划痘痘、红肿、皮炎");
    expect(planPrompt).toContain("最多占一屏");

    const parsed = parseDetailPlan(
        JSON.stringify({
            screens: [
                { role: "detail-hero", visual: "洁净台面包装主体", purchaseQuestion: "识别医用湿性修复贴" },
                { role: "detail-compare", visual: "浅色两栏说明定位差异", purchaseQuestion: "与普通护肤贴有何区别" },
            ],
        }),
        product,
        studioDetailPlanRoles(product),
        { id: "medical-plan", model: "planner", createdAt: "" },
    );
    const restored = normalizeStudioProduct(JSON.parse(JSON.stringify({ ...product, brief: { ...product.brief, detailPlan: parsed.plan } })))!;
    let index = 0;
    const run = createStudioRun(restored, () => `med-shot-${index++}`);
    const firstCue = studioScreenArtCue(restored, run.shots[0]);
    const secondCue = studioScreenArtCue(restored, run.shots[1]);
    expect(firstCue.palette).toBe(secondCue.palette);
    expect(firstCue.palette).toContain("临床极净冷白");
    expect(firstCue.mood).not.toContain("Caustics");
    expect(firstCue.mood).not.toContain("轻奢镜面悬浮");

    const compiled = compileStudioPrompt({ product: restored, shot: run.shots[0], pageKind: "detail", suite: run.suite, brief: restored.brief, model: "gpt-image-2.5" });
    expect(compiled.prompt).toContain("临床冷白");
    expect(compiled.prompt).toContain("严禁切深蓝暗场");
    expect(compiled.prompt).not.toContain("水波光斑");
});

test("全品类与全部4种出图模式：消除错配特效、暗棚误伤、方向冲突与合规盲区", () => {
    const make = (name: string, category: string, family: NonNullable<ReturnType<typeof createStudioProduct>["dossier"]>["family"], color = "") => {
        const p = createStudioProduct(name);
        p.name = name;
        p.style = "auto";
        p.photos = [{ id: "f", resourceId: "res-f", url: "", truth: true, view: "front", addedAt: "" }];
        p.brief = { ...p.brief, outputType: "detail-set", detailScreens: 6, productType: category };
        p.dossier = { name, category, family, summary: "", facts: color ? [{ id: "c", group: "appearance", label: "主色", value: color, evidence: "visible" }] : [], invariants: [], questions: [] };
        return p;
    };

    const calcium = make("氨糖软骨素钙片", "保健食品", "food", "白色瓶身");
    expect(studioDesignProfile(calcium).key).toBe("supplement");
    expect(studioEffectiveFamily(calcium)).toBe("supplement");
    expect(studioScreenArtCue(calcium, { role: "detail-hero", screenIndex: 1, screenCount: 6 }).mood).not.toContain("食欲高光");
    expect(studioAutoColorIssue(calcium, { styleId: "noir", style: "深黑暗场 #101010" })).toBeDefined();

    const kidsMedical = make("儿童医用退热贴", "退热贴", "baby-toys", "浅蓝包装");
    expect(studioDesignProfile(kidsMedical).key).toBe("medical");
    expect(studioProductStyle(kidsMedical).id).toBe("pure");

    const bracelet = make("18K金心形珍珠手链", "手链", "jewelry", "金色珍珠");
    expect(studioDesignProfile(bracelet).key).toBe("jewelry");

    const petDrops = make("猫咪体外驱虫滴剂", "宠物驱虫药", "home", "白蓝包装");
    expect(studioDesignProfile(petDrops).key).toBe("pet");
    expect(studioEffectiveFamily(petDrops)).toBe("pet");

    const baijiu = make("53度酱香型白酒礼盒", "白酒", "food", "赤红瓷瓶");
    expect(studioDesignProfile(baijiu).key).toBe("beverage-gift");
    expect(studioScreenArtCue(baijiu, { role: "detail-hero", screenIndex: 1, screenCount: 6 }).mood).not.toContain("食欲高光");

    const tea = make("明前特级西湖龙井茶叶", "绿茶", "food", "墨绿铁罐");
    const lipstick = make("丝绒哑光雾面口红", "口红", "beauty", "正红金管");
    expect(studioScreenArtCue(tea, { role: "detail-hero", screenIndex: 1, screenCount: 6 }).mood).not.toContain("水波光斑");
    expect(studioScreenArtCue(lipstick, { role: "detail-hero", screenIndex: 1, screenCount: 6 }).mood).not.toContain("水波光斑");

    const lamp = make("国AA级全光谱儿童护眼台灯", "护眼台灯", "home", "纯白金属机身");
    const blackShoe = make("复古黑色网面跑鞋", "运动鞋", "bags-shoes", "曜石黑");
    expect(studioScreenArtCue(lamp, { role: "detail-hero", screenIndex: 1, screenCount: 6 }).mood).not.toContain("深曜石炭灰");
    expect(studioScreenArtCue(blackShoe, { role: "detail-hero", screenIndex: 1, screenCount: 6 }).mood).not.toContain("深曜石炭灰");

    const med = make("医用湿性修复贴", "医用敷料", "beauty", "蓝白包装");
    expect(buildDirectionsPrompt(med, "detail")).not.toContain("三个方案不能都是浅色极简");
    for (const [scope, targets] of [
        ["main", undefined],
        ["single", ["selling", "compare"]],
        ["template", undefined],
    ] as const) {
        const prompt = buildDetailPlanPrompt(med, studioDetailPlanRoles(med, scope === "main" ? "main" : "detail"), { scope, ...(targets ? { targets: [...targets] } : {}) });
        expect(prompt).toContain("医用护理与医疗器械专项约束");
    }
    med.brief = { ...med.brief, outputType: "main-set" };
    const mainRun = createStudioRun(med, () => `m-${Math.random()}`);
    const mainCompiled = compileStudioPrompt({ product: med, shot: mainRun.shots[1], pageKind: "main", brief: med.brief, model: "gpt-image-2.5" });
    expect(mainCompiled.prompt).not.toContain("美妆个护保留瓶身");
    expect(mainCompiled.prompt).toContain("医用医疗用品");

    expect(checkEcommerceText("快速祛斑消炎生发", "标题").some((item) => item.level === "block")).toBe(true);
    const delivery = reviewStudioDelivery(
        med,
        [{ id: "s1", role: "detail-selling", title: "卖点", ratio: "3:4", headline: "快速消炎祛痘", subline: "", lines: [], sellingPointIds: [], tweaks: [], attempts: [] }],
        new Map([["s1", { width: 900, height: 1200, bytes: 120000 }]]),
        new Set(["s1"]),
        "detail",
    );
    expect(delivery.issues.some((item) => item.message.includes("消炎"))).toBe(true);
});

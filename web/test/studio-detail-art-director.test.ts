import { expect, test } from "bun:test";
import { studioScreenArtCue } from "@/lib/ecommerce-studio/detail-art-director";
import { parseFill } from "@/lib/ecommerce-studio/dossier-tasks";
import { createStudioProduct } from "@/lib/ecommerce-studio/product";
import { compileStudioPrompt } from "@/lib/ecommerce-studio/prompt-compiler";
import type { StudioCategoryFamily, StudioShot, StudioShotRole } from "@/lib/ecommerce-studio/types";

function makeProduct(name: string, productType: string, family: StudioCategoryFamily, color: string) {
    const product = createStudioProduct("art-dir-test");
    product.name = name;
    product.brief.productType = productType;
    product.dossier = {
        name,
        category: productType,
        family,
        summary: name,
        facts: [{ id: "c1", group: "appearance", label: "颜色", value: color, evidence: "visible" }],
        invariants: [],
        questions: [],
    };
    return product;
}

function makeShot(overrides: Partial<StudioShot>): StudioShot {
    return {
        id: "shot-1",
        role: "detail-hero",
        title: "首屏",
        ratio: "3:4",
        headline: "",
        subline: "",
        lines: [],
        sellingPointIds: [],
        tweaks: [],
        attempts: [],
        screenIndex: 1,
        screenCount: 8,
        ...overrides,
    };
}

test("全品类自动匹配商品同色系品牌色板，且提示极简无 PPT 框线束缚", () => {
    const cases: { name: string; type: string; family: StudioCategoryFamily; color: string; paletteHint: string; fxHint: string }[] = [
        { name: "薄荷绿吹风机", type: "吹风机", family: "electronics", color: "浅薄荷绿", paletteHint: "雾青白", fxHint: "边缘轮廓光" },
        { name: "樱花粉精华液", type: "精华液", family: "beauty", color: "柔雾樱花粉", paletteHint: "柔雾奶白", fxHint: "水光光泽" },
        { name: "雾蓝机械键盘", type: "机械键盘", family: "electronics", color: "冰川雾蓝", paletteHint: "冰川冷白", fxHint: "边缘高光" },
        { name: "琥珀棕实木餐椅", type: "餐椅", family: "home", color: "焦糖棕", paletteHint: "暖玉奶白", fxHint: "柔和侧光" },
        { name: "象牙白亚麻衬衫", type: "衬衫", family: "apparel", color: "象牙白", paletteHint: "玉石白", fxHint: "斜射光影" },
        { name: "深红车厘子礼盒", type: "水果", family: "food", color: "深酒红", paletteHint: "暖玉奶白", fxHint: "自然光影" },
    ];

    for (const item of cases) {
        const product = makeProduct(item.name, item.type, item.family, item.color);
        const hero = studioScreenArtCue(product, { role: "detail-hero", screenIndex: 1, screenCount: 8 });
        const second = studioScreenArtCue(product, { role: "detail-selling", screenIndex: 2, screenCount: 8 });
        const finale = studioScreenArtCue(product, { role: "detail-closing", screenIndex: 8, screenCount: 8 });

        expect(hero.palette).toContain(item.paletteHint);
        expect(hero.mood).toContain(item.fxHint);
        expect(hero.mood.length).toBeLessThan(100);
        expect(second.mood).not.toContain("圆角矩形");
        expect(second.mood).not.toContain("水平分割线");
        expect(finale.id).toBe("gallery-finale");
        expect(finale.id).not.toBe(hero.id);
    }
});

test("多屏自然切换镜头情绪与明暗，相邻屏不重复", () => {
    const product = makeProduct("雾蓝保温杯", "保温杯", "home", "雾蓝");
    const roles: StudioShotRole[] = ["detail-hero", "detail-selling", "detail-scene", "detail-model", "detail-closeup", "detail-closeup", "detail-material", "detail-collocation", "detail-closeup", "detail-closing"];
    const cues = roles.map((role, index) => studioScreenArtCue(product, { role, screenIndex: index + 1, screenCount: roles.length }));

    for (let index = 1; index < cues.length; index++) {
        expect(cues[index].id).not.toBe(cues[index - 1].id);
    }
    expect(new Set(cues.map((item) => item.id)).size).toBeGreaterThanOrEqual(5);
});

test("跨品类（跑鞋/家电/美妆/食品）：不混入单手轻持、服从策划户外与对比场景、剥离原图角标水印并接通策划 artDirection", () => {
    const shoe = makeProduct("黑色网面复古跑鞋", "女休闲运动鞋", "bags-shoes", "黑色鞋身配银灰饰条");
    shoe.brief.brand = "特步巴斯克";
    shoe.brief.outputType = "detail-set";
    shoe.photos = [{ id: "p1", resourceId: "res-shoe", url: "", view: "side", truth: true, name: "shoe.png", addedAt: "" }];
    shoe.dossier!.facts.push({ id: "c-box", group: "appearance", label: "包装盒颜色", value: "浅薄荷绿", evidence: "visible" });
    shoe.brief.detailPlan = {
        id: "plan-shoe",
        scope: "detail",
        summary: "黑色复古跑鞋秋冬穿搭路径",
        artDirection: {
            visualWorld: "城市冷灰水泥与高级炭黑的潮牌复古运动杂志感",
            typographyTreatment: "克制端正的现代无衬线杂志字阶，严禁粗斜体促销风",
        },
        screens: [],
        createdAt: "",
        inputSignature: "sig",
    };

    // 主色识别不被包装盒颜色污染，深色鞋身使用高反差浅银灰/极净冷白背景不糊黑底
    const heroCue = studioScreenArtCue(shoe, { role: "detail-hero", screenIndex: 1, screenCount: 8 });
    expect(heroCue.palette).toContain("极净冷白与浅银灰");
    expect(heroCue.palette).not.toContain("雾青白");

    // 第 6 屏对比场景绝不注入「单手轻持」，输出清晰对比导演指令
    const compareShot = makeShot({
        role: "detail-compare",
        screenIndex: 6,
        screenCount: 8,
        purchaseQuestion: "长裤盖住鞋面还是九分裤露出鞋口更好看？",
        displayContent: "左右分栏并置对比长裤与九分裤两种穿法",
        visualBeat: "左右分栏静物对比",
    });
    const compareCompiled = compileStudioPrompt({ product: shoe, shot: compareShot, pageKind: "detail", model: "gpt-image-2", brief: shoe.brief });
    expect(compareCompiled.prompt).not.toContain("单手轻持");
    expect(compareCompiled.prompt).toContain("城市冷灰水泥与高级炭黑");
    expect(compareCompiled.prompt).toContain("克制端正的现代无衬线杂志字阶");
    expect(compareCompiled.prompt).toContain("严禁把原图角落的角标或水印复刻到新图");
    expect(compareCompiled.prompt).toContain("对比");

    // 第 8 屏户外街角收官绝不强塞「冷白石膏」与户外场景打架
    const outdoorClosing = makeShot({
        role: "detail-scene",
        screenIndex: 8,
        screenCount: 8,
        purchaseQuestion: "放进真实秋冬街景后整体气质如何？",
        displayContent: "秋日城市街角的冷灰地面上，黑色网面鞋身自然光影收尾",
        visualBeat: "户外街角低机位收尾",
    });
    const outdoorCompiled = compileStudioPrompt({ product: shoe, shot: outdoorClosing, pageKind: "detail", model: "gpt-image-2", brief: shoe.brief });
    expect(outdoorCompiled.prompt).not.toContain("冷白石膏");
    expect(outdoorCompiled.prompt).not.toContain("单手轻持");
    expect(outdoorCompiled.prompt).toContain("顺应本屏策划的真实自然场景");

    // 识别阶段过滤电商原图角标水印事实
    const parsed = parseFill(
        JSON.stringify({
            name: "黑色网面复古跑鞋",
            brand: "特步",
            category: "跑鞋",
            family: "bags-shoes",
            summary: "黑色低帮网面跑鞋",
            title: "复古跑鞋日常随行",
            points: [],
            facts: [
                { group: "appearance", label: "颜色", value: "黑色配银灰饰条", evidence: "visible", source: "图1" },
                { group: "text", label: "图片角标文字", value: "画面左上角为特步品牌标识，属图片物料", evidence: "visible", source: "图1" },
            ],
            invariants: [],
            questions: [],
        }),
        () => "id-1",
    );
    expect(parsed.dossier.facts.some((f) => f.label.includes("角标"))).toBe(false);
});

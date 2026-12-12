import { expect, test } from "bun:test";
import { createStudioBrief, studioSeamlessDetailEnabled } from "@/lib/ecommerce-studio/brief";
import { studioDetailCanvasGround, studioDetailTypographyLock, studioScreenFlowPlacement } from "@/lib/ecommerce-studio/detail-art-director";
import { applyMultiBandPyramidBlend, blendStudioDetailSeamPixels, detectSeamTrimRows, harmonizeStudioScrollSurfaces, measureSeamSafetyDepth, type StudioPixelSurface } from "@/lib/ecommerce-studio/detail-seam-blender";
import { studioDetailEdgeColors, summarizeStudioEdgeColors } from "@/lib/ecommerce-studio/detail-seams";
import { studioImageInput, studioLocateRunShot } from "@/lib/ecommerce-studio/generation-input";
import { studioPlanInputSignature } from "@/lib/ecommerce-studio/plan-input";
import { createStudioProduct } from "@/lib/ecommerce-studio/product";
import { applyStudioContinuityEdgeSummary, compileStudioPrompt } from "@/lib/ecommerce-studio/prompt-compiler";
import { createStudioRun } from "@/lib/ecommerce-studio/runs";
import { defaultConfig } from "@/stores/use-config-store";
import type { StudioShot } from "@/lib/ecommerce-studio/types";

function makeSurface(width: number, height: number, paint: (x: number, y: number) => [number, number, number]): StudioPixelSurface {
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const [r, g, b] = paint(x, y);
            const offset = (y * width + x) * 4;
            pixels[offset] = r;
            pixels[offset + 1] = g;
            pixels[offset + 2] = b;
            pixels[offset + 3] = 255;
        }
    }
    return { pixels, width, height };
}

function boundaryMeanDiff(upper: StudioPixelSurface, lower: StudioPixelSurface) {
    const stride = upper.width * 4;
    const uBase = (upper.height - 1) * stride;
    let total = 0;
    for (let x = 0; x < upper.width; x++) {
        const off = x * 4;
        total += (Math.abs(upper.pixels[uBase + off] - lower.pixels[off]) + Math.abs(upper.pixels[uBase + off + 1] - lower.pixels[off + 1]) + Math.abs(upper.pixels[uBase + off + 2] - lower.pixels[off + 2])) / 3;
    }
    return total / upper.width;
}

test("自动检出并裁除 AI 图像顶底 1-2px 孤立黑线/白边，正常画面不误裁", () => {
    const clean = makeSurface(64, 64, () => [242, 246, 250]);
    expect(detectSeamTrimRows(clean.pixels, clean.width, clean.height, "bottom")).toBe(0);
    expect(detectSeamTrimRows(clean.pixels, clean.width, clean.height, "top")).toBe(0);

    const dirtyBottom = makeSurface(64, 64, (_, y) => (y >= 62 ? [40, 40, 40] : [242, 246, 250]));
    expect(detectSeamTrimRows(dirtyBottom.pixels, dirtyBottom.width, dirtyBottom.height, "bottom")).toBe(2);

    const dirtyTop = makeSurface(64, 64, (_, y) => (y === 0 ? [255, 255, 255] : [180, 195, 210]));
    expect(detectSeamTrimRows(dirtyTop.pixels, dirtyTop.width, dirtyTop.height, "top")).toBe(1);
});

test("同色系轻中度色差经无缝融合后交界行色差消除且不伤文字笔画", () => {
    const width = 96;
    const height = 240;
    // 上屏冷浅蓝白 (226, 235, 244)，距离底边 34px 处有一行深色锐利文字笔画
    const upper = makeSurface(width, height, (x, y) => {
        if (y >= 198 && y <= 206 && x >= 16 && x <= 80 && x % 4 < 2) return [24, 32, 46];
        return [226, 235, 244];
    });
    // 下屏偏亮白 (248, 250, 252) —— 未融合时肉眼可见明显 15 级水平色阶断层
    const lower = makeSurface(width, height, () => [248, 250, 252]);

    const safeBottom = measureSeamSafetyDepth(upper.pixels, width, height, "bottom", 60);
    expect(safeBottom).toBeGreaterThanOrEqual(24);
    expect(safeBottom).toBeLessThanOrEqual(34);

    const beforeDiff = boundaryMeanDiff(upper, lower);
    expect(beforeDiff).toBeGreaterThanOrEqual(15);

    const result = blendStudioDetailSeamPixels(upper, lower);
    expect(result.report.mode).toBe("harmonize");
    expect(result.report.overlapRows).toBeGreaterThanOrEqual(6);
    expect(boundaryMeanDiff(result.upper, result.lower)).toBeLessThanOrEqual(2.5);

    // 验证文字区像素完全保留锐利深色，未被漂白模糊
    const textOffset = (202 * width + 20) * 4;
    expect(result.upper.pixels[textOffset]).toBeLessThan(35);
    expect(result.upper.pixels[textOffset + 1]).toBeLessThan(45);
});

test("高反差硬切场景执行 4 层多频段拉普拉斯金字塔溶图，不插纯色塑料带且逐行平滑无突变", () => {
    const width = 96;
    const height = 240;
    const darkUpper = makeSurface(width, height, () => [20, 48, 92]);
    const lightLower = makeSurface(width, height, () => [245, 249, 253]);

    const result = blendStudioDetailSeamPixels(darkUpper, lightLower);
    expect(result.report.mode).toBe("multiband");
    expect(result.report.bridgeRows).toBe(0);
    expect(result.report.overlapRows).toBeGreaterThanOrEqual(12);
    expect(result.upper.height).toBe(height);
    expect(result.lower.height).toBe(height - result.report.overlapRows);

    // 溶图后交界处（上屏溶图底行 vs 下屏顶行）平滑连续，绝不出现硬切跳变
    expect(boundaryMeanDiff(result.upper, result.lower)).toBeLessThanOrEqual(12);

    // 溶图重叠区内部任意相邻两行渐变平滑（无刀切阶跃）
    const stride = width * 4;
    let maxRowStep = 0;
    for (let row = height - result.report.overlapRows; row < height - 1; row++) {
        const a = row * stride + 48 * 4;
        const b = (row + 1) * stride + 48 * 4;
        const step = (Math.abs(result.upper.pixels[a] - result.upper.pixels[b]) + Math.abs(result.upper.pixels[a + 1] - result.upper.pixels[b + 1]) + Math.abs(result.upper.pixels[a + 2] - result.upper.pixels[b + 2])) / 3;
        if (step > maxRowStep) maxRowStep = step;
    }
    expect(maxRowStep).toBeLessThan(28);
});

test("拉普拉斯多频段金字塔对纯色零亮度漂移，且实现低频宽过渡与高频敏捷无重影切换", () => {
    const width = 64;
    const height = 128;
    // 纯色检验：同一纯色经 4 层建塔+重构零色偏（最大误差 <= 1 抖动量）
    const flatA = makeSurface(width, height, () => [236, 241, 247]);
    const flatB = makeSurface(width, height, () => [236, 241, 247]);
    const flatMerged = applyMultiBandPyramidBlend(flatA, flatB, 32);
    for (let row = height - 32; row < height; row++) {
        const off = (row * width + 32) * 4;
        expect(Math.abs(flatMerged.upper.pixels[off] - 236)).toBeLessThanOrEqual(1);
        expect(Math.abs(flatMerged.upper.pixels[off + 1] - 241)).toBeLessThanOrEqual(1);
        expect(Math.abs(flatMerged.upper.pixels[off + 2] - 247)).toBeLessThanOrEqual(1);
    }

    // 多频段分离检验：上屏暗底带竖条高频纹理，下屏亮底无纹理
    const upper = makeSurface(width, height, (x) => {
        const hf = x % 2 === 0 ? 18 : -18;
        return [80 + hf, 80 + hf, 80 + hf];
    });
    const lower = makeSurface(width, height, () => [210, 210, 210]);
    const blended = applyMultiBandPyramidBlend(upper, lower, 40);
    // 顶部 1/4 处（row = height - 36）仍保留上屏高频竖条对比度（不因低频过渡把上屏纹理提前糊掉）
    const topEven = blended.upper.pixels[((height - 36) * width + 20) * 4];
    const topOdd = blended.upper.pixels[((height - 36) * width + 21) * 4];
    expect(Math.abs(topEven - topOdd)).toBeGreaterThan(20);
    // 底部 1/4 处（row = height - 4）高频已敏捷切到下屏干净底色（无上屏竖条鬼影残留）
    const botEven = blended.upper.pixels[((height - 4) * width + 20) * 4];
    const botOdd = blended.upper.pixels[((height - 4) * width + 21) * 4];
    expect(Math.abs(botEven - botOdd)).toBeLessThan(6);
});

test("一键同款版式与多张商品图共存时，整体长卷后续屏依然保留上一屏底缘衔接", () => {
    const brief = createStudioBrief();
    const product = createStudioProduct("bracelet");
    product.name = "金色心形手链";
    product.brief = { ...brief, productType: "手链", outputType: "detail-set", detailScreens: 4, sameLayout: true, seamlessDetail: true };
    product.photos = [
        { id: "p1", resourceId: "front", view: "front", truth: true, url: "", addedAt: "" },
        { id: "p2", resourceId: "side", view: "side", truth: true, url: "", addedAt: "" },
        { id: "p3", resourceId: "back", view: "back", truth: true, url: "", addedAt: "" },
    ];
    product.references = [{ id: "ref", resourceId: "long-ref", view: "other", truth: false, url: "", addedAt: "", width: 790, height: 8000 }];
    const shot: StudioShot = {
        id: "s2",
        role: "detail-model",
        title: "第 2 屏",
        ratio: "3:4",
        headline: "",
        subline: "",
        lines: [],
        sellingPointIds: [],
        tweaks: [],
        attempts: [],
        screenIndex: 2,
        screenCount: 4,
        purchaseQuestion: "上手比例如何？",
        displayContent: "展示手腕佩戴心形手链的真实比例",
    };

    const compiled = compileStudioPrompt({ product, shot, pageKind: "detail", model: "gpt-image-2", brief: product.brief, detailContinuity: true, maxReferences: 4 });
    expect(compiled.continuity).toEqual({ previousScreen: 1, guide: "context" });
    expect(compiled.references).toHaveLength(2);
    expect(compiled.styleReferences).toHaveLength(1);
    expect(compiled.prompt).toContain("自然留白呼吸或平滑收边");
});

test("详情页默认开启整体长卷衔接，支持注入上一屏实测底缘色值并共享母版底布", () => {
    const brief = createStudioBrief();
    expect(studioSeamlessDetailEnabled(brief)).toBe(true);
    expect(studioSeamlessDetailEnabled({ seamlessDetail: false })).toBe(false);

    const product = createStudioProduct("medical-patch");
    product.name = "医用湿性修复贴";
    product.brief = { ...brief, productType: "医用冷敷贴", outputType: "detail-set", detailScreens: 4 };
    product.photos = [{ id: "p1", resourceId: "res-1", view: "front", truth: true, url: "", addedAt: "" }];
    product.dossier = { name: "医用湿性修复贴", category: "医用冷敷贴", family: "medical", summary: "", facts: [], invariants: [], questions: [] };

    const ground = studioDetailCanvasGround(product);
    expect(ground.groundHex).toBe("#F4F8FC");

    const shot: StudioShot = {
        id: "s2",
        role: "detail-selling",
        title: "第 2 屏",
        ratio: "3:4",
        headline: "",
        subline: "",
        lines: [],
        sellingPointIds: [],
        tweaks: [],
        attempts: [],
        screenIndex: 2,
        screenCount: 4,
        purchaseQuestion: "包装内含哪些核心成分？",
        displayContent: "展示包装成分说明与湿性修复贴结构",
    };

    const compiled = compileStudioPrompt({ product, shot, pageKind: "detail", model: "gpt-image-2", brief: product.brief, detailContinuity: true });
    expect(compiled.continuity).toEqual({ previousScreen: 1, guide: "context" });
    expect(compiled.prompt).toContain("保持干净连贯的统一底布留白");

    const enriched = applyStudioContinuityEdgeSummary(compiled, "#F3F7FB");
    expect(enriched.prompt).toContain("上一屏底缘实测底色：#F3F7FB");
});

test("复现 BUG #2：文字紧贴上下屏边缘时绝不强行重叠产生双影重影", () => {
    const width = 96;
    const height = 240;
    // 上屏深蓝底，距底边仅 4px 处就有高对比度白色标题笔画
    const upper = makeSurface(width, height, (x, y) => {
        if (y >= 230 && y <= 236 && x >= 12 && x <= 84 && x % 4 < 2) return [250, 250, 250];
        return [22, 46, 88];
    });
    // 下屏浅白底，距顶边仅 4px 处就有高对比度黑色标题笔画
    const lower = makeSurface(width, height, (x, y) => {
        if (y >= 4 && y <= 10 && x >= 12 && x <= 84 && x % 4 < 2) return [18, 22, 30];
        return [246, 249, 252];
    });

    const result = blendStudioDetailSeamPixels(upper, lower);
    // 安全带极窄时禁止重叠，避免上下两屏文字直接叠出重影
    expect(result.report.overlapRows).toBe(0);
    // 下屏顶部黑色标题笔画必须保持清晰（不被叠灰或裁掉）
    const lowerTextOffset = (6 * width + 16) * 4;
    expect(result.lower.pixels[lowerTextOffset]).toBeLessThan(60);
    // 上屏底部白色标题笔画必须保持清晰
    const upperTextOffset = (232 * width + 16) * 4;
    expect(result.upper.pixels[upperTextOffset]).toBeGreaterThan(200);
});

test("复现 BUG #1：追加底缘实测底色时严格遵守 promptMaxChars 上限且与同款局部参考分工明确", () => {
    const brief = createStudioBrief();
    const product = createStudioProduct("cap-check");
    product.name = "金色心形手链";
    product.brief = { ...brief, productType: "手链", outputType: "detail-set", detailScreens: 2, sameLayout: true, seamlessDetail: true };
    product.photos = [{ id: "p1", resourceId: "front", view: "front", truth: true, url: "", addedAt: "" }];
    product.references = [{ id: "ref", resourceId: "long-ref", view: "other", truth: false, url: "", addedAt: "", width: 790, height: 8000 }];
    product.brief.detailPlan = {
        id: "plan-1",
        scope: "detail",
        summary: "测试",
        screens: [
            { id: "s1", role: "detail-hero", title: "首屏", ratio: "3:4", headline: "", subline: "", lines: [], sellingPointIds: [], tweaks: [], attempts: [], purchaseQuestion: "是什么？", displayContent: "展示手链全貌" },
            { id: "s2", role: "detail-model", title: "佩戴", ratio: "3:4", headline: "", subline: "", lines: [], sellingPointIds: [], tweaks: [], attempts: [], purchaseQuestion: "怎么戴？", displayContent: "展示腕间佩戴效果" },
        ],
        createdAt: "",
        inputSignature: studioPlanInputSignature(product),
    };

    const run = createStudioRun(product, () => "r1");
    const located = studioLocateRunShot(run, 1);
    const { compiled } = studioImageInput(product, located, "gpt-image-2", defaultConfig);
    // 同款版式长图局部提示不能压倒长卷顶底衔接
    expect(compiled.prompt).toContain("顶底边缘仍服从长卷衔接");

    // 即使只剩 10 字符预算，追加实测底色也绝不能撑爆 maxChars
    const tightLimit = compiled.prompt.length + 10;
    const bounded = applyStudioContinuityEdgeSummary(compiled, "#F3F7FB（左 #F1F6FA / 中 #F4F8FC / 右 #F2F7FB）", tightLimit);
    expect(bounded.prompt.length).toBeLessThanOrEqual(tightLimit);
});

test("复现 BUG #4：切换整体长卷与单屏并行时 studioPlanInputSignature 会感知变化", () => {
    const product = createStudioProduct("sig-test");
    product.brief = { ...product.brief, outputType: "detail-set", detailScreens: 4, seamlessDetail: true };
    const sigSeamless = studioPlanInputSignature(product);
    const sigDefaultUndefined = studioPlanInputSignature({ ...product, brief: { ...product.brief, seamlessDetail: undefined } });
    const sigParallel = studioPlanInputSignature({ ...product, brief: { ...product.brief, seamlessDetail: false } });
    // 默认态与显式 true 保持一致（兼容历史策划签名）
    expect(sigSeamless).toBe(sigDefaultUndefined);
    // 切换到单屏并行后签名必须变化，避免复用无衔接策划
    expect(sigParallel).not.toBe(sigSeamless);
});

test("复现 BUG #3：底缘正中压着局部深色阴影/衣摆时，采样主底色取多数干净底布而非被中间异物带偏", () => {
    const width = 90;
    const height = 10;
    // 左右 7/9 区域都是浅医疗蓝白 (242, 247, 252)，仅正中 2/9 压着深棕衣摆/阴影 (58, 44, 36)
    const pixels = makeSurface(width, height, (x) => (x >= 35 && x < 55 ? [58, 44, 36] : [242, 247, 252])).pixels;
    const stops = studioDetailEdgeColors(pixels, width, height);
    expect(stops[4][0]).toBeLessThan(80);
    // 主色簇过滤掉正中深棕阴影 #3A2C24，准确还原干净底布 #F2F7FC
    expect(summarizeStudioEdgeColors(stops)).toBe("#F2F7FC");

    // 真实左右平稳渐变时保留左右色带说明
    const gradientPixels = makeSurface(width, height, (x) => {
        const t = x / (width - 1);
        return [Math.round(210 + 38 * t), Math.round(225 + 25 * t), Math.round(240 + 12 * t)];
    }).pixels;
    const gradientSummary = summarizeStudioEdgeColors(studioDetailEdgeColors(gradientPixels, width, height));
    expect(gradientSummary).toContain("左 #");
    expect(gradientSummary).toContain("右 #");
});

test("旗舰店级长卷：全套锁定统一字体体系，且 4 屏排版落位逐屏错开不重复顶部居中模板", () => {
    const product = createStudioProduct("flagship-jewelry");
    product.name = "足金开口心形手链";
    product.dossier = { name: "足金开口心形手链", category: "手链", family: "jewelry", summary: "", facts: [], invariants: [], questions: [] };
    const typo = studioDetailTypographyLock(product);
    expect(typo).toContain("现代细衬线");
    expect(typo).toContain("严禁跨屏切换字体");

    const roles = ["detail-hero", "detail-model", "detail-closeup", "detail-closing"] as const;
    const placements = roles.map((role, index) => studioScreenFlowPlacement({ role, screenIndex: index + 1, screenCount: 4 }));
    expect(placements[0]).toContain("旗舰首屏");
    expect(placements[1]).toContain("时尚杂志实拍屏");
    expect(placements[2]).toContain("高锐度细节拆解屏");
    expect(placements[3]).toContain("收尾信息屏");
    expect(new Set(placements).size).toBe(4);
});

test("全局长卷微白平衡统一：消除暖冷屏间底色跳变，同时不改变高饱和金色商品与深色文字像素", () => {
    const width = 64;
    const height = 64;
    // 第 1 屏偏暖奶白 (246, 240, 232)，中心放一块高饱和金色商品 (212, 175, 55) 和深炭黑文字 (24, 24, 28)
    const warm = makeSurface(width, height, (x, y) => {
        if (x >= 24 && x < 40 && y >= 24 && y < 34) return [212, 175, 55];
        if (x >= 24 && x < 40 && y >= 36 && y < 44) return [24, 24, 28];
        return [246, 240, 232];
    });
    // 第 2 屏偏冷灰蓝 (232, 240, 248)
    const cool = makeSurface(width, height, () => [232, 240, 248]);

    const [hWarm, hCool] = harmonizeStudioScrollSurfaces([warm, cool]);
    // 统一后两屏浅色背景的色温差从 14+ 收敛到 <= 5
    const warmBg = [hWarm.pixels[0], hWarm.pixels[1], hWarm.pixels[2]];
    const coolBg = [hCool.pixels[0], hCool.pixels[1], hCool.pixels[2]];
    const bgDiff = Math.max(Math.abs(warmBg[0] - coolBg[0]), Math.abs(warmBg[1] - coolBg[1]), Math.abs(warmBg[2] - coolBg[2]));
    expect(bgDiff).toBeLessThanOrEqual(5);

    // 高饱和金色商品与深炭黑文字完全不受背景白平衡偏移影响
    const goldOff = (28 * width + 30) * 4;
    expect([hWarm.pixels[goldOff], hWarm.pixels[goldOff + 1], hWarm.pixels[goldOff + 2]]).toEqual([212, 175, 55]);
    const inkOff = (40 * width + 30) * 4;
    expect([hWarm.pixels[inkOff], hWarm.pixels[inkOff + 1], hWarm.pixels[inkOff + 2]]).toEqual([24, 24, 28]);
});

test("自然实景柔和渐变背景不被误杀为文字，确保高反差实景接缝正常触发拉普拉斯溶图", () => {
    const width = 96;
    const height = 240;
    const upper = makeSurface(width, height, () => [190, 210, 228]);
    // 下屏模拟带有斜向光影起伏的暖调实景背景（相邻像素梯度约 55-65，远非高对比度黑白文字笔画）
    const lower = makeSurface(width, height, (x, y) => {
        const wave = Math.round(Math.sin((x + y) * 0.25) * 16);
        return [142 + wave, 118 + wave, 96 + wave];
    });
    const safeTop = measureSeamSafetyDepth(lower.pixels, width, height, "top", 120);
    expect(safeTop).toBeGreaterThanOrEqual(40);

    const res = blendStudioDetailSeamPixels(upper, lower);
    expect(res.report.overlapRows).toBeGreaterThanOrEqual(16);
    expect(boundaryMeanDiff(res.upper, res.lower)).toBeLessThanOrEqual(4);
});

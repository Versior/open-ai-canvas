import { ECOMMERCE_DETAIL_PAGE_SET } from "@/lib/ecommerce/ecommerce-deliverables";
import { extractStudioJson } from "@/lib/ecommerce-studio/dossier-tasks";
import { isFashionOriginal } from "@/lib/canvas/fashion-batch";
import { studioHeroLanguages, studioHeroPlatforms, type StudioHeroLanguage, type StudioHeroPlatform } from "@/lib/canvas/commerce-studio";
import { type CanvasBatchRow, type CanvasBatchTableData, type CanvasNodeData } from "@/types/canvas";

// 电商详情页 10 屏完整视觉指引（每屏均为生图模型可直接执行的高级商业视觉描述）。
const DETAIL_PAGE_VISUAL_PROMPTS: Record<string, string> = {
    "detail-1": "电商详情页首屏品牌主视觉大片：将图1商品置于画面中下部核心位置，商业棚拍高级布光与干净质感背景，上方留出约三分之一干净留白用于标题视觉层次，突出商品整体版型与高级感。",
    "detail-2": "电商详情页核心卖点一：围绕商品最突出的版型轮廓或设计亮点进行四分之三立体商业特写构图，侧逆柔光勾勒面料肌理与线条，留出干净信息展示区。",
    "detail-3": "电商详情页核心卖点二：突出商品材质触感、实用功能或图案工艺细节，近中景商业静物棚拍，画面干净通透有品质信任感。",
    "detail-4": "电商详情页核心卖点三：展示商品版型包容度、舒适穿搭感或百搭属性，自然协调的商业氛围构图，光线柔和高级。",
    "detail-5": "电商详情页使用场景屏：将图1商品自然置入与其品类高度匹配的真实生活或穿搭场景中，中景构图、柔和自然环境光与适度背景虚化，画面真实有代入感且商品清晰突出。",
    "detail-6": "电商详情页工艺细节屏：极近微距特写镜头（macro close-up），聚焦图1商品真实可见的面料肌理、领口/袖口走线、针脚或核心图案细节，浅景深侧光凸显品质感，不展示整件全貌。",
    "detail-7": "电商详情页参数版型参考屏：采用工整清晰的正面平视商业棚拍构图展示商品完整结构比例，纯浅灰或米白极简背景，周边留白充足便于信息排版。",
    "detail-8": "电商详情页适用人群与风格搭配屏：展示该商品在日常通勤、休闲聚会或季节氛围中的整体格调，构图松弛自然，突出穿搭氛围。",
    "detail-9": "电商详情页品质背书屏：采用高定级商业棚拍布光与精致细节叠影感构图，重点凸显面料厚实度、剪裁平整度与做工精致感。",
    "detail-10": "电商详情页收尾总览屏：高端杂志感收尾视觉，完整呈现图1商品的整体高级氛围与柔和光影收束，画面干净有呼吸感。",
};

export const DETAIL_PAGE_ALL_SLOTS = ECOMMERCE_DETAIL_PAGE_SET.slots.map(({ id, title, duty }) => ({
    id,
    title: title.split(" · ").at(-1)!,
    duty: DETAIL_PAGE_VISUAL_PROMPTS[id] || duty,
}));

export const DETAIL_PAGE_SCREEN_PRESETS = [
    { count: 3, label: "3 屏精华", slotIds: ["detail-1", "detail-5", "detail-6"] },
    { count: 5, label: "5 屏标准", slotIds: ["detail-1", "detail-2", "detail-5", "detail-6", "detail-10"] },
    { count: 6, label: "6 屏专业", slotIds: ["detail-1", "detail-2", "detail-3", "detail-5", "detail-6", "detail-10"] },
    { count: 8, label: "8 屏深度", slotIds: ["detail-1", "detail-2", "detail-3", "detail-4", "detail-5", "detail-6", "detail-8", "detail-10"] },
    { count: 10, label: "10 屏完整", slotIds: DETAIL_PAGE_ALL_SLOTS.map((slot) => slot.id) },
] as const;

export type DetailPageScreenCount = (typeof DETAIL_PAGE_SCREEN_PRESETS)[number]["count"];

// 兼容导出：默认三屏模板（主视觉、使用场景、细节）。
export const detailPageSlots = DETAIL_PAGE_ALL_SLOTS.filter((s) => ["detail-1", "detail-5", "detail-6"].includes(s.id));

export function detailPageSlotsForCount(count: number) {
    const preset = DETAIL_PAGE_SCREEN_PRESETS.find((item) => item.count === count) ?? DETAIL_PAGE_SCREEN_PRESETS[0];
    return preset.slotIds.map((id) => DETAIL_PAGE_ALL_SLOTS.find((slot) => slot.id === id)!).filter(Boolean);
}

export type DetailPagePlannedScreen = {
    id: string;
    title: string;
    headline: string;
    prompt: string;
};

export type DetailPagePlanOutput = {
    productFacts: string;
    screens: DetailPagePlannedScreen[];
};

export function buildCanvasDetailPagePlanPrompt(options: { platform: StudioHeroPlatform; language: StudioHeroLanguage; screenCount: number; sellerNotes?: string }) {
    const platformName = studioHeroPlatforms[options.platform] || "通用电商";
    const languageName = studioHeroLanguages[options.language] || "简体中文";
    const slots = detailPageSlotsForCount(options.screenCount);
    const slotGuide = slots.map((slot, index) => `${index + 1}. id="${slot.id}"（${slot.title}）`).join("\n");
    const languageInstruction =
        options.language === "none"
            ? "画面不需要排版文字，headline 请留空字符串，并在每屏 prompt 中明确要求生成纯视觉无字留白底图。"
            : `每屏 headline 必须使用规范自然的「${languageName}」（4–12 字，简洁高级、符合${platformName}转化习惯），严禁出现乱码或无关语种。`;
    return [
        `你是一位顶级电商视觉总监与详情页策划专家（参照电商生图台标准）。请深度观察随附的商品原图，先客观总结可见商品档案与核心卖点（productFacts，不编造价格、折扣或虚假认证），再为「${platformName}」策划一套共 ${slots.length} 屏的手机端详情页视觉分屏方案。`,
        options.sellerNotes?.trim() ? `卖家补充说明（优先采用）：${options.sellerNotes.trim()}` : "卖家补充说明：无，请完全依据商品图客观提炼。",
        languageInstruction,
        "请严格按照以下分屏数量与节奏逐屏策划：",
        slotGuide,
        "每屏的 prompt 必须是生图模型可直接执行的商业摄影/视觉画面指令（包含景别、主体摆放、材质与图案保留、场景与布光、留白构图），严禁写“根据商品形态动态决定”之类空话。",
        "只输出如下 JSON，不要输出任何额外说明或 Markdown：",
        `{"productFacts":"客观商品事实与可见卖点摘要（40-150字）","screens":[{"id":"${slots[0]?.id || "detail-1"}","title":"屏名","headline":"简洁高级的屏标题","prompt":"具体的商业生图画面描述"}]}`,
    ].join("\n");
}

export function parseCanvasDetailPagePlan(raw: string, screenCount: number): DetailPagePlanOutput {
    const data = extractStudioJson(raw);
    const fallbackSlots = detailPageSlotsForCount(screenCount);
    const rawScreens = Array.isArray(data.screens) ? data.screens : [];
    const screens: DetailPagePlannedScreen[] = fallbackSlots.map((fallback, index) => {
        const item = (rawScreens[index] && typeof rawScreens[index] === "object" ? rawScreens[index] : {}) as Record<string, unknown>;
        const title = typeof item.title === "string" && item.title.trim() ? item.title.trim().slice(0, 24) : fallback.title;
        const headline = typeof item.headline === "string" ? item.headline.trim().slice(0, 60) : "";
        const prompt = typeof item.prompt === "string" && item.prompt.trim().length >= 8 ? item.prompt.trim().slice(0, 600) : fallback.duty;
        return { id: fallback.id, title, headline, prompt };
    });
    const productFacts = typeof data.productFacts === "string" && data.productFacts.trim() ? data.productFacts.trim().slice(0, 1200) : "已依据商品原图识别外观、版型、材质与核心可见细节。";
    return { productFacts, screens };
}

export function createDetailPageDraft(input: CanvasNodeData, options?: { screenCount?: number; plan?: DetailPagePlanOutput; productLock?: string; platform?: StudioHeroPlatform; language?: StudioHeroLanguage }): CanvasBatchTableData {
    if (!isFashionOriginal(input)) throw new Error("请先连接一张已保存的商品原图");
    const slots = options?.plan?.screens?.length ? options.plan.screens : detailPageSlotsForCount(options?.screenCount ?? 3).map((slot) => ({ id: slot.id, title: slot.title, headline: "", prompt: slot.duty }));
    const rows: CanvasBatchRow[] = slots.map((slot) => ({
        id: slot.id,
        enabled: true,
        inputNodeIds: [input.id],
        prompt: slot.prompt,
        cells: { headline: slot.headline || "", slotTitle: slot.title },
    }));
    return {
        operation: "product",
        concurrency: Math.min(10, Math.max(4, rows.length)),
        detailSourceKey: input.metadata!.storageKey!,
        productLock: options?.plan?.productFacts ?? options?.productLock ?? "",
        studioOptions: {
            heroPlatform: options?.platform ?? "taobao",
            heroLanguage: options?.language ?? "zh-CN",
        },
        rows,
    };
}

export function detailPageInputMatches(table: CanvasBatchTableData | undefined, input: CanvasNodeData | undefined) {
    return Boolean(table && isFashionOriginal(input) && table.detailSourceKey === input?.metadata?.storageKey && table.rows.length && table.rows.every((r) => r.inputNodeIds.length === 1 && r.inputNodeIds[0] === input!.id));
}

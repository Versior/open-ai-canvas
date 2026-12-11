import catalog from "../../../../backend/internal/ecommerceagent/studio_design_catalog.json";
import { STUDIO_COMPOSITIONS } from "./art-direction";
import { studioFactUsable, type StudioCompositionId, type StudioDetailLayoutId, type StudioProduct, type StudioShot, type StudioStylePresetId } from "./types";

/** 策划、直接生成与结果校验共用商品设计策略；这里的场景和色彩是候选方法，不是 SKU 事实。 */
type DesignProduct = Pick<StudioProduct, "style" | "dossier"> & Partial<Pick<StudioProduct, "name" | "brief">>;
type DesignProfile = { key: string; reason: string; styles: StudioStylePresetId[]; layouts: StudioDetailLayoutId[]; compositions: StudioCompositionId[]; scenes: string; avoid: string };
export const STUDIO_DESIGN_KNOWLEDGE_VERSION = catalog.version;

/** 从详情页设计心得与成品拆解提炼；策划、出图和成品检查使用同一标准。 */
export const STUDIO_POSTER_DESIGN_RULE = catalog.posterDesign.principles;
export const STUDIO_HERO_DESIGN_RULE = catalog.posterDesign.hero;
export const STUDIO_EDITORIAL_DESIGN_RULE = catalog.posterDesign.editorial;

export function studioPosterDesignLines(shot: Pick<StudioShot, "role" | "layout">, hasCopy: boolean, planned = false): string[] {
    const layout = shot.layout;
    const hero = ["detail-hero", "detail-campaign", "main-selling"].includes(shot.role) || layout === "poster" || layout === "color-block" || layout === "cutout";
    const evidence = ["callout", "macro", "grid", "material-board"].includes(layout || "") || /closeup|material|main-detail/.test(shot.role);
    const information = ["spec", "data", "icons", "checklist", "timeline", "compare"].includes(layout || "") || /spec|size|steps|compare/.test(shot.role);
    return [
        hasCopy
            ? planned
                ? "执行本屏蓝图的摄影、字块与图形关系，建立一个主焦点；说明贴近对应证据，组内靠近、组间留空。沿用系列字体、色板与光影，手机端文字清楚。不另套默认版式，不增加无关道具与文案。"
                : STUDIO_POSTER_DESIGN_RULE
            : planned
              ? "先让本屏商品、动作或证据形成一个视觉焦点；图片模型自行决定是否需要文字、艺术字、图形与特效，文字不为填版面而添加。摄影承担信息，辅助元素支持主体，保留系列色板与光影体系。"
              : "无字画面先确定要展示的形态或使用关系，再用主体尺度、光影与负空间形成一个视觉焦点；摄影承担信息，辅助元素支持主体，保留系列色板与光影体系。保持无字，不添加题签或标签。",
        hero
            ? hasCopy
                ? planned
                    ? "主视觉页让标题词组与商品轮廓形成清楚的阅读入口；尺度、分行、裁切和负空间按本屏蓝图执行，辅助元素不抢主体。"
                    : STUDIO_HERO_DESIGN_RULE
                : planned
                  ? "主视觉页先让商品轮廓、尺度差与负空间形成停留入口；文字若有，由图片模型按画面需要决定，不预留固定标题区或标题字阶。"
                  : "无字主视觉页：用真实形态的尺度差、轮廓与负空间或真实使用动作形成停留入口；主摄影建立商品识别，辅助景别与空间纵深按内容选用，不强加文字、标签和拼贴。"
            : evidence
              ? "证据页：让一个真实可见细节解释本屏结论，完整轮廓在需要时作小比例定位；微距、局部放大或拼版按证据选择，避免同一整件商品缩小后复制多次。标签与证据就近对应，必要的引线落在实际部位；细节与说明共享网格和间距。"
              : information
                ? "信息页：用对照、参数分列或有序动作解释一个购买问题；图、值与说明一一对应。手机端摄影或信息最多三栏，窄区改单列，文字长时扩大信息区，不缩成不可读的小字；数据和步骤只使用已确认资料。"
                : "场景与编辑页：真实动作、商品接触与环境关系回答本屏问题；主摄影与短注按自然负空间、摄影边界和阅读顺序组织。需要多图时让不同景别补充不同信息，场景道具不抢主体；满版与分区都可使用，不固定一大两小或统一标题条。",
    ];
}

const PROFILES: Record<string, DesignProfile> = {
    kids: {
        key: "kids",
        reason: "家长判断适用条件，孩子感受色彩与使用情境",
        styles: ["candy", "fresh", "cream", "vivid"],
        layouts: ["color-block", "storyboard", "lookbook", "cutout", "macro", "checklist"],
        compositions: ["arch", "diagonal", "window", "orbit", "mosaic", "ribbon", "macro"],
        scenes: "上学准备、窗边阅读、户外观察等与实际用途相符的明亮情境；儿童眼镜可用眼前景物与镜框形状呼应，不模拟视力改善",
        avoid: "自动方向不用整套灰白、冷银或压抑暗场；不默认婴幼儿卡通，不从眼镜推导防蓝光、近视矫正或耐摔",
    },
    eyewear: {
        key: "eyewear",
        reason: "先辨认框形、透明度与佩戴关系，再看已确认规格",
        styles: ["editorial", "fresh", "luxe", "vivid"],
        layouts: ["lookbook", "cutout", "macro", "editorial", "callout"],
        compositions: ["sidebar", "macro", "window", "diptych", "orbit", "vertical"],
        scenes: "实际人群的阅读、出行或穿搭；镜框轮廓和可见连接处做微距，镜片反射与边缘受控",
        avoid: "眼镜不是数码实验舱；未知镜片功能不画蓝光过滤、治疗效果或剖面",
    },
    electronics: {
        key: "electronics",
        reason: "真实接口、操作与规格帮助判断适用性",
        styles: ["pure", "editorial", "tech", "vivid"],
        layouts: ["callout", "macro", "timeline", "checklist", "grid"],
        compositions: ["sidebar", "mosaic", "macro", "ribbon", "timeline", "left"],
        scenes: "用途对应的桌面与操作特写；浅色机身用冷白极简，深色机身用明亮浅中灰保轮廓，接口、按键及可见轮廓作证据",
        avoid: "不编芯片、参数、兼容性、内部爆炸图、虚假 UI 和强行纯黑暗场",
    },
    food: {
        key: "food",
        reason: "包装识别、真实食物质地与已确认原料帮助选购",
        styles: ["vivid", "warm", "organic", "oriental"],
        layouts: ["macro", "flatlay", "material-board", "storyboard", "color-block"],
        compositions: ["macro", "diagonal", "mosaic", "ribbon", "top", "corner"],
        scenes: "真实餐桌、食用或分享时刻；质地与份量清楚，道具不冒充配方",
        avoid: "不用灰蒙低对比压食欲，不编健康功效和成分",
    },
    beauty: {
        key: "beauty",
        reason: "包装、已确认质地与用法建立可信的产品识别",
        styles: ["organic", "luxe", "fresh", "vivid"],
        layouts: ["macro", "material-board", "editorial", "timeline", "cutout"],
        compositions: ["macro", "sidebar", "window", "orbit", "ribbon", "vertical"],
        scenes: "真实梳妆空间与已确认用法；包装和质地分主次展示",
        avoid: "不编成分，不画未提供的功效前后对比",
    },
    medical: {
        key: "medical",
        reason: "临床专业可信优先：买家先核对包装、真实内物、适用范围原文、规范用法与规格注意事项",
        styles: ["pure", "fresh", "editorial"],
        layouts: ["cutout", "spec", "timeline", "checklist", "macro"],
        compositions: ["sidebar", "window", "timeline", "mosaic", "top", "left"],
        scenes: "明亮洁净的临床冷白或极浅医疗蓝棚拍、无菌台面与规范居家护理动作；包装主体、拆包内物与说明书要点清楚可辨",
        avoid: "不画痘痘、红肿、皮炎等皮肤症状焦虑人像，不暗示疗效或治疗；不跨屏跳深蓝暗场、霓虹发光、3D 悬浮水滴或透明面具线稿；无拆包内物图不虚构贴片展开，无依据不编注册证、成分或拆两屏重复对比",
    },
    supplement: {
        key: "supplement",
        reason: "专业透明优先：买家先核对包装识别、真实剂型、核心配料含量、食用方法与适用人群",
        styles: ["pure", "warm", "fresh"],
        layouts: ["cutout", "spec", "timeline", "checklist", "macro"],
        compositions: ["sidebar", "window", "timeline", "mosaic", "top", "left"],
        scenes: "明亮洁净的浅暖白或冷白自然光棚拍、真实瓶身与已拍到的颗粒/粉体实拍，以及日常居家饮水服食情境",
        avoid: "不画透明气泡悬浮原料、高饱和能量光晕、热菜油光或深黑暗场；不暗示治疗、预防疾病或替代药物，不编造蓝帽认证与临床数据",
    },
    jewelry: {
        key: "jewelry",
        reason: "受控金属与宝石高光、真实佩戴尺度与工艺细节决定信任感",
        styles: ["luxe", "pure", "editorial"],
        layouts: ["macro", "lookbook", "cutout", "editorial", "callout"],
        compositions: ["window", "macro", "sidebar", "corner", "vertical", "left"],
        scenes: "温润哑光展台与受控渐变高光，真实腕部/颈部/耳际佩戴尺度与搭扣工艺特写",
        avoid: "不添加彩虹光晕或额外宝石，不虚构鉴定证书，不用服装织纹描述套珠宝",
    },
    pet: {
        key: "pet",
        reason: "区分宠粮日用与宠物驱虫护理：安全成分、规范剂量与真实居家互动决定家长信任",
        styles: ["warm", "fresh", "pure"],
        layouts: ["cutout", "spec", "timeline", "checklist", "macro"],
        compositions: ["sidebar", "window", "mosaic", "timeline", "top", "left"],
        scenes: "明亮干净的居家互动与自然光实拍；驱虫/宠护按临床洁净台面展示包装、体重剂量与规范滴涂步骤",
        avoid: "宠粮不套热菜油光；宠物驱虫不画夸张虫害焦虑特写，不暗示兽药疗效或虚构剂量",
    },
    "beverage-gift": {
        key: "beverage-gift",
        reason: "酒水、干茶与传统滋补礼盒靠东方雅致质感、清晰包装与可核对的产地规格建立信任",
        styles: ["oriental", "warm", "luxe"],
        layouts: ["editorial", "cutout", "macro", "spec", "flatlay"],
        compositions: ["window", "sidebar", "corner", "vertical", "top", "left"],
        scenes: "温润克制的东方茶席、木石或礼赠棚拍台面，柔和侧光勾勒瓶身、礼盒与干茶/干货真实纹理",
        avoid: "白酒和滋补干货不用亮橙零食风格或热气食欲特效；干茶叶不画流动水波；不编造年份、产地或保健疗效",
    },
    apparel: {
        key: "apparel",
        reason: "实际穿戴、版型和织纹比装饰信息更有助于判断",
        styles: ["editorial", "vivid", "wood", "luxe"],
        layouts: ["lookbook", "editorial", "macro", "flatlay", "storyboard"],
        compositions: ["sidebar", "window", "triptych", "diagonal", "macro", "corner"],
        scenes: "真实穿搭情境与可见走线、织纹；保留版型、比例和商品颜色",
        avoid: "不从外观推导材料成分，不改版型，不把搭配单品当随赠",
    },
    home: {
        key: "home",
        reason: "空间尺度、用途与可见材料帮助买家理解日常使用",
        styles: ["wood", "warm", "fresh", "editorial"],
        layouts: ["storyboard", "editorial", "macro", "checklist", "flatlay"],
        compositions: ["window", "corner", "sidebar", "ribbon", "mosaic", "bottom"],
        scenes: "用途对应的住宅空间、真实接触与收纳关系；尺寸只用已确认值",
        avoid: "不统一套洞石展台，不把道具或房间尺寸当商品事实",
    },
    general: {
        key: "general",
        reason: "用途尚不明确时先展示可见轮廓与真实细节",
        styles: ["fresh", "editorial", "warm", "vivid"],
        layouts: ["cutout", "macro", "editorial", "grid", "scene"],
        compositions: ["window", "macro", "sidebar", "mosaic", "ribbon", "left"],
        scenes: "用途明确时安排真实使用；未知时用无道具静物与可见局部",
        avoid: "不假装识别未知用途，不编买家动机或功能",
    },
};

const MEDICAL_PRODUCT_PATTERN = /医用|医疗器械|械字号|[一二三]类医疗|敷料|创面|伤口|冷敷贴|退热贴|敷贴|理疗贴|护理凝胶|药膏|消毒液|无菌敷|医疗护理|创可贴|雾化器|血压计|助听器|外科口罩|medical\s*(?:device|dressing|patch|mask)/i;
const SUPPLEMENT_PRODUCT_PATTERN = /保健品|保健食品|膳食营养|膳食补充|营养补充|维生素|钙片|钙铁锌|软骨素|氨糖|益生菌|鱼油|叶黄素|叶酸|蛋白粉|胶原蛋白肽|营养软糖|口服液|补钙|补铁|supplement/i;
const PET_PRODUCT_PATTERN = /宠物|猫粮|狗粮|猫砂|猫条|狗零食|冻干(?:猫|狗)|宠物玩具|猫爬架|宠护|体外驱虫|体内驱虫|宠物驱虫|猫用|犬用/i;
const PET_CARE_PATTERN = /驱虫|滴剂|宠护|耳漂|洗耳|宠物药|消炎|除螨喷雾|兽用/i;
const SPECIAL_COSMETIC_PATTERN = /美白|祛斑|淡斑|防脱|育发|生发|特殊用途化妆品|特妆|私密护理|私密洗液|女性护理液|祛痘/i;
const FRESH_FOOD_PATTERN = /生鲜|冷冻|冰鲜|鲜活|水产|海鲜|鱿鱼|生肉|鲜肉|冷链|鲜虾|活鱼|大闸蟹|贝类/i;
const BEVERAGE_GIFT_PATTERN = /白酒|酱香|浓香型|红酒|葡萄酒|威士忌|黄酒|洋酒|龙井|绿茶|红茶|乌龙茶|普洱|铁观音|白茶|茶叶|西洋参|人参|花胶|燕窝|冬虫夏草|滋补礼盒|传统滋补/i;
const SOLID_BEAUTY_PATTERN = /口红|唇膏|唇泥|哑光|雾面|散粉|粉饼|眼影|眉笔|腮红|修容|高光盘|防晒霜|防晒棒/i;

type ProductHint = Partial<Pick<StudioProduct, "name" | "dossier" | "brief" | "sellerNotes">>;

function productSignalText(product: ProductHint) {
    const dossier = product.dossier;
    const factText = (dossier?.facts || []).filter(studioFactUsable).map((fact) => `${fact.label} ${fact.value}`);
    return [product.name, dossier?.name, dossier?.category, dossier?.summary, product.brief?.productType, product.sellerNotes, ...factText].filter(Boolean).join(" ");
}

export function isStudioMedicalProduct(product: ProductHint): boolean {
    return product.dossier?.family === "medical" || MEDICAL_PRODUCT_PATTERN.test(productSignalText(product));
}

export function isStudioSupplementProduct(product: ProductHint): boolean {
    return !isStudioMedicalProduct(product) && (product.dossier?.family === "supplement" || SUPPLEMENT_PRODUCT_PATTERN.test(productSignalText(product)));
}

export function isStudioPetProduct(product: ProductHint): boolean {
    return product.dossier?.family === "pet" || PET_PRODUCT_PATTERN.test(productSignalText(product));
}

export function isStudioPetCareProduct(product: ProductHint): boolean {
    const text = productSignalText(product);
    return isStudioPetProduct(product) && PET_CARE_PATTERN.test(text);
}

export function isStudioSpecialCosmeticProduct(product: ProductHint): boolean {
    return !isStudioMedicalProduct(product) && SPECIAL_COSMETIC_PATTERN.test(productSignalText(product));
}

export function isStudioFreshFoodProduct(product: ProductHint): boolean {
    return FRESH_FOOD_PATTERN.test(productSignalText(product));
}

export function isStudioBeverageGiftProduct(product: ProductHint): boolean {
    return !isStudioSupplementProduct(product) && BEVERAGE_GIFT_PATTERN.test(productSignalText(product));
}

export function isStudioSolidBeautyProduct(product: ProductHint): boolean {
    return SOLID_BEAUTY_PATTERN.test(productSignalText(product));
}

export function studioDesignProfile(product: DesignProduct): DesignProfile {
    const dossier = product.dossier;
    const audienceFacts = (dossier?.facts || []).filter((fact) => studioFactUsable(fact) && /人群|年龄|适用/.test(fact.label)).map((fact) => fact.value);
    const answers = (product.brief?.prep?.asks || []).filter((ask) => /谁|人群|年龄|多大/.test(ask.question)).flatMap((ask) => [...ask.picked, ask.note]);
    const text = [product.name, dossier?.name, dossier?.category, product.brief?.productType, product.brief?.audience, ...audienceFacts, ...answers].filter(Boolean).join(" ");
    const family = dossier?.family;
    // 医用与保健品的专业合规调性高于童趣糖果色（如儿童医用退热贴、孕期叶酸片）。
    if (isStudioMedicalProduct(product)) return PROFILES.medical;
    if (isStudioSupplementProduct(product)) return PROFILES.supplement;
    if (family === "baby-toys" || /儿童|孩子|宝宝|婴幼|童装|童鞋|小学|kids?\b|children|baby\b/i.test(text)) return PROFILES.kids;
    if (isStudioPetProduct(product)) return PROFILES.pet;
    if (/眼镜|镜框|太阳镜|eyewear|glasses/i.test(text)) return PROFILES.eyewear;
    if (family === "jewelry" || /珠宝|首饰|项链|手链|手镯|耳环|耳钉|戒指|吊坠|珍珠|钻戒|腕表|jewelry/i.test(text)) return PROFILES.jewelry;
    if (isStudioBeverageGiftProduct(product)) return PROFILES["beverage-gift"];
    if (family === "electronics" || /耳机|键盘|手机|数码|美容仪|记录仪|headphone|keyboard/i.test(text)) return PROFILES.electronics;
    if (family === "food" || /零食|食品|饮料|咖啡|饼干|生鲜|水产|snack|food/i.test(text)) return PROFILES.food;
    if (family === "beauty" || /护肤|精华|香水|美妆|洗发|口红|彩妆|私密|serum|cosmetic/i.test(text)) return PROFILES.beauty;
    if (["apparel", "bags-shoes"].includes(family || "") || /服装|衬衫|鞋|连衣裙|内衣|冲锋衣|dress|apparel/i.test(text)) return PROFILES.apparel;
    if (family === "home" || /保温杯|陶瓷杯|家具|家居|椅|灯|沙发|锅|四件套|furniture/i.test(text)) return PROFILES.home;
    return PROFILES.general;
}

/** 只有已确认资料才能解锁会暗示性能、材料或作用过程的版式。 */
export function studioEvidenceLayouts(product: StudioProduct, layouts: StudioDetailLayoutId[]) {
    const facts = (product.dossier?.facts || []).filter(studioFactUsable);
    const seller = product.sellerNotes;
    const confirmed = facts.map((fact) => `${fact.label} ${fact.value}`).join(" ") + " " + seller;
    return layouts.filter((id) => {
        if (id === "mechanism") return /原理|作用机制|结构图|剖面|mechanism/i.test(confirmed);
        if (id === "ingredients" || id === "material-board") return facts.some((fact) => fact.group === "material") || /成分|原料|材质/i.test(seller);
        if (id === "data") return /\d/.test(confirmed.replace(/#[0-9a-f]{3,8}\b/gi, ""));
        if (id === "timeline") return facts.some((fact) => fact.group === "usage") || /步骤|用法|操作/i.test(seller);
        return true;
    });
}

/** 候选按购买问题排序，而不是按库的登记顺序抽取。模型仍可在可用目录中另选并说明依据。 */
export function studioDesignKnowledgeLines(product: StudioProduct): string[] {
    const profile = studioDesignProfile(product);
    const layouts = studioEvidenceLayouts(product, profile.layouts);
    return [
        `【商品设计匹配 · ${STUDIO_DESIGN_KNOWLEDGE_VERSION}】这是方法候选，不是商品事实。匹配：${profile.key}；依据：${profile.reason}。`,
        `优先信息版式：${layouts.join("、")}；优先图文骨架：${profile.compositions.map((id) => `${id}（${STUDIO_COMPOSITIONS[id].label}）`).join("、")}。逐屏先写购买问题和已有证据，再选信息表达与图文位置；不按序号轮转固定几种。`,
        `场景与摄影：${profile.scenes}。边界：${profile.avoid}。`,
        `【平面设计标准】${STUDIO_POSTER_DESIGN_RULE}`,
        `【首屏与海报构成】${STUDIO_HERO_DESIGN_RULE}`,
        `【文案与版面策划】${STUDIO_EDITORIAL_DESIGN_RULE}`,
        "色彩判断：商品本色、背景主色、强调色分别考虑。灰色镜腿或透明镜片是商品颜色，不代表整套背景应该灰；按人群与品牌方向选择背景，用明度与色相差展示真实轮廓。给出背景主色、辅助色、文字色的色名与 HEX，并说明各自作用。",
        "先遵守白底与无字等平台硬规则。卖家明确选择的质感、参考同款、已选方向和本次调整优先；候选不得覆盖用户锁定的设计。designAnalysis 说明实际证据、所选版式及未选其他套路的原因。",
    ];
}

/** 不暗中把模型色板改掉；无明确锁定时拒绝不适合儿童、医用或保健营养商品的自动方向，错误直接回到策划界面。 */
export function studioAutoColorIssue(product: StudioProduct, design: { style?: string; styleId?: string; palette?: { hex: string }[] }): string | undefined {
    const prep = product.brief.prep;
    const profileKey = studioDesignProfile(product).key;
    if (product.style !== "auto" || product.brief.outputType === "white" || !["kids", "medical", "supplement"].includes(profileKey) || product.brief.sameLayout || prep?.directions.some((direction) => direction.id === prep.picked)) return;
    const request = `${product.brief.extra} ${product.brief.planNote}`;
    const style = design.style || "";
    const colors = [...(design.palette?.map((color) => color.hex) || []), ...(style.match(/#[0-9a-f]{6}\b/gi) || [])];
    if (profileKey === "medical" || profileKey === "supplement") {
        if (/暗场|暗调|深色|深蓝|黑底|午夜蓝/i.test(request) && !/(?:不要|不用|避免|拒绝|别用|去掉)[^。；\n]{0,12}(?:暗场|暗调|深色|深蓝|黑底|午夜蓝)/.test(request)) return;
        const darkHex = (hex: string) => {
            const channels = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
            return Math.max(...channels) < 105;
        };
        const hasBrightHex = colors.some((hex) => !darkHex(hex));
        const darkPalette = colors.length > 0 && !hasBrightHex;
        if (darkPalette || /暗场|暗黑|深黑|纯黑|午夜蓝|深蓝发光|霓虹|荧光/i.test(style) || ["noir", "tech"].includes(design.styleId || ""))
            return `${profileKey === "medical" ? "医用" : "保健营养"}商品的自动策划给出了深暗或发光色板，缺少明亮洁净的专业感。请重新策划；如需暗调风格，请明确选定质感或补充要求`;
        return;
    }
    if (/灰|银|黑白|暗调|极简|冷调|冷色/i.test(request) && !/(?:不要|不用|避免|拒绝|别用|去掉)[^。；\n]{0,12}(?:灰|银|黑白|暗调|极简|冷调|冷色)/.test(request)) return;
    const colorful =
        colors.some((color) => {
            const channels = [1, 3, 5].map((start) => Number.parseInt(color.slice(start, start + 2), 16));
            return Math.max(...channels) > 100 && Math.max(...channels) - Math.min(...channels) > 26;
        }) || /黄|橙|粉|珊瑚|糖果|草绿|天空蓝|薄荷|杏色/.test(style);
    if (!colorful && (colors.length >= 2 || /灰白|黑白|冷灰|冷银|暗场/.test(style) || ["mist", "pure", "noir", "tech"].includes(design.styleId || "")))
        return "儿童商品的自动策划给出了灰白或暗场色板，缺少适合人群的色彩。请重新策划；如需此风格，请明确选定质感或补充要求";
}

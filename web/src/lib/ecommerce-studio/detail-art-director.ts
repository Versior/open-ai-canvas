import type { StudioCategoryFamily, StudioProduct, StudioShot, StudioShotRole } from "./types";
import { isStudioBeverageGiftProduct, isStudioFreshFoodProduct, isStudioMedicalProduct, isStudioPetCareProduct, isStudioSolidBeautyProduct, isStudioSupplementProduct } from "./design-knowledge";

/**
 * 全品类通用·极简大片审美点燃器。
 * 设计哲学：
 * - 极短、纯正向、零 PPT 框线约束；把美术、排版、艺术字与视觉特效的完整创作权还给图片模型。
 * - 只做两件最关键的事：① 按商品自身主色定统一 Tone-on-Tone 品牌色系，避免整套画风割裂；
 *   ② 逐屏自然变换全画幅商业广告镜头视角与光影氛围，防止多屏构图撞脸。
 */

export type StudioScreenArtCue = {
    id: string;
    palette: string;
    mood: string;
    ground: string;
    groundHex: string;
};

type TonePalette = {
    name: string;
    /** 整条长卷贯穿一致的母版底布描述（各屏上下缘柔和汇入此底色，避免每屏切块拼接） */
    ground: string;
    /** 母版底布参考十六进制色值 */
    groundHex: string;
    /** 首屏/主视觉高定影棚（浅色商品用空气感柔渐变，深色商品才用深邃高级暗棚，绝不发闷老气） */
    heroStage: string;
    /** 亮调极简建筑空间 */
    light: string;
    /** 微距/层次过渡空间（柔和克制，与整套浑然一体） */
    accentStage: string;
    /** 现代自然光生活空间 */
    lifestyle: string;
};

const AIRFLOW_PATTERN = /吹风|风筒|风扇|空气循环|净化|吸尘|除螨|干发|卷发|直发/i;
// 仅限真正有流动液态表现的品类，排除干茶叶（龙井/绿茶等）与固体彩妆。
const LIQUID_PATTERN = /精华液|爽肤水|化妆水|卸妆水|卸妆油|香水|洗发水|沐浴露|洁面液|饮料|矿泉水|果汁|咖啡液|喷雾|保湿水|玻尿酸原液/i;
const AUDIO_TECH_PATTERN = /耳机|音箱|键盘|鼠标|手表|充电|相机|投影|手机|电脑|美容仪|剃须|电动牙刷|家电|数码|灯|记录仪/i;
const FASHION_PATTERN = /眼镜|墨镜|衬衫|外套|连衣裙|鞋|包|首饰|项链|耳环|穿搭|服装|围巾|帽|表|内衣|冲锋衣/i;

/** 识别策划已经指定了明确生活/户外/穿搭场景，避免棚拍模板与其正面打架。 */
const EXPLICIT_ENV_PATTERN = /街角|街头|户外|街道|马路|公园|校园|玄关|客厅|卧室|书房|浴室|厨房|餐桌|办公|通勤|咖啡|阳台|长凳|地板|地砖|窗边|日光|穿搭|上脚|上身|长裤|九分裤|牛仔裤|外套|针织|托特包|出行|周末|居家/i;
/** 识别策划明确要求对比/分屏并置，确保直接按对比关系落地。 */
const EXPLICIT_COMPARE_PATTERN = /左右分栏|分屏对比|并置|两种穿法|对比|前后对比|差异/i;

function primaryColorText(product: Pick<StudioProduct, "name" | "brief" | "dossier">): string {
    const facts = product.dossier?.facts || [];
    // 优先取外观主色事实（排除包装、线缆、吊牌等次要部位干扰整套色板）
    const primaryColors = facts
        .filter((fact) => fact.group === "appearance" && /(?:颜色|主色|配色|色系)/.test(fact.label) && !/包装|盒|袋|线|吊牌|标签|字/.test(fact.label))
        .map((fact) => fact.value)
        .join(" ");
    if (primaryColors.trim()) return primaryColors;
    const appearance = facts
        .filter((fact) => fact.group === "appearance" && !/包装|盒|袋|线|吊牌|标签/.test(fact.label))
        .map((fact) => `${fact.label}${fact.value}`)
        .join(" ");
    if (appearance.trim()) return appearance;
    return [product.name, product.dossier?.name, product.brief.productType].filter(Boolean).join(" ");
}

function productTonePalette(product: Pick<StudioProduct, "name" | "brief" | "dossier">): TonePalette {
    if (isStudioMedicalProduct(product) || isStudioPetCareProduct(product)) {
        return {
            name: "临床极净冷白与极浅医疗蓝统一同色系",
            ground: "极净临床冷白微医疗雾蓝底布",
            groundHex: "#F4F8FC",
            heroStage: "极净临床冷白与极浅医疗雾蓝柔光棚拍台面（明亮洁净、大留白呼吸感，绝不使用深蓝暗场或发光光晕）",
            light: "极净临床冷白哑光台面与柔和自然漫射光空间",
            accentStage: "极浅冷灰白与浅医疗蓝微距棚拍（通透清晰、真实质感，严禁切深色背景）",
            lifestyle: "明亮干净的现代居家洗漱台或自然光护理空间",
        };
    }
    if (isStudioSupplementProduct(product)) {
        return {
            name: "洁净柔白与浅暖米白专业营养同色系",
            ground: "纯净柔暖米白底布",
            groundHex: "#FAF8F4",
            heroStage: "明亮洁净的柔白与极浅暖米灰自然光棚拍台面（专业克制、大留白呼吸感，严禁深黑暗场与能量光晕）",
            light: "极净柔白哑光台面与自然窗光空间",
            accentStage: "浅米白与柔雾浅灰微距棚拍（真实还原瓶身与剂型细节，严禁透明气泡悬浮）",
            lifestyle: "明亮通透的现代居家餐桌或晨间自然光空间",
        };
    }
    if (isStudioBeverageGiftProduct(product)) {
        return {
            name: "温润宣纸白与浅砂岩东方雅致同色系",
            ground: "温润宣纸米白底布",
            groundHex: "#F8F5EF",
            heroStage: "温润宣纸白与极浅暖砂岩柔光棚拍台面（雅致克制、大留白呼吸感）",
            light: "温润浅砂岩与哑光木石建筑空间",
            accentStage: "浅暖岩灰与柔光微距棚拍（真实呈现礼盒、器皿或干茶干货细节）",
            lifestyle: "清雅自然的现代茶席或中式雅致居家空间",
        };
    }
    const text = primaryColorText(product);
    const brightSurface = /纯白|奶白|米白|象牙白|浅白|白色/.test(text);

    if (/薄荷|浅绿|雾绿|抹茶|青绿|豆绿|牛油果|森绿|绿/.test(text)) {
        return {
            name: "清透雾青白与浅森雾绿空气感同色系",
            ground: "清透极浅雾青白底布",
            groundHex: "#F3F8F6",
            heroStage: "冷玉石白与极浅雾青灰交融的空气感高定柔渐变影棚（清透轻盈、大留白呼吸感，绝不发暗沉闷）",
            light: "冷玉石白与极浅雾青灰哑光建筑空间",
            accentStage: "浅雾青灰至柔和鼠尾草灰渐变微距影棚（通透高级、细腻明暗过渡，绝不深暗沉闷）",
            lifestyle: "清透现代浅灰白晨光空间",
        };
    }
    if (/粉|樱花|玫|桃|珊瑚|蔷薇|紫|薰衣草|丁香/.test(text)) {
        return {
            name: "柔雾奶白与浅粉灰空气感同色系",
            ground: "柔雾奶油浅白底布",
            groundHex: "#FAF5F4",
            heroStage: "奶油玉白与极浅柔雾粉灰交融的空气感高定柔渐变影棚（清透柔美、大留白呼吸感）",
            light: "奶油玉石与柔雾浅灰建筑空间",
            accentStage: "浅烟雾粉灰渐变微距影棚（柔和高级、层次通透）",
            lifestyle: "清透柔和的现代漫射光空间",
        };
    }
    if (/蓝|雾蓝|天蓝|海蓝|藏青|靛|冰蓝|青/.test(text)) {
        return {
            name: "冰川冷白与浅雾蓝空气感同色系",
            ground: "极浅冰川冷白底布",
            groundHex: "#F4F7FB",
            heroStage: "冰川冷白与极浅雾灰蓝交融的空气感高定柔渐变影棚（清澈高级、大留白呼吸感）",
            light: "冰川冷白与浅银灰建筑空间",
            accentStage: "浅雾钢蓝至冰灰渐变微距影棚（静谧通透、细腻质感）",
            lifestyle: "通透北欧极简冷灰白空间",
        };
    }
    // 深黑商品用浅银灰/极净冷白高反差明亮影棚衬托轮廓，避免黑货糊进黑底；纯白金属件同样不落暗棚。
    if (!brightSurface && /黑|曜石|炭|深灰|枪灰/.test(text)) {
        return {
            name: "极净冷白与浅银灰高反差质感同色系",
            ground: "极净冷白浅银灰底布",
            groundHex: "#F4F5F7",
            heroStage: "极净冷白至浅冷银灰柔和渐变影棚（高明度洁净背景精准衬托深色商品清晰轮廓与材质细节，不闷不糊）",
            light: "极净冷白石膏与浅冷银灰建筑空间",
            accentStage: "浅冷银灰至柔雾灰渐变微距影棚（立体柔和侧光拉出真实纹理层次，避免黑底吞噬边缘）",
            lifestyle: "利落明亮的现代建筑灰白空间",
        };
    }
    if (/红|酒红|橙|橘|棕|咖|金|香槟|琥珀|木/.test(text)) {
        return {
            name: "暖玉奶白与浅陶香槟高定同色系",
            ground: "温润浅暖玉奶白底布",
            groundHex: "#F9F6F1",
            heroStage: "温润奶白与极浅香槟暖灰交融的高定柔渐变影棚（奢雅通透、大留白呼吸感）",
            light: "温润砂岩米白建筑空间",
            accentStage: "浅暖岩灰至柔陶灰渐变微距影棚（细腻暖金轮廓高光）",
            lifestyle: "高定酒店级现代暖灰石材空间",
        };
    }
    return {
        name: "极净玉石白与浅雾灰空气感同色系",
        ground: "极净玉石白底布",
        groundHex: "#F7F8FA",
        heroStage: "玉石冷白与极浅雾岩灰交融的空气感高定柔渐变影棚（清透高级、大留白呼吸感）",
        light: "玉石冷白与浅雾灰建筑空间",
        accentStage: "浅雾岩灰渐变微距影棚（细腻立体光影层次，绝不沉闷）",
        lifestyle: "高级现代极简自然光空间",
    };
}

/** 整条详情长卷共享的母版底布信息，供策划、提示词与像素融合共用。 */
export function studioDetailCanvasGround(product: Pick<StudioProduct, "name" | "brief" | "dossier">) {
    const palette = productTonePalette(product);
    return { name: palette.name, ground: palette.ground, groundHex: palette.groundHex };
}

/**
 * 全套字体家族与字色母版锁：彻底避免同一套详情页第 1 屏宋体、第 2 屏黑体乱跳，建立一线旗舰店品牌识别度。
 */
export function studioDetailTypographyLock(product: Pick<StudioProduct, "name" | "brief" | "dossier">): string {
    if (isStudioMedicalProduct(product) || isStudioSupplementProduct(product) || isStudioPetCareProduct(product)) {
        return "全套统一字体系统：端正利落的现代无衬线中文黑体（主标题中粗、副标与说明细常规，主字色深墨蓝灰 #1E2A38、次字色中灰 #5A6778），全套所有屏严禁混换宋体或手写艺术字";
    }
    const family: StudioCategoryFamily = product.dossier?.family || "generic";
    if (family === "jewelry" || family === "beauty" || isStudioBeverageGiftProduct(product)) {
        return "全套统一字体系统：高定优雅现代细衬线（宋体）主标题搭配极简清晰无衬线副标/说明（主字色深炭灰 #23262B、次字色柔灰 #646B75），全套所有屏保持同一字体家族与字重比例，严禁跨屏切换字体";
    }
    if (family === "electronics" || family === "home" || family === "bags-shoes" || family === "apparel") {
        return "全套统一字体系统：现代克制杂志无衬线黑体（主标题干净利落、副标清晰细腻，主字色深炭黑 #1D2025、次字色柔灰 #5E6570），全套所有屏保持同一字体家族与字阶比例，严禁跨屏乱换字体";
    }
    return "全套统一字体系统：清晰克制的现代中文排版（主副字阶对比明确、主字色深炭灰、次字色中性灰），全套所有屏严格沿用同一套字体家族与字重，严禁跨屏混用不同字体";
}

/**
 * 跨屏错位版式编排器：打破 AI 详情页「每一屏都是顶部居中 8 个大字 + 下方一张图」的机械拼接节拍，
 * 让连续长卷呈现一线旗舰店杂志级的视觉呼吸与非对称阅读流。
 */
export function studioScreenFlowPlacement(shot: Pick<StudioShot, "role" | "screenIndex" | "screenCount">): string {
    const index = Math.max(1, shot.screenIndex ?? 1);
    const total = shot.screenCount ?? 1;
    const role = shot.role;
    if (index === 1 || role === "detail-hero" || role === "detail-campaign") {
        return "本屏排版落位（旗舰首屏）：通透清澈的商业大片视觉（拒绝灰蒙蒙白雾感），上方舒展留白区排大气主标题 + 1 句直击卖点的具体副标，下方饱满呈现高质感商品主视觉与真实光影反射";
    }
    if (role === "detail-spec" || role === "detail-size" || role === "detail-package") {
        return "本屏排版落位（规格实证屏）：采用一线天猫旗舰店级左图右表或上下清爽网格排版（纯白/极浅统一底纸 + 极细发丝分隔线，严禁丑陋圆角白框卡片），把已确认材质、尺寸、调节方式或规格要点清晰放大列出，手机端一眼读懂";
    }
    if (role === "detail-closing" || (total >= 4 && index === total)) {
        return "本屏排版落位（收尾信息屏）：采用旗舰店级「商品清晰实拍 + 极简对齐规格参数清单」组合版面（如产品信息栏 + 2–4 条已确认核心材质/规格/调节要点，字号清晰易读），稳重收束整卷，不要再做空泛氛围海报";
    }
    if (role === "detail-model" || role === "detail-scene" || role === "detail-seeding") {
        return index % 2 === 0
            ? "本屏排版落位（时尚杂志实拍屏）：把高质感真实生活/穿搭摄影以大留白画册构图自然嵌入全套统一浅底纸上（或左侧/左下留白左对齐排主标题 + 1 行具体体验副标），人物姿态自然高级、光影通透立体，绝不画成四周糊满白雾的孤立断手"
            : "本屏排版落位（时尚杂志实拍屏）：通透自然的时尚生活大片，文案错位落于右侧或右下干净留白区（主标题 + 1 行具体场景说明），画面明暗立体、质感真实，与上一屏版式左右错开";
    }
    if (role === "detail-closeup" || role === "detail-material") {
        return index % 2 === 1
            ? "本屏排版落位（高锐度细节拆解屏）：超大尺度锐利微距（可采用错落主次双景或大微距配极简 0.5px 细线短注，无丑白框），把核心工艺与材质光泽拍得清透锋利，让买家一眼看清做工"
            : "本屏排版落位（多角度工艺展示屏）：高锐度微距主体占据视觉重心，文案落于对侧或下方干净留白区，用具体材质与工艺词讲清实证，拒绝雾蒙蒙平光";
    }
    const rotation = [
        "本屏排版落位（左侧非对称画册）：文案避开最顶边，落于左侧干净留白区左对齐（主标题 + 1 句具体实证副标），右侧舒展呈现通透立体主体",
        "本屏排版落位（高反差下沉留白）：上半幅以精致留白呼吸感展开主体大片，文案稳重收束在下方统一底纸留白区，彻底消除连续顶标题的拼图节奏",
        "本屏排版落位（右侧非对称画册）：通透摄影主体偏左展开，文案落于右侧干净留白区，形成流畅的 Z 字形旗舰店长卷阅读动线",
    ];
    return rotation[(index - 2) % rotation.length];
}

function heroSignatureFx(product: Pick<StudioProduct, "name" | "brief" | "dossier">): string {
    if (isStudioMedicalProduct(product) || isStudioPetCareProduct(product)) return "伴随干净克制的柔和棚拍自然光与清晰接触阴影，严禁发光光晕、3D 悬浮水滴或透明面具线稿";
    if (isStudioSupplementProduct(product)) return "伴随明亮均匀的自然柔光与清晰接触阴影，严禁能量光晕、透明悬浮气泡或热菜油光";
    if (isStudioFreshFoodProduct(product)) return "伴随洁净清透的自然冷白光，真实还原原物色泽与鲜度形态，严禁添加热气、油光或熟食特效";
    if (isStudioBeverageGiftProduct(product)) return "伴随温润克制的东方柔和侧光与干净接触阴影，不加流动水波或亮橙零食特效";
    const family: StudioCategoryFamily = product.dossier?.family || "generic";
    const text = [product.name, product.brief.productType, product.dossier?.category, product.dossier?.name].filter(Boolean).join(" ");
    if (AIRFLOW_PATTERN.test(text)) return "伴随克制通透的轻盈自然光影与清晰边缘轮廓光";
    if (family === "jewelry" || isStudioSolidBeautyProduct(product)) return "伴随细腻受控的渐变侧光高光与柔和接触阴影，不加流动水波或彩虹光晕";
    if (!/儿童|宝宝|婴儿/.test(text) && LIQUID_PATTERN.test(text)) return "伴随清透柔和的水光光泽与干净通透背光";
    if (family === "electronics" || AUDIO_TECH_PATTERN.test(text)) return "伴随受控工业设计边缘高光与稳定台面接触阴影，不画虚假悬浮或拆机透视";
    if (family === "apparel" || family === "bags-shoes" || FASHION_PATTERN.test(text)) return "伴随自然干净的商业棚拍斜射光影与清晰面料纹理";
    if (family === "food") return "伴随真实温暖的侧逆自然光影与清晰食材肌理";
    return "伴随干净克制的柔和侧光与清晰接触阴影";
}

/**
 * 为全品类商品的每一屏生成极简（~60 字）、无框、纯正向且绝不与本屏策划打架的商业广告美学提示。
 * - 当本屏策划已明确指定生活/户外/穿搭场景或对比结构时，严格服从本屏策划环境，绝不硬拽回棚拍或错误手持姿势；
 * - 其余静物/主视觉/微距屏按整套同色系自然变换明暗与视角，把排版、艺术字与特效全权交给图片模型自由设计。
 */
export function studioScreenArtCue(
    product: Pick<StudioProduct, "name" | "brief" | "dossier">,
    shot: Pick<StudioShot, "role" | "screenIndex" | "screenCount"> & Partial<Pick<StudioShot, "displayContent" | "visual" | "visualBeat" | "purchaseQuestion">>,
): StudioScreenArtCue {
    const palette = productTonePalette(product);
    const index = Math.max(1, shot.screenIndex ?? 1);
    const total = shot.screenCount ?? 1;
    const role: StudioShotRole = shot.role;
    const paletteLine = `全套保持【${palette.name}】高级品牌统一感`;
    const planText = [shot.displayContent, shot.visual, shot.visualBeat, shot.purchaseQuestion].filter(Boolean).join(" ");
    const hasExplicitEnv = EXPLICIT_ENV_PATTERN.test(planText);
    const hasExplicitCompare = role === "detail-compare" || EXPLICIT_COMPARE_PATTERN.test(planText);
    const regulatedCare = isStudioMedicalProduct(product) || isStudioSupplementProduct(product) || isStudioPetCareProduct(product);

    const baseCues: { id: string; mood: string }[] = regulatedCare
        ? [
              { id: "hero-cinematic", mood: `专业洁净商业主视觉，${palette.heroStage}，包装主体端正清晰，${heroSignatureFx(product)}，克制留白、明亮可信` },
              { id: "dynamic-angle", mood: `明亮专业商业棚拍，${palette.light}，干净利落的平视或微俯视角，柔和自然光呈现真实包装与材质结构，严禁切深蓝暗场或发光特效` },
              { id: "macro-craft", mood: `清晰细节实拍特写，${palette.accentStage}，均匀柔和侧光如实呈现表面纹理与印字细节，不加 3D 水滴、气泡或光晕` },
              { id: "editorial-model", mood: `明亮干净的规范使用示范摄影，${palette.lifestyle}，人物或手部自然干净、动作符合说明书规范用法，不画症状或虫害焦虑特写` },
              { id: "editorial-scene", mood: `明亮洁净的居家使用空间摄影，${palette.lifestyle}，真实呈现日常取用或护理收纳场景，光线通透统一` },
              { id: "architectural-still", mood: `极净台面信息静物摄影，${palette.light}，主体与清晰信息留白分区明确，明亮克制、无深色暗场与波浪装饰` },
              { id: "mirror-minimal", mood: `洁净清单棚拍，${palette.light}，包装与已确认配件/内物整齐呈现，柔光干净阴影，绝不虚构悬浮特效` },
              { id: "gallery-finale", mood: `明亮留白收尾信息页，${palette.light}，清晰承载规格、适用与注意事项，与前屏保持同一明亮色温` },
              { id: "editorial-compare", mood: `清晰分区对照页，${palette.light}，用干净浅色两栏直接呈现差异要点，光线与色温与全套统一，严禁切深蓝暗场` },
          ]
        : [
              // 0: 首屏旗舰主视觉
              {
                  id: "hero-cinematic",
                  mood: `美术馆级旗舰广告主视觉，${palette.heroStage}，优雅舒展视角，${heroSignatureFx(product)}，克制留白、通透高级`,
              },
              // 1: 动态斜角悬置商业棚拍
              {
                  id: "dynamic-angle",
                  mood: `全画幅商业广告棚拍，${palette.light}，以立体斜角、俯拍或腾空错位构图打破原图平放角度，雕塑侧光拉出细腻体积与通透光影`,
              },
              // 2: 高定微距材质光影
              {
                  id: "macro-craft",
                  mood: `高定微距特写大片，${palette.accentStage}，精准柔和侧光掠过核心细节表面打出真实材质肌理与浅景深，主体饱满`,
              },
              // 3: 电影剧照级真实人物穿戴/交互大片（严格按品类真实用法落地，绝不硬塞手持模板）
              {
                  id: "editorial-model",
                  mood: hasExplicitEnv
                      ? `高端杂志电影剧照，忠实还原策划里的真实生活/户外环境与自然侧逆光，按商品真实穿戴或使用方式自然呈现人物互动，克制高级、无镜中倒影穿帮`
                      : `高端杂志电影剧照，${palette.lifestyle}，清透自然侧逆光与松弛真实人物穿戴或使用状态，无镜中倒影穿帮`,
              },
              // 4: 真实空间氛围/搭配静物大片（服从策划环境，不与人物屏撞机位）
              {
                  id: "editorial-scene",
                  mood: hasExplicitEnv ? `高端生活杂志空间大片，完整呈现策划里的真实环境、搭配物件与自然光影氛围，构图开阔松弛、与前后屏景别明显拉开` : `高端生活杂志空间大片，${palette.lifestyle}，以开阔松弛的环境层次与搭配关系烘托商品日常融入感`,
              },
              // 5: 高角度建筑硬光静物大片
              {
                  id: "architectural-still",
                  mood: `极简建筑光影静物大片，${palette.light}，高角度俯拍或立体错落构图，利落斜射光影切割与大幅高级留白`,
              },
              // 6: 柔雾镜面层次广告片
              {
                  id: "mirror-minimal",
                  mood: `轻奢镜面悬浮广告片，${palette.light}配微反射柔和倒影与丝滑轮廓光，画面空灵通透有纵深`,
              },
              // 7: 美术馆级极简收官（若末屏本身策划了户外/生活场景，顺应其真实环境收束而非硬拽回石膏棚拍）
              {
                  id: "gallery-finale",
                  mood: hasExplicitEnv
                      ? `杂志级大幅留白收官大片，完全顺应本屏策划的真实自然场景与光影收束整套视觉，构图舒展且视角与前屏明显错开`
                      : `美术馆级极简留白收官海报，${palette.light}柔渐变背景，商品立体错位陈列与柔和长影，明暗和视角与首屏明显错开`,
              },
              // 8: 纯净对比/并置大片
              {
                  id: "editorial-compare",
                  mood: `高定杂志级视觉对比构成，用一眼可辨的清晰左右/上下对比画面直接呈现策划里的两种状态差异，光线统一、克制留白`,
              },
          ];

    const cues: StudioScreenArtCue[] = baseCues.map((cue) => ({ ...cue, palette: paletteLine, ground: palette.ground, groundHex: palette.groundHex }));

    const [hero, dynamicAngle, macroCraft, editorialModel, editorialScene, architecturalStill, mirrorMinimal, finale, compareEditorial] = cues;
    if (index === 1 || role === "detail-hero" || role === "detail-campaign") return hero;
    if (role === "detail-closing" || (total >= 4 && index === total)) return finale;
    if (hasExplicitCompare) return compareEditorial;
    if (role === "detail-model") return editorialModel;
    if (role === "detail-scene" || role === "detail-collocation" || role === "detail-seeding" || hasExplicitEnv) return editorialScene;
    if (role === "detail-closeup" || role === "detail-material") {
        const macroPool = [macroCraft, mirrorMinimal, dynamicAngle];
        return macroPool[(index - 2) % macroPool.length];
    }
    const middlePool = [dynamicAngle, architecturalStill, macroCraft, mirrorMinimal];
    return middlePool[(index - 2) % middlePool.length];
}

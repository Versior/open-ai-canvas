import { modelCapabilityConfigFor } from "@/lib/model-capabilities";
import { selectableModelsByCapability, type AiConfig } from "@/stores/use-config-store";
import { studioHeroLanguages, studioHeroPlatforms, studioMeshStyles, studioTools, type StudioHeroLanguage, type StudioHeroPlatform, type StudioMeshStyle, type StudioType } from "./commerce-studio";
import type { CanvasBatchOperation } from "@/types/canvas";

/** 优先挑选支持看图（视觉理解）的文本模型；若账号仅配了纯文本模型，则回退默认文本模型。 */
export function pickDefaultVisionTextModel(config: AiConfig, preferred?: string): string {
    const models = selectableModelsByCapability(config, "text");
    if (!models.length) return "";
    if (preferred && models.includes(preferred)) return preferred;
    const visionModels = models.filter((m) => (modelCapabilityConfigFor(config, m).text?.references.maxImages ?? 0) > 0);
    if (config.textModel && visionModels.includes(config.textModel)) return config.textModel;
    if (visionModels.length) return visionModels[0];
    if (config.textModel && models.includes(config.textModel)) return config.textModel;
    return models[0];
}

export function formatContextTokens(tokens?: number): string {
    if (!tokens || !Number.isFinite(tokens) || tokens <= 0) return "";
    if (tokens >= 1_000_000) return `${Math.round((tokens / 1_000_000) * 10) / 10}M 上下文`;
    if (tokens >= 1000) return `${Math.round(tokens / 1000)}K 上下文`;
    return `${tokens} tokens`;
}

export type FunctionCopyAssistContext =
    | {
          scene: "studio";
          kind: Exclude<StudioType, "studio-psd">;
          heroLanguage?: StudioHeroLanguage;
          heroPlatform?: StudioHeroPlatform;
          meshStyle?: StudioMeshStyle;
          currentValue?: string;
      }
    | {
          scene: "object-transfer";
          currentValue?: string;
      }
    | {
          scene: "batch-table";
          operation: CanvasBatchOperation;
          currentValue?: string;
      }
    | {
          scene: "detail-notes";
          platform?: StudioHeroPlatform;
          currentValue?: string;
      }
    | {
          scene: "region-edit";
          regionCount: number;
          currentValue?: string;
      }
    | {
          scene: "layer-foregrounds";
          regionCount?: number;
          currentValue?: string;
      };

const BATCH_OP_LABELS: Record<CanvasBatchOperation, string> = {
    try_on: "批量换装（把目标服装自然穿到对应人物身上）",
    model_swap: "批量换模特（保持同款服装不变，切换不同展示模特）",
    pose_variation: "批量换姿势（保持人物与服装不变，迁移参考动作姿势）",
    action_variation: "动作裂变（同一人物按动作序列输出连贯静态关键帧）",
    creative: "创意生图（保留商品或主体核心特征，创作高质感商业视觉）",
    product: "电商创作（统一商业棚拍质感与构图的高转化商品图）",
};

/** 为不同功能节点生成高度精准、可直接落填输入框的文本分析提示词。 */
export function buildFunctionCopyAssistPrompt(ctx: FunctionCopyAssistContext, imageCount: number): string {
    const hasImages = imageCount > 0;
    const visionLead = hasImages
        ? `请仔细观察随附的 ${imageCount} 张参考图，完全依据画面真实可见的商品、材质、图案、版型、人物与环境信息进行分析，严禁编造看不到的价格、折扣或虚假认证。`
        : "当前未附参考图，请结合当前功能目标给出一段简洁、通用、可直接使用的专业中文文案或拍摄指导。";
    const existing = ctx.currentValue?.trim() ? `\n用户当前已写草稿（可在此基础上润色扩写或提炼）：${ctx.currentValue.trim()}` : "";

    if (ctx.scene === "object-transfer") {
        return [
            visionLead,
            "当前功能：「万物迁移」（图1为来源图，图2为目标底图）。",
            "任务：精准识别来源图（图1）中最核心、最值得迁入目标底图的单个主体物件，输出简洁准确的中文物件名称（6–20字，包含颜色、关键图案或款式特征，如：灰色双猫刺绣针织开衫毛衣）。",
            existing,
            "只输出物件名称本身，不要加引号、序号、前缀或任何解释。",
        ]
            .filter(Boolean)
            .join("\n");
    }

    if (ctx.scene === "batch-table") {
        return [
            visionLead,
            `当前功能：「批量创作表」— ${BATCH_OP_LABELS[ctx.operation]}。`,
            "任务：编写一段可直接用作「全局提示词」的中文专业生图指导（35–90字），明确需要锁定的主体/服装外观特征、画面风格、棚拍布光质感与构图要求，并强调不添加无关文字或水印。",
            existing,
            "只输出这一段提示词正文，不要引号、Markdown 或前后解释。",
        ]
            .filter(Boolean)
            .join("\n");
    }

    if (ctx.scene === "detail-notes") {
        const platformName = studioHeroPlatforms[ctx.platform || "taobao"] || "电商平台";
        return [
            visionLead,
            `当前功能：「一键详情页」商品信息提炼（目标平台：${platformName}）。`,
            "任务：提炼这段商品最真实可见的核心信息（品类、颜色、图案工艺、版型亮点、适用季节/场景），整理成一段 30–100 字的精炼中文商品档案摘要，供后续 AI 策划详情页分屏使用。",
            existing,
            "只输出这段摘要正文，不要引号、分点序号或多余客套话。",
        ]
            .filter(Boolean)
            .join("\n");
    }

    if (ctx.scene === "region-edit") {
        return [
            visionLead,
            `当前功能：「局部修改」（已框选 ${Math.max(1, ctx.regionCount)} 处区域）。`,
            "任务：结合原图内容，给出一条清晰具体的中文局部修改建议指令（12–35字，例如：将选区内的图案替换为精致小狗刺绣，保持针织面料纹理与光影自然融合）。",
            existing,
            "只输出修改指令本身，不要引号或额外解释。",
        ]
            .filter(Boolean)
            .join("\n");
    }

    if (ctx.scene === "layer-foregrounds") {
        const countGuide =
            ctx.regionCount && ctx.regionCount > 0
                ? `用户已在图上框选了 ${ctx.regionCount} 处区域，请严格输出 ${ctx.regionCount} 行前景名称与框选逐一对应。`
                : "请识别画面中 2–5 个最适合拆为独立可编辑 PSD 前景图层的核心元素（如商品主体、装饰特写圆标、主标题与卖点文字块、前景道具等），按视觉主次列出。";
        return [
            visionLead,
            "当前功能：「AI 图层拆分（PSD 分层）」。背景底图会自动保留，只需列出要拆出的前景图层名称。",
            `任务：${countGuide}`,
            existing,
            "输出格式：每行只写 1 个简洁准确的中文前景图层名称（4–18字，不要编号、不要符号前缀、不要引号、不要包含「背景底图」、不要重复，也不要输出多余解释）。",
        ]
            .filter(Boolean)
            .join("\n");
    }

    // scene === "studio"
    const tool = studioTools[ctx.kind];
    if (ctx.kind === "studio-hero") {
        const lang = ctx.heroLanguage || "zh-CN";
        const platformName = studioHeroPlatforms[ctx.heroPlatform || "general"] || "通用电商";
        if (lang === "none") {
            return [
                visionLead,
                `当前功能：「卖点主图 · 纯图无字留白」（平台：${platformName}）。`,
                "任务：结合商品气质，写一句 15–45 字的中文视觉氛围与构图方向（如背景色调、材质布景、光线氛围与留白位置），不写文案文字。",
                existing,
                "只输出这一句视觉方向，不要引号或解释。",
            ]
                .filter(Boolean)
                .join("\n");
        }
        const langName = studioHeroLanguages[lang] || "简体中文";
        return [
            visionLead,
            `当前功能：「卖点主图」（平台：${platformName}，文字语言：${langName}）。`,
            `任务：识别商品的真实设计亮点与质感卖点，用「${langName}」提炼一句有高级感和购买欲的短主标题 + 2个核心卖点短词（总长 12–36 字，用「·」分隔，例如：软糯提花针织开衫 · 立体猫猫织花 · 亲肤保暖显瘦）。严禁编造价格、折扣或无关语种。`,
            existing,
            "只输出最终卖点标题短语本身，不要引号、标签名或任何解释。",
        ]
            .filter(Boolean)
            .join("\n");
    }

    const studioGuides: Partial<Record<Exclude<StudioType, "studio-psd">, string>> = {
        "studio-scene": "结合图1商品的品类与气质，构思一个高质感、自然协调的全新商业拍摄场景描述（18–50字，含环境主体、陈列道具、自然光线方向与氛围色调）。",
        "studio-detail": "观察图1服装最值得放大的 1–2 处真实可见工艺亮点（如领口罗纹、拉链门襟、胸前提花织纹、袖口走线），写一句 10–30 字的特写部位指示。",
        "studio-mesh": `结合图1商品和「${studioMeshStyles[ctx.meshStyle || "ghost"]}」形态，写一句 15–40 字的 3D 立体棚拍光影与背景要求（如浅灰渐变背景、突出肩袖立体轮廓与柔光阴影）。`,
        "studio-lineart": "结合图1商品结构，写一句 12–35 字的线稿绘制细节要求（如强调外轮廓、领口、门襟、接缝和主要提花线条，细黑线纯白底）。",
        "studio-expand": "结合图1原图风格，写一句 15–45 字的画外四周自然延展环境描述（延展墙面、地面、柔和光影与留白氛围）。",
        "studio-cutout": "观察图1主体轮廓，写一句 10–30 字的抠图保留范围说明（明确保留的完整主体与细微边缘，去除人物或杂物背景）。",
        "print-extraction": "观察图1印花图案，写一句 10–30 字的印花提取说明（明确保留的核心图形、色彩与细节边缘）。",
        "studio-flatlay": "观察图1服装款式，写一句 12–35 字的平铺整理要求（领口平整、双袖自然对称舒展、下摆平齐、纯白无影底）。",
        "studio-on-model": "结合图1平铺服装风格，写一句 15–45 字的模特气质、穿搭搭配与棚拍场景光线建议。",
        "studio-angles": "结合图1商品材质，写一句 12–35 字的统一棚拍背景与柔和布光说明，确保多角度质感一致。",
    };

    return [
        visionLead,
        `当前功能：「${tool.title}」（${tool.detail}）。`,
        `任务：${studioGuides[ctx.kind] || "写一句 15–45 字的简洁专业中文拍摄/处理要求，包含背景、布光与质感风格。"}`,
        existing,
        "只输出可直接填入输入框的一句话正文，不要引号、序号、前缀或任何多余解释。",
    ]
        .filter(Boolean)
        .join("\n");
}

/** 清洗模型返回，去掉首尾代码块、引号、常见“输出：/建议：”前缀并限制最大长度。 */
export function cleanFunctionCopyAssistOutput(raw: string, maxLength = 120): string {
    const cleaned = raw
        .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[a-z]*\n?/gi, "").replace(/```/g, ""))
        .replace(/^\s*(?:输出|结果|建议|文案|提示词|卖点|物件名称|修改要求)[：:]\s*/i, "")
        .replace(/^["'“”「」『』]+|["'“”「」『』]+$/g, "")
        .replace(/\s*\n+\s*/g, " ")
        .trim();
    return Array.from(cleaned).slice(0, maxLength).join("");
}

/** 清洗 AI 识图输出的多行前景图层名称，保留 1–7 行去重且合规的图层项。 */
export function cleanLayerForegroundsOutput(raw: string, maxLines = 7): string {
    const stripped = raw.replace(/```[\s\S]*?```/g, (block) => block.replace(/```[a-z]*\n?/gi, "").replace(/```/g, ""));
    const seen = new Set<string>();
    const lines: string[] = [];
    for (const part of stripped.split(/\r?\n+/)) {
        const line = part
            .replace(/^\s*(?:[-*•·]|\d+[.)、.]|[（(]\d+[）)]|图层\s*\d+[：:]?)\s*/u, "")
            .replace(/^["'“”「」『』]+|["'“”「」『』]+$/g, "")
            .trim();
        if (!line || line === "背景底图" || line === "背景") continue;
        const normalized = Array.from(line).slice(0, 60).join("");
        if (!normalized || seen.has(normalized)) continue;
        seen.add(normalized);
        lines.push(normalized);
        if (lines.length >= maxLines) break;
    }
    return lines.join("\n");
}

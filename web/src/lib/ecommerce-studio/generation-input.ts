import { DEFAULT_ECOMMERCE_BRIEF } from "@/lib/ecommerce/ecommerce-capabilities";
import { buildEcommerceImageGeneration } from "@/lib/ecommerce/ecommerce-image-generation";
import { imageSizePresets } from "@/lib/image-size-presets";
import { modelCapabilityConfigFor } from "@/lib/model-capabilities";
import type { AiConfig } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import { studioLanguage, studioRunRatio, studioSeamlessDetailEnabled } from "./brief";
import { studioArtworkMaterials } from "./claim-evidence";
import { studioImageRequest } from "./image-options";
import { compileStudioPrompt, compileStudioSeamRepair, renderStudioPrompt, type StudioCompiledPrompt, type StudioCompileInput } from "./prompt-compiler";
import { studioAttemptForOutput, studioPlanOf, studioShotPreview } from "./product";
import { studioPhotoEvidenceId, studioReferencePhotos } from "./reference-selection";
import { studioRunOf } from "./runs";
import type { StudioAttempt, StudioDetailSourceInput, StudioGenerationSource, StudioKnowledgeReceipt, StudioPlanKind, StudioProduct, StudioRun, StudioShot, StudioStylePresetId, StudioStyleWindow, StudioTextMode } from "./types";

export type StudioShotRef = { runId: string } | { planKind: StudioPlanKind };
export type StudioImageEdit = string | { repairSeam: string };
export type StudioLocatedShot = {
    shot: StudioShot;
    pageKind?: StudioPlanKind | "single";
    textMode: StudioTextMode;
    quality: string;
    resolution: string;
    fromForm: boolean;
    styleId?: StudioStylePresetId;
    source?: StudioGenerationSource;
    suite?: StudioRun["suite"];
    knowledgeReceipt?: StudioKnowledgeReceipt;
    candidate?: { index: number; count: number };
    /** 详情页上一屏（供手动精修接边使用，不代表自动开启串行无缝接边）。 */
    previousShot?: StudioShot;
    detailContinuity?: { previous?: StudioShot };
};

export function studioImageSetupBlock(product: Pick<StudioProduct, "photos">, model: string) {
    if (!product.photos.length) return "先上传商品图";
    if (!studioReferencePhotos(product.photos, 1).length) return "至少点亮一张商品图的星标，出图以它为外观依据";
    return model ? "" : "先选择图片模型";
}

function studioTaskMetadataText(value: unknown, max = 240) {
    if (typeof value !== "string") return "";
    return value.replace(/\s+/g, " ").trim().slice(0, max);
}

/**
 * 图片任务的最小页面上下文。商品图片和已编译 prompt 仍是事实来源，
 * 这些字段只让服务端在 worker 里选择对应的视觉知识，不携带固定版式或成品文案。
 */
export function studioImageTaskMetadata(product: StudioProduct, located: StudioLocatedShot, compiled: StudioCompiledPrompt) {
    const source = located.source ? { ...product, ...located.source } : product;
    const category = studioTaskMetadataText(source.brief.productType || source.dossier?.category, 80);
    const productName = studioTaskMetadataText(source.name || source.dossier?.name, 120);
    const materials =
        compiled.knowledgeMaterials ??
        (source.dossier?.facts || [])
            .filter((fact) => ["material", "appearance", "structure"].includes(fact.group) && ["visible", "confirmed"].includes(fact.evidence))
            .map((fact) => `${fact.label} ${fact.value}`)
            .join("；");
    const metadata: Record<string, unknown> = {
        source: "ecommerce-studio",
        studioStep: "image",
        studioPlatform: source.platform,
        ...(productName ? { studioProductName: productName } : {}),
        ...(category ? { studioCategory: category } : {}),
        ...(source.dossier?.family ? { studioFamily: source.dossier.family } : {}),
        ...(materials ? { studioMaterials: studioTaskMetadataText(materials, 240) } : {}),
        ...(located.pageKind ? { studioPlanKind: located.pageKind } : {}),
        ...(typeof located.shot.screenIndex === "number" ? { studioScreenIndex: located.shot.screenIndex } : {}),
        ...(typeof located.shot.screenCount === "number" ? { studioScreenCount: located.shot.screenCount } : {}),
        ...(compiled.studioDetailContract !== undefined ? { studioDetailContract: compiled.studioDetailContract } : {}),
        ...(compiled.useDesignKnowledge ? { studioUseDesignKnowledge: true } : {}),
    };
    const detail = located.pageKind === "detail";
    if (detail && compiled.knowledgeMaterials === undefined) {
        const fields: [string, unknown, number][] = [
            ["studioPurchaseQuestion", located.shot.purchaseQuestion, 320],
            ["studioDisplayContent", located.shot.displayContent, 420],
            ["studioVisualFocus", located.shot.visualFocus, 240],
            ["studioVisualBeat", located.shot.visualBeat, 240],
        ];
        for (const [key, value, max] of fields) {
            const text = studioTaskMetadataText(value, max);
            if (text) metadata[key] = text;
        }
    }
    return metadata;
}

export function studioLocateRunShot(run: StudioRun, index: number): StudioLocatedShot {
    const shot = run.shots[index];
    const pageKind = run.type === "detail-set" ? "detail" : run.type === "main-set" ? "main" : run.type === "template-set" ? run.kind || run.source?.brief.suite?.kind || "detail" : "single";
    const candidates = pageKind === "single" ? run.shots.filter(({ role }) => role === shot.role) : [];
    return {
        shot: pageKind === "single" ? shot : { ...shot, screenIndex: index + 1, screenCount: run.shots.length },
        pageKind,
        ...(run.type === "detail-set" && index > 0 ? { previousShot: run.shots[index - 1] } : {}),
        ...(run.type === "detail-set" && studioSeamlessDetailEnabled(run.source?.brief) ? { detailContinuity: { previous: run.shots[index - 1] } } : {}),
        ...(candidates.length > 1 ? { candidate: { index: candidates.indexOf(shot) + 1, count: candidates.length } } : {}),
        textMode: run.textMode,
        quality: run.quality,
        resolution: run.resolution || "",
        fromForm: true,
        styleId: run.styleId,
        source: run.source,
        suite: run.suite,
        knowledgeReceipt: run.suite?.knowledgeReceipt,
    };
}

export function locateStudioShot(product: StudioProduct, ref: StudioShotRef, shotId: string): StudioLocatedShot | undefined {
    if ("runId" in ref) {
        const run = studioRunOf(product, ref.runId);
        const index = run?.shots.findIndex((item) => item.id === shotId) ?? -1;
        return run && index >= 0 ? studioLocateRunShot(run, index) : undefined;
    }
    const plan = studioPlanOf(product, ref.planKind);
    const index = plan?.shots.findIndex((item) => item.id === shotId) ?? -1;
    if (!plan || index < 0) return undefined;
    return {
        shot: { ...plan.shots[index], screenIndex: index + 1, screenCount: plan.shots.length },
        pageKind: plan.kind,
        textMode: plan.textMode,
        quality: product.brief.quality,
        resolution: product.brief.resolution,
        fromForm: false,
        styleId: plan.styleId,
    };
}

function studioSeamSource(located: StudioLocatedShot, resourceId: string) {
    const previousShot = located.detailContinuity?.previous || located.previousShot;
    const previous = previousShot && studioShotPreview(previousShot);
    if (!previous) throw new Error("上一屏成品不可用，无法精修接边");
    const current = studioShotPreview(located.shot);
    if (current?.resourceId !== resourceId) throw new Error("当前采用的成品已变化，请重新打开整页预览");
    const original = studioAttemptForOutput(located.shot, current.resourceId);
    if (original?.textMode === "overlay") throw new Error("程序排字的历史成品不支持精修接边");
    return { current, previous, original };
}

function addStyleWindow(
    compiled: StudioCompiledPrompt,
    index: number,
    count: number,
    attached: number,
    limits: { maxImages: number; promptMaxChars: number },
    options?: { sameLayout?: boolean; styleRegion?: [number, number]; noText?: boolean; language?: string },
): StudioStyleWindow | undefined {
    if (attached >= limits.maxImages || !Number.isInteger(index) || index < 1 || index > count) return;
    const sources = compiled.styleReferences.flatMap((photo, sourceIndex) => (photo.width && photo.height && photo.width > 0 && photo.height / photo.width > 2.5 ? [{ photo, sourceIndex, height: photo.height / photo.width }] : []));
    if (!sources.length) return;
    const region = options?.styleRegion;
    const sameLayout = Boolean(options?.sameLayout);
    const noText = Boolean(options?.noText);
    const langLabel = options?.language && options.language !== "none" ? studioLanguage(options.language as Parameters<typeof studioLanguage>[0]).name : "目标语言";
    const copySnippet = noText ? "全画面无字纯视觉，不添加任何文字" : `并改写 1–2 行清晰${langLabel}短文案，不出现乱码、糊字或画中画圆窗`;
    const maxChars = limits.promptMaxChars > 0 ? limits.promptMaxChars : 4000;
    const seamlessGuard = compiled.continuity ? "主构图与图文留白参考该局部，但顶底边缘仍服从长卷衔接，柔和融入上一屏底色与全套统一底布，不把异色实景顶死上下边。" : "";
    if (region && sources.length === 1) {
        const source = sources[0];
        const top = Math.max(0, Math.min(0.98, region[0] / 100));
        const bottom = Math.max(top + 0.02, Math.min(1, region[1] / 100));
        const imageIndex = compiled.references.length + compiled.modelReferences.length + source.sourceIndex + 1;
        const text = sameLayout
            ? `图${attached + 1}是图${imageIndex}的设计局部（本屏对应区段）：以图${attached + 1}为构图基准，严格复刻它的主体构图、${noText ? "" : "文字位置与"}留白比例（切勿受图${imageIndex}顶部首屏渐变干扰），只把商品换成当前实拍${noText ? "，" + copySnippet : copySnippet}，不复制其中的商品、品牌、文字或数字。${seamlessGuard}`
            : `图${attached + 1}是图${imageIndex}的设计局部（本屏对应区段）：以图${attached + 1}为本屏的背景色系、洁净度与留白基准（切勿照搬图${imageIndex}顶部首屏渐变背景），保持全画幅一体商业摄影，不贴画中画圆窗、白框卡片或密集小字，不复制其中的商品、品牌、文字或数字。${seamlessGuard}`;
        const layers = [...compiled.layers, { id: "style-region" as const, title: sameLayout ? "本屏同款版式参考" : "设计局部", source: "卖家上传的长图", text }];
        const prompt = renderStudioPrompt(layers);
        if (prompt.length > maxChars) return;
        compiled.layers = layers;
        compiled.prompt = prompt;
        return { sourceResourceId: source.photo.resourceId, top, bottom };
    }
    const position = count > 1 ? (index - 1) / (count - 1) : 0;
    let offset = position * sources.reduce((sum, source) => sum + source.height, 0);
    for (const [ordinal, source] of sources.entries()) {
        if (offset >= source.height && ordinal < sources.length - 1) {
            offset -= source.height;
            continue;
        }
        const span = Math.min(1, 1.5 / source.height);
        const top = Math.min(1 - span, Math.max(0, offset / source.height - span / 2));
        const imageIndex = compiled.references.length + compiled.modelReferences.length + source.sourceIndex + 1;
        const text = sameLayout
            ? `图${attached + 1}是图${imageIndex}的设计局部（本屏对应区段）：以图${attached + 1}为构图基准，严格复刻它的主体构图、${noText ? "" : "文字位置与"}留白比例（切勿受图${imageIndex}顶部首屏渐变干扰），只把商品换成当前实拍${noText ? "，" + copySnippet : copySnippet}，不复制其中的商品、品牌、文字或数字。${seamlessGuard}`
            : `图${attached + 1}是图${imageIndex}的设计局部：以图${attached + 1}为本屏的背景色系、洁净度与图文留白基准（切勿照搬图${imageIndex}顶部首屏渐变背景），保持全画幅一体构图，不贴画中画圆窗或模糊小字，不复制其中的商品、品牌、文字或数字。${seamlessGuard}`;
        const layers = [...compiled.layers, { id: "style-region" as const, title: sameLayout ? "本屏同款版式参考" : "设计局部", source: "卖家上传的长图", text }];
        const prompt = renderStudioPrompt(layers);
        if (prompt.length > maxChars) return;
        compiled.layers = layers;
        compiled.prompt = prompt;
        return { sourceResourceId: source.photo.resourceId, top, bottom: Math.min(1, top + span) };
    }
}

export function compileStudioShot(product: StudioProduct, located: StudioLocatedShot, model: string, config: AiConfig, edit?: StudioImageEdit) {
    const profile = modelCapabilityConfigFor(config, model).image;
    const source = located.source ? { ...product, ...located.source } : product;
    const brief = located.fromForm ? source.brief : { ...source.brief, shooting: "auto" as const, sameLayout: false };
    const repair = typeof edit === "object" ? studioSeamSource(located, edit.repairSeam) : undefined;
    const frame = repair?.current;
    const originalSize = frame?.width && frame.height ? `${frame.width}x${frame.height}` : undefined;
    const originalRatio = originalSize && frame ? (profile && imageSizePresets(profile).find(({ size }) => size === originalSize)?.ratio) || `${frame.width}:${frame.height}` : undefined;
    const ratio = originalRatio || (located.pageKind === "detail" && brief.outputType === "detail-set" ? studioRunRatio(located.shot.role, { ...source, brief }) : located.shot.aspectRatio || located.shot.ratio);
    const request = studioImageRequest(profile, located.quality, ratio, located.resolution);
    const acceptsOriginalSize =
        originalSize &&
        profile?.size.parameter === "size" &&
        (profile.size.values.includes(originalSize) ||
            profile.size.presets?.some(({ size }) => size === originalSize && profile.size.allowCustom) ||
            (profile.size.allowCustom && repair?.original?.model === model && repair.original.input?.request.imageSettings.size === originalSize));
    if (acceptsOriginalSize) request.imageSettings.size = originalSize;
    const outputRatio = acceptsOriginalSize ? ratio : request.aspectRatio || ratio;
    const input: StudioCompileInput = {
        product: source,
        textMode: located.textMode,
        shot: { ...located.shot, ratio: repair ? outputRatio : request.aspectRatio || located.shot.ratio },
        pageKind: located.pageKind,
        candidate: located.candidate,
        model,
        maxChars: profile?.references.promptMaxChars,
        maxReferences: profile?.references.maxImages,
        revisionResourceId: typeof edit === "string" ? edit : undefined,
        ...(located.detailContinuity ? { detailContinuity: true as const, previousTransition: located.detailContinuity.previous?.transitionOut } : {}),
        brief,
        styleId: located.styleId,
        ...(located.suite ? { suite: located.suite } : {}),
    };
    const compiled = repair ? compileStudioSeamRepair(input, repair.current, repair.previous, repair.original?.input?.compiled.copySnapshot) : compileStudioPrompt(input);
    let detailSource: StudioDetailSourceInput | undefined;
    let styleWindow: StudioStyleWindow | undefined;
    if (located.fromForm && located.pageKind === "detail" && brief.outputType === "detail-set" && !edit && !compiled.layoutGuide && profile) {
        let attached = compiled.references.length + compiled.modelReferences.length + compiled.styleReferences.length + Number(Boolean(compiled.continuity));
        if (!brief.sameLayout) {
            const region = located.shot.detailSource;
            const index = region ? compiled.references.findIndex((photo) => studioPhotoEvidenceId(photo) === region.photo) : -1;
            if (region && index >= 0 && attached < profile.references.maxImages) {
                const layer = {
                    id: "product-region" as const,
                    title: "实拍局部",
                    source: "本屏引用的商品原图",
                    text: `图${attached + 1}是图${index + 1}的实拍局部。${region.framing === "locate" ? `把这块真实轮廓对应回图${index + 1}的整件商品。本屏展示它在整件上的位置，若作指示，指向相同的实物部位；不把裁片另贴成小窗。` : "以其中真实形状、标记位置和数量为准，辨不清的印字维持原有可辨程度。用它认准本屏主角，不照抄裁片的构图，不把它另贴成小窗。"}`,
                };
                const layers = [...compiled.layers, layer];
                const prompt = renderStudioPrompt(layers);
                const maxChars = profile.references.promptMaxChars > 0 ? profile.references.promptMaxChars : 4000;
                if (prompt.length <= maxChars) {
                    compiled.layers = layers;
                    compiled.prompt = prompt;
                    detailSource = { ...region, sourceResourceId: compiled.references[index].resourceId };
                    attached++;
                }
            }
        }
        if (!located.shot.styleReferenceResourceId) {
            styleWindow = addStyleWindow(compiled, located.shot.screenIndex ?? 0, located.shot.screenCount ?? 0, attached, profile.references, {
                sameLayout: brief.sameLayout,
                styleRegion: located.shot.styleRegion,
                noText: brief.language === "none" || Boolean(located.shot.noText),
                language: brief.language,
            });
        }
    }
    return { profile, compiled, request, styleWindow, detailSource };
}

export function studioImageInput(product: StudioProduct, located: StudioLocatedShot, model: string, config: AiConfig, edit?: StudioImageEdit): NonNullable<StudioAttempt["input"]> {
    const { request, compiled, styleWindow, detailSource } = compileStudioShot(product, located, model, config, edit);
    if (!compiled.references.length) throw new Error("请先上传商品图，出图以它为外观依据");
    compiled.knowledgeMaterials = studioTaskMetadataText(studioArtworkMaterials(located.source ? { ...product, ...located.source } : product), 240);
    return structuredClone({ compiled, request, ...(styleWindow ? { styleWindow } : {}), ...(detailSource ? { detailSource } : {}) });
}

export function studioImageInputCount(input: NonNullable<StudioAttempt["input"]>) {
    const compiled = input.compiled;
    return (
        compiled.references.length +
        compiled.modelReferences.length +
        compiled.styleReferences.length +
        Number(Boolean(compiled.revisionReference)) +
        Number(Boolean(compiled.continuity)) +
        Number(Boolean(compiled.layoutGuide)) +
        Number(Boolean(input.detailSource)) +
        Number(Boolean(input.styleWindow))
    );
}

export type StudioImageReferenceSummary = {
    total: number;
    product: number;
    model: number;
    style: number;
    revision: number;
    layoutGuide: number;
    names: string[];
    notice?: string;
};

/**
 * 生成前展示图片模型真正会收到的参考图，不把上传数量当成请求数量。
 * layoutGuide 尚未上传时也要计入，因为提交阶段会先生成并追加这张蓝图。
 */
export function studioImageReferenceSummary(input: NonNullable<StudioAttempt["input"]>): StudioImageReferenceSummary {
    const { compiled } = input;
    const references = [...compiled.references, ...compiled.modelReferences, ...compiled.styleReferences];
    const names = references.map((photo) => photo.name?.trim() || "未命名参考图");
    if (compiled.revisionReference) names.push(compiled.revisionReference.name?.trim() || "待修正成品");
    if (compiled.continuity) names.push(`第 ${compiled.continuity.previousScreen} 屏${compiled.continuity.guide === "context" ? "下缘实景" : compiled.continuity.guide === "background" ? "衔接色样" : "下缘"}`);
    if (compiled.layoutGuide) names.push(compiled.layoutGuide.proof ? "定稿排版蓝图" : "图文区域蓝图");
    if (input.detailSource) names.push("本屏实拍局部");
    if (input.styleWindow) names.push("参考长图局部");
    return {
        total: studioImageInputCount(input),
        product: compiled.references.length + Number(Boolean(input.detailSource)),
        model: compiled.modelReferences.length,
        style: compiled.styleReferences.length + Number(Boolean(input.styleWindow)),
        revision: Number(Boolean(compiled.revisionReference)),
        layoutGuide: Number(Boolean(compiled.layoutGuide)),
        names,
        ...(compiled.referenceNotice ? { notice: compiled.referenceNotice } : {}),
    };
}

/** 报价与提交共用实际图像请求；配置仅在运行时解析，不进入商品快照。 */
export function buildStudioImageGeneration(config: AiConfig, model: string, input: NonNullable<StudioAttempt["input"]>, shotId: string) {
    if (!input.compiled.prompt.trim() || !input.compiled.references.some((photo) => photo.resourceId)) throw new Error("保存的生成输入不完整，请重新生成");
    const node = { id: `studio-${shotId}`, type: CanvasNodeType.Image, title: "", width: 0, height: 0, position: { x: 0, y: 0 }, metadata: { model } } as CanvasNodeData;
    const references = studioImageInputCount(input);
    return buildEcommerceImageGeneration({ ...config, systemPrompt: "" }, node, { ...DEFAULT_ECOMMERCE_BRIEF, ...input.request }, { textCount: 1, imageCount: references, referenceImageCount: references, videoCount: 0, audioCount: 0, characterCount: 0 })
        .config;
}

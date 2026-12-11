import { ECOMMERCE_PLATFORMS, type EcommercePlatformId } from "@/lib/ecommerce/ecommerce-platform-specs";
import { createStudioBrief, normalizeStudioBrief, STUDIO_LANGUAGES, STUDIO_OUTPUT_TYPES, studioCleanNotes } from "./brief";
import { STUDIO_DETAIL_LAYOUT_IDS, STUDIO_DETAIL_PLAN_LIMITS, STUDIO_SHOT_VISUAL_MAX, studioArtDirectionOf, studioEyebrowText, studioKnowledgeReceiptOf, studioPlanMotifs, studioPlanTone, studioPlanStyleId, studioStyleRegionOf } from "./detail-plan";
import { STUDIO_STYLES } from "./shot-specs";
import { STUDIO_SUITE_LIMITS } from "./suites";
import { studioCompositionOf } from "./art-direction";
import { studioDetailSourceOf, studioPhotoEvidenceId } from "./reference-selection";
import {
    STUDIO_PRODUCT_SCHEMA,
    STUDIO_SHOT_ADJUST_MAX,
    type StudioDetailLayoutId,
    studioFactUsable,
    type StudioAttempt,
    type StudioAttemptStatus,
    type StudioVisualReview,
    type StudioVisualReviewFinding,
    type StudioVisualReviewStatus,
    type StudioCategoryFamily,
    type StudioDossier,
    type StudioEvidence,
    type StudioFact,
    type StudioFactGroup,
    type StudioGenerationSource,
    type StudioGenerationRequest,
    type StudioOutput,
    type StudioOutputType,
    type StudioPhoto,
    type StudioPlan,
    type StudioPlanReceipt,
    type StudioPlanKind,
    type StudioProduct,
    type StudioRun,
    type StudioSellingPoint,
    type StudioShot,
    type StudioShotRole,
    type StudioStep,
    type StudioStyleId,
} from "./types";

const STEPS: StudioStep[] = ["dossier", "plan", "generate", "deliver"];
const VIEWS = new Set<string>(["front", "side", "back", "detail", "tag", "package", "scene", "other"]);
const STATUSES = new Set<string>(["submitting", "queued", "running", "succeeded", "failed", "cancelled"]);
const VISUAL_REVIEW_STATUSES = new Set<string>(["pending", "running", "passed", "failed", "unknown"]);
const VISUAL_REVIEW_AREAS = new Set<string>(["text", "composition", "product", "design"]);
const VISUAL_REVIEW_FINDING_STATUSES = new Set<string>(["pass", "fail", "unknown"]);
const PLATFORM_IDS = new Set(ECOMMERCE_PLATFORMS.map((platform) => platform.id));
const STYLE_IDS = new Set<string>(["auto", ...STUDIO_STYLES.map((style) => style.id)]);
const OUTPUT_IDS = new Set(STUDIO_OUTPUT_TYPES.map((item) => item.id));
const FAMILIES = new Set<string>(["apparel", "bags-shoes", "jewelry", "beauty", "medical", "supplement", "food", "electronics", "home", "pet", "baby-toys", "generic"]);
const GROUPS = new Set<string>(["identity", "appearance", "material", "structure", "text", "spec", "usage", "package"]);
const EVIDENCE = new Set<string>(["visible", "inferred", "pending", "confirmed"]);
const ACTIVE: StudioAttemptStatus[] = ["submitting", "queued", "running"];

export function createStudioProduct(id: string, now = new Date().toISOString()): StudioProduct {
    return {
        schema: STUDIO_PRODUCT_SCHEMA,
        id,
        revision: 0,
        name: "",
        createdAt: now,
        updatedAt: now,
        platform: "taobao",
        style: "auto",
        step: "dossier",
        sellerNotes: "",
        photos: [],
        references: [],
        brief: createStudioBrief(),
        sellingPoints: [],
        plans: [],
        activePlan: "main",
        runs: [],
    };
}

export function studioGenerationSource(product: StudioProduct): StudioGenerationSource {
    const { name, platform, style, sellerNotes, photos, references, dossier, sellingPoints, copy, brief } = product;
    // 模板快照只属于模板套图。清掉历史切换残留，避免详情页/主图的 run
    // 继续把旧模板带进图片提示词和结果页。
    const sourceBrief =
        brief.outputType === "template-set"
            ? brief
            : (() => {
                  const { suite: _suite, templatePlan: _templatePlan, ...rest } = brief;
                  return rest;
              })();
    return structuredClone({ name, platform, style, sellerNotes, photos, references, dossier, sellingPoints, copy, brief: sourceBrief });
}

/** 换质感后重新策划当前表单，已有生成组继续使用自己的快照。 */
export function studioChangeStyle(product: StudioProduct, style: StudioProduct["style"]): StudioProduct {
    if (product.style === style) return product;
    const prep = product.brief.prep;
    return {
        ...product,
        style,
        brief: {
            ...product.brief,
            detailPlan: undefined,
            mainPlan: undefined,
            singlePlan: undefined,
            templatePlan: undefined,
            shotOrder: [],
            shotSkip: [],
            ...(prep ? { prep: { ...prep, picked: undefined } } : {}),
        },
    };
}

export function studioPlanOf(product: StudioProduct, kind: StudioPlanKind) {
    return product.plans.find((plan) => plan.kind === kind);
}

export function studioUsablePoints(product: StudioProduct) {
    return product.sellingPoints.filter((point) => point.enabled && (point.evidence === "visible" || point.evidence === "confirmed"));
}

function pointLine(point: StudioSellingPoint) {
    return point.detail.trim() ? `${point.title.trim()}｜${point.detail.trim()}` : point.title.trim();
}

function factsOf(product: StudioProduct, predicate: (fact: StudioFact) => boolean) {
    return (product.dossier?.facts || []).filter((fact) => studioFactUsable(fact) && predicate(fact));
}

const SIZE_LABEL = /尺寸|尺码|长|宽|高|厚|直径|口径|容量|重量|规格/;

/** 按镜头角色从档案里取文案。只用已启用、证据可用的卖点；栏目名是排版标签，不是商品宣称。 */
export function studioShotCopy(role: StudioShotRole, product: StudioProduct): Pick<StudioShot, "headline" | "subline" | "lines" | "sellingPointIds"> {
    const points = studioUsablePoints(product);
    const copy = product.copy;
    const name = product.dossier?.name || product.name;
    const empty = { headline: "", subline: "", lines: [] as string[], sellingPointIds: [] as string[] };
    const fromPoint = (point?: StudioSellingPoint) => (point ? { ...empty, headline: point.title, subline: point.detail, sellingPointIds: [point.id] } : empty);
    switch (role) {
        case "main-selling":
            return fromPoint(points[0]);
        case "detail-hero":
            return { ...empty, headline: copy?.headline || name, subline: copy?.subhead || "" };
        case "detail-selling":
            return { ...empty, headline: "核心卖点", lines: points.slice(0, 3).map(pointLine), sellingPointIds: points.slice(0, 3).map((point) => point.id) };
        case "detail-scene":
            return fromPoint(points[1] || points[0]);
        case "detail-closeup":
            return fromPoint(points[2] || points[0]);
        case "detail-material": {
            const material = factsOf(product, (fact) => fact.group === "material")[0];
            return { ...empty, headline: material ? material.value : "", subline: material?.label ? `${material.label}` : "" };
        }
        case "detail-angles":
            return { ...empty, headline: "多角度展示" };
        case "detail-spec":
            return {
                ...empty,
                headline: "产品参数",
                lines: factsOf(product, (fact) => fact.group === "spec" || fact.group === "material")
                    .slice(0, 6)
                    .map((fact) => `${fact.label}｜${fact.value}`),
            };
        case "detail-size": {
            const sizes = factsOf(product, (fact) => SIZE_LABEL.test(fact.label));
            return { ...empty, headline: product.dossier?.family === "apparel" ? "尺码参考" : "尺寸参考", subline: sizes.map((fact) => `${fact.label} ${fact.value}`).join(" · ") };
        }
        case "detail-package":
            return {
                ...empty,
                headline: "包装与配件",
                subline: factsOf(product, (fact) => fact.group === "package")
                    .map((fact) => fact.value)
                    .join("、"),
            };
        case "detail-closing":
            return { ...empty, headline: name, subline: copy?.subhead || "", lines: points.slice(0, 3).map((point) => point.title), sellingPointIds: points.slice(0, 3).map((point) => point.id) };
        default:
            return empty;
    }
}

/** 改一张镜头卡：方案按种类定位，其余方案和镜头原样保留。 */
export function patchStudioShot(product: StudioProduct, kind: StudioPlanKind, shotId: string, patch: (shot: StudioShot) => StudioShot): StudioProduct {
    return { ...product, plans: product.plans.map((plan) => (plan.kind !== kind ? plan : { ...plan, shots: plan.shots.map((shot) => (shot.id === shotId ? patch(shot) : shot)) })) };
}

export function studioAttemptActive(attempt: Pick<StudioAttempt, "status">) {
    return ACTIVE.includes(attempt.status);
}

export function studioAttemptNeedsReview(attempt: StudioAttempt) {
    return studioAttemptActive(attempt) && !attempt.taskId && !(attempt.replaySafe && attempt.input);
}

export function studioShotLatestAttempt(shot: StudioShot) {
    return shot.attempts[shot.attempts.length - 1];
}

/** 这张图当前展示的成品：已采用的优先，其次是最近一次成功的结果。 */
export function studioShotPreview(shot: StudioShot): StudioOutput | undefined {
    if (shot.adopted) return shot.adopted;
    for (let index = shot.attempts.length - 1; index >= 0; index -= 1) {
        const attempt = shot.attempts[index];
        const output = attempt.outputs[0];
        if (attempt.status === "succeeded" && output && !attempt.input?.compiled.continuity?.repair) return output;
    }
    return undefined;
}

/** 找到某个成品所属的尝试，供视觉验收和导出门禁共用。 */
export function studioAttemptForOutput(shot: StudioShot, resourceId: string) {
    return shot.attempts.find((attempt) => attempt.outputs.some((output) => output.resourceId === resourceId));
}

/** 视觉检查是可选辅助信息；只要图片任务成功，就可以交付和下载。 */
export function studioOutputReviewStatus(shot: StudioShot, output: StudioOutput): StudioVisualReviewStatus | "legacy-approved" {
    if (shot.adopted?.resourceId === output.resourceId) return "passed";
    const review = studioAttemptForOutput(shot, output.resourceId)?.visualReview;
    return review?.status || "legacy-approved";
}

export function studioShotApproved(shot: StudioShot) {
    return Boolean(studioShotPreview(shot));
}

export function studioShotPendingReview(shot: StudioShot) {
    return false;
}

export function studioShotOutputs(shot: StudioShot) {
    return shot.attempts.flatMap((attempt) => (attempt.status === "succeeded" ? attempt.outputs : []));
}

/** 商品封面：优先用商品照片，没有照片时用最近出的一张图。返回资源 ID。 */
export function studioProductCover(product: StudioProduct) {
    const photo = product.photos.find((item) => item.truth) || product.photos[0];
    if (photo) return photo.resourceId;
    for (const group of [...product.runs, ...product.plans]) {
        for (const shot of group.shots) {
            const preview = studioShotPreview(shot);
            if (preview) return preview.resourceId;
        }
    }
    return undefined;
}

/** 出过的图总数（表单记录和助手方案都算）。 */
export function studioOutputCount(product: StudioProduct) {
    return [...product.runs, ...product.plans].reduce((sum, group) => sum + group.shots.reduce((count, shot) => count + studioShotOutputs(shot).length, 0), 0);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function arrayOf<T>(value: unknown, map: (item: Record<string, unknown>) => T | undefined): T[] {
    return Array.isArray(value) ? value.map((item) => (isRecord(item) ? map(item) : undefined)).filter((item): item is T => item !== undefined) : [];
}

function str(value: unknown, fallback = "") {
    return typeof value === "string" ? value : fallback;
}

function strings(value: unknown) {
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function normalizeOutput(item: Record<string, unknown>): StudioOutput | undefined {
    return typeof item.resourceId === "string" && typeof item.url === "string" ? { resourceId: item.resourceId, url: item.url, width: Number(item.width) || undefined, height: Number(item.height) || undefined } : undefined;
}

function normalizeVisualReviewFinding(item: Record<string, unknown>): StudioVisualReviewFinding | undefined {
    if (!VISUAL_REVIEW_AREAS.has(str(item.area)) || !VISUAL_REVIEW_FINDING_STATUSES.has(str(item.status)) || !str(item.evidence).trim() || typeof item.correction !== "string") return undefined;
    return {
        area: item.area as StudioVisualReviewFinding["area"],
        status: item.status as StudioVisualReviewFinding["status"],
        evidence: str(item.evidence).trim().slice(0, 500),
        correction: str(item.correction).trim().slice(0, 400),
    };
}

function normalizeVisualReview(value: unknown): StudioVisualReview | undefined {
    if (!isRecord(value) || !VISUAL_REVIEW_STATUSES.has(str(value.status))) return undefined;
    const findings = arrayOf(value.findings, normalizeVisualReviewFinding);
    return {
        status: value.status as StudioVisualReviewStatus,
        ...(typeof value.taskId === "string" && value.taskId ? { taskId: value.taskId } : {}),
        ...(findings.length ? { findings } : {}),
        ...(typeof value.revision === "string" && value.revision.trim() ? { revision: value.revision.trim().slice(0, 1000) } : {}),
        ...(typeof value.error === "string" && value.error.trim() ? { error: value.error.trim().slice(0, 500) } : {}),
        ...(typeof value.checkedAt === "string" ? { checkedAt: value.checkedAt } : {}),
    };
}

function normalizePhoto(item: Record<string, unknown>, fallbackTime: string, truthDefault: boolean): StudioPhoto | undefined {
    if (typeof item.resourceId !== "string" || typeof item.url !== "string" || typeof item.id !== "string") return undefined;
    return {
        id: item.id,
        resourceId: item.resourceId,
        url: item.url,
        view: (VIEWS.has(str(item.view)) ? item.view : "other") as StudioPhoto["view"],
        truth: truthDefault ? item.truth !== false : false,
        name: str(item.name) || undefined,
        width: Number(item.width) || undefined,
        height: Number(item.height) || undefined,
        addedAt: str(item.addedAt, fallbackTime),
    };
}

function normalizeAttempt(attempt: Record<string, unknown>, fallbackTime: string): StudioAttempt | undefined {
    if (typeof attempt.id !== "string") return undefined;
    const visualReview = normalizeVisualReview(attempt.visualReview);
    return {
        id: attempt.id,
        taskId: typeof attempt.taskId === "string" ? attempt.taskId : undefined,
        ...(attempt.replaySafe === true ? { replaySafe: true } : {}),
        revisionResourceId: typeof attempt.revisionResourceId === "string" ? attempt.revisionResourceId : undefined,
        ...(isRecord(attempt.input) ? { input: normalizeAttemptInput(attempt.input, fallbackTime) } : {}),
        status: (STATUSES.has(str(attempt.status)) ? attempt.status : "failed") as StudioAttemptStatus,
        model: str(attempt.model),
        ...(attempt.textMode === "model" || attempt.textMode === "overlay" ? { textMode: attempt.textMode } : {}),
        tweaks: strings(attempt.tweaks),
        createdAt: str(attempt.createdAt, fallbackTime),
        completedAt: typeof attempt.completedAt === "string" ? attempt.completedAt : undefined,
        error: typeof attempt.error === "string" ? attempt.error : undefined,
        ...(visualReview ? { visualReview } : {}),
        outputs: arrayOf(attempt.outputs, normalizeOutput),
    };
}

function normalizeAttemptInput(input: Record<string, unknown>, time: string): StudioAttempt["input"] {
    const compiled = input.compiled;
    const request = input.request;
    if (!isRecord(compiled) || !isRecord(request) || typeof compiled.prompt !== "string" || !isRecord(compiled.adapter) || !isRecord(request.imageSettings)) return undefined;
    const settings = request.imageSettings;
    const copy = compiled.copySnapshot;
    const continuity = isRecord(compiled.continuity) ? compiled.continuity : undefined;
    const anchor = isRecord(continuity?.anchor) ? continuity.anchor : undefined;
    const language = isRecord(copy) ? STUDIO_LANGUAGES.find((item) => item.id === copy.language)?.id : undefined;
    const copySnapshot =
        isRecord(copy) && language && typeof copy.eyebrow === "string" && typeof copy.headline === "string" && typeof copy.subline === "string" && Array.isArray(copy.lines) && copy.lines.every((line): line is string => typeof line === "string")
            ? { language, eyebrow: copy.eyebrow, headline: copy.headline, subline: copy.subline, lines: copy.lines }
            : undefined;
    if (copy !== undefined && !copySnapshot) throw new Error("生成记录的逐屏定稿无效，无法还原候选图文案");
    const window = input.styleWindow;
    const rawSource = input.detailSource;
    const detailSource = studioDetailSourceOf(rawSource);
    if (
        rawSource !== undefined &&
        (!isRecord(rawSource) ||
            !detailSource ||
            typeof rawSource.sourceResourceId !== "string" ||
            !rawSource.sourceResourceId ||
            !Array.isArray(compiled.references) ||
            !compiled.references.some((photo) => isRecord(photo) && typeof photo.id === "string" && studioPhotoEvidenceId({ id: photo.id }) === detailSource.photo && photo.resourceId === rawSource.sourceResourceId && photo.truth === true) ||
            (rawSource.resourceId !== undefined && (typeof rawSource.resourceId !== "string" || !rawSource.resourceId)))
    )
        throw new Error("生成记录的实拍局部无效，不能按原请求继续");
    if (
        window !== undefined &&
        (!isRecord(window) ||
            typeof window.sourceResourceId !== "string" ||
            !window.sourceResourceId ||
            typeof window.top !== "number" ||
            typeof window.bottom !== "number" ||
            !(0 <= window.top && window.top < window.bottom && window.bottom <= 1) ||
            !Array.isArray(compiled.styleReferences) ||
            !compiled.styleReferences.some((photo) => isRecord(photo) && photo.resourceId === window.sourceResourceId) ||
            (window.resourceId !== undefined && (typeof window.resourceId !== "string" || !window.resourceId)))
    )
        throw new Error("生成记录的设计局部无效，不能按原请求继续");
    return {
        ...(window ? { styleWindow: { sourceResourceId: window.sourceResourceId as string, top: window.top as number, bottom: window.bottom as number, ...(typeof window.resourceId === "string" ? { resourceId: window.resourceId } : {}) } } : {}),
        ...(detailSource && isRecord(rawSource) ? { detailSource: { ...detailSource, sourceResourceId: rawSource.sourceResourceId as string, ...(typeof rawSource.resourceId === "string" ? { resourceId: rawSource.resourceId } : {}) } } : {}),
        compiled: {
            prompt: compiled.prompt,
            ...(typeof compiled.studioDetailContract === "number" && Number.isInteger(compiled.studioDetailContract) ? { studioDetailContract: compiled.studioDetailContract } : {}),
            ...(compiled.useDesignKnowledge === true ? { useDesignKnowledge: true as const } : {}),
            ...(typeof compiled.knowledgeMaterials === "string" ? { knowledgeMaterials: compiled.knowledgeMaterials.slice(0, 240) } : {}),
            ...(copySnapshot
                ? {
                      copySnapshot: {
                          ...copySnapshot,
                          ...(isRecord(copy) && (copy.source === "user" || copy.source === "assistant") ? { source: copy.source } : {}),
                      },
                  }
                : {}),
            layers: arrayOf(compiled.layers, (layer) =>
                typeof layer.id === "string" && typeof layer.text === "string" ? { id: layer.id as NonNullable<StudioAttempt["input"]>["compiled"]["layers"][number]["id"], title: str(layer.title), source: str(layer.source), text: layer.text } : undefined,
            ),
            textMode: compiled.textMode === "overlay" ? "overlay" : "model",
            adapter: { family: compiled.adapter.family as NonNullable<StudioAttempt["input"]>["compiled"]["adapter"]["family"], label: str(compiled.adapter.label), textRendering: compiled.adapter.textRendering as "strong" | "fair" | "weak" },
            references: arrayOf(compiled.references, (photo) => normalizePhoto(photo, time, true)),
            modelReferences: arrayOf(compiled.modelReferences, (photo) => normalizePhoto(photo, time, false)),
            styleReferences: arrayOf(compiled.styleReferences, (photo) => normalizePhoto(photo, time, false)),
            ...(isRecord(compiled.revisionReference) ? { revisionReference: normalizePhoto(compiled.revisionReference, time, false) } : {}),
            ...(continuity && typeof continuity.previousScreen === "number" && Number.isInteger(continuity.previousScreen) && continuity.previousScreen > 0
                ? {
                      continuity: {
                          previousScreen: continuity.previousScreen,
                          ...(continuity.overlap === true ? { overlap: true as const } : {}),
                          ...(continuity.guide === "context" || continuity.guide === "positioned" || continuity.guide === "background" || continuity.guide === "edge" ? { guide: continuity.guide } : {}),
                          ...(continuity.repair === true ? { repair: true as const } : {}),
                          ...(typeof anchor?.sourceResourceId === "string" && anchor.sourceResourceId
                              ? {
                                    anchor: {
                                        sourceResourceId: anchor.sourceResourceId,
                                        ...(typeof anchor.height === "number" && Number.isInteger(anchor.height) && anchor.height > 0 ? { height: anchor.height } : {}),
                                    },
                                }
                              : {}),
                          ...(isRecord(continuity.reference) ? { reference: normalizePhoto(continuity.reference, time, false) } : {}),
                      },
                  }
                : {}),
            ...(isRecord(compiled.layoutGuide) && studioCompositionOf(compiled.layoutGuide.composition) && typeof compiled.layoutGuide.ratio === "string"
                ? {
                      layoutGuide: {
                          composition: studioCompositionOf(compiled.layoutGuide.composition)!,
                          ratio: compiled.layoutGuide.ratio,
                          ...(compiled.layoutGuide.proof === true ? { proof: true as const } : {}),
                          ...(STUDIO_DETAIL_LAYOUT_IDS.includes(compiled.layoutGuide.layout as StudioDetailLayoutId) ? { layout: compiled.layoutGuide.layout as StudioDetailLayoutId } : {}),
                          ...(typeof compiled.layoutGuide.resourceId === "string" ? { resourceId: compiled.layoutGuide.resourceId } : {}),
                      },
                  }
                : {}),
            trimmed: strings(compiled.trimmed) as NonNullable<StudioAttempt["input"]>["compiled"]["trimmed"],
            ...(typeof compiled.textModeNotice === "string" ? { textModeNotice: compiled.textModeNotice } : {}),
            ...(typeof compiled.referenceNotice === "string" ? { referenceNotice: compiled.referenceNotice } : {}),
        },
        request: {
            ...(typeof request.aspectRatio === "string" ? { aspectRatio: request.aspectRatio } : {}),
            imageSettings: {
                ...(typeof settings.size === "string" ? { size: settings.size } : {}),
                ...(typeof settings.quality === "string" ? { quality: settings.quality } : {}),
                ...(typeof settings.imageResolution === "string" ? { imageResolution: settings.imageResolution } : {}),
            },
        },
    };
}

function normalizeShot(shot: Record<string, unknown>, fallbackTime: string): StudioShot | undefined {
    if (typeof shot.id !== "string" || typeof shot.role !== "string") return undefined;
    return {
        id: shot.id,
        role: shot.role as StudioShotRole,
        title: str(shot.title),
        ...(Number.isInteger(shot.screenIndex) && Number(shot.screenIndex) > 0 ? { screenIndex: Number(shot.screenIndex) } : {}),
        ...(Number.isInteger(shot.screenCount) && Number(shot.screenCount) > 0 ? { screenCount: Number(shot.screenCount) } : {}),
        ...(shot.noText === true ? { noText: true } : {}),
        ratio: str(shot.ratio, "1:1"),
        ...(typeof shot.aspectRatio === "string" && /^\d{1,2}:\d{1,2}$/.test(shot.aspectRatio.trim()) ? { aspectRatio: shot.aspectRatio.trim() } : {}),
        headline: str(shot.headline),
        subline: str(shot.subline),
        lines: strings(shot.lines),
        ...(shot.copySource === "user" || shot.copySource === "assistant" ? { copySource: shot.copySource } : {}),
        sellingPointIds: strings(shot.sellingPointIds),
        tweaks: strings(shot.tweaks),
        ...(typeof shot.layout === "string" && STUDIO_DETAIL_LAYOUT_IDS.includes(shot.layout as StudioDetailLayoutId) ? { layout: shot.layout as StudioDetailLayoutId } : {}),
        ...(studioCompositionOf(shot.composition) ? { composition: studioCompositionOf(shot.composition) } : {}),
        // 以前的出图记录里小标题可能带着「01」这类序号，读回时去掉，重出时不再画上页码。
        ...(typeof shot.eyebrow === "string" && studioEyebrowText(shot.eyebrow.slice(0, STUDIO_DETAIL_PLAN_LIMITS.eyebrow)) ? { eyebrow: studioEyebrowText(shot.eyebrow.slice(0, STUDIO_DETAIL_PLAN_LIMITS.eyebrow)) } : {}),
        ...(typeof shot.adjust === "string" && shot.adjust.trim() ? { adjust: shot.adjust.trim().slice(0, STUDIO_SHOT_ADJUST_MAX) } : {}),
        ...(typeof shot.duty === "string" && shot.duty.trim() ? { duty: shot.duty.slice(0, STUDIO_SUITE_LIMITS.duty) } : {}),
        ...(typeof shot.visual === "string" && shot.visual.trim() ? { visual: shot.visual.slice(0, STUDIO_SHOT_VISUAL_MAX) } : {}),
        ...(typeof shot.purchaseQuestion === "string" && shot.purchaseQuestion.trim() ? { purchaseQuestion: shot.purchaseQuestion.slice(0, STUDIO_DETAIL_PLAN_LIMITS.purpose) } : {}),
        ...(typeof shot.displayContent === "string" && shot.displayContent.trim() ? { displayContent: shot.displayContent.slice(0, STUDIO_DETAIL_PLAN_LIMITS.visual) } : {}),
        ...(typeof shot.visualBeat === "string" && shot.visualBeat.trim() ? { visualBeat: shot.visualBeat.trim().slice(0, STUDIO_DETAIL_PLAN_LIMITS.visualBeat) } : {}),
        ...(typeof shot.visualDirection === "string" && shot.visualDirection.trim() ? { visualDirection: shot.visualDirection.trim().slice(0, STUDIO_DETAIL_PLAN_LIMITS.visualDirection) } : {}),
        ...(typeof shot.transitionOut === "string" && shot.transitionOut.trim() ? { transitionOut: shot.transitionOut.trim().slice(0, STUDIO_DETAIL_PLAN_LIMITS.transitionOut) } : {}),
        ...(typeof shot.visualFocus === "string" && shot.visualFocus.trim() ? { visualFocus: shot.visualFocus.slice(0, STUDIO_DETAIL_PLAN_LIMITS.elements) } : {}),
        ...(typeof shot.imagePrompt === "string" && shot.imagePrompt.trim() ? { imagePrompt: shot.imagePrompt.slice(0, STUDIO_DETAIL_PLAN_LIMITS.imagePrompt) } : {}),
        ...(typeof shot.negativePrompt === "string" && shot.negativePrompt.trim() ? { negativePrompt: shot.negativePrompt.slice(0, STUDIO_DETAIL_PLAN_LIMITS.negativePrompt) } : {}),
        ...(Array.isArray(shot.evidenceRefs) ? { evidenceRefs: strings(shot.evidenceRefs).filter(Boolean) } : {}),
        detailSource: studioDetailSourceOf(shot.detailSource),
        ...(studioStyleRegionOf(shot.styleRegion) ? { styleRegion: studioStyleRegionOf(shot.styleRegion) } : {}),
        ...(typeof shot.styleReferenceResourceId === "string" && shot.styleReferenceResourceId.trim() ? { styleReferenceResourceId: shot.styleReferenceResourceId.trim() } : {}),
        attempts: arrayOf(shot.attempts, (attempt) => normalizeAttempt(attempt, fallbackTime)),
        adopted: isRecord(shot.adopted) ? normalizeOutput(shot.adopted) : undefined,
    };
}

function normalizeRun(run: Record<string, unknown>, fallbackTime: string): StudioRun | undefined {
    if (typeof run.id !== "string" || !OUTPUT_IDS.has(run.type as StudioOutputType)) return undefined;
    const shots = arrayOf(run.shots, (shot) => normalizeShot(shot, fallbackTime));
    if (!shots.length) return undefined;
    const style = STUDIO_STYLES.find((style) => style.id === run.styleId);
    const source = isRecord(run.source) ? normalizeStudioProduct({ ...run.source, schema: STUDIO_PRODUCT_SCHEMA, id: "snapshot", runs: [], plans: [] }) : undefined;
    return {
        id: run.id,
        createdAt: str(run.createdAt, fallbackTime),
        type: run.type as StudioOutputType,
        ...(run.kind === "main" || run.kind === "detail" ? { kind: run.kind } : {}),
        textMode: run.textMode === "overlay" ? "overlay" : "model",
        quality: str(run.quality),
        ...(source ? { source: studioGenerationSource(source) } : {}),
        ...(style ? { styleId: style.id } : {}),
        ...(typeof run.resolution === "string" && /^(1k|1\.5k|2k|4k)$/.test(run.resolution) ? { resolution: run.resolution } : {}),
        ...(isRecord(run.suite) && typeof run.suite.id === "string" && typeof run.suite.name === "string"
            ? {
                  suite: {
                      id: run.suite.id,
                      name: run.suite.name.slice(0, STUDIO_SUITE_LIMITS.name),
                      style: str(run.suite.style).slice(0, Math.max(STUDIO_SUITE_LIMITS.style, STUDIO_DETAIL_PLAN_LIMITS.style)),
                      ...(str(run.suite.designAnalysis).trim() ? { designAnalysis: str(run.suite.designAnalysis).trim().slice(0, STUDIO_DETAIL_PLAN_LIMITS.designAnalysis) } : {}),
                      ...(studioPlanTone(run.suite.tone) ? { tone: studioPlanTone(run.suite.tone) } : {}),
                      ...(str(run.suite.concept).trim() ? { concept: str(run.suite.concept).trim().slice(0, STUDIO_DETAIL_PLAN_LIMITS.concept) } : {}),
                      ...(studioPlanMotifs(run.suite.motifs).length ? { motifs: studioPlanMotifs(run.suite.motifs) } : {}),
                      ...(studioArtDirectionOf(run.suite.artDirection) ? { artDirection: studioArtDirectionOf(run.suite.artDirection) } : {}),
                      ...(studioKnowledgeReceiptOf(run.suite.knowledgeReceipt) ? { knowledgeReceipt: studioKnowledgeReceiptOf(run.suite.knowledgeReceipt) } : {}),
                  },
              }
            : {}),
        shots,
    };
}

/** 档案可能来自助手或旧版本数据：数组字段一律补齐，避免界面读到 null 直接报错。 */
function normalizeDossier(value: unknown): StudioDossier | undefined {
    if (!isRecord(value)) return undefined;
    return {
        name: str(value.name),
        category: str(value.category),
        family: (FAMILIES.has(str(value.family)) ? value.family : "generic") as StudioCategoryFamily,
        summary: str(value.summary),
        facts: arrayOf(value.facts, (fact): StudioFact | undefined =>
            typeof fact.id === "string"
                ? {
                      id: fact.id,
                      group: (GROUPS.has(str(fact.group)) ? fact.group : "appearance") as StudioFactGroup,
                      label: str(fact.label),
                      value: str(fact.value),
                      evidence: (EVIDENCE.has(str(fact.evidence)) ? fact.evidence : "pending") as StudioEvidence,
                      ...(typeof fact.source === "string" && fact.source ? { source: fact.source } : {}),
                  }
                : undefined,
        ),
        invariants: strings(value.invariants),
        questions: strings(value.questions),
        ...(typeof value.recognizedAt === "string" ? { recognizedAt: value.recognizedAt } : {}),
        ...(typeof value.recognizedWith === "string" ? { recognizedWith: value.recognizedWith } : {}),
    };
}

function normalizeSellingPoint(point: Record<string, unknown>): StudioSellingPoint | undefined {
    if (typeof point.id !== "string" || typeof point.title !== "string") return undefined;
    return {
        id: point.id,
        title: point.title,
        detail: str(point.detail),
        evidence: (EVIDENCE.has(str(point.evidence)) ? point.evidence : "pending") as StudioEvidence,
        factIds: strings(point.factIds),
        enabled: point.enabled === true,
    };
}

function normalizePlanReceipt(value: unknown): StudioPlanReceipt | undefined {
    if (!isRecord(value)) return undefined;
    const { scope, state, inputSignature, model, createdAt, taskId, attemptId } = value;
    if (scope !== "template" && scope !== "detail" && scope !== "main" && scope !== "single") return undefined;
    if (state !== "submitted" && state !== "task-failed" && state !== "not-accepted" && state !== "accepted") return undefined;
    if (typeof inputSignature !== "string" || !inputSignature || typeof model !== "string" || typeof createdAt !== "string" || typeof attemptId !== "string" || !attemptId) return undefined;
    const review = arrayOf(value.review, (item) =>
        typeof item.index === "number" && Number.isInteger(item.index) && item.index >= 0 && typeof item.title === "string" && typeof item.purpose === "string" && typeof item.headline === "string" && typeof item.visual === "string"
            ? { index: item.index, title: item.title, purpose: item.purpose, headline: item.headline, visual: item.visual }
            : undefined,
    );
    const issues = arrayOf(value.issues, (item) =>
        typeof item.field === "string" && typeof item.message === "string" ? { ...(typeof item.index === "number" && Number.isInteger(item.index) && item.index >= 0 ? { index: item.index } : {}), field: item.field, message: item.message } : undefined,
    );
    const photoEvidence = arrayOf(value.photoEvidence, (item) => (typeof item.id === "string" && item.id && typeof item.index === "number" && Number.isInteger(item.index) && item.index > 0 ? { index: item.index, id: item.id } : undefined));
    const designReferences = arrayOf(value.designReferences, (item) =>
        typeof item.resourceId === "string" && item.resourceId.trim() && typeof item.index === "number" && Number.isInteger(item.index) && item.index > 0 ? { index: item.index, resourceId: item.resourceId.trim() } : undefined,
    );
    return {
        scope,
        state,
        inputSignature,
        model,
        createdAt,
        attemptId,
        ...(typeof taskId === "string" && taskId ? { taskId } : {}),
        ...(value.alternativeDirection === true ? { alternativeDirection: true } : {}),
        ...(photoEvidence.length ? { photoEvidence } : {}),
        ...(designReferences.length >= 2 ? { designReferences } : {}),
        ...(typeof value.message === "string" && value.message ? { message: value.message } : {}),
        ...(review.length ? { review } : {}),
        ...(issues.length ? { issues } : {}),
        ...(studioKnowledgeReceiptOf(value.knowledgeReceipt) ? { knowledgeReceipt: studioKnowledgeReceiptOf(value.knowledgeReceipt) } : {}),
    };
}

/** 服务端只保证是 JSON 对象；读取时补齐缺省字段，丢掉无法识别的记录，避免一条坏数据拖垮整个页面。 */
export function normalizeStudioProduct(value: unknown): StudioProduct | undefined {
    if (!isRecord(value) || typeof value.id !== "string" || !value.id) return undefined;
    const base = createStudioProduct(value.id, str(value.createdAt, new Date(0).toISOString()));
    const time = base.createdAt;
    const platform = PLATFORM_IDS.has(value.platform as EcommercePlatformId) ? (value.platform as EcommercePlatformId) : base.platform;
    const style = STYLE_IDS.has(value.style as StudioStyleId) ? (value.style as StudioStyleId) : base.style;
    return {
        ...base,
        ...(str(value.lastAnalysisTaskId) ? { lastAnalysisTaskId: str(value.lastAnalysisTaskId) } : {}),
        planReceipt: normalizePlanReceipt(value.planReceipt),
        name: str(value.name),
        updatedAt: str(value.updatedAt, time),
        platform,
        style,
        step: STEPS.includes(value.step as StudioStep) ? (value.step as StudioStep) : base.step,
        sellerNotes: studioCleanNotes(str(value.sellerNotes)),
        photos: arrayOf(value.photos, (item) => normalizePhoto(item, time, true)),
        references: arrayOf(value.references, (item) => normalizePhoto(item, time, false)),
        brief: normalizeStudioBrief(value.brief),
        dossier: normalizeDossier(value.dossier),
        sellingPoints: arrayOf(value.sellingPoints, normalizeSellingPoint),
        copy: isRecord(value.copy)
            ? {
                  headline: str(value.copy.headline),
                  subhead: str(value.copy.subhead),
                  listingTitle: str(value.copy.listingTitle),
                  bullets: strings(value.copy.bullets),
              }
            : undefined,
        plans: arrayOf(value.plans, (plan): StudioPlan | undefined =>
            typeof plan.id === "string" && (plan.kind === "main" || plan.kind === "detail")
                ? {
                      id: plan.id,
                      kind: plan.kind,
                      createdAt: str(plan.createdAt, time),
                      textMode: plan.textMode === "overlay" ? "overlay" : "model",
                      ...(studioPlanTone(plan.tone) ? { tone: studioPlanTone(plan.tone) } : {}),
                      ...(studioPlanStyleId(plan.styleId) ? { styleId: studioPlanStyleId(plan.styleId) } : {}),
                      shots: arrayOf(plan.shots, (shot) => normalizeShot(shot, time)),
                  }
                : undefined,
        ),
        activePlan: value.activePlan === "detail" ? "detail" : "main",
        runs: arrayOf(value.runs, (run) => normalizeRun(run, time)),
        revision: Number.isInteger(value.revision) && Number(value.revision) > 0 ? Number(value.revision) : 0,
        pendingGeneration: normalizeGenerationRequest(value.pendingGeneration),
    };
}

function normalizeGenerationRequest(value: unknown): StudioGenerationRequest | undefined {
    if (!isRecord(value) || typeof value.id !== "string" || (value.kind !== "main" && value.kind !== "detail") || !Array.isArray(value.shotIds)) return undefined;
    const shotIds = value.shotIds.filter((id): id is string => typeof id === "string" && id.length > 0);
    if (!shotIds.length) return undefined;
    return { id: value.id, kind: value.kind, shotIds, note: typeof value.note === "string" && value.note ? value.note : undefined, source: "agent", createdAt: str(value.createdAt) };
}

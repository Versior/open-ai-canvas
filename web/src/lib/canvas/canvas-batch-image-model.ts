import { modelCapabilityConfigFor } from "@/lib/model-capabilities";
import { defaultImageParamsForModel, modelCompatibilityError } from "@/lib/model-selection";
import { hasAvailableChannelModel, normalizeModelOptionValue, resolveModelRequestConfig, selectableModelsByCapability, useConfigStore, type AiConfig } from "@/stores/use-config-store";
import { imageSettingIssues, preserveImageSettings, type ImageSettings } from "@/lib/media-settings";
import { imageQualityForTier, imageResolutionUsesQuality, imageSizePresets, imageTierAvailable } from "@/lib/image-size-presets";
import { initialBatchImageSize } from "@/lib/image-resolution-selection.mjs";
import { assertConfirmedImageRequestSpec, resolveImageRequestSize, type ImageRequestSpec } from "@/lib/image-request-size.mjs";
import { imageSelectionHasPrice } from "@/lib/model-pricing";
import { currentGenerationBatchLimit } from "@/lib/generation-batch-limit";
import { CanvasNodeType, type CanvasBatchInputSnapshot, type CanvasNodeData } from "@/types/canvas";
import { batchImageNeeds, batchImageSettings, freezeStudioSettings, studioOrderKind } from "./commerce-image-edits.mjs";
import { isStudioModel } from "./commerce-studio";

export type BatchImageNeeds = ReturnType<typeof batchImageNeeds>;
export type BatchImageSelection = Pick<AiConfig, "model" | "imageModel" | "imageResolution" | "imageParameters" | "quality" | "size" | "transparentBackground" | "count">;

export function batchImageDefaults(config: AiConfig, model: string, transparent: boolean, source?: ImageSettings) {
    const profile = modelCapabilityConfigFor(config, model).image!;
    const protocol = resolveModelRequestConfig(config, model).interfaceType;
    const definedSource = source ? (Object.fromEntries(Object.entries(source).filter(([, value]) => value !== undefined && value !== null && value !== "")) as Partial<ImageSettings>) : undefined;
    const defaults = preserveImageSettings(profile, { ...defaultImageParamsForModel(config, model), ...definedSource, count: "1" }, protocol);
    const initial = initialBatchImageSize(profile, defaults.size, profile.resolution.supported && profile.size.parameter === "size" ? imageSizePresets(profile) : undefined);
    const legacy1k = imageResolutionUsesQuality(profile) && imageTierAvailable(profile, "1k") && imageQualityForTier(profile, "1k");
    const first = legacy1k ? { ...defaults, quality: legacy1k } : undefined;
    const values = first && !imageSettingIssues(profile, first, protocol, "confirmed").length ? first : { ...defaults, ...initial };
    return batchImageSettings({ ...values, imageResolution: values.imageResolution ?? "", imageParameters: values.imageParameters ?? "{}" }, model, transparent);
}

export type { ImageRequestSpec } from "@/lib/image-request-size.mjs";

export function nodeBatchImageSelection(config: AiConfig, saved: Partial<BatchImageSelection> = {}, transparent = false): BatchImageSelection {
    const value = saved.imageModel || saved.model || config.imageModel || config.model;
    const model = normalizeModelOptionValue(value, config.channels) || value;
    const defaults = modelCapabilityConfigFor(config, model).image ? batchImageDefaults(config, model, transparent) : defaultImageParamsForModel(config, model);
    return {
        model,
        imageModel: model,
        size: saved.size ?? defaults.size,
        imageResolution: saved.imageResolution ?? defaults.imageResolution ?? "auto",
        imageParameters: saved.imageParameters ?? defaults.imageParameters ?? "{}",
        quality: saved.quality ?? defaults.quality,
        transparentBackground: transparent ? "true" : (saved.transparentBackground ?? defaults.transparentBackground),
        count: saved.count ?? "1",
    };
}

export function batchRowsOwnImageCount(type: CanvasNodeData["type"]) {
    return isStudioModel(type) || type === "product-detail-page";
}

export function batchImageCountIssue(value: string, countLimit: number) {
    const count = Number(value);
    const limit = Math.max(1, Math.min(15, countLimit));
    if (Number.isInteger(count) && count >= 1 && count <= limit) return "";
    return limit === 1 ? "生成张数须为 1 张" : `生成张数须为 1–${limit}`;
}

export function reviewBatchImageOrder(config: AiConfig, needs: BatchImageNeeds, countLimit = currentGenerationBatchLimit()): ReturnType<typeof reviewBatchImageSettings> {
    const issue = batchImageModelIssue(config, config.model, needs);
    if (issue) return { issue };
    if (needs.transparent && config.transparentBackground !== "true") return { issue: "此节点必须交付透明 PNG" };
    return reviewBatchImageSettings(config, needs.referenceCounts, countLimit);
}

export function reviewBatchImageSettings(config: AiConfig, referenceCounts: readonly number[], countLimit = 15): { issue: string; spec?: ImageRequestSpec } {
    const countIssue = batchImageCountIssue(config.count, countLimit);
    if (countIssue) return { issue: countIssue };
    if (!config.model || config.model !== config.imageModel) return { issue: "请为每行选择同一个图片型号" };
    const profile = modelCapabilityConfigFor(config, config.model).image!;
    const protocol = resolveModelRequestConfig(config, config.model).interfaceType;
    if (!protocol) return { issue: "此型号的图片渠道尚未配置完成" };
    const issue = imageSettingIssues(profile, config, protocol, "confirmed")[0]?.message;
    if (issue) return { issue };
    if (!imageSelectionHasPrice(config, referenceCounts)) return { issue: "当前尺寸、画质和参考图组合没有匹配价格，请调整设置" };
    try {
        return { issue: "", spec: { protocol, wire: resolveImageRequestSize(profile, config, protocol) } };
    } catch (error) {
        return { issue: error instanceof Error ? error.message : "无法确定当前型号的输出尺寸" };
    }
}

/** The menu and the write path check the same concrete channel model, not a display-name sibling. */
export function batchImageModelIssue(config: AiConfig, model: string, needs: Pick<BatchImageNeeds, "references" | "transparent">) {
    if (!hasAvailableChannelModel(config, model, "image")) return "请从当前渠道选择一个可用的图片模型";
    if (!useConfigStore.getState().isAiConfigReady({ ...config, taskWorkflowProvider: "model" }, model)) return "此型号的图片渠道尚未配置完成";
    const image = modelCapabilityConfigFor(config, model).image;
    if (needs.transparent && !image?.transparentBackground.supported) return "此节点需要支持透明背景 PNG 的图片型号";
    return modelCompatibilityError(config, model, {
        capability: "image",
        input: { textCount: 0, imageCount: needs.references, videoCount: 0, audioCount: 0, characterCount: 0 },
        options: needs.transparent ? { transparentBackground: true } : undefined,
    });
}

/** Confirmed orders keep the selected model and check its request against the live catalog. */
export function confirmedBatchImageConfig(base: AiConfig, output: CanvasNodeData | undefined, source: CanvasNodeData | undefined, snapshot?: CanvasBatchInputSnapshot): AiConfig | undefined {
    const kind = studioOrderKind(output, source);
    if (!kind && !snapshot?.studioSettings && !snapshot?.studioSpec) return;
    if (kind) {
        if (kind !== source?.type) throw Error("无法定位原功能节点，请从功能节点重新连接原图后发起生成");
    } else {
        if (source?.type !== CanvasNodeType.BatchTable || output?.type !== CanvasNodeType.Image || output.metadata?.batchSourceNodeId !== source.id) throw Error("无法定位原批量创作表，请重新选择生成行");
        const row = source.metadata?.batchTable?.rows.find((candidate) => candidate.id === output.metadata?.batchRowId);
        if (source.metadata?.locked || output.metadata.locked || !row?.enabled || row.outputNodeId !== output.id) throw Error("批量创作表的生成行已锁定、取消或变化");
    }
    if (!snapshot?.studioSettings || !snapshot.studioSpec) throw Error("原生成参数未随这次操作载入。请在结果卡片选择「更换模型」生成新单");
    const settings = freezeStudioSettings(snapshot.studioSettings, true);
    const config = { ...base, ...settings, taskWorkflowProvider: "model" as const };
    if (!selectableModelsByCapability(base, "image").includes(settings.model)) throw Error("已确认的图片型号已不可用，未切换到其他型号");
    const { referenceImages, referenceAudios, referenceVideos, characterReferences } = snapshot.context;
    if (kind && (referenceAudios.length || referenceVideos.length || characterReferences.length)) throw Error("功能节点只接受已确认的图片原件");
    const needs = batchImageNeeds(kind ?? CanvasNodeType.BatchTable, [{ inputNodeIds: referenceImages.map((ref) => ref.id) }]);
    const review = reviewBatchImageOrder(config, needs);
    if (!review.spec) throw Error(review.issue);
    assertConfirmedImageRequestSpec(snapshot.studioSpec, review.spec);
    return config;
}

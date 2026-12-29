import type { ModelCapabilityChoice } from "@/components/model-protocol-picker";
import { modelGroupName } from "@/lib/model-group-name";
import type { FormInstance } from "antd";
import { canonicalize } from "json-canonicalize";
import { defaultModelCapabilityConfig, normalizeLegacyImageResolutionConfig, normalizeModelCapabilityConfig, officialVideoCapabilityPreset, type ImageCapabilityConfig, type ModelCapabilityConfig } from "@/lib/model-capabilities";
import { imagePresetForRatio, imageResolutionTiers, imageSizePresets } from "@/lib/image-size-presets";
import { definitionForRelease, modelProtocolSupportsTokenBilling, type ModelProtocolDefinition } from "@/lib/model-protocols";
import { ChannelModel } from "@/services/api/admin-channels";
import type { ModelTag } from "@/lib/model-tags";
import { imageParameterAppliesTo, initialImageResolution, initializeImageRatioDefaults, resolveImageParameters, standardImageSizeEncoding, updateImageParameterSchema } from "@/lib/image-parameters";
import { findProtocolWorkflow, resolveWorkflowVideoScreenSpec } from "@/lib/video-screen-specs";
import { defaultPriceTier, legacyPriceTierToForm, normalizeUpstreamModelKey, priceTierToForm, skuSelectorFromForm, tokenRuleClockMinutes, type PriceTierFormValues, type TokenPriceRuleFormValues } from "./channel-model-price-tier-form";
import { applyModelMetadataPreset, matchingModelPresets, modelFamilyIdentity, modelMatchScore, presetApplicationError, type ModelMetadataPreset } from "@/lib/model-metadata-presets";
import { validImagePricingForm } from "@/lib/image-usage-pricing";
import type { PriceCurrency } from "@/services/api/user-groups";
import { priceSelectorProblems } from "./channel-model-templates";

export type ChannelModelFormValues = {
    /** UI-only marker for a duplicate draft. It is never sent to the API. */
    copyMode?: "duplicate";
    modelKey: string;
    providerModelKey?: string;
    displayName?: string;
    channelLabel?: string;
    tags: ModelTag[];
    description?: string;
    icon?: string;
    capability: ModelCapabilityChoice;
    protocol?: string;
    protocolRelease?: string;
    priceTiers: PriceTierFormValues[];
    /** 售价单位；成本价始终以积分计。 */
    priceCurrency: PriceCurrency;
    /** 仅视频模型：挂参考视频的请求是否按带参考视频价格另计费；新模型默认关闭。 */
    referenceVideoBilling: boolean;
    enabled: boolean;
    capabilityConfig?: ModelCapabilityConfig;
};

export type EditorSection = "identity" | "capabilities" | "pricing";

export class PriceTierIssue extends Error {
    constructor(
        readonly row: number,
        message: string,
    ) {
        super(message);
    }
}

const autoConfigurationFields = ["displayName", "capability", "protocol", "protocolRelease", "priceTiers", "priceCurrency", "capabilityConfig", "icon"] as const;

function sameFormValue(left: unknown, right: unknown) {
    if (left === right) return true;
    try {
        return canonicalize(left ?? null) === canonicalize(right ?? null);
    } catch {
        return false;
    }
}

/** 自动识别只返回实际变化的字段，避免输入模型 ID 时整份表单闪回。 */
export function changedChannelModelFormValues(current: ChannelModelFormValues, next: ChannelModelFormValues): Partial<ChannelModelFormValues> {
    const patch: Partial<ChannelModelFormValues> = {};
    for (const field of autoConfigurationFields) {
        if (!sameFormValue(current[field], next[field])) patch[field] = structuredClone(next[field]) as never;
    }
    return patch;
}

export function withoutStrictRegionVerification(config: ModelCapabilityConfig | undefined) {
    if (!config?.image?.references.strictRegionVerified) return config;
    return { ...config, image: { ...config.image, references: { ...config.image.references, strictRegionVerified: false } } };
}

export function canVerifyStrictRegion(item: ChannelModel | null, values: Pick<ChannelModelFormValues, "capability" | "protocol" | "protocolRelease" | "modelKey" | "providerModelKey" | "priceTiers">) {
    const upstream = normalizeUpstreamModelKey(values.providerModelKey || values.modelKey);
    return Boolean(
        item?.id &&
        item.capability === "image" &&
        values.capability === "image" &&
        item.protocol === values.protocol &&
        item.protocolRelease &&
        item.protocolRelease === values.protocolRelease &&
        upstream &&
        upstream === normalizeUpstreamModelKey(item.providerModelKey || item.modelKey) &&
        !values.priceTiers.some((tier) => tier.enabled && tier.priceConfigured && tier.providerModelKey?.trim() && normalizeUpstreamModelKey(tier.providerModelKey) !== upstream),
    );
}

export function copyChannelModelPrices(values: ChannelModelFormValues, source: ChannelModel, protocols?: ModelProtocolDefinition[]): ChannelModelFormValues {
    if (source.capability !== values.capability) throw new Error("请选择相同能力的模型复制价格");
    const tiers = source.priceTiers?.length ? source.priceTiers.map((tier) => priceTierToForm(tier, source.capabilityConfig?.image, source.protocol)) : [legacyPriceTierToForm(source)];
    if (source.protocol !== values.protocol && tiers.some((tier) => tier.matchMode === "advanced")) throw new Error("规格价格需要相同调用协议，请选择同协议模型，或手动配置规格条件");
    const next = {
        ...values,
        priceCurrency: source.priceCurrency || "credits",
        referenceVideoBilling: source.capability === "video" && source.referenceVideoBilling === true,
        priceTiers: tiers.map((tier) => ({ ...structuredClone(tier), providerModelKey: "" })),
    };
    validateChannelModelPrices({ ...next, protocols });
    return next;
}

export function modelCopyPriceCount(source: ChannelModel) {
    return source.priceTiers?.length || (source.priceConfigured ? 1 : 0);
}

export function modelCopySourceInfo(source: ChannelModel, protocols: ModelProtocolDefinition[]) {
    const family = protocols.find((item) => item.value === source.protocol && item.capability === source.capability && item.enabled !== false);
    const release = source.protocolRelease || family?.releases?.find((item) => item.current)?.sha256;
    const protocol = definitionForRelease(family, release);
    let issue = "";
    if (!family) issue = "未配置已启用的调用协议";
    else if (!protocol || (family.releases?.length && !release)) issue = "协议的发行版不可用";
    else if (source.capability && source.capability !== "audio" && !source.capabilityConfig?.[source.capability]) issue = "未能读取来源模型的能力参数，不能用默认参数代替";
    else if (!modelCopyPriceCount(source)) issue = "未配置价格，不能覆盖目标定价";
    if (issue) issue = `来源模型 ${source.modelKey}：${issue}`;
    return { family, protocol, release, issue };
}

function sourceConfigurationValues(source: ChannelModel, protocols: ModelProtocolDefinition[]) {
    const { issue, release } = modelCopySourceInfo(source, protocols);
    if (issue) throw new Error(issue);
    return initialChannelModelValues({ ...source, protocolRelease: release }, protocols, "preserve");
}

export function copyChannelModelConfiguration(values: ChannelModelFormValues, source: ChannelModel, protocols: ModelProtocolDefinition[]): ChannelModelFormValues {
    // 按来源的有效发行版解释参数，但不把「跟随当前版本」变成固定版本。
    const next = reuseChannelModelDraft(values, { ...sourceConfigurationValues(source, protocols), protocolRelease: source.protocolRelease || undefined });
    validateChannelModelPrices({ ...next, protocols });
    return next;
}

// 从目标出发，只导入三类配置；上游 SKU 与实测结论不是可复制的参数。
export function reuseChannelModelDraft(target: ChannelModelFormValues, draft: ChannelModelFormValues): ChannelModelFormValues {
    const skuKey = (record: ChannelModelFormValues, tier: PriceTierFormValues) => canonicalize(skuSelectorFromForm(record.capability, tier, record.capabilityConfig));
    const routes = new Map(target.capability === draft.capability ? target.priceTiers.filter((tier) => tier.providerModelKey).map((tier) => [skuKey(target, tier), tier.providerModelKey]) : []);
    return {
        ...target,
        protocol: draft.protocol,
        protocolRelease: draft.protocolRelease,
        capability: draft.capability,
        capabilityConfig: withoutStrictRegionVerification(structuredClone(draft.capabilityConfig)),
        priceCurrency: draft.priceCurrency,
        referenceVideoBilling: draft.referenceVideoBilling,
        priceTiers: draft.priceTiers.map((tier) => ({ ...structuredClone(tier), providerModelKey: routes.get(skuKey(draft, tier)) || "" })),
    };
}

export function autoConfigureChannelModel(values: ChannelModelFormValues, models: ChannelModel[], protocols: ModelProtocolDefinition[], presets: ModelMetadataPreset[], protectedFields = new Set<string>()) {
    const id = values.providerModelKey?.trim() || values.modelKey.trim();
    const ranked = models
        .filter((model) => model.protocol && model.capability && protocols.some((p) => p.value === model.protocol && p.capability === model.capability && p.enabled !== false))
        .map((model) => ({ model, score: Math.max(modelMatchScore(id, model.providerModelKey || model.modelKey, true), modelMatchScore(id, model.modelKey, true)) }));
    const score = Math.max(0, ...ranked.map((item) => item.score));
    const candidates = ranked.filter((item) => score > 0 && item.score === score);
    const template = candidates.length === 1 ? candidates[0].model : undefined;
    let next = { ...values };
    const blank = initialChannelModelValues(null, protocols);
    if (protectedFields.has("capability")) blank.capability = values.capability;
    if (protectedFields.has("protocol")) blank.protocol = values.protocol;
    else blank.protocol = protocols.find((p) => p.capability === blank.capability && p.enabled !== false)?.value;
    const newConfig = (capability: ModelCapabilityChoice, protocol: string | undefined) => {
        if (capability === "audio") return undefined;
        const config = defaultModelCapabilityConfig(protocol, id);
        const target = definitionForRelease(
            protocols.find((p) => p.value === protocol),
            values.protocol === protocol ? values.protocolRelease : undefined,
        );
        if (capability === "image" && config.image) config.image = resolveEditorImage(config.image, target, id, protocol, "new");
        return config;
    };
    blank.capabilityConfig = newConfig(blank.capability, blank.protocol);
    blank.priceTiers = blank.priceTiers.map((tier) => ({ ...tier, priceConfigured: false }));
    for (const key of ["displayName", "capability", "protocol", "capabilityConfig", "icon", "priceTiers"] as const) {
        if (!protectedFields.has(key)) Object.assign(next, { [key]: structuredClone(blank[key]) });
    }
    if (!protectedFields.has("priceTiers") && !protectedFields.has("priceCurrency")) next.priceCurrency = blank.priceCurrency;
    const sources: string[] = [];
    if (template && (!protectedFields.has("capability") || values.capability === template.capability) && (!protectedFields.has("protocol") || values.protocol === template.protocol)) {
        const defaults = initialChannelModelValues(template, protocols, "preserve");
        for (const key of ["capability", "protocol", "capabilityConfig", "icon"] as const) {
            if (key === "capabilityConfig" && score === 1) {
                if (!protectedFields.has(key)) next.capabilityConfig = newConfig(defaults.capability, defaults.protocol);
                continue;
            }
            if (!protectedFields.has(key)) Object.assign(next, { [key]: structuredClone(defaults[key]) });
        }
        if (
            !protectedFields.has("priceTiers") &&
            (!protectedFields.has("priceCurrency") || values.priceCurrency === defaults.priceCurrency) &&
            (!protectedFields.has("protocol") || values.protocol === template.protocol) &&
            (template.priceConfigured || template.priceTiers?.some((tier) => tier.priceConfigured))
        ) {
            next.priceTiers = defaults.priceTiers.map((tier) => ({ ...tier, providerModelKey: "" }));
            next.priceCurrency = defaults.priceCurrency;
            sources.push(`接口和价格参考 ${template.providerModelKey || template.modelKey}`);
        } else sources.push(`接口参考 ${template.providerModelKey || template.modelKey}`);
    }
    const preset = matchingModelPresets(presets, id)[0];
    const identity = modelFamilyIdentity(id);
    if (!protectedFields.has("displayName")) next.displayName = modelGroupName(values.modelKey);
    if (!protectedFields.has("icon")) next.icon = template?.icon?.trim() || identity?.icon || "";
    if (identity) sources.push(`Logo 匹配 ${identity.category}`);
    if (preset && !presetApplicationError(preset, next.capability)) {
        const applied = applyModelMetadataPreset(next, preset);
        if (!protectedFields.has("capabilityConfig")) next.capabilityConfig = applied.capabilityConfig;
        if (!protectedFields.has("icon")) next.icon = applied.icon;
        sources.push(`参数匹配 ${preset.id}`);
    }
    next.capabilityConfig = withoutStrictRegionVerification(next.capabilityConfig);
    return { values: next, source: sources.join("；") };
}

export function opensModelParameters(model: Pick<ChannelModel, "capability" | "protocol"> | null) {
    return Boolean(model?.protocol && (model.capability === "image" || model.capability === "video"));
}

export function replaceChannelModelFormValues(form: Pick<FormInstance<ChannelModelFormValues>, "setFieldsValue" | "setFieldValue">, values: ChannelModelFormValues) {
    const { capabilityConfig, ...fields } = values;
    form.setFieldsValue(fields);
    // 整体替换协议配置，避免 setFieldsValue 深合并后残留旧协议字段。
    form.setFieldValue("capabilityConfig", capabilityConfig);
}

export function editorSectionForField(name: (string | number)[]): EditorSection {
    return name[0] === "priceTiers" ? "pricing" : name[0] === "capabilityConfig" ? "capabilities" : "identity";
}

function resolveEditorImage(image: ImageCapabilityConfig, target: ModelProtocolDefinition | undefined, model: string, protocol: string | undefined, mode: "new" | "edit" | "preserve") {
    const definitions = target?.imageParameters;
    if (!definitions && !image.parameters && !standardImageSizeEncoding(target?.create)) return image;
    if (mode === "new" && protocol === "openai-image" && image.size.presets?.length) {
        image = { ...image, size: { ...image.size, defaultTier: "1k", values: ["auto", ...new Set(image.size.presets.map((preset) => preset.ratio))] } };
    }
    const resolved = resolveImageParameters(image, definitions || [], model, protocol, target?.create);
    const field = resolved.parameters?.find((p) => p.name === "imageResolution");
    // Defaults belong to a new draft or an enabled, unconfigured field — never a copy or a live edit.
    if (!field || mode === "preserve" || (mode === "edit" && (field.enabled === false || field.values?.length))) return resolved;
    const declared = definitions?.find((p) => p.name === field.name && imageParameterAppliesTo(p, model));
    if (!declared && mode === "new") return resolved;
    const patch = initialImageResolution(declared || field);
    if (!patch.values.length) return resolved;
    return updateImageParameterSchema(
        resolved,
        resolved.parameters!.map((p) => (p === field ? { ...p, ...patch, enabled: true } : p)),
        definitions || resolved.parameters,
        protocol,
    );
}

export function initialChannelModelValues(item: ChannelModel | null, protocols: ModelProtocolDefinition[], resolutionMode: "edit" | "preserve" = "edit"): ChannelModelFormValues {
    const capability = item?.capability || "text";
    const protocol = item ? item.protocol : protocols.find((p) => p.capability === capability && p.enabled !== false)?.value;
    const upstreamModel = item?.providerModelKey || item?.modelKey || "";
    const rawCapabilityConfig = item?.capabilityConfig || defaultModelCapabilityConfig(protocol, upstreamModel);
    let capabilityConfig =
        capability === "audio"
            ? undefined
            : (() => {
                  const normalized = normalizeModelCapabilityConfig(rawCapabilityConfig);
                  return normalized.image ? { ...normalized, image: normalizeLegacyImageResolutionConfig(protocol, normalized.image) } : normalized;
              })();
    const family = protocols.find((p) => p.value === protocol);
    const protocolRelease = item?.protocolRelease || family?.releases?.find((release) => release.current)?.sha256;
    const target = definitionForRelease(family, protocolRelease);
    if (capability === "video" && capabilityConfig?.video && target) {
        const preset = !item?.capabilityConfig && officialVideoCapabilityPreset(protocol, upstreamModel, target);
        capabilityConfig = { ...capabilityConfig, video: { ...(preset || capabilityConfig.video), modeLimits: target.videoModes?.[upstreamModel] } };
    }
    if (capabilityConfig?.image && capability === "image") {
        capabilityConfig = { ...capabilityConfig, image: resolveEditorImage(capabilityConfig.image, target, upstreamModel, protocol, !item?.capabilityConfig?.image ? "new" : resolutionMode) };
    }
    return {
        modelKey: item?.modelKey || "",
        providerModelKey: upstreamModel,
        displayName: modelGroupName(item?.modelKey || "", item?.displayName),
        channelLabel: item?.channelLabel || upstreamModel,
        tags: item?.tags?.map((tag) => ({ ...tag })) || [],
        description: item?.description || "",
        icon: item?.icon || "",
        capability,
        protocol,
        protocolRelease,
        priceTiers: item ? (item.priceTiers?.length ? item.priceTiers.map((tier) => priceTierToForm(tier, capabilityConfig?.image, protocol)) : [legacyPriceTierToForm(item)]) : [defaultPriceTier()],
        priceCurrency: item?.priceCurrency || "credits",
        referenceVideoBilling: capability === "video" && item?.referenceVideoBilling === true,
        enabled: item?.enabled ?? true,
        capabilityConfig,
    };
}

export function duplicateChannelModelValues(item: ChannelModel, protocols: ModelProtocolDefinition[], channelModels: ChannelModel[]): ChannelModelFormValues {
    const values = sourceConfigurationValues(item, protocols);
    const sourceUpstream = normalizeUpstreamModelKey(item.providerModelKey || item.modelKey);
    const base = Array.from(normalizeUpstreamModelKey(item.modelKey));
    const occupied = new Set(channelModels.map((model) => normalizeUpstreamModelKey(model.modelKey)));
    let modelKey: string;
    for (let n = 1; ; n++) {
        const suffix = n === 1 ? "-copy" : `-copy-${n}`;
        modelKey = base.slice(0, 120 - suffix.length).join("") + suffix;
        if (!occupied.has(modelKey) && modelKey !== item.modelKey) break;
    }
    return {
        ...values,
        copyMode: "duplicate",
        capabilityConfig: withoutStrictRegionVerification(values.capabilityConfig),
        modelKey,
        providerModelKey: sourceUpstream,
        priceTiers: values.priceTiers.map((tier) => (normalizeUpstreamModelKey(tier.providerModelKey) === sourceUpstream ? { ...tier, providerModelKey: "" } : tier)),
    };
}

// Clear incompatible selectors, but never silently convert prices or billing units.
export function changeChannelModelCapability(values: ChannelModelFormValues, protocols: ModelProtocolDefinition[]): ChannelModelFormValues {
    const capability = values.capability;
    const protocol = protocols.find((p) => p.value === values.protocol && p.capability === capability && p.enabled !== false)?.value || protocols.find((p) => p.capability === capability && p.enabled !== false)?.value;
    const upstreamModel = values.providerModelKey?.trim() || values.modelKey.trim();
    const capabilityConfig = capability === "audio" ? undefined : defaultModelCapabilityConfig(protocol, upstreamModel);
    const definitions = protocols.find((p) => p.value === protocol)?.imageParameters;
    if (capabilityConfig?.image && definitions && (!definitions.length || definitions.some((field) => imageParameterAppliesTo(field, upstreamModel)))) {
        capabilityConfig.image.parameters = [];
        if (!capabilityConfig.image.resolution.supported || !definitions.some((p) => imageParameterAppliesTo(p, upstreamModel) && p.name === "size" && p.encoding === "pixels" && !p.values?.length)) capabilityConfig.image.size.presets = undefined;
    }
    return updateChannelModelUpstreamCapabilities(
        {
            ...values,
            protocol,
            protocolRelease: values.protocol === protocol ? values.protocolRelease : protocols.find((p) => p.value === protocol)?.releases?.find((release) => release.current)?.sha256,
            capabilityConfig,
            priceTiers: values.priceTiers.map((tier) => ({
                ...tier,
                operation: "*",
                imageSelector: {},
                imageResolution: "*",
                quality: "*",
                size: "*",
                resolution: "*",
                videoSeconds: 0,
                videoGenerateAudio: "*",
                imageCount: 0,
            })),
        },
        protocols,
    );
}

export function changeChannelModelProtocol(values: ChannelModelFormValues, protocol: string, protocols: ModelProtocolDefinition[] = []): ChannelModelFormValues {
    const next: ChannelModelFormValues = {
        ...values,
        protocol,
        protocolRelease: protocols.find((p) => p.value === protocol)?.releases?.find((release) => release.current)?.sha256,
        capabilityConfig: values.capabilityConfig || (values.capability === "audio" ? undefined : defaultModelCapabilityConfig(protocol, values.providerModelKey?.trim() || values.modelKey.trim())),
    };
    const resolved = updateChannelModelUpstreamCapabilities(next, protocols);
    if (values.capability === "image" && resolved.capabilityConfig?.image?.parameters && !values.capabilityConfig?.image?.parameters) {
        return {
            ...resolved,
            priceTiers: values.priceTiers.map((tier) => {
                const { operation: _operation, ...selector } = skuSelectorFromForm("image", tier, values.capabilityConfig);
                return { ...tier, imageSelector: { ...selector, ...tier.imageSelector } };
            }),
        };
    }
    return resolved;
}

export function updateChannelModelUpstreamCapabilities(values: ChannelModelFormValues, protocols: ModelProtocolDefinition[] = []): ChannelModelFormValues {
    const target = definitionForRelease(
        protocols.find((p) => p.value === values.protocol),
        values.protocolRelease,
    );
    const workflows = target?.workflows;
    if (values.capability === "video" && workflows?.length) {
        // 工作流协议的画面规格必须写回表单；只在界面上投影会让保存提交旧协议的分辨率。
        const profile = values.capabilityConfig || defaultModelCapabilityConfig(values.protocol, values.providerModelKey || values.modelKey);
        const workflow = findProtocolWorkflow(workflows, values.protocol, values.providerModelKey?.trim() || values.modelKey.trim());
        if (!profile.video || !workflow) return values;
        const video = resolveWorkflowVideoScreenSpec(profile.video, workflow);
        if (JSON.stringify(video) === JSON.stringify(profile.video)) return values;
        return { ...values, capabilityConfig: { ...profile, video } };
    }
    if (values.capability === "video" && values.capabilityConfig?.video && target) {
        const video = values.capabilityConfig.video;
        const modeLimits = target.videoModes?.[values.providerModelKey?.trim() || values.modelKey.trim()];
        if (modeLimits !== video.modeLimits) return { ...values, capabilityConfig: { ...values.capabilityConfig, video: { ...video, modeLimits } } };
    }
    const definitions = target?.imageParameters;
    if (values.capability === "image" && (definitions || values.capabilityConfig?.image?.parameters || standardImageSizeEncoding(target?.create))) {
        const profile = values.capabilityConfig || defaultModelCapabilityConfig(values.protocol, values.providerModelKey || values.modelKey);
        if (profile.image) {
            const fresh = profile.image.parameters?.length === 0;
            const resolved = resolveEditorImage(profile.image, target, values.providerModelKey?.trim() || values.modelKey.trim(), values.protocol, fresh ? "new" : "preserve");
            return { ...values, capabilityConfig: { ...profile, image: fresh ? initializeImageRatioDefaults(resolved, resolved.parameters!, undefined, undefined, values.protocol) : resolved } };
        }
    }
    if (values.capability !== "image" || values.protocol !== "cangyuan-midjourney-v82") return values;
    const defaults = defaultModelCapabilityConfig(values.protocol, values.providerModelKey?.trim() || values.modelKey.trim());
    const image = values.capabilityConfig?.image;
    if (!image) return { ...values, capabilityConfig: defaults };
    if (image.size.parameter !== "aspect_ratio") return values;
    const tier = defaults.image!.size.presets![0].tier;
    const presets = imageSizePresets(image);
    if (presets.length && presets.every((preset) => preset.tier === tier)) return values;
    const ratios = Array.from(new Set(presets.map((preset) => preset.ratio)));
    return {
        ...values,
        capabilityConfig: {
            ...values.capabilityConfig!,
            image: { ...image, size: { ...image.size, presets: ratios.length ? ratios.map((ratio) => imagePresetForRatio(tier, ratio)) : defaults.image!.size.presets } },
        },
    };
}

export function validateChannelModelProtocol(capability: string, protocol: string | undefined, protocols: ModelProtocolDefinition[]) {
    if (!protocols.some((p) => p.value === protocol && p.capability === capability && p.enabled !== false)) {
        throw new Error("请选择当前能力下已启用的请求协议");
    }
}

export function validateChannelModelPrices(values: Pick<ChannelModelFormValues, "capability" | "protocol" | "protocolRelease" | "priceTiers" | "capabilityConfig"> & { referenceVideoBilling?: boolean; protocols?: ModelProtocolDefinition[] }) {
    const { capability, protocol, priceTiers } = values;
    const referenceVideoBilling = capability === "video" && values.referenceVideoBilling === true;
    if (!priceTiers?.length) throw new Error("请至少配置一个价格档");
    const firstDefault = priceTiers.findIndex((tier) => tier.matchMode === "default");
    const nextDefault = priceTiers.findIndex((tier, index) => index > firstDefault && tier.matchMode === "default");
    if (nextDefault >= 0) throw new PriceTierIssue(nextDefault, "只能配置一个所有规格统一价格");
    const selectorIssues = priceSelectorProblems(values);
    if (selectorIssues.length) throw new PriceTierIssue(selectorIssues[0].row, selectorIssues.map((issue) => issue.message).join("；"));
    const operations: Record<string, string[]> = {
        text: ["text_generation"],
        image: ["text_to_image", "image_to_image", "layered_generation", "layer_decomposition"],
        video: ["text_to_video", "image_to_video", "video_to_video", ...(values.capabilityConfig?.video?.processing ? ["enhance", "depth"] : [])],
        audio: [],
    };
    priceTiers.forEach((tier, index) => {
        const fail = (text: string) => {
            throw new PriceTierIssue(index, `价格档 ${index + 1}：${text}`);
        };
        if (!tier.matchMode) fail("请选择价格规则适用范围");
        if (!["fixed_request", "per_second", "token", "image_usage"].includes(tier.billingMode)) fail("请选择计费方式");
        if (tier.billingMode === "image_usage" && (capability !== "image" || !validImagePricingForm(tier.imagePricing))) fail("请配置完整有效的图片用量价格");
        if (tier.billingMode === "image_usage" && tier.costConfigured && !validImagePricingForm(tier.costImagePricing)) fail("请配置完整有效的图片用量成本价");
        if (tier.billingMode === "per_second" && capability !== "video" && capability !== "audio") fail("按秒计费仅支持视频或音频，请重新选择计费方式并核对价格");
        if (tier.billingMode === "token" && !modelProtocolSupportsTokenBilling(capability, protocol)) fail("当前模型能力不支持 Token 计费，请重新选择计费方式并核对价格");
        if (tier.matchMode === "advanced") {
            if (tier.operation && tier.operation !== "*" && !operations[capability]?.includes(tier.operation)) fail("生成方式与模型能力不匹配");
            const specific = (value: string | undefined) => Boolean(value && value !== "*");
            const image = values.capabilityConfig?.image;
            if (!tier.operation) fail("请选择生成方式");
            if (capability === "video" && !tier.resolution) fail("请选择分辨率");
            if (capability === "image" && image && !image.parameters) {
                if ((image.resolution.supported || imageResolutionTiers(image).length) && !tier.imageResolution) fail("请选择上游分辨率");
                if (image.quality.supported && !tier.quality) fail("请选择画质");
            }
            const imageCondition =
                Object.values(tier.imageSelector || {}).some(specific) ||
                (image?.resolution.supported !== false && specific(tier.imageResolution)) ||
                (image?.quality.supported !== false && specific(tier.quality)) ||
                specific(tier.resolution) ||
                specific(tier.size);
            if (!(specific(tier.operation) || (capability === "image" && imageCondition) || (capability === "video" && (specific(tier.resolution) || (values.capabilityConfig?.video?.processing && specific(tier.fpsBand))))))
                fail("规格价格至少需要一个匹配条件；统一价格请选择默认价格");
        }
        const prices =
            tier.billingMode === "image_usage"
                ? []
                : tier.billingMode !== "token"
                  ? [tier.unitPrice]
                  : capability === "video"
                    ? [tier.outputTokenPrice]
                    : [tier.inputTokenPrice, tier.outputTokenPrice, tier.cachedTokenPrice, tier.cacheWriteTokenPrice === undefined ? 0 : tier.cacheWriteTokenPrice];
        const unconfigured = tier.priceConfigured === false && tier.enabled === false;
        if (prices.some((price) => !(unconfigured && (price === null || price === undefined)) && (typeof price !== "number" || !Number.isFinite(price) || price < 0 || price > 1_000_000)))
            fail("积分价格必须是 0 到 1000000 之间的有效数值；空金额未配置，不能启用");
        if (referenceVideoBilling && tier.priceConfigured !== false && tier.enabled !== false && (tier.billingMode === "per_second" || tier.billingMode === "token")) {
            const [base, reference] = tier.billingMode === "per_second" ? [tier.unitPrice, tier.referenceVideoUnitPrice] : [tier.outputTokenPrice, tier.referenceVideoOutputTokenPrice];
            if (typeof reference !== "number" || !Number.isFinite(reference) || reference < 0 || reference > 1_000_000) fail("带参考视频的价格必须是 0 到 1000000 之间的有效数值");
            // 与后端一致：基础价收费时带参考视频价不能为 0，避免挂参考视频反而免费。
            if (typeof base === "number" && base > 0 && reference === 0) fail("已开启参考视频计费，请填写带参考视频的价格");
        }
        if (tier.costConfigured) {
            const costs =
                tier.billingMode === "image_usage"
                    ? []
                    : tier.billingMode !== "token"
                      ? [tier.costUnitPrice]
                      : capability === "video"
                        ? [tier.costOutputTokenPrice]
                        : [tier.costInputTokenPrice, tier.costOutputTokenPrice, tier.costCachedTokenPrice, tier.costCacheWriteTokenPrice ?? 0];
            if (costs.some((price) => typeof price !== "number" || !Number.isFinite(price) || price < 0 || price > 1_000_000)) fail("积分成本价必须是 0 到 1000000 之间的有效数值");
            if (referenceVideoBilling && tier.priceConfigured !== false && tier.enabled !== false && (tier.billingMode === "per_second" || tier.billingMode === "token")) {
                const [baseCost, referenceCost] = tier.billingMode === "per_second" ? [tier.costUnitPrice, tier.costReferenceVideoUnitPrice] : [tier.costOutputTokenPrice, tier.costReferenceVideoOutputTokenPrice];
                if (typeof referenceCost !== "number" || !Number.isFinite(referenceCost) || referenceCost < 0 || referenceCost > 1_000_000) fail("带参考视频的成本价必须是 0 到 1000000 之间的有效数值");
                // 与后端一致：基础成本价不为 0 时必须填写带参考视频成本价，避免挂参考视频的订单记成 0 成本。
                if (baseCost > 0 && referenceCost === 0) fail("已开启参考视频计费，请填写带参考视频的成本价");
            }
        }
        if (capability === "text" && tier.billingMode === "token") {
            try {
                validateTokenPriceRules(tier, tier.tokenRules);
            } catch (error) {
                fail(error instanceof Error ? error.message : "分时与上下文价格无效");
            }
        }
    });
}

/** 与后端 normalizeTokenPriceRules 同口径；只校验会被提交的文本 Token 档规则。 */
export function validateTokenPriceRules(tier: Pick<PriceTierFormValues, "tokenRulesEnabled"> | undefined, rules: TokenPriceRuleFormValues[] | undefined) {
    const list = rules || [];
    if (tier?.tokenRulesEnabled && !list.length) throw new Error("已启用分时与上下文价格，请至少添加一条规则");
    if (list.length > 48) throw new Error("每个价格档最多 48 条分时与上下文规则");
    list.forEach((rule, index) => {
        const fail = (text: string) => {
            throw new Error(`分时规则 ${index + 1}：${text}`);
        };
        if (!rule?.weekdays?.length) fail("请至少选择一天");
        const start = tokenRuleClockMinutes(rule.start);
        const end = tokenRuleClockMinutes(rule.end, true);
        if (start === null) fail("开始时间格式为 HH:MM（00:00–23:59）");
        if (end === null) fail("结束时间格式为 HH:MM，最晚 24:00");
        if (start! >= end!) fail("结束时间必须晚于开始时间；跨零点请拆成两条规则");
        const min = rule.minInputTokens ?? 0;
        if (!Number.isInteger(min) || min < 0) fail("输入上下文下限必须是不小于 0 的整数");
        if (rule.maxInputTokens !== null && rule.maxInputTokens !== undefined && (!Number.isInteger(rule.maxInputTokens) || rule.maxInputTokens <= min)) fail("输入上下文上限必须大于下限，或留空表示不限");
        const prices = [rule.inputTokenPrice, rule.outputTokenPrice, rule.cachedTokenPrice, rule.cacheWriteTokenPrice ?? 0];
        if (prices.some((price) => typeof price !== "number" || !Number.isFinite(price) || price < 0 || price > 1_000_000)) fail("Token 价格必须是 0 到 1000000 之间的有效数值");
    });
}

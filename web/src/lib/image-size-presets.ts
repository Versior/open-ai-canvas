import { buildImageResolutionOptions, type ImageResolutionOption, type ImageResolutionTier } from "./image-resolution-tiers";
import { imageResolutionValue, imageTierKey } from "./image-resolution-selection.mjs";
import { IMAGE_RESOLUTIONS, imagePresetForRatio, imageSingleSizeTier } from "./image-request-size.mjs";
import type { ImageCapabilityConfig } from "./model-capabilities";

export { IMAGE_RESOLUTIONS, imagePresetForRatio, imageSingleSizeTier };
export { imagePresetValue } from "./image-resolution-selection.mjs";
// 1.5K 只在模型明确配置此档位时出现，既有模型的档位保持原有顺序。
export function imageResolutionTiers(profile: ImageCapabilityConfig): ImageResolutionTier[] {
    if (profile.resolution.supported) return profile.resolution.values;
    if (profile.parameters) return [];
    const declares15k = Boolean(profile.size.presets?.some((preset) => preset.tier === "1.5k") || profile.quality.values.includes("1.5k"));
    if (!declares15k) return IMAGE_RESOLUTIONS;
    // Seedream 5.0 最高 2K：声明了 1.5K 且没有 4K 档位时只提供 1K / 1.5K / 2K。
    const declares4k = Boolean(profile.size.presets?.some((preset) => preset.tier === "4k") || profile.quality.values.includes("4k") || profile.resolution.values.includes("4k"));
    return declares4k ? ["1k", "1.5k", "2k", "4k"] : ["1k", "1.5k", "2k"];
}
export const IMAGE_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "4:5", "5:4", "21:9"];
// Administrator's initial selection; plugin constraints still bound these choices.
export const DEFAULT_IMAGE_RATIOS = ["1:1", "4:3", "3:4", "16:9", "9:16", "21:9"];

export function imageQualityForTier(profile: ImageCapabilityConfig, tier: ImageResolutionTier) {
    if (profile.parameters) return undefined;
    const aliases: Record<string, string[]> = { "1k": ["1k", "low"], "1.5k": ["1.5k"], "2k": ["2k", "medium"], "4k": ["4k", "high"] };
    return profile.quality.supported ? profile.quality.values.find((value) => aliases[imageTierKey(tier)]?.includes(imageTierKey(value))) : undefined;
}

export function imageResolutionUsesQuality(profile: ImageCapabilityConfig) {
    if (profile.parameters) return false;
    return (
        !profile.resolution.supported &&
        profile.size.parameter === "aspect_ratio" &&
        profile.quality.supported &&
        Boolean(profile.resolutionUsesQuality || profile.quality.values.some((value) => IMAGE_RESOLUTIONS.includes(value.toLowerCase() as ImageResolutionTier) || value.toLowerCase() === "1.5k"))
    );
}

export function imageTierAvailable(profile: ImageCapabilityConfig, tier: ImageResolutionTier) {
    // 声明值可能是大写的 1K/2K/4K，档位比较忽略大小写。
    const normalizedTier = imageTierKey(tier);
    if (profile.resolution.supported) return imageResolutionValue(profile.resolution.values, tier) !== undefined;
    if (profile.parameters) return (profile.size.parameter === "size" && profile.size.allowCustom) || Boolean(profile.size.presets?.some((preset) => imageTierKey(preset.tier) === normalizedTier));
    // 质量参数能映射档位时按上游质量裁剪；管理员尺寸预设存在时再取交集，避免默认 low/medium/high 把未启用的 1K 显示出来。
    if (profile.size.parameter !== "aspect_ratio") return profile.size.parameter !== "none";
    const configuredTiers = new Set(profile.size.presets?.map((preset) => imageTierKey(preset.tier)));
    if (imageResolutionUsesQuality(profile)) {
        if (!imageQualityForTier(profile, tier)) return false;
        return configuredTiers.size ? configuredTiers.has(normalizedTier) : true;
    }
    if (configuredTiers.size) return configuredTiers.has(normalizedTier);
    // 无质量映射且无预设时,后端 filterImageSizePresets 会返回全部预设或空;
    // 前端不应硬编码 1k 兜底,避免产生后端不认可的幻影选项。
    return false;
}

export function imageQualityForSelection(profile: ImageCapabilityConfig, tier: ImageResolutionTier) {
    if (profile.parameters) return undefined;
    if (imageResolutionUsesQuality(profile)) return imageQualityForTier(profile, tier);
    return !profile.resolution.supported && !profile.quality.supported && imageTierAvailable(profile, tier) ? tier : undefined;
}

export function imageSizePresets(profile: ImageCapabilityConfig): ImageResolutionOption[] {
    if (profile.size.parameter === "none") return [];
    if (profile.parameters && !profile.resolution.supported && (profile.parameters.some((field) => field.name === "imageResolution") || profile.size.parameter !== "size")) {
        const tier = imageSingleSizeTier(profile);
        return (profile.size.presets || []).filter((preset) => imageTierKey(preset.tier) === imageTierKey(tier));
    }
    if (profile.size.presets) return profile.size.presets;
    if (profile.parameters) return [];
    const pixels = buildImageResolutionOptions(profile.size.values);
    const tiers = profile.size.parameter === "aspect_ratio" ? imageResolutionTiers(profile).filter((tier) => imageQualityForTier(profile, tier)) : [];
    const ratios = tiers.flatMap((tier) =>
        profile.size.values.flatMap((ratio) => {
            try {
                const preset = imagePresetForRatio(tier, ratio);
                return pixels.some((pixel) => pixel.ratio === preset.ratio) ? [] : [preset];
            } catch {
                return [];
            }
        }),
    );
    return [...pixels, ...ratios];
}

/** 无像素映射表时仅展示此型号声明的比例与档位组合；像素为参考，不写回模型配置。 */
export function imageDeclaredSizePresets(profile: ImageCapabilityConfig): ImageResolutionOption[] {
    if (profile.size.presets?.length || !profile.resolution.supported || profile.size.parameter !== "aspect_ratio") return [];
    const sizes = profile.parameters ? profile.parameters.find((field) => field.name === "size" && field.enabled !== false)?.values : profile.size.values;
    const ratios = [...new Set((sizes ?? []).filter((value): value is string => typeof value === "string" && value !== "auto"))];
    const tiers = [...new Set(profile.resolution.values.map((value) => value.trim().toLowerCase()))].filter((tier) => tier === "1k" || tier === "1.5k" || tier === "2k" || tier === "4k");
    return tiers.flatMap((tier) =>
        ratios.flatMap((ratio) => {
            const preset = imageDeclaredPresetForRatio(tier, ratio);
            return preset ? [preset] : [];
        }),
    );
}

/** 保留声明的比例原值（9:21 不能约分成 3:7）；超过 3:1 的比例按档位像素估算换算参考。 */
function imageDeclaredPresetForRatio(tier: ImageResolutionTier, ratio: string): ImageResolutionOption | undefined {
    try {
        return { ...imagePresetForRatio(tier, ratio), ratio };
    } catch {
        const match = ratio.match(/^(\d{1,5})\s*[:：]\s*(\d{1,5})$/);
        const pixelTable: Record<string, number> = { "1k": 1_048_576, "1.5k": 2_359_296, "2k": 4_194_304, "4k": 8_294_400 };
        const pixels = pixelTable[tier];
        if (!match || !pixels) return undefined;
        const w = Number(match[1]);
        const h = Number(match[2]);
        if (!w || !h) return undefined;
        let width = Math.max(16, Math.round(Math.sqrt((pixels * w) / h) / 16) * 16);
        let height = Math.max(16, Math.round((width * h) / w / 16) * 16);
        while ((width * height > pixels || Math.max(width, height) > 3840) && width > 16 && height > 16) {
            if (width >= height) {
                width -= 16;
                height = Math.max(16, Math.round((width * h) / w / 16) * 16);
            } else {
                height -= 16;
                width = Math.max(16, Math.round((height * w) / h / 16) * 16);
            }
        }
        return { tier, ratio, width, height, size: `${width}x${height}` };
    }
}

export function imageSizeConfigWithPresets(profile: ImageCapabilityConfig, presets: ImageResolutionOption[]): ImageCapabilityConfig["size"] {
    const values = [...new Set(presets.map((preset) => (profile.size.parameter === "aspect_ratio" ? preset.ratio : preset.size || preset.ratio)))];
    if (profile.size.values.includes("auto")) values.unshift("auto");
    if (!values.length) values.push("auto");
    return { ...profile.size, presets, values, default: values.includes(profile.size.default) ? profile.size.default : values[0] || "auto" };
}

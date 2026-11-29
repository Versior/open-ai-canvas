import { imageResolutionValue, imageTierKey, sameImageRatio, standaloneImageDefaultPreset } from "./image-resolution-selection.mjs";

/** @typedef {import('./model-capabilities').ImageCapabilityConfig} ImageProfile */

/** @type {Record<string, number>} */
const QUALITY_BASE = { low: 1024, medium: 2048, high: 2880, standard: 1024, hd: 2048 };
/** @type {Record<string, string>} */
const QUALITY_ALIASES = { "1k": "low", "2k": "medium", "4k": "high" };
const DEFAULT_IMAGE_SHORT_SIDE = 1024;
const IMAGE_SIZE_STEP = 16;
const IMAGE_MIN_PIXELS = 655360;
const IMAGE_MAX_PIXELS = 8294400;
const IMAGE_MAX_EDGE = 3840;
const IMAGE_MAX_RATIO = 3;

export const IMAGE_RESOLUTIONS = ["1k", "2k", "4k"];
/** @type {Record<string, string[]>} */
const standardSizes = {
    "1:1": ["1024x1024", "2048x2048", "2880x2880"],
    "16:9": ["1824x1024", "2752x1536", "3840x2160"],
    "9:16": ["1024x1824", "1536x2752", "2160x3840"],
    "4:3": ["1360x1024", "2304x1728", "3264x2448"],
    "3:4": ["1024x1360", "1728x2304", "2448x3264"],
    "3:2": ["1536x1024", "2496x1664", "3504x2336"],
    "2:3": ["1024x1536", "1664x2496", "2336x3504"],
    "4:5": ["1024x1280", "1792x2240", "2560x3200"],
    "5:4": ["1280x1024", "2240x1792", "3200x2560"],
    "21:9": ["2048x878", "3136x1344", "3808x1632"],
};

/** @param {string} tier @param {string} input */
export function imagePresetForRatio(tier, input) {
    const match = input.trim().match(/^(\d{1,5})\s*[:：]\s*(\d{1,5})$/);
    if (!match) throw new Error("请输入宽高比，例如 16:9");
    const w = Number(match[1]),
        h = Number(match[2]);
    if (!w || !h || Math.max(w, h) / Math.min(w, h) > IMAGE_MAX_RATIO) throw new Error("宽高比必须为正数，且不超过 3:1");
    const ratio = Object.keys(standardSizes).find((key) => sameImageRatio(key, `${w}:${h}`)) || resolveAspectRatio(`${w}x${h}`);
    const tierKey = imageTierKey(tier);
    const index = IMAGE_RESOLUTIONS.indexOf(tierKey);
    if (index < 0 && tierKey !== "1.5k") throw new Error("此分辨率没有可换算的像素尺寸，请配置尺寸映射");
    const standard = standardSizes[ratio]?.[index];
    const pixels = tierKey === "1.5k" ? 2_359_296 : [1_048_576, 4_194_304, IMAGE_MAX_PIXELS][index];
    let width = Math.round(Math.sqrt((pixels * w) / h) / IMAGE_SIZE_STEP) * IMAGE_SIZE_STEP;
    let height = Math.round((width * h) / w / IMAGE_SIZE_STEP) * IMAGE_SIZE_STEP;
    while (width * height > pixels || Math.max(width, height) > IMAGE_MAX_EDGE) {
        if (width >= height) {
            width -= IMAGE_SIZE_STEP;
            height = Math.round((width * h) / w / IMAGE_SIZE_STEP) * IMAGE_SIZE_STEP;
        } else {
            height -= IMAGE_SIZE_STEP;
            width = Math.round((height * w) / h / IMAGE_SIZE_STEP) * IMAGE_SIZE_STEP;
        }
    }
    if (standard) [width, height] = standard.split("x").map(Number);
    return { tier, ratio, width, height, size: `${width}x${height}` };
}

/** @param {string} quality */
export function normalizeQuality(quality) {
    const value = quality.trim().toLowerCase();
    const normalized = QUALITY_ALIASES[value] || value;
    return Object.hasOwn(QUALITY_BASE, normalized) ? normalized : undefined;
}

/** @param {string} value */
export function parseImageRatio(value) {
    const parts = value.split(":");
    if (parts.length !== 2) throw new Error("图像尺寸格式不支持，请使用 auto、9:16 或 1024x1024");
    const w = Number(parts[0]);
    const h = Number(parts[1]);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) throw new Error("图像比例必须是正数，例如 9:16");
    if (Math.max(w, h) / Math.min(w, h) > IMAGE_MAX_RATIO) throw new Error("图像宽高比不能超过 3:1，请调整尺寸");
    return { width: w, height: h };
}

/** @param {string} value */
export function parseImageDimensions(value) {
    const match = value.match(/^(\d+)x(\d+)$/i);
    if (!match) return null;
    return { width: Number(match[1]), height: Number(match[2]) };
}

/** @param {number} width @param {number} height */
export function validateImageSize(width, height, requireStepAlignment = true) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) throw new Error("图像尺寸必须是正整数，例如 1024x1024");
    if (requireStepAlignment && (width % IMAGE_SIZE_STEP !== 0 || height % IMAGE_SIZE_STEP !== 0)) throw new Error("图像尺寸的宽高必须是 16 的倍数，请调整尺寸");
    if (Math.max(width, height) > IMAGE_MAX_EDGE) throw new Error("图像尺寸最长边不能超过 3840px，请调整尺寸");
    if (Math.max(width, height) / Math.min(width, height) > IMAGE_MAX_RATIO) throw new Error("图像宽高比不能超过 3:1，请调整尺寸");
    const pixels = width * height;
    if (pixels < IMAGE_MIN_PIXELS || pixels > IMAGE_MAX_PIXELS) throw new Error("图像总像素需在 655360 到 8294400 之间，请调整尺寸");
}

/** @param {string | undefined} quality @param {string} ratio */
export function resolveSize(quality, ratio) {
    const parsedRatio = parseImageRatio(ratio);
    const basePixels = quality ? QUALITY_BASE[quality] : undefined;
    const isLandscape = parsedRatio.width >= parsedRatio.height;
    const longRatio = isLandscape ? parsedRatio.width / parsedRatio.height : parsedRatio.height / parsedRatio.width;
    let longSide, shortSide;
    if (basePixels) {
        longSide = Math.floor(Math.sqrt(basePixels * basePixels * longRatio) / IMAGE_SIZE_STEP) * IMAGE_SIZE_STEP;
        shortSide = Math.round(longSide / longRatio / IMAGE_SIZE_STEP) * IMAGE_SIZE_STEP;
    } else {
        shortSide = DEFAULT_IMAGE_SHORT_SIDE;
        longSide = Math.round((shortSide * longRatio) / IMAGE_SIZE_STEP) * IMAGE_SIZE_STEP;
    }
    const width = isLandscape ? longSide : shortSide;
    const height = isLandscape ? shortSide : longSide;
    validateImageSize(width, height);
    return `${width}x${height}`;
}

/** @param {string | undefined} quality @param {string} size */
export function resolveRequestSize(quality, size) {
    const value = size.trim();
    if (!value || value.toLowerCase() === "auto") return undefined;
    const dimensions = parseImageDimensions(value);
    if (dimensions) {
        validateImageSize(dimensions.width, dimensions.height);
        return `${dimensions.width}x${dimensions.height}`;
    }
    if (value.includes(":")) return resolveSize(quality, value);
    throw new Error("图像尺寸格式不支持，请使用 auto、9:16 或 1024x1024");
}

/** @param {string} value */
export function resolveAspectRatio(value) {
    const normalized = value.trim().toLowerCase().replace("×", "x");
    if (normalized.includes(":")) return normalized;
    const dimensions = parseImageDimensions(normalized);
    if (!dimensions) throw new Error("图像比例格式不支持，请使用 3:4 或 1024x1360");
    let a = dimensions.width,
        b = dimensions.height;
    while (b) [a, b] = [b, a % b];
    const divisor = Math.max(1, a);
    return `${dimensions.width / divisor}:${dimensions.height / divisor}`;
}

/** @typedef {{size: string, quality?: string, imageResolution?: string}} ImageSizeSelection */

/** @param {ImageProfile} profile @param {ImageSizeSelection} settings @param {string} [protocol] */
export function resolveImageRequestSize(profile, settings, protocol) {
    const { allowCustom, presets, values } = profile.size;
    const input = settings.size.trim() || profile.size.default;
    if (profile.size.parameter === "none" || !input || imageTierKey(input) === "auto") return undefined;
    const encoding = profile.parameters?.find((p) => p.name === "size" && p.enabled !== false)?.encoding;
    const ratioWire = protocol === "grok-image" || protocol === "gemini-image" || encoding === "ratio" || (!encoding && profile.size.parameter === "aspect_ratio" && protocol !== "openai-image");
    const tier = selectedImageRequestTier(profile, settings);
    const candidates = presets?.filter((p) => p.size === input || sameImageRatio(p.ratio, input));
    const preset = candidates?.find((p) => !tier || imageTierKey(p.tier) === tier);
    const dimensions = parseImageDimensions(input);
    const standaloneDefault = dimensions && !candidates?.length && input === profile.size.default && tier === selectedImageRequestTier(profile, {});
    if (!preset && tier && presets?.length && !standaloneDefault && (!allowCustom || (dimensions && (candidates?.length || input === profile.size.default)))) throw new Error("当前分辨率不支持所选图片尺寸或宽高比");
    if (!allowCustom && !preset && !values.includes(input)) throw new Error("图片尺寸不在当前模型支持范围内");
    if (ratioWire) {
        const value = preset && (dimensions || !values.includes(input)) ? preset.ratio : resolveAspectRatio(input);
        return { parameter: "aspect_ratio", value: protocol === "grok-image" && dimensions && !preset ? grokRatioForPixels(dimensions) : value };
    }
    if (preset || dimensions) {
        const value = preset?.size ?? input;
        const pixels = parseImageDimensions(value);
        if (!pixels || !Number.isSafeInteger(pixels.width) || !Number.isSafeInteger(pixels.height) || pixels.width <= 0 || pixels.height <= 0) throw new Error("模型配置的像素尺寸无效");
        if (!encoding || (!preset && !values.includes(input))) validateImageSize(pixels.width, pixels.height, !preset && !values.includes(input));
        return { parameter: "size", value };
    }
    if (encoding === "pixels") throw new Error("当前比例与分辨率缺少明确的像素尺寸映射");
    if (tier) {
        const { size } = imagePixelPresetForRatio(profile, tier, input);
        return { parameter: "size", value: size };
    }
    const value = resolveRequestSize(undefined, input);
    return value ? { parameter: "size", value } : undefined;
}

/** 与服务端 Grok 适配器一致，取整后的像素也能还原成协议比例。 @param {{width: number, height: number}} pixels */
function grokRatioForPixels({ width, height }) {
    if (width === height) return "1:1";
    const r = width / height;
    if (r >= 1.7 && r <= 1.8) return "16:9";
    if (r >= 1 / 1.8 && r <= 1 / 1.7) return "9:16";
    if (r > 1.2 && r < 1.4) return "4:3";
    if (r > 0.7 && r < 0.85) return "3:4";
    if (r >= 0.6 && r < 0.72) return "2:3";
    if (r > 1.35 && r < 1.6) return "3:2";
    if (r > 0.45 && r < 0.55) return "1:2";
    if (r > 1.85 && r < 2.2) return "2:1";
    return width > height ? "16:9" : "9:16";
}

/** @typedef {{protocol: string, wire?: ReturnType<typeof resolveImageRequestSize>}} ImageRequestSpec */

/** @param {ImageRequestSpec | undefined} confirmed @param {ImageRequestSpec} current */
export function assertConfirmedImageRequestSpec(confirmed, current) {
    if (!confirmed || confirmed.protocol !== current.protocol || confirmed.wire?.parameter !== current.wire?.parameter || confirmed.wire?.value !== current.wire?.value) {
        throw new Error("图片型号的协议或请求尺寸已变化或缺失，请重新确认生成设置");
    }
}

/** 任务和报价使用型号声明的枚举；只有模型出网时才改成协议字段。 @param {ImageProfile} profile @param {ImageSizeSelection} settings @param {string} [protocol] */
function imageOrderOutput(profile, settings, protocol) {
    const wire = resolveImageRequestSize(profile, settings, protocol);
    const input = settings.size.trim() || profile.size.default;
    return { size: profile.size.values.includes(input) ? input : wire?.value || "auto", wire };
}

/** @param {ImageProfile} profile @param {ImageSizeSelection} settings */
export function resolveImageTaskSize(profile, settings) {
    return imageOrderOutput(profile, settings).size;
}

/** @param {ImageProfile | undefined} profile @param {{quality?: string, imageResolution?: string}} settings @param {{width: number, height: number}} [source] @param {string} [protocol] */
export function resolveSourceImageOutput(profile, settings, source, protocol) {
    if (!profile) return;
    const size = imageSizeForSource(profile, settings, source);
    if (size) return imageOrderOutput(profile, { ...settings, size }, protocol);
}

/** @param {ImageProfile} profile @param {{quality?: string, imageResolution?: string}} settings */
export function selectedImageRequestTier(profile, settings) {
    const field = profile.resolution.supported ? profile.resolution : profile.quality;
    const selected = imageTierKey(profile.resolution.supported ? settings.imageResolution : settings.quality);
    const key = selected && selected !== "auto" && selected !== "any" ? selected : imageTierKey(field.default);
    if (profile.resolution.supported) {
        if (!key || key === "auto" || key === "any") return "";
        if (field.values.length && !imageResolutionValue(field.values, key)) throw new Error("图片分辨率不在当前模型支持范围内");
        return key;
    }
    if (profile.parameters) return profile.size.parameter === "size" && !profile.parameters.some((p) => p.name === "imageResolution") ? "" : imageTierKey(imageSingleSizeTier(profile));
    if (IMAGE_RESOLUTIONS.includes(key) || key === "1.5k") return key;
    if (profile.quality.supported && (profile.resolutionUsesQuality || field.values.some((v) => IMAGE_RESOLUTIONS.includes(imageTierKey(v)) || imageTierKey(v) === "1.5k"))) {
        return key === "low" ? "1k" : key === "medium" ? "2k" : key === "high" ? "4k" : "";
    }
    return "";
}

/** @param {ImageProfile} profile */
export function imageSingleSizeTier(profile) {
    if (profile.size.defaultTier) return profile.size.defaultTier;
    const resolution = profile.parameters?.find((p) => p.name === "imageResolution");
    if (resolution?.default !== undefined && resolution.default !== "auto") return String(resolution.default);
    const preset = profile.size.presets?.find((p) => p.size === profile.size.default);
    if (preset) return preset.tier;
    const tiers = [...new Set(profile.size.presets?.map((p) => imageTierKey(p.tier)))];
    return tiers.length === 1 ? tiers[0] : undefined;
}

/** @param {ImageProfile} profile @param {string} tier @param {string} ratio */
export function imagePixelPresetForRatio(profile, tier, ratio) {
    const preset = imagePresetForRatio(tier, ratio);
    if (profile.size.parameter === "size" && !profile.size.values.includes(preset.size)) {
        preset.width = Math.round(preset.width / IMAGE_SIZE_STEP) * IMAGE_SIZE_STEP;
        preset.height = Math.round(preset.height / IMAGE_SIZE_STEP) * IMAGE_SIZE_STEP;
        preset.size = `${preset.width}x${preset.height}`;
        validateImageSize(preset.width, preset.height);
    }
    return preset;
}

/** Output for a source-bound layer, preserving the source frame and the selected model tier.
 * @param {ImageProfile | undefined} profile @param {{quality?: string, imageResolution?: string}} settings @param {{width: number, height: number}} [source] */
export function imageSizeForSource(profile, settings, source) {
    if (!source || !Number.isSafeInteger(source.width) || !Number.isSafeInteger(source.height) || source.width <= 0 || source.height <= 0) return "";
    if (!profile) return "auto";
    const tier = selectedImageRequestTier(profile, settings);
    if (profile.size.parameter === "none") return "auto";
    const { size } = profile;
    const exact = `${source.width}x${source.height}`;
    const fits = (/** @type {string} */ value) => {
        const pair = /^(\d+)(?::|x)(\d+)$/.exec(value);
        return Boolean(pair && Math.abs(Number(pair[1]) / Number(pair[2]) / (source.width / source.height) - 1) < 0.01);
    };
    const active = size.presets?.filter((p) => !tier || imageTierKey(p.tier) === tier);
    const standalone = standaloneImageDefaultPreset(profile);
    if (standalone && imageTierKey(standalone.tier) === tier && standalone.size === exact) return exact;
    const mapped = active?.find((p) => p.size === exact) ?? active?.find((p) => fits(p.ratio));
    if (mapped) {
        const preferred = size.parameter === "size" ? mapped.size : mapped.ratio;
        return size.values.includes(preferred) ? preferred : [mapped.ratio, mapped.size].find((v) => size.values.includes(v)) || preferred;
    }
    if (standalone && imageTierKey(standalone.tier) === tier && fits(standalone.ratio)) return standalone.size;
    if (size.values.includes(exact) && !size.presets?.some((p) => p.size === exact) && (!tier || !size.presets?.length || (exact === size.default && tier === selectedImageRequestTier(profile, {})))) return exact;
    if (size.allowCustom) return `${source.width}:${source.height}`;
    if (tier && size.presets?.length) return "";
    return size.values.find(fits) || (size.values.includes("auto") ? "auto" : "");
}

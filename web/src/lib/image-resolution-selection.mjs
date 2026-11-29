/** @param {string | undefined} value */
export const imageTierKey = (value) => value?.trim().toLowerCase() ?? "";

/** @param {readonly string[]} declared @param {string | undefined} tier */
export function imageResolutionValue(declared, tier) {
    return declared.find((value) => imageTierKey(value) === imageTierKey(tier));
}

/** @typedef {Pick<import('./model-capabilities').ImageCapabilityConfig, 'resolution' | 'size'>} ResolutionProfile */

/** @param {ResolutionProfile} profile @param {import('./image-resolution-tiers').ImageResolutionOption} preset */
export function imagePresetValue({ size, resolution }, preset) {
    const ratioFirst = size.parameter === "aspect_ratio";
    const preferred = ratioFirst ? preset.ratio : preset.size;
    if (size.allowCustom || size.values.includes(preferred)) return preferred;
    if (ratioFirst && size.values.includes(preset.size)) return preset.size;
    // With no independent tier, a bare ratio must not turn a larger pixel selection into the default size.
    if (!ratioFirst && size.values.includes(preset.ratio) && (resolution.supported || (!size.presets?.length && imageTierKey(preset.tier) === "1k"))) return preset.ratio;
    return preferred;
}

/** 精确默认尺寸不等于该比例的第二条映射；它只属于型号的默认档。 @param {ResolutionProfile} profile */
export function standaloneImageDefaultPreset({ resolution, size }) {
    const tier = resolution.supported && imageResolutionValue(resolution.values, resolution.default);
    if (!tier || ["auto", "any"].includes(imageTierKey(tier)) || !size.presets?.length || size.parameter === "none" || size.presets.some((p) => p.size === size.default)) return;
    const pair = /^(\d+)x(\d+)$/i.exec(size.default);
    if (!pair || (!size.allowCustom && !size.values.includes(size.default))) return;
    const width = Number(pair[1]),
        height = Number(pair[2]);
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) return;
    let a = width,
        b = height;
    while (b) [a, b] = [b, a % b];
    return { tier, size: size.default, width, height, ratio: `${width / a}:${height / a}` };
}

/** @param {string} left @param {string} right */
export function sameImageRatio(left, right) {
    if (left === right) return true;
    const a = /^(\d+):(\d+)$/.exec(left),
        b = /^(\d+):(\d+)$/.exec(right);
    return Boolean(a && b && Number(a[1]) * Number(b[2]) === Number(a[2]) * Number(b[1]));
}

/** 无尺寸时旧像素表不生效；有映射时，只在该型号的真实档位中选择。 @param {ResolutionProfile} profile @param {string} [selectedSize] */
export function selectableImageResolutions(profile, selectedSize) {
    const { resolution, size } = profile;
    if (!resolution.supported) return [];
    if (size.parameter === "none" || !size.presets?.length) return resolution.values;
    const exactDefault = standaloneImageDefaultPreset(profile);
    const all = !selectedSize || selectedSize === "auto";
    const matches = all ? size.presets : size.presets.filter((p) => sameImageRatio(p.ratio, selectedSize) || p.size === selectedSize);
    const freeSize = size.allowCustom && selectedSize !== exactDefault?.size && (!matches.length || (size.parameter === "aspect_ratio" && selectedSize?.includes(":")));
    const mapped = new Set((freeSize ? size.presets : matches).map((p) => imageTierKey(p.tier)));
    if (exactDefault && (all || selectedSize === exactDefault.size)) mapped.add(imageTierKey(exactDefault.tier));
    return resolution.values.filter((value) => imageTierKey(value) === "auto" || mapped.has(imageTierKey(value)));
}

/** 仅用于新单：优先 1K，但不能把旧的 4K 像素与 1K 档位拼在一起。 @param {ResolutionProfile} profile @param {string} size @param {ResolutionProfile['size']['presets']} [presets] */
export function initialBatchImageSize(profile, size, presets = profile.size.presets) {
    const pixel = profile.size.parameter !== "none" && presets?.find((p) => p.size === size);
    let choices = selectableImageResolutions(profile, pixel ? pixel.ratio : size);
    if (pixel) choices = choices.filter((value) => imageTierKey(value) === "auto" || presets.some((p) => p.ratio === pixel.ratio && imageTierKey(p.tier) === imageTierKey(value)));
    const imageResolution = imageResolutionValue(choices, "1k") ?? imageResolutionValue(choices, profile.resolution.default) ?? choices[0];
    if (!imageResolution) return {};
    const target = pixel && presets.find((p) => p.ratio === pixel.ratio && imageTierKey(p.tier) === imageTierKey(imageResolution));
    return target ? { imageResolution, size: imagePresetValue(profile, target) } : { imageResolution };
}

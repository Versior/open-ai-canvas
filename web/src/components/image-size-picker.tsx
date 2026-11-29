import { useState } from "react";
import "./image-size-picker.css";
import { Input, Button } from "antd";
import type { ImageCapabilityConfig } from "@/lib/model-capabilities";
import { imageResolutionTiers, imagePresetForRatio, imagePresetValue, imageQualityForSelection, imageQualityForTier, imageResolutionUsesQuality, imageSizePresets, imageTierAvailable, imageDeclaredSizePresets } from "@/lib/image-size-presets";
import { buildImageResolutionOptions, type ImageResolutionOption, type ImageResolutionTier } from "@/lib/image-resolution-tiers";
import { imageResolutionValue, imageTierKey, selectableImageResolutions, standaloneImageDefaultPreset } from "@/lib/image-resolution-selection.mjs";
import { imagePixelPresetForRatio } from "@/lib/image-request-size.mjs";

import { resolveImageRequestSize, validateImageSize } from "@/services/api/image-validation";

export function ImageSizePicker({
    profile,
    size,
    quality,
    imageResolution,
    canSelectResolution,
    ratioHint,
    declaredSizeOptions,
    showSizePreview = true,
    onChange,
}: {
    profile: ImageCapabilityConfig;
    size: string;
    quality?: string;
    imageResolution?: string;
    canSelectResolution?: (resolution: string) => boolean;
    /** 可选：在比例按钮下补一行用途说明（如电商“主图”），不改变可选值。 */
    ratioHint?: (ratio: string) => { label: string; title?: string } | undefined;
    /** 无像素映射时仅展示型号自己声明的比例与独立分辨率。 */
    declaredSizeOptions?: boolean;
    /** 发单弹窗使用已校验的请求摘要，不重复展示预设换算值。 */
    showSizePreview?: boolean;
    onChange: (size: string, quality?: string, resolution?: string) => void;
}) {
    const ungrouped = Boolean(profile.parameters && !profile.resolution.supported);
    const declaredPresets = declaredSizeOptions ? imageDeclaredSizePresets(profile) : [];
    const presets = (declaredPresets.length ? declaredPresets : imageSizePresets(profile)).filter((preset) => imageTierAvailable(profile, preset.tier));
    const exactDefault = standaloneImageDefaultPreset(profile);
    if (exactDefault) presets.push(exactDefault);
    const tiers = [...new Set((ungrouped ? presets.map((p) => p.tier) : imageResolutionTiers(profile)).map(imageTierKey))];
    const visibleTiers = tiers.filter((value) => presets.some((preset) => imageTierKey(preset.tier) === value));
    const resolutionValues = selectableImageResolutions(profile);
    const [chosenTier, setChosenTier] = useState<ImageResolutionTier>("1k");
    const [customPreset, setCustomPreset] = useState<ImageResolutionOption>();
    const [custom, setCustom] = useState("");
    const [error, setError] = useState("");
    const qualityTier = tiers.find((value) => value === imageTierKey(quality));
    const resolutionTier = tiers.find((value) => value === imageTierKey(imageResolution));
    const selectedTier = profile.resolution.supported ? resolutionTier : qualityTier;
    const matches = (preset: ImageResolutionOption) => {
        if ((preset === exactDefault ? preset.size : imagePresetValue(profile, preset)) !== size) return false;
        if (profile.resolution.supported && resolutionTier && resolutionTier !== "auto") return resolutionTier === imageTierKey(preset.tier);
        if (profile.size.parameter !== "aspect_ratio" || profile.resolution.supported) return true;
        if (imageResolutionUsesQuality(profile)) return imageQualityForTier(profile, preset.tier) === (quality || profile.quality.default);
        return !qualityTier || qualityTier === imageTierKey(preset.tier);
    };
    let resolvedLegacySize: string | undefined;
    if (profile.size.parameter === "size" && size.includes(":")) {
        try {
            resolvedLegacySize = resolveImageRequestSize(profile, { size, quality, imageResolution })?.value;
        } catch {
            /* 保留旧值，交由请求校验报告错误。 */
        }
    }
    let restoredCustom: ImageResolutionOption | undefined;
    if (profile.size.allowCustom && size !== "auto") {
        try {
            if (profile.size.parameter === "size") restoredCustom = buildImageResolutionOptions([resolvedLegacySize || size])[0];
            else if (profile.size.parameter === "aspect_ratio") {
                const restoredTier = imageResolutionUsesQuality(profile) ? tiers.find((value) => imageQualityForTier(profile, value) === (quality || profile.quality.default)) : selectedTier && selectedTier !== "auto" ? selectedTier : visibleTiers[0];
                if (restoredTier) restoredCustom = imagePresetForRatio(restoredTier, size);
            }
        } catch {
            /* 无效配置不伪装成已选中的有效预设，交由请求校验处理。 */
        }
    }
    const active =
        (profile.size.allowCustom && customPreset && imageTierAvailable(profile, customPreset.tier) && matches(customPreset) ? customPreset : undefined) ||
        presets.find(matches) ||
        presets.find((preset) => preset.size === resolvedLegacySize) ||
        (restoredCustom && imageTierAvailable(profile, restoredCustom.tier) ? restoredCustom : undefined);
    const available = (value: ImageResolutionTier) => imageTierAvailable(profile, value) && (profile.size.allowCustom || visibleTiers.includes(imageTierKey(value)));
    const tier =
        (active && visibleTiers.includes(imageTierKey(active.tier)) ? imageTierKey(active.tier) : undefined) ||
        (profile.size.parameter === "aspect_ratio" && imageResolutionUsesQuality(profile) ? visibleTiers.find((value) => imageQualityForTier(profile, value) === (quality || profile.quality.default)) : undefined) ||
        (selectedTier && visibleTiers.includes(selectedTier) ? selectedTier : undefined) ||
        (visibleTiers.includes(chosenTier) ? chosenTier : visibleTiers[0]) ||
        "1k";
    const choices = ungrouped ? presets : presets.filter((preset) => imageTierKey(preset.tier) === tier);
    const select = (preset: ImageResolutionOption) => {
        if (!available(preset.tier)) return;
        const resolution = imageResolutionValue(resolutionValues, preset.tier);
        if (profile.resolution.supported && (!resolution || (canSelectResolution && !canSelectResolution(resolution)))) return;
        setChosenTier(imageTierKey(preset.tier));
        setCustomPreset(preset);
        setError("");
        onChange(
            preset === exactDefault ? preset.size : imagePresetValue(profile, preset),
            profile.resolution.supported ? undefined : profile.size.parameter === "aspect_ratio" ? imageQualityForSelection(profile, preset.tier) : undefined,
            profile.resolution.supported ? resolution : undefined,
        );
    };
    const changeTier = (next: ImageResolutionTier) => {
        const ratio = active?.ratio || (size.includes(":") ? size : "1:1");
        const candidate = presets.find((preset) => imageTierKey(preset.tier) === next && preset.ratio === ratio);
        try {
            if (candidate) select(candidate);
            else if (profile.size.allowCustom) select(imagePixelPresetForRatio(profile, next, ratio));
            else {
                const first = presets.find((preset) => imageTierKey(preset.tier) === next);
                if (first) select(first);
            }
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : "尺寸格式无效");
        }
    };
    const applyCustom = () => {
        try {
            if (custom.includes(":") || custom.includes("：")) {
                select(imagePixelPresetForRatio(profile, tier, custom));
                return;
            }
            const match = custom.trim().match(/^(\d+)\s*[x×]\s*(\d+)$/i);
            if (!match) throw new Error("输入比例 16:9，或像素 1824x1024");
            const width = Number(match[1]),
                height = Number(match[2]);
            if (profile.size.parameter === "aspect_ratio") {
                select(imagePixelPresetForRatio(profile, tier, `${width}:${height}`));
                return;
            }
            const value = `${width}x${height}`;
            validateImageSize(width, height, !profile.size.values.includes(value));
            const preset = presets.find((item) => item.size === value) || {
                ...imagePresetForRatio(width * height <= 2_000_000 ? "1k" : width * height <= 4_300_000 ? "2k" : "4k", `${width}:${height}`),
                width,
                height,
                size: value,
            };
            select(preset);
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : "尺寸格式无效");
        }
    };
    if (profile.size.parameter === "none")
        return profile.resolution.supported ? (
            <div className="image-size-picker">
                <div className="image-size-label">分辨率</div>
                <div className="image-size-tiers" role="group" aria-label="分辨率">
                    {resolutionValues.map((value) => (
                        <button
                            type="button"
                            key={value}
                            aria-pressed={imageTierKey(value) === imageTierKey(imageResolution ?? profile.resolution.default)}
                            disabled={Boolean(canSelectResolution && !canSelectResolution(value))}
                            onClick={() => onChange(size, undefined, value)}
                        >
                            {value.toUpperCase()}
                        </button>
                    ))}
                </div>
            </div>
        ) : null;
    return (
        <div className="image-size-picker">
            {profile.resolution.supported ? (
                <>
                    <div className="image-size-label">分辨率</div>
                    <div className="image-size-tiers" role="group" aria-label="分辨率">
                        {resolutionValues.map((value) => (
                            <button
                                type="button"
                                key={value}
                                aria-pressed={imageTierKey(value) === imageTierKey(imageResolution ?? (size !== "auto" ? active?.tier : undefined) ?? profile.resolution.default)}
                                disabled={Boolean(canSelectResolution && !canSelectResolution(value))}
                                onClick={() => {
                                    const next = imageTierKey(value);
                                    if (size !== "auto" && visibleTiers.includes(next)) changeTier(next);
                                    else onChange(size, undefined, value);
                                }}
                            >
                                {value.toUpperCase()}
                            </button>
                        ))}
                    </div>
                </>
            ) : (!ungrouped || imageResolutionUsesQuality(profile)) && visibleTiers.length && (profile.size.parameter === "size" || !profile.quality.supported || imageResolutionUsesQuality(profile)) ? (
                <>
                    <div className="image-size-label">分辨率</div>
                    <div className="image-size-tiers" role="group" aria-label="分辨率">
                        {visibleTiers.map((value) => (
                            <button type="button" key={value} aria-pressed={size !== "auto" && imageTierKey(active?.tier) === value} onClick={() => changeTier(value)}>
                                {value.toUpperCase()}
                            </button>
                        ))}
                    </div>
                </>
            ) : null}
            {profile.size.values.includes("auto") ? (
                <button
                    type="button"
                    className="image-size-auto"
                    aria-pressed={size === "auto"}
                    onClick={() => {
                        setError("");
                        onChange("auto");
                    }}
                >
                    自动尺寸
                </button>
            ) : null}
            {choices.length ? <div className="image-size-label">宽高比</div> : null}
            <div className="image-size-ratios" role="group" aria-label="宽高比">
                {choices.map((preset) => {
                    const hint = ratioHint?.(preset.ratio);
                    return (
                        <button
                            type="button"
                            key={`${imageTierKey(preset.tier)}:${preset.ratio}:${preset.size}`}
                            title={`${preset.ratio}${showSizePreview ? ` · ${preset.width} × ${preset.height}` : ""}${hint?.title ? `\n${hint.title}` : ""}`}
                            aria-pressed={size !== "auto" && active?.size === preset.size && active.ratio === preset.ratio && imageTierKey(active.tier) === imageTierKey(preset.tier)}
                            onClick={() => select(preset)}
                        >
                            <span className="image-size-ratio-icon" style={{ width: 24 * Math.min(1, preset.width / preset.height), height: 24 * Math.min(1, preset.height / preset.width) }} />
                            <span>{preset.ratio}</span>
                            {hint ? <small className="image-size-ratio-hint">{hint.label}</small> : null}
                        </button>
                    );
                })}
            </div>
            {!choices.length ? <p className="image-size-hint">未配置预设尺寸{profile.size.allowCustom ? "，可输入自定义比例或尺寸" : ""}</p> : null}
            {showSizePreview ? (
                <>
                    <output aria-live="polite" className="image-size-output">
                        {size === "auto" || !size ? "尺寸由模型决定" : active ? `${active.ratio} · ${active.width} × ${active.height} px` : size.replace("x", " × ")}
                    </output>
                    {profile.size.parameter === "aspect_ratio" ? (
                        <p className="image-size-hint">尺寸为换算参考，实际像素由模型决定{!profile.resolution.supported && !imageResolutionUsesQuality(profile) && visibleTiers.length <= 1 ? "；当前协议未配置独立分辨率" : ""}。</p>
                    ) : null}
                </>
            ) : null}
            {profile.size.allowCustom ? (
                <details className="image-size-custom">
                    <summary>自定义比例或尺寸</summary>
                    <div className="image-size-custom-input">
                        <Input aria-label="自定义比例或尺寸" placeholder="16:9 或 1824x1024" value={custom} onChange={(event) => setCustom(event.target.value)} onPressEnter={applyCustom} />
                        <Button onClick={applyCustom}>应用</Button>
                    </div>
                </details>
            ) : null}
            {error ? (
                <p role="alert" className="image-size-error">
                    {error}
                </p>
            ) : null}
        </div>
    );
}

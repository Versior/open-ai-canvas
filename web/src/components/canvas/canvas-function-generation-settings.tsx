import { useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, Coins, Cpu, Image as ImageIcon, Layers, Sparkles } from "lucide-react";

import { ModelPicker } from "@/components/model-picker";
import { CanvasCameraControlPopover } from "./canvas-camera-control-popover";
import { imageQualityLabel, imageSizeLabel } from "@/components/image-settings-panel";
import { CanvasImageSettingsPopover } from "./canvas-image-settings-popover";
import { defaultImageParamsForModel } from "@/lib/model-selection";
import { modelCapabilityConfigFor } from "@/lib/model-capabilities";
import { mediaSettingIssues, preserveImageSettings } from "@/lib/media-settings";
import { priceTierSummaryLabel, requestCreditCost, systemModelQuoteRequest } from "@/lib/model-pricing";
import { referenceCapabilityTag } from "@/lib/model-tags";
import { formatCompactCredits } from "@/constant/credits";
import { modelOptionName, resolveModelChannel, resolveModelRequestConfig, type AiConfig } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import { useGenerationBatchLimit } from "@/lib/generation-batch-limit";
import { batchImageCountIssue, batchImageModelIssue, nodeBatchImageSelection, reviewBatchImageOrder, type BatchImageSelection } from "@/lib/canvas/canvas-batch-image-model";
import { batchImageQuotePlan, batchImageQuoteTotal } from "@/lib/canvas/commerce-image-edits.mjs";
import type { CameraControlOptions } from "@/lib/canvas/camera-prompt-library";
import { canvasThemes } from "@/lib/canvas-theme";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { quoteModel } from "@/services/api/logical-models";

export type CanvasFunctionImageSettings = BatchImageSelection;

type Props = {
    config: AiConfig;
    values?: Partial<CanvasFunctionImageSettings>;
    referenceCount: number;
    onChange: (patch: Partial<CanvasFunctionImageSettings>) => void;
    showCount?: boolean;
    countLimit?: number;
    orderReferenceCounts?: number[];
    oneImagePerRow?: boolean;
    showTransparent?: boolean;
    requireTransparent?: boolean;
    cameraControl?: CameraControlOptions;
    onCameraControlChange?: (value: CameraControlOptions) => void;
    modelFilter?: (model: string) => boolean;
    modelDisabledReason?: (model: string) => string;
    exactModel?: boolean;
    title?: string;
    disabled?: boolean;
    /** card: 功能节点内的完整模型与规格信息卡；compact: 批量表顶栏等紧凑横条 */
    variant?: "card" | "compact";
};

export function CanvasFunctionGenerationSettings({
    config,
    values = {},
    referenceCount,
    onChange,
    showCount = true,
    countLimit,
    orderReferenceCounts,
    oneImagePerRow,
    showTransparent = true,
    requireTransparent = false,
    cameraControl,
    onCameraControlChange,
    modelFilter,
    modelDisabledReason,
    exactModel = false,
    title = "模型与规格",
    disabled = false,
    variant = "card",
}: Props) {
    const accountLimit = useGenerationBatchLimit();
    const creditsEnabled = useUserStore((state) => state.features.creditsEnabled);
    const theme = canvasThemes[useActiveTheme()];
    const resolvedBase = useMemo(() => nodeBatchImageSelection(config, values, requireTransparent), [config, requireTransparent, values]);
    const model = String(values.model || values.imageModel || resolvedBase.model || config.imageModel || config.model || "");
    const effectiveCountLimit = Math.max(1, Math.min(countLimit ?? accountLimit, accountLimit));
    const clampedCount = String(Math.max(1, Math.min(effectiveCountLimit, Math.floor(Number(values.count ?? config.count ?? "1")) || 1)));
    const settings = useMemo<AiConfig>(
        () => ({
            ...config,
            ...resolvedBase,
            ...values,
            model,
            imageModel: model,
            count: clampedCount,
            taskWorkflowProvider: "model",
            ...(requireTransparent ? { transparentBackground: "true" } : {}),
        }),
        [clampedCount, config, model, requireTransparent, resolvedBase, values],
    );
    const countPerRow = oneImagePerRow ? 1 : Number(settings.count);
    const needs = orderReferenceCounts?.length ? { references: Math.max(...orderReferenceCounts), referenceCounts: orderReferenceCounts, transparent: requireTransparent } : undefined;
    const orderConfig = { ...settings, count: String(countPerRow) };
    const review = needs && reviewBatchImageOrder(orderConfig, needs, effectiveCountLimit);
    const countIssue = showCount ? batchImageCountIssue(variant === "compact" ? (values.count ?? settings.count) : settings.count, effectiveCountLimit) : "";
    const orderIssue = countIssue || review?.issue || "";

    const modelMeta = useMemo(() => {
        if (!model) return null;
        const channel = resolveModelChannel(settings, model);
        const requestConfig = resolveModelRequestConfig(settings, model);
        const profile = modelCapabilityConfigFor(settings, model).image;
        const normalized = profile ? preserveImageSettings(profile, settings, requestConfig.interfaceType) : null;
        const modelName = modelOptionName(model);
        const costEntry = channel.modelCosts?.find((item) => item.model === modelName);
        const channelLabel = channel.scope === "system" ? "平台模型" : channel.name?.trim() || "个人渠道";
        const refTag = referenceCapabilityTag(profile?.references);
        const maxRefs = profile?.references?.maxImages;

        let priceLabel = "";
        if (creditsEnabled && channel.scope === "system" && costEntry) {
            const fixed = requestCreditCost({
                channelMode: channel.scope === "system" ? "remote" : "local",
                modelCosts: channel.modelCosts,
                model: modelName,
                count: showCount ? Number(clampedCount) : 1,
                capability: "image",
                config: settings,
                requirements: {
                    capability: "image",
                    input: { textCount: 0, imageCount: Math.max(0, referenceCount), videoCount: 0, audioCount: 0, characterCount: 0 },
                },
            });
            if (fixed !== null) {
                priceLabel = `${formatCompactCredits(fixed)} 积分`;
            } else if (costEntry.logicalPriceTiers?.length) {
                const summary = priceTierSummaryLabel(costEntry.logicalPriceTiers, "image", true);
                if (summary && summary !== "未配置") priceLabel = summary;
            }
        }

        const specChips: Array<{ key: string; label: string; value: string; accent?: boolean }> = [];
        if (profile && normalized) {
            if (profile.size.parameter !== "none") {
                specChips.push({ key: "size", label: "画幅", value: imageSizeLabel(normalized.size) });
            }
            if (profile.resolution.supported && normalized.imageResolution && normalized.imageResolution !== "auto") {
                specChips.push({ key: "resolution", label: "分辨率", value: normalized.imageResolution.toUpperCase() });
            }
            if (profile.quality.supported) {
                specChips.push({ key: "quality", label: "画质", value: imageQualityLabel(normalized.quality) });
            }
            if (showCount && effectiveCountLimit > 1) {
                specChips.push({ key: "count", label: "数量", value: `${clampedCount} 张` });
            }
            if ((showTransparent || requireTransparent) && profile.transparentBackground.supported && (requireTransparent || normalized.transparentBackground === "true")) {
                specChips.push({ key: "transparent", label: "背景", value: "透明 PNG", accent: true });
            }
        }

        const issues: string[] = [];
        if (maxRefs !== undefined && referenceCount > maxRefs) {
            issues.push(`当前 ${referenceCount} 张参考图，此模型最多支持 ${maxRefs} 张`);
        }
        if (requireTransparent && profile && !profile.transparentBackground.supported) {
            issues.push("此模型未声明透明背景参数，建议使用支持透明 PNG 的模型");
        }
        for (const item of mediaSettingIssues(settings, "image", model)) {
            if (item.message && !issues.includes(item.message)) issues.push(item.message);
        }

        return {
            channelLabel,
            isCustomChannel: channel.scope !== "system",
            priceLabel,
            refTag,
            specChips,
            issue: issues[0] || "",
            hasProfile: Boolean(profile),
        };
    }, [clampedCount, creditsEnabled, effectiveCountLimit, model, referenceCount, requireTransparent, settings, showCount, showTransparent]);

    const latestValuesRef = useRef<Partial<CanvasFunctionImageSettings>>(values);
    latestValuesRef.current = values;

    const updateSetting = (key: keyof AiConfig, value: string) => {
        if (disabled) return;
        const fieldPatch: Partial<CanvasFunctionImageSettings> = key === "count" ? { count: String(Math.max(1, Math.min(effectiveCountLimit, Number(value) || 1))) } : ({ [key]: value } as Partial<CanvasFunctionImageSettings>);
        // ImageSizePicker 会在同一点击事件内连续同步触发 size + imageResolution（或 quality）；
        // 先合并到 latestValuesRef 再透传完整累加结果，防止第二次回调被父节点旧闭包覆盖掉刚选中的 size。
        const merged = { ...latestValuesRef.current, ...fieldPatch };
        latestValuesRef.current = merged;
        onChange(merged);
    };

    const handleModelChange = (nextModel: string) => {
        if (disabled) return;
        const defaults = defaultImageParamsForModel(config, nextModel);
        const merged: Partial<CanvasFunctionImageSettings> = {
            ...latestValuesRef.current,
            model: nextModel,
            imageModel: nextModel,
            ...defaults,
            ...(requireTransparent ? { transparentBackground: "true" } : {}),
        };
        latestValuesRef.current = merged;
        onChange(merged);
    };

    if (variant === "compact") {
        return (
            <div className="canvas-node-composer-footer canvas-function-generation-settings is-compact" data-canvas-no-zoom aria-label={title} onMouseDown={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}>
                <div className="canvas-node-composer-model canvas-function-generation-model">
                    <ModelPicker
                        className="canvas-node-composer-model-trigger canvas-function-generation-model-trigger"
                        fullWidth
                        disabled={disabled}
                        config={settings}
                        value={model}
                        capability="image"
                        exactModel={exactModel}
                        modelFilter={modelFilter}
                        modelDisabledReason={modelDisabledReason}
                        showSelectedPrice={false}
                        showConfiguredModelName
                        onChange={handleModelChange}
                    />
                </div>
                <div className="canvas-node-composer-output-tools canvas-function-generation-options">
                    <CanvasImageSettingsPopover
                        disabled={disabled}
                        config={settings}
                        referenceCounts={needs?.referenceCounts ?? [Math.max(0, referenceCount)]}
                        countLimit={effectiveCountLimit}
                        showCount={showCount}
                        showTransparent={showTransparent && !requireTransparent}
                        placement="topLeft"
                        buttonClassName="canvas-node-composer-settings-trigger [&>span]:min-w-0 [&_.lucide]:!size-3"
                        onConfigChange={updateSetting}
                    />
                    {onCameraControlChange ? <CanvasCameraControlPopover compact theme={theme} cameraControl={cameraControl} onCameraControlChange={onCameraControlChange} /> : null}
                </div>
                {needs &&
                    !disabled &&
                    (orderIssue ? (
                        <span role="alert" className="text-xs text-destructive">
                            {orderIssue}
                        </span>
                    ) : (
                        <CanvasBatchImageEstimate config={orderConfig} referenceCounts={needs.referenceCounts} />
                    ))}
            </div>
        );
    }

    return (
        <section className="canvas-function-model-panel" data-canvas-no-zoom aria-label={title} inert={disabled || undefined} onMouseDown={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}>
            <div className="canvas-function-model-head">
                <span className="canvas-function-model-title">
                    <Cpu aria-hidden />
                    <span>{title}</span>
                </span>
                <div className="canvas-function-model-badges">
                    {modelMeta ? <span className={`canvas-function-chip ${modelMeta.isCustomChannel ? "is-personal" : "is-system"}`}>{modelMeta.channelLabel}</span> : null}
                    {modelMeta?.priceLabel ? (
                        <span className="canvas-function-chip is-price" title="当前模型参考计费">
                            <Coins aria-hidden />
                            {modelMeta.priceLabel}
                        </span>
                    ) : null}
                </div>
            </div>

            <div className="canvas-node-composer-footer canvas-function-generation-settings">
                <div className="canvas-node-composer-model canvas-function-generation-model">
                    <ModelPicker
                        className="canvas-node-composer-model-trigger canvas-function-generation-model-trigger"
                        fullWidth
                        disabled={disabled}
                        config={settings}
                        value={model}
                        capability="image"
                        exactModel={exactModel}
                        modelFilter={modelFilter}
                        modelDisabledReason={
                            needs || requireTransparent || modelDisabledReason
                                ? (candidate) => modelDisabledReason?.(candidate) || (needs || requireTransparent ? batchImageModelIssue(settings, candidate, needs ?? { references: referenceCount, transparent: requireTransparent }) : "")
                                : undefined
                        }
                        showSelectedPrice={false}
                        showOptionPrices
                        showConfiguredModelName
                        onChange={handleModelChange}
                    />
                </div>
                <div className="canvas-node-composer-output-tools canvas-function-generation-options">
                    <CanvasImageSettingsPopover
                        disabled={disabled}
                        config={settings}
                        referenceCounts={orderReferenceCounts?.length ? orderReferenceCounts : [Math.max(0, referenceCount)]}
                        countLimit={effectiveCountLimit}
                        showCount={showCount}
                        showTransparent={showTransparent && !requireTransparent}
                        showTitle={false}
                        placement="topLeft"
                        buttonClassName="canvas-node-composer-settings-trigger canvas-function-spec-trigger [&>span]:min-w-0 [&_.lucide]:!size-3"
                        onConfigChange={updateSetting}
                    />
                </div>
                {onCameraControlChange ? <CanvasCameraControlPopover compact theme={theme} cameraControl={cameraControl} onCameraControlChange={onCameraControlChange} /> : null}
            </div>

            {modelMeta && (modelMeta.specChips.length > 0 || modelMeta.refTag) ? (
                <div className="canvas-function-model-specs" aria-label="已选模型参数信息">
                    {modelMeta.specChips.map((chip) => (
                        <span key={chip.key} className={`canvas-function-spec-pill ${chip.accent ? "is-accent" : ""}`}>
                            <span className="canvas-function-spec-key">{chip.label}</span>
                            <strong>{chip.value}</strong>
                        </span>
                    ))}
                    {modelMeta.refTag ? (
                        <span className="canvas-function-spec-pill is-capability" title="模型支持的参考图输入上限">
                            <ImageIcon aria-hidden />
                            <strong>{modelMeta.refTag.text}</strong>
                        </span>
                    ) : null}
                </div>
            ) : !model ? (
                <div className="canvas-function-model-empty">
                    <Sparkles aria-hidden />
                    <span>尚未指定图片模型，点上方选择可用模型</span>
                </div>
            ) : null}

            {orderIssue || modelMeta?.issue ? (
                <p className="canvas-function-model-warning" role="alert">
                    <AlertCircle aria-hidden />
                    <span>{orderIssue || modelMeta?.issue}</span>
                </p>
            ) : needs && !disabled ? (
                <CanvasBatchImageEstimate config={orderConfig} referenceCounts={needs.referenceCounts} />
            ) : null}
        </section>
    );
}

/** 纯本地处理节点使用的模型/引擎标识条（如本地像素处理/本机引擎），与云端模型卡保持统一秩序。 */
export function CanvasFunctionLocalEngineTag({ label = "本地引擎", detail }: { label?: string; detail: string }) {
    return (
        <div className="canvas-function-local-strip" role="note">
            <span className="canvas-function-local-badge">
                <Layers aria-hidden />
                {label}
            </span>
            <span className="canvas-function-local-detail">{detail}</span>
        </div>
    );
}

export function CanvasBatchImageEstimate({ config, referenceCounts }: { config: AiConfig; referenceCounts: number[] }) {
    const userId = useUserStore((state) => state.user?.id);
    const creditsEnabled = useUserStore((state) => state.features.creditsEnabled);
    const plan = creditsEnabled && userId ? batchImageQuotePlan(referenceCounts, (input) => systemModelQuoteRequest(config, config.model, "image", { input })) : undefined;
    const quote = useQuery({
        queryKey: ["canvas-batch-image-quote", userId, config.model, plan],
        enabled: Boolean(plan),
        retry: false,
        queryFn: ({ signal }) => batchImageQuoteTotal(plan!, quoteModel, signal),
    });
    if (!creditsEnabled || !userId) return null;
    return (
        <p role="status" className="mt-1 text-xs text-muted-foreground">
            {!plan || quote.isError ? "暂无法估算积分" : quote.data === undefined ? "正在估算积分…" : `预计 ${formatCompactCredits(quote.data * Number(config.count))} 积分`}
        </p>
    );
}

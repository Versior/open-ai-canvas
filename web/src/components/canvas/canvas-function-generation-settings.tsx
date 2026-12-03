import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import { ModelPicker } from "@/components/model-picker";
import { CanvasCameraControlPopover } from "./canvas-camera-control-popover";
import { CanvasImageSettingsPopover } from "./canvas-image-settings-popover";
import { defaultImageParamsForModel } from "@/lib/model-selection";
import type { AiConfig } from "@/stores/use-config-store";
import { useGenerationBatchLimit } from "@/lib/generation-batch-limit";
import { batchImageCountIssue, batchImageModelIssue, nodeBatchImageSelection, reviewBatchImageOrder, type BatchImageSelection } from "@/lib/canvas/canvas-batch-image-model";
import { batchImageQuotePlan, batchImageQuoteTotal } from "@/lib/canvas/commerce-image-edits.mjs";
import type { CameraControlOptions } from "@/lib/canvas/camera-prompt-library";
import { canvasThemes } from "@/lib/canvas-theme";
import { systemModelQuoteRequest } from "@/lib/model-pricing";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { useUserStore } from "@/stores/use-user-store";
import { quoteModel } from "@/services/api/logical-models";
import { formatCompactCredits } from "@/constant/credits";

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
    requireTransparent?: boolean;
    cameraControl?: CameraControlOptions;
    onCameraControlChange?: (value: CameraControlOptions) => void;
    modelDisabledReason?: (model: string) => string;
    disabled?: boolean;
    title?: string;
};

export function CanvasFunctionGenerationSettings({
    config,
    values,
    referenceCount,
    onChange,
    showCount = true,
    countLimit,
    orderReferenceCounts,
    oneImagePerRow,
    requireTransparent = false,
    cameraControl,
    onCameraControlChange,
    modelDisabledReason,
    disabled,
    title = "生成设置",
}: Props) {
    const accountLimit = useGenerationBatchLimit();
    const settings = useMemo<AiConfig>(() => ({ ...config, ...nodeBatchImageSelection(config, values, requireTransparent), taskWorkflowProvider: "model" }), [config, values, requireTransparent]);
    const model = settings.model;
    const theme = canvasThemes[useActiveTheme()];
    const effectiveCountLimit = Math.max(1, Math.min(countLimit ?? accountLimit, accountLimit));
    const countPerRow = oneImagePerRow ? 1 : Number(settings.count);
    const needs = orderReferenceCounts?.length ? { references: Math.max(...orderReferenceCounts), referenceCounts: orderReferenceCounts, transparent: requireTransparent } : undefined;
    const orderConfig = { ...settings, count: String(countPerRow) };
    const review = needs && reviewBatchImageOrder(orderConfig, needs, effectiveCountLimit);
    const countIssue = showCount ? batchImageCountIssue(settings.count, effectiveCountLimit) : "";
    const issue = countIssue || review?.issue;
    const updateSetting = (key: keyof AiConfig, value: string) => {
        if (key === "count") {
            onChange({ count: String(Math.max(1, Number(value) || 1)) });
            return;
        }
        onChange({ [key]: value } as Partial<CanvasFunctionImageSettings>);
    };

    return (
        <div className="order-10 mt-auto min-w-0 w-full" data-canvas-no-zoom aria-label={title} inert={disabled} onMouseDown={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}>
            <div className="canvas-node-composer-footer canvas-function-generation-settings">
                <div className="canvas-node-composer-model canvas-function-generation-model">
                    <ModelPicker
                        className="canvas-node-composer-model-trigger canvas-function-generation-model-trigger"
                        fullWidth
                        config={settings}
                        value={model}
                        capability="image"
                        exactModel
                        modelDisabledReason={
                            needs || requireTransparent || modelDisabledReason
                                ? (candidate) => modelDisabledReason?.(candidate) || (needs || requireTransparent ? batchImageModelIssue(settings, candidate, needs ?? { references: referenceCount, transparent: requireTransparent }) : "")
                                : undefined
                        }
                        showSelectedPrice={false}
                        showConfiguredModelName
                        onChange={(nextModel) => onChange({ model: nextModel, imageModel: nextModel, ...defaultImageParamsForModel(config, nextModel) })}
                    />
                </div>
                <div className="canvas-node-composer-output-tools canvas-function-generation-options">
                    <CanvasImageSettingsPopover
                        config={settings}
                        referenceCounts={orderReferenceCounts?.length ? orderReferenceCounts : [Math.max(0, referenceCount)]}
                        countLimit={effectiveCountLimit}
                        showCount={showCount}
                        showTransparent={!requireTransparent}
                        placement="topLeft"
                        buttonClassName="canvas-node-composer-settings-trigger [&>span]:min-w-0 [&_.lucide]:!size-3"
                        onConfigChange={updateSetting}
                    />
                </div>
                {onCameraControlChange ? <CanvasCameraControlPopover compact theme={theme} cameraControl={cameraControl} onCameraControlChange={onCameraControlChange} /> : null}
            </div>
            {issue ? (
                <p role="alert" className="mt-1 text-xs text-destructive">
                    {issue}
                </p>
            ) : needs && !disabled ? (
                <CanvasBatchImageEstimate config={orderConfig} referenceCounts={needs.referenceCounts} />
            ) : null}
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

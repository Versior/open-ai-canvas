import { useEffect, useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "antd";
import { AppModal } from "@/components/ui/product/app-modal";
import { X, Play } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ImageProfileControls } from "@/components/image-settings-panel";
import { ModelPicker } from "@/components/model-picker";
import { canvasThemes } from "@/lib/canvas-theme";
import { modelCapabilityConfigFor } from "@/lib/model-capabilities";
import { batchImageDefaults, batchImageModelIssue, reviewBatchImageSettings, type BatchImageNeeds, type ImageRequestSpec } from "@/lib/canvas/canvas-batch-image-model";
import { batchImageQuotePlan, batchImageQuoteTotal, batchImageSettings } from "@/lib/canvas/commerce-image-edits.mjs";
import { systemModelQuoteRequest } from "@/lib/model-pricing";
import { quoteModel } from "@/services/api/logical-models";
import { formatCompactCredits } from "@/constant/credits";
import { useUserStore } from "@/stores/use-user-store";
import { CanvasCameraControlPopover } from "./canvas-camera-control-popover";
import { ImageRequestSizeSummary } from "./image-request-size-summary";
import type { CameraControlOptions } from "@/lib/canvas/camera-prompt-library";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { normalizeModelOptionValue, resolveModelRequestConfig, type AiConfig } from "@/stores/use-config-store";

type BatchSettingsDraft = Pick<AiConfig, "model" | "imageModel" | "imageResolution" | "imageParameters" | "quality" | "size" | "transparentBackground" | "count">;
export type BatchGenerationSettings = BatchSettingsDraft & { spec: ImageRequestSpec; cameraControl?: CameraControlOptions };

type BatchGenerationSettingsDialogProps = {
    open: boolean;
    config: AiConfig;
    rowCount: number;
    needs: BatchImageNeeds;
    concurrency: number;
    initialSettings?: Partial<BatchSettingsDraft>;
    onClose: () => void;
    onConfirm: (settings: BatchGenerationSettings) => void;
};

export function BatchGenerationSettingsDialog({ open, config, rowCount, needs, concurrency, initialSettings, onClose, onConfirm }: BatchGenerationSettingsDialogProps) {
    const { t } = useTranslation();
    const theme = canvasThemes[useActiveTheme()];
    const issueId = useId();
    const [settings, setSettings] = useState<BatchSettingsDraft>(() => {
        const model = normalizeModelOptionValue(config.imageModel || config.model, config.channels);
        return { ...batchImageDefaults(config, model, needs.transparent), ...initialSettings, model, imageModel: model };
    });
    useEffect(() => {
        if (!open) return;
        const model = normalizeModelOptionValue(initialSettings?.imageModel || initialSettings?.model || config.imageModel || config.model, config.channels);
        setSettings({ ...batchImageDefaults(config, model, needs.transparent), ...initialSettings, model, imageModel: model });
    }, [config, initialSettings, needs.transparent, open]);
    const generationConfig = { ...config, ...settings, taskWorkflowProvider: "model" as const };
    const imageModel = settings.imageModel;
    const modelIssue = (model: string) => batchImageModelIssue(generationConfig, model, needs);
    const unavailable = modelIssue(imageModel);
    const { issue, spec } = unavailable ? { issue: unavailable, spec: undefined } : reviewBatchImageSettings(generationConfig, needs.referenceCounts);
    const userId = useUserStore(state => state.user?.id);
    const creditsEnabled = useUserStore(state => state.features.creditsEnabled);
    const plan = open && creditsEnabled && userId && !issue ? batchImageQuotePlan(needs.referenceCounts, input => systemModelQuoteRequest(generationConfig, imageModel, "image", { input })) : undefined;
    const quote = useQuery({
        queryKey: ["canvas-batch-image-quote", userId, imageModel, plan],
        enabled: Boolean(plan),
        retry: false,
        placeholderData: undefined,
        queryFn: ({ signal }) => batchImageQuoteTotal(plan!, quoteModel, signal),
    });
    const [cameraControl, setCameraControl] = useState<CameraControlOptions | undefined>(undefined);

    const handleConfigChange = (key: "quality" | "imageResolution" | "imageParameters" | "size" | "transparentBackground" | "count", value: string) => {
        setSettings((current) => batchImageSettings({ ...current, [key]: value }, current.imageModel, needs.transparent, true));
    };

    const handleModelChange = (model: string) => {
        if (model !== imageModel) setSettings({ ...batchImageDefaults(config, model, needs.transparent), count: settings.count });
    };

    return (
        <AppModal
            open={open}
            onCancel={onClose}
            footer={null}
            centered
            destroyOnHidden
            width={480}
            title={t("canvasA.batchSettings.title")}
        >
            <div className="flex flex-col gap-4 py-2">
                <div className="rounded-lg bg-black/5 px-3 py-2 text-sm dark:bg-white/[0.04]">
                    {t("canvasA.batchSettings.summary", { count: rowCount, concurrency })}
                    <div className="mt-1 text-xs opacity-75" role="status">{creditsEnabled ? !plan || quote.isError ? "暂无法估算积分" : quote.data === undefined ? "正在估算积分…" : `本批次预计 ${formatCompactCredits(quote.data)} 积分` : t("canvasA.batchSettings.costNote")}</div>
                </div>

                <div className="space-y-2">
                    <div className="text-sm font-medium opacity-75">{t("canvasA.approval.model")}</div>
                    <ModelPicker
                        config={generationConfig}
                        value={imageModel}
                        capability="image"
                        modelDisabledReason={modelIssue}
                        fullWidth
                        exactModel
                        showSelectedPrice={false}
                        onChange={handleModelChange}
                    />
                    {issue && <p id={issueId} role="alert" className="text-sm text-destructive">{issue}</p>}
                </div>

                {!unavailable && <div className="border-t pt-3" style={{ borderColor: theme.node.stroke }}>
                    <ImageProfileControls
                        key={imageModel}
                        profile={modelCapabilityConfigFor(generationConfig, imageModel).image!}
                        protocol={resolveModelRequestConfig(generationConfig, imageModel).interfaceType}
                        showSizePreview={false}
                        config={generationConfig}
                        referenceCounts={needs.referenceCounts}
                        onConfigChange={handleConfigChange}
                        theme={theme}
                        showTitle={false}
                        showCount={false}
                        showTransparent={!needs.transparent}
                        quickCount={4}
                        maxCount={10}
                        className="w-full space-y-3"
                    />
                    {spec && <div className="mt-3"><ImageRequestSizeSummary wire={spec.wire} transparent={settings.transparentBackground === "true"} /></div>}
                </div>}

                <div className="flex items-center justify-between border-t pt-3" style={{ borderColor: theme.node.stroke }}>
                    <div>
                        <div className="text-sm font-medium">{t("canvasA.camera.label")}</div>
                        <div className="mt-1 text-xs opacity-60">{t("canvasA.batchSettings.cameraHint")}</div>
                    </div>
                    <CanvasCameraControlPopover cameraControl={cameraControl} onCameraControlChange={setCameraControl} theme={theme} compact />
                </div>

                <div className="mt-2 flex justify-end gap-2">
                    <Button icon={<X className="size-4" />} onClick={onClose}>{t("common.cancel")}</Button>
                    <Button
                        type="primary"
                        icon={<Play className="size-4" />}
                        disabled={!spec}
                        aria-describedby={issue ? issueId : undefined}
                        onClick={() => spec && onConfirm({ ...settings, spec, cameraControl })}
                    >
                        {t("canvasA.batchSettings.start", { count: rowCount })}
                    </Button>
                </div>
            </div>
        </AppModal>
    );
}

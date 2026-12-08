import { useId, useState } from "react";
import { Button, Input } from "antd";
import { ImageProfileControls } from "@/components/image-settings-panel";
import { ModelPicker } from "@/components/model-picker";
import { AppModal } from "@/components/ui/product/app-modal";
import { batchImageDefaults, batchImageModelIssue } from "@/lib/canvas/canvas-batch-image-model";
import { reviewImageEdit, type CanvasImageEditOrder } from "@/lib/canvas/canvas-image-edit-order";
import { canvasThemes } from "@/lib/canvas-theme";
import { modelCapabilityConfigFor } from "@/lib/model-capabilities";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { normalizeModelOptionValue, resolveModelRequestConfig, type AiConfig } from "@/stores/use-config-store";
import { ImageRequestSizeSummary } from "./image-request-size-summary";

export type CanvasImageEditPayload = { prompt: string; order?: CanvasImageEditOrder };

const editInput = { textCount: 0, imageCount: 1, videoCount: 0, audioCount: 0, characterCount: 0 };

export function CanvasNodeImageEditDialog({
    dataUrl,
    open,
    config,
    preset,
    onClose,
    onConfirm,
}: {
    dataUrl: string;
    open: boolean;
    onClose: () => void;
    onConfirm: (payload: CanvasImageEditPayload) => void;
    config: AiConfig;
    preset?: "remove-background" | null;
}) {
    const removeBackground = preset === "remove-background";
    const title = removeBackground ? "去除背景" : "图片编辑";
    const theme = canvasThemes[useActiveTheme()];
    const fieldId = useId();
    const [prompt, setPrompt] = useState(removeBackground ? "移除图片背景，保留主体完整轮廓、细节和边缘，输出透明背景。" : "");
    const [settings, setSettings] = useState<CanvasImageEditOrder["settings"]>(() => {
        const model = normalizeModelOptionValue(config.imageModel || config.model, config.channels);
        if (!modelCapabilityConfigFor(config, model).image) {
            return {
                model,
                imageModel: model,
                size: config.size || "auto",
                quality: config.quality || "auto",
                imageResolution: config.imageResolution || "",
                imageParameters: config.imageParameters || "{}",
                transparentBackground: removeBackground ? "true" : config.transparentBackground || "false",
                count: "1",
            };
        }
        return batchImageDefaults(config, model, removeBackground, {
            size: config.size,
            quality: config.quality,
            imageResolution: config.imageResolution,
            imageParameters: config.imageParameters,
            transparentBackground: config.transparentBackground,
        });
    });
    const generationConfig = { ...config, ...settings, taskWorkflowProvider: "model" as const };
    const modelIssue = (model: string) => batchImageModelIssue(config, model, { references: 1, transparent: removeBackground });
    const { issue, spec } = reviewImageEdit(generationConfig, removeBackground);

    return (
        <AppModal
            flush
            open={open && Boolean(dataUrl)}
            onCancel={onClose}
            centered
            width={940}
            title={title}
            footer={
                <>
                    <Button onClick={onClose}>取消</Button>
                    <Button
                        type="primary"
                        disabled={!prompt.trim() || !spec}
                        aria-describedby={issue ? fieldId : undefined}
                        onClick={() => {
                            if (prompt.trim() && spec) onConfirm({ prompt: prompt.trim(), order: { settings, spec, removeBackground } });
                        }}
                    >
                        开始编辑
                    </Button>
                </>
            }
        >
            <div className="grid max-h-[70dvh] gap-4 overflow-y-auto overscroll-contain p-4 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] md:gap-6" data-canvas-no-zoom data-canvas-wheel-scroll>
                <div className="grid min-w-0 place-items-center rounded-xl border border-border bg-muted/30 p-3">
                    <img src={dataUrl} alt="待编辑原图" className="max-h-[26dvh] max-w-full object-contain md:max-h-[55dvh]" draggable={false} />
                </div>
                <div className="flex min-w-0 flex-col gap-4">
                    <label className="grid gap-2 text-sm font-medium">
                        编辑要求
                        <Input.TextArea autoFocus rows={3} value={prompt} placeholder="例如：把背景换成黄昏海边" onChange={(event) => setPrompt(event.target.value)} />
                    </label>
                    <div className="space-y-2">
                        <div className="text-sm font-medium">编辑模型</div>
                        <ModelPicker
                            config={generationConfig}
                            value={settings.model}
                            capability="image"
                            fullWidth
                            exactModel
                            showSelectedPrice
                            requirements={{ capability: "image", input: editInput }}
                            modelDisabledReason={modelIssue}
                            onChange={(model) => {
                                if (model !== settings.model) setSettings(batchImageDefaults(config, model, removeBackground));
                            }}
                        />
                    </div>
                    {!modelIssue(settings.model) && (
                        <ImageProfileControls
                            key={settings.model}
                            profile={modelCapabilityConfigFor(config, settings.model).image!}
                            protocol={resolveModelRequestConfig(config, settings.model).interfaceType}
                            config={generationConfig}
                            referenceCounts={[editInput.imageCount]}
                            theme={theme}
                            showTitle={false}
                            showCount={false}
                            showSizePreview={false}
                            showTransparent={!removeBackground}
                            className="grid min-w-0 gap-3 border-t border-border pt-3"
                            onConfigChange={(key, value) => setSettings((current) => ({ ...current, [key]: value }))}
                        />
                    )}
                    {issue ? (
                        <p id={fieldId} role="alert" className="text-sm text-destructive">
                            {issue}
                        </p>
                    ) : (
                        spec && <ImageRequestSizeSummary wire={spec.wire} transparent={settings.transparentBackground === "true"} />
                    )}
                </div>
            </div>
        </AppModal>
    );
}

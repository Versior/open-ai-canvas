import { useMemo } from "react";

import { ImageProfileControls } from "@/components/image-settings-panel";
import { ModelPicker } from "@/components/model-picker";
import { canvasThemes } from "@/lib/canvas-theme";
import { defaultImageParamsForModel } from "@/lib/model-selection";
import { modelCapabilityConfigFor } from "@/lib/model-capabilities";
import { resolveModelRequestConfig, type AiConfig } from "@/stores/use-config-store";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { useGenerationBatchLimit } from "@/lib/generation-batch-limit";

export type CanvasFunctionImageSettings = Pick<AiConfig, "model" | "imageModel" | "imageResolution" | "imageParameters" | "quality" | "size" | "transparentBackground" | "count">;

type Props = {
    config: AiConfig;
    values?: Partial<CanvasFunctionImageSettings>;
    referenceCount: number;
    onChange: (patch: Partial<CanvasFunctionImageSettings>) => void;
    showCount?: boolean;
    countLimit?: number;
    title?: string;
};

export function CanvasFunctionGenerationSettings({ config, values = {}, referenceCount, onChange, showCount = true, countLimit, title = "生成设置" }: Props) {
    const theme = canvasThemes[useActiveTheme()];
    const accountLimit = useGenerationBatchLimit();
    const model = String(values.model || values.imageModel || config.imageModel || config.model || "");
    const settings = useMemo<AiConfig>(() => ({ ...config, ...values, model, imageModel: model, count: String(values.count ?? config.count ?? "1") }), [config, model, values]);
    const profile = modelCapabilityConfigFor(settings, model).image;
    const effectiveCountLimit = Math.max(1, Math.min(countLimit ?? accountLimit, accountLimit));

    return (
        <section className="canvas-function-generation-settings" data-canvas-no-zoom onMouseDown={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}>
            <div className="canvas-function-generation-settings-title">{title}</div>
            <ModelPicker config={settings} value={model} capability="image" fullWidth showSelectedPrice={false} onChange={(nextModel) => onChange({ model: nextModel, imageModel: nextModel, ...defaultImageParamsForModel(config, nextModel) })} />
            {profile ? (
                <ImageProfileControls
                    key={model}
                    config={settings}
                    profile={profile}
                    protocol={resolveModelRequestConfig(settings, model).interfaceType}
                    referenceCounts={[Math.max(0, referenceCount)]}
                    theme={theme}
                    showTitle={false}
                    showCount={showCount}
                    countLimit={effectiveCountLimit}
                    showSizePreview={false}
                    className="w-full space-y-3"
                    onConfigChange={(key, value) => {
                        if (key === "count") {
                            onChange({ count: String(Math.max(1, Number(value) || 1)) });
                        } else {
                            onChange({ [key]: value } as Partial<CanvasFunctionImageSettings>);
                        }
                    }}
                />
            ) : null}
        </section>
    );
}

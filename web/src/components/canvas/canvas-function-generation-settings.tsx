import { useMemo } from "react";

import { ModelPicker } from "@/components/model-picker";
import { CanvasImageSettingsPopover } from "./canvas-image-settings-popover";
import { defaultImageParamsForModel } from "@/lib/model-selection";
import type { AiConfig } from "@/stores/use-config-store";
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
    const accountLimit = useGenerationBatchLimit();
    const model = String(values.model || values.imageModel || config.imageModel || config.model || "");
    const settings = useMemo<AiConfig>(() => ({ ...config, ...values, model, imageModel: model, count: String(values.count ?? config.count ?? "1") }), [config, model, values]);
    const effectiveCountLimit = Math.max(1, Math.min(countLimit ?? accountLimit, accountLimit));
    const updateSetting = (key: keyof AiConfig, value: string) => {
        if (key === "count") {
            onChange({ count: String(Math.max(1, Number(value) || 1)) });
            return;
        }
        onChange({ [key]: value } as Partial<CanvasFunctionImageSettings>);
    };

    return (
        <div className="canvas-node-composer-footer canvas-function-generation-settings" data-canvas-no-zoom aria-label={title} onMouseDown={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}>
            <div className="canvas-node-composer-model canvas-function-generation-model">
                <ModelPicker
                    className="canvas-node-composer-model-trigger canvas-function-generation-model-trigger"
                    fullWidth
                    config={settings}
                    value={model}
                    capability="image"
                    showSelectedPrice={false}
                    showConfiguredModelName
                    onChange={(nextModel) => onChange({ model: nextModel, imageModel: nextModel, ...defaultImageParamsForModel(config, nextModel) })}
                />
            </div>
            <div className="canvas-node-composer-output-tools canvas-function-generation-options">
                <CanvasImageSettingsPopover
                    config={settings}
                    referenceCounts={[Math.max(0, referenceCount)]}
                    countLimit={effectiveCountLimit}
                    showCount={showCount}
                    placement="topLeft"
                    buttonClassName="canvas-node-composer-settings-trigger [&>span]:min-w-0 [&_.lucide]:!size-3"
                    onConfigChange={updateSetting}
                />
            </div>
        </div>
    );
}

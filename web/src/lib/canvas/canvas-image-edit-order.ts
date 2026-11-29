import type { AiConfig } from "@/stores/use-config-store";
import { assertConfirmedImageRequestSpec } from "@/lib/image-request-size.mjs";
import { batchImageModelIssue, reviewBatchImageSettings, type ImageRequestSpec } from "./canvas-batch-image-model";

type EditSettings = Pick<AiConfig, "model" | "imageModel" | "size" | "quality" | "imageResolution" | "imageParameters" | "transparentBackground" | "count">;
export type CanvasImageEditOrder = { settings: EditSettings; spec: ImageRequestSpec; removeBackground: boolean };

export function reviewImageEdit(config: AiConfig, removeBackground: boolean): ReturnType<typeof reviewBatchImageSettings> {
    const issue = batchImageModelIssue(config, config.model, { references: 1, transparent: removeBackground });
    if (issue) return { issue };
    if (removeBackground && config.transparentBackground !== "true") return { issue: "去除背景必须请求透明 PNG" };
    return reviewBatchImageSettings(config, [1]);
}

/** 准备原件前后核对同一张订单；不能沿用同名渠道或变化后的比例到像素映射。 */
export function confirmedImageEditConfig(base: AiConfig, order: CanvasImageEditOrder): AiConfig {
    const config = { ...base, ...order.settings, taskWorkflowProvider: "model" as const };
    const { issue, spec } = reviewImageEdit(config, order.removeBackground);
    if (!spec) throw new Error(issue);
    assertConfirmedImageRequestSpec(order.spec, spec);
    return config;
}

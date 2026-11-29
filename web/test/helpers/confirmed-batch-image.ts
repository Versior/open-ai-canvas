import { batchImageDefaults, reviewBatchImageSettings } from "@/lib/canvas/canvas-batch-image-model";
import { defaultConfig, type AiConfig } from "@/stores/use-config-store";

const model = "test::gpt-image-2";

export const batchImageTestConfig: AiConfig = {
    ...defaultConfig,
    model,
    imageModel: model,
    channels: [
        {
            id: "test",
            scope: "system",
            name: "测试",
            apiFormat: "openai",
            interfaceType: "openai-image",
            baseUrl: "/api",
            apiKey: "test-only",
            models: ["gpt-image-2"],
            modelCosts: [{ model: "gpt-image-2", capability: "image", billingMode: "fixed_request", unitPriceMicrocredits: 1 }],
        },
    ],
};

export function confirmBatchImage(config: AiConfig, settings = { ...batchImageDefaults(config, config.imageModel, false), quality: "high" }, referenceCounts: readonly number[] = []) {
    const { issue, spec } = reviewBatchImageSettings({ ...config, ...settings }, referenceCounts);
    if (!spec) throw new Error(issue);
    return { ...settings, spec };
}

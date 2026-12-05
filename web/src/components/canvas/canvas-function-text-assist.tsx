import { useMemo, useState } from "react";
import { App, Button } from "antd";
import { AlertCircle, Brain, Coins, Eye, EyeOff, FileText, LoaderCircle, Sparkles, Wand2 } from "lucide-react";

import { ModelPicker } from "@/components/model-picker";
import { buildFunctionCopyAssistPrompt, cleanFunctionCopyAssistOutput, cleanLayerForegroundsOutput, formatContextTokens, pickDefaultVisionTextModel, type FunctionCopyAssistContext } from "@/lib/canvas/canvas-function-text-assist";
import { buildEcommerceAnalysisGeneration } from "@/lib/ecommerce/ecommerce-analysis-generation";
import { studioAnalysisMetadata, STUDIO_DOSSIER_CAPABILITY } from "@/lib/ecommerce-studio/dossier-tasks";
import { modelCapabilityConfigFor } from "@/lib/model-capabilities";
import { priceTierSummaryLabel } from "@/lib/model-pricing";
import { runBackendGenerationTask } from "@/services/api/generation-task";
import { getActiveUserScope } from "@/lib/user-scope";
import { modelOptionName, resolveModelChannel, useEffectiveConfig } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import { useStudioTextEstimate } from "@/pages/ecommerce-studio/use-studio-estimate";
import type { CanvasNodeData } from "@/types/canvas";

type Props = {
    /** 节点 ID，用于日志与任务归属 */
    nodeId: string;
    /** 当前连入画布的参考图片节点（自动读取 storageKey 送给视觉文字模型分析） */
    referenceNodes: CanvasNodeData[];
    /** 当前节点已选中的文本模型（受控；为空时自动挑支持识图的文本模型） */
    textModel?: string;
    onTextModelChange?: (model: string) => void;
    /**
     * AI 识图分析上下文；传入后显示「✨ AI 识图填写」一键按钮，分析完成自动回调 onApplyText。
     * 不传时作为纯文本模型信息选择器卡（如一键详情页顶部），同样展示价格与能力。
     */
    assistContext?: FunctionCopyAssistContext;
    maxLength?: number;
    onApplyText?: (text: string) => void;
    /** 按钮自定义文案 */
    actionLabel?: string;
    title?: string;
    disabled?: boolean;
    /** card: 完整信息卡；inline: 紧贴输入框上方的紧凑高颜值条 */
    variant?: "card" | "inline";
};

export function CanvasFunctionTextAssist({ nodeId, referenceNodes, textModel, onTextModelChange, assistContext, maxLength = 120, onApplyText, actionLabel, title = "AI 文案分析模型", disabled = false, variant = "inline" }: Props) {
    const { message } = App.useApp();
    const globalConfig = useEffectiveConfig();
    const creditsEnabled = useUserStore((state) => state.features.creditsEnabled);
    const [localModel, setLocalModel] = useState("");
    const [running, setRunning] = useState(false);

    const activeModel = useMemo(() => pickDefaultVisionTextModel(globalConfig, textModel || localModel), [globalConfig, localModel, textModel]);

    const validImages = useMemo(() => referenceNodes.filter((n) => Boolean(n?.metadata?.storageKey || n?.metadata?.content)), [referenceNodes]);

    const modelMeta = useMemo(() => {
        if (!activeModel) return null;
        const channel = resolveModelChannel(globalConfig, activeModel);
        const profile = modelCapabilityConfigFor(globalConfig, activeModel).text;
        const modelName = modelOptionName(activeModel);
        const costEntry = channel.modelCosts?.find((item) => item.model === modelName);
        const channelLabel = channel.scope === "system" ? "平台模型" : channel.name?.trim() || "个人渠道";
        const maxImages = profile?.references?.maxImages ?? 0;
        const supportsVision = maxImages > 0;
        const supportsThinking = Boolean(profile?.thinking && profile.thinking.mode !== "none");
        const contextLabel = formatContextTokens(profile?.contextWindowTokens);

        let tierPriceLabel = "";
        if (creditsEnabled && channel.scope === "system" && costEntry?.logicalPriceTiers?.length) {
            const summary = priceTierSummaryLabel(costEntry.logicalPriceTiers, "text", true);
            if (summary && summary !== "未配置") tierPriceLabel = summary;
        }

        const effectiveImageCount = supportsVision ? Math.min(validImages.length, maxImages) : 0;
        const truncatedImages = supportsVision && validImages.length > maxImages;

        return {
            channelLabel,
            isCustomChannel: channel.scope !== "system",
            tierPriceLabel,
            maxImages,
            supportsVision,
            supportsThinking,
            contextLabel,
            effectiveImageCount,
            truncatedImages,
        };
    }, [activeModel, creditsEnabled, globalConfig, validImages.length]);

    const liveQuoteLabel = useStudioTextEstimate(activeModel, modelMeta ? modelMeta.effectiveImageCount : null);
    const priceBadge = useMemo(() => {
        if (!creditsEnabled) return "";
        if (liveQuoteLabel && !liveQuoteLabel.includes("暂无法") && liveQuoteLabel !== "报价中…") {
            return liveQuoteLabel.replace("（预估，按实际用量结算）", " · 按量");
        }
        return modelMeta?.tierPriceLabel || (liveQuoteLabel === "报价中…" ? "报价中…" : "");
    }, [creditsEnabled, liveQuoteLabel, modelMeta?.tierPriceLabel]);

    const handleModelChange = (next: string) => {
        setLocalModel(next);
        onTextModelChange?.(next);
    };

    const handleAnalyze = async () => {
        if (disabled || running || !assistContext || !onApplyText) return;
        if (!activeModel) {
            message.warning("当前没有可用的文字模型，请先在模型设置中启用");
            return;
        }
        setRunning(true);
        try {
            const maxImages = modelMeta?.maxImages ?? 0;
            const attachedNodes = maxImages > 0 ? validImages.slice(0, maxImages) : [];
            const generation = buildEcommerceAnalysisGeneration(globalConfig, activeModel, {
                textCount: 1,
                imageCount: attachedNodes.length,
                videoCount: 0,
                audioCount: 0,
                characterCount: 0,
            });
            const prompt = buildFunctionCopyAssistPrompt(assistContext, attachedNodes.length);
            const result = await runBackendGenerationTask({
                mode: "text",
                expectedUserScope: getActiveUserScope(),
                prompt,
                config: generation,
                referenceImages: attachedNodes.map((img, index) => ({
                    id: img.id,
                    name: img.title || `reference-${index + 1}.png`,
                    type: img.metadata?.mimeType || "image/png",
                    storageKey: img.metadata?.storageKey,
                    dataUrl: img.metadata?.storageKey ? "" : img.metadata?.content || "",
                })),
                streamText: true,
                metadata: {
                    ...studioAnalysisMetadata(nodeId, "copy", { productName: attachedNodes[0]?.title }, STUDIO_DOSSIER_CAPABILITY),
                    source: "canvas-function-text-assist",
                },
            });
            const text = assistContext.scene === "layer-foregrounds" ? cleanLayerForegroundsOutput(result.text || "", 7) : cleanFunctionCopyAssistOutput(result.text || "", maxLength);
            if (!text) {
                message.warning("文字模型未返回有效文案，请重试或换一个视觉文本模型");
                return;
            }
            onApplyText(text);
            message.success(attachedNodes.length ? "AI 已识图并自动填写文案" : "AI 已生成并填写文案");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "AI 分析填写失败，请重试");
        } finally {
            setRunning(false);
        }
    };

    const pickerConfig = useMemo(() => ({ ...globalConfig, model: activeModel, textModel: activeModel }), [activeModel, globalConfig]);
    const canAssist = Boolean(assistContext && onApplyText);
    const defaultBtnLabel = validImages.length > 0 && modelMeta?.supportsVision ? "AI 识图填写" : "AI 辅助填写";

    return (
        <div className={`canvas-function-text-assist ${variant === "card" ? "is-card" : "is-inline"}`} data-canvas-no-zoom onMouseDown={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}>
            <div className="canvas-function-text-assist-head">
                <span className="canvas-function-text-assist-title">
                    <Wand2 aria-hidden />
                    <span>{title}</span>
                </span>
                <div className="canvas-function-model-badges">
                    {modelMeta ? <span className={`canvas-function-chip ${modelMeta.isCustomChannel ? "is-personal" : "is-system"}`}>{modelMeta.channelLabel}</span> : null}
                    {priceBadge ? (
                        <span className="canvas-function-chip is-price" title="文本模型参考计费">
                            <Coins aria-hidden />
                            {priceBadge}
                        </span>
                    ) : null}
                </div>
            </div>

            <div className="canvas-function-text-assist-row">
                <div className="canvas-function-text-assist-picker">
                    <ModelPicker
                        className="canvas-node-composer-model-trigger canvas-function-generation-model-trigger"
                        fullWidth
                        disabled={disabled || running}
                        config={pickerConfig}
                        value={activeModel}
                        capability="text"
                        showSelectedPrice={false}
                        showOptionPrices
                        showConfiguredModelName
                        onChange={handleModelChange}
                    />
                </div>
                {canAssist ? (
                    <Button
                        size="small"
                        type="primary"
                        ghost
                        className="canvas-function-text-assist-btn"
                        disabled={disabled || !activeModel}
                        loading={running}
                        icon={running ? <LoaderCircle className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
                        onClick={() => void handleAnalyze()}
                    >
                        {running ? "分析中…" : actionLabel || defaultBtnLabel}
                    </Button>
                ) : null}
            </div>

            {modelMeta ? (
                <div className="canvas-function-model-specs" aria-label="文本模型能力信息">
                    <span className={`canvas-function-spec-pill ${modelMeta.supportsVision ? "is-capability" : ""}`} title={modelMeta.supportsVision ? `最多可同时识别 ${modelMeta.maxImages} 张参考图` : "此模型仅支持纯文本，无法直接看图"}>
                        {modelMeta.supportsVision ? <Eye aria-hidden /> : <EyeOff aria-hidden />}
                        <strong>{modelMeta.supportsVision ? `识图 · 图×${modelMeta.maxImages}` : "纯文本 · 不可看图"}</strong>
                    </span>
                    {modelMeta.contextLabel ? (
                        <span className="canvas-function-spec-pill">
                            <FileText aria-hidden />
                            <strong>{modelMeta.contextLabel}</strong>
                        </span>
                    ) : null}
                    {modelMeta.supportsThinking ? (
                        <span className="canvas-function-spec-pill is-accent">
                            <Brain aria-hidden />
                            <strong>深度思考</strong>
                        </span>
                    ) : null}
                </div>
            ) : (
                <div className="canvas-function-model-empty">
                    <AlertCircle aria-hidden />
                    <span>尚未配置可用文本模型</span>
                </div>
            )}

            {modelMeta && validImages.length > 0 && !modelMeta.supportsVision ? (
                <p className="canvas-function-text-assist-tip" role="note">
                    当前所选文本模型不支持看图，建议上方切换带「识图」能力的视觉文本模型。
                </p>
            ) : modelMeta?.truncatedImages ? (
                <p className="canvas-function-text-assist-tip" role="note">
                    已连入 {validImages.length} 张图，分析时将自动读取前 {modelMeta.maxImages} 张。
                </p>
            ) : null}
        </div>
    );
}

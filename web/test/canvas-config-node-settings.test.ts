import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isCanvasNodePromptHidden, visibleNodeGenerationPrompt } from "@/lib/canvas/generation-contract";
import { isCanvasNodeGenerating } from "@/lib/canvas/canvas-node-task-state";
import { writeCanvasNodePrompt } from "@/lib/canvas/canvas-node-prompt";
import { batchImageDefaults, reviewBatchImageSettings } from "@/lib/canvas/canvas-batch-image-model";
import { batchImageSettings, freezeStudioSettings } from "@/lib/canvas/commerce-image-edits.mjs";
import { buildFunctionCopyAssistPrompt, cleanFunctionCopyAssistOutput, formatContextTokens } from "@/lib/canvas/canvas-function-text-assist";
import { batchImageTestConfig } from "./helpers/confirmed-batch-image";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

const panel = readFileSync(resolve(import.meta.dir, "../src/components/canvas/canvas-config-node-panel.tsx"), "utf8");
const batchDialog = readFileSync(resolve(import.meta.dir, "../src/components/canvas/batch-generation-settings-dialog.tsx"), "utf8");
const functionSettings = readFileSync(resolve(import.meta.dir, "../src/components/canvas/canvas-function-generation-settings.tsx"), "utf8");
const functionCardStyles = readFileSync(resolve(import.meta.dir, "../src/components/canvas/canvas-function-card.css"), "utf8");
const functionNodes = [
    "../src/components/canvas/nodes/paired-region-edit-node.tsx",
    "../src/components/canvas/nodes/fashion-batch-node.tsx",
    "../src/components/canvas/nodes/commerce-studio-node.tsx",
    "../src/components/canvas/nodes/layered-psd-node.tsx",
].map((path) => readFileSync(resolve(import.meta.dir, path), "utf8"));

test("功能节点面板提供节点级模型和图片输出设置", () => {
    expect(panel).toContain("<ModelPicker");
    expect(panel).toContain("<ImageProfileControls");
    expect(panel).toContain("countLimit={generationBatchLimit}");
    expect(panel).toContain("<VideoSettingsPanel");
    expect(panel).toContain('imageSizeSource: "user"');
});

test("批量表格仍按每行一单提交，避免张数选择造成重复计费", () => {
    expect(batchDialog).toContain("showCount={false}");
    expect(batchDialog).toContain("batchImageSettings");
});

test("功能节点设置会持久化模型与输出参数", () => {
    expect(functionSettings).toContain("<ModelPicker");
    expect(functionSettings).toContain("<CanvasImageSettingsPopover");
    expect(functionSettings).toContain("onChange");
});

test("功能节点通过画布连线接收原图，不再渲染重复的原图下拉框", () => {
    for (const source of functionNodes) {
        expect(source).not.toContain("从画布添加原图");
    }
});

test("功能节点参数控件保留原版选择项并使用专用紧凑布局", () => {
    expect(functionSettings).toContain("<ModelPicker");
    expect(functionSettings).toContain("<CanvasImageSettingsPopover");
    expect(functionSettings).toContain("showCount={showCount}");
    expect(functionSettings).toContain("countLimit={effectiveCountLimit}");
    expect(functionSettings).toContain("canvas-node-composer-footer");
    expect(functionSettings).toContain("canvas-node-composer-model");
    expect(functionSettings).toContain("canvas-node-composer-output-tools");
    expect(functionSettings).not.toContain("ImageProfileControls");
});

test("功能节点参数栏固定在节点内容底部", () => {
    const settingsStyle = functionCardStyles.slice(functionCardStyles.indexOf(".canvas-function-generation-settings {"), functionCardStyles.indexOf(".canvas-function-generation-model {"));
    expect(settingsStyle).toContain("order: 10");
    expect(settingsStyle).toContain("margin-top: auto");
});

test("功能节点面板展示已选模型信息数据，且 PSD 节点与草稿态电商节点均可选择模型", () => {
    expect(functionSettings).toContain("canvas-function-model-panel");
    expect(functionSettings).toContain("canvas-function-model-specs");
    expect(functionSettings).toContain("requestCreditCost");
    expect(functionSettings).toContain("priceTierSummaryLabel");
    expect(functionSettings).toContain("referenceCapabilityTag");
    const [paired, fashion, commerce, psd] = functionNodes;
    expect(paired).toContain("<CanvasFunctionGenerationSettings");
    expect(fashion).toContain("<CanvasFunctionGenerationSettings");
    expect(commerce).toContain("<CanvasFunctionGenerationSettings");
    expect(commerce).not.toContain("{model && !frozen ? (\n                <CanvasFunctionGenerationSettings");
    expect(psd).toContain("<CanvasFunctionGenerationSettings");
    const dialogs = readFileSync(resolve(import.meta.dir, "../src/pages/canvas/canvas-project-media-dialogs.tsx"), "utf8");
    expect(dialogs).toContain("layerDecompositionToolNode?.metadata?.model");
});

test("功能节点一键直接生成不再重复走保存草稿+弹模型框，参数弹窗支持外部点击关闭且不丢失同轮尺寸更新", () => {
    const [paired, fashion, commerce] = functionNodes;
    const detailPage = readFileSync(resolve(import.meta.dir, "../src/components/canvas/nodes/product-detail-page-node.tsx"), "utf8");
    expect(commerce).not.toContain("保存生成草稿");
    expect(commerce).toContain("开始生成");
    expect(fashion).not.toContain("编排姿势草稿");
    expect(fashion).not.toContain("编排模特草稿");
    expect(fashion).toContain("开始生成");
    expect(detailPage).toContain("开始生成");
    expect(paired).toContain("<CanvasFunctionGenerationSettings");

    const popover = readFileSync(resolve(import.meta.dir, "../src/components/canvas/canvas-settings-popover.tsx"), "utf8");
    expect(popover).toContain('window.addEventListener("pointerdown", closeOnOutsidePointer, true)');
    expect(popover).toContain("SETTINGS_POPOVER_VIEWPORT_GAP");
    expect(functionSettings).toContain("latestValuesRef");
});

test("功能节点生成的图片自动隐藏内部系统提示词，用户主动改写后才恢复公开", () => {
    const studioOutput: CanvasNodeData = {
        id: "img-studio-1",
        type: CanvasNodeType.Image,
        title: "卖点主图 · 1",
        position: { x: 0, y: 0 },
        width: 512,
        height: 512,
        metadata: {
            prompt: "以图1的商品为主体，围绕下方已核实的卖点生成一幅电商主图。",
            composerContent: "以图1的商品为主体，围绕下方已核实的卖点生成一幅电商主图。",
            hidePrompt: true,
            batchSourceNodeId: "studio-hero-1",
            workflowKind: "final",
            manualTitle: true,
        },
    };
    expect(isCanvasNodePromptHidden(studioOutput)).toBe(true);
    expect(visibleNodeGenerationPrompt(studioOutput)).toBe("");

    // 兼容旧画布已生成但未写 hidePrompt 字段的功能节点输出
    const legacyStudioOutput: CanvasNodeData = {
        ...studioOutput,
        metadata: { ...studioOutput.metadata, hidePrompt: undefined },
    };
    expect(isCanvasNodePromptHidden(legacyStudioOutput)).toBe(true);
    expect(visibleNodeGenerationPrompt(legacyStudioOutput)).toBe("");

    // 用户手动写入新提示词后转为公开
    const edited = writeCanvasNodePrompt(studioOutput, "换暖色棚拍背景");
    expect(isCanvasNodePromptHidden(edited)).toBe(false);
    expect(visibleNodeGenerationPrompt(edited)).toBe("换暖色棚拍背景");

    // 功能节点生成的图片不渲染底部图片生成浮框（CanvasNodePromptPanel）
    const projectSource = readFileSync(resolve(import.meta.dir, "../src/pages/canvas/project.tsx"), "utf8");
    expect(projectSource).toContain("isCanvasNodePromptHidden(panelNode)) return null");
    expect(projectSource).toContain("isCanvasNodePromptHidden(node)");
});

test("功能节点一键生成不受未设置参数 undefined 字段污染，可完整通过订单冻结与校验", () => {
    const model = batchImageTestConfig.imageModel;
    // 模拟功能节点未手动改动部分字段时携带的 undefined 键
    const defaults = batchImageDefaults(batchImageTestConfig, model, false, {
        size: undefined as unknown as string,
        quality: undefined as unknown as string,
        transparentBackground: undefined as unknown as string,
        imageResolution: undefined as unknown as string,
        imageParameters: undefined as unknown as string,
        count: "1",
    });
    const settings = batchImageSettings(
        {
            ...defaults,
            transparentBackground: defaults.transparentBackground === "true" ? "true" : "false",
            count: "1",
        },
        model,
        false,
        true,
    );
    const frozen = freezeStudioSettings(settings, true);
    expect(frozen.model).toBe(model);
    expect(typeof frozen.size).toBe("string");
    expect(typeof frozen.quality).toBe("string");
    expect(["true", "false"]).toContain(frozen.transparentBackground);
    const review = reviewBatchImageSettings({ ...batchImageTestConfig, ...frozen, taskWorkflowProvider: "model" }, [1]);
    expect(review.issue).toBe("");
    expect(review.spec).toBeDefined();

    // 开启新一轮并发生成时保留运行中批次、绝不拦截连续多轮生成，且入队后绝不用旧 nextNodes 覆盖掉新写入的 generationBatches
    const batchHookSource = readFileSync(resolve(import.meta.dir, "../src/pages/canvas/use-canvas-batch-table.ts"), "utf8");
    expect(batchHookSource).toContain("isFreshRound");
    expect(batchHookSource).toContain("stripUndefinedSettings");
    expect(batchHookSource).not.toContain("当前节点仍有任务正在生成，请等待完成后再发起新一轮");
    const afterEnqueue = batchHookSource.slice(batchHookSource.lastIndexOf("if (!enqueueGenerationBatch("));
    expect(afterEnqueue).not.toContain("nodesRef.current = nextNodes");
});

test("所有带文案输入的功能节点均接入统一文本模型分析填写与价格能力展示组件", () => {
    const assistPromptHero = buildFunctionCopyAssistPrompt({ scene: "studio", kind: "studio-hero", heroLanguage: "zh-CN", heroPlatform: "taobao" }, 1);
    expect(assistPromptHero).toContain("简体中文");
    expect(assistPromptHero).toContain("淘宝");
    const assistPromptTransfer = buildFunctionCopyAssistPrompt({ scene: "object-transfer" }, 2);
    expect(assistPromptTransfer).toContain("万物迁移");
    const assistPromptBatch = buildFunctionCopyAssistPrompt({ scene: "batch-table", operation: "try_on" }, 2);
    expect(assistPromptBatch).toContain("全局提示词");
    expect(cleanFunctionCopyAssistOutput("文案：「软糯提花针织开衫 · 立体猫猫织花」", 60)).toBe("软糯提花针织开衫 · 立体猫猫织花");
    expect(formatContextTokens(128000)).toBe("128K 上下文");

    for (const relPath of [
        "../src/components/canvas/nodes/commerce-studio-node.tsx",
        "../src/components/canvas/nodes/paired-region-edit-node.tsx",
        "../src/components/canvas/nodes/product-detail-page-node.tsx",
        "../src/components/canvas/canvas-batch-table-node.tsx",
        "../src/components/canvas/canvas-node-region-edit-dialog.tsx",
    ]) {
        const src = readFileSync(resolve(import.meta.dir, relPath), "utf8");
        expect(src).toContain("<CanvasFunctionTextAssist");
    }
    const assistSrc = readFileSync(resolve(import.meta.dir, "../src/components/canvas/canvas-function-text-assist.tsx"), "utf8");
    expect(assistSrc).toContain("useStudioTextEstimate");
    expect(assistSrc).toContain("priceTierSummaryLabel");
    expect(assistSrc).toContain("识图 · 图×");
});

test("功能节点入队的新输出节点不触发 isCanvasNodeGenerating 拦截，且在渲染层仍保持排队动效不闪空白", () => {
    const queuedOutput: CanvasNodeData = {
        id: "img-queued-1",
        type: CanvasNodeType.Image,
        title: "卖点主图 · 1",
        position: { x: 0, y: 0 },
        width: 512,
        height: 512,
        metadata: {
            status: "idle",
            taskStatus: "queued",
            taskStage: "排队提交中",
        },
    };
    expect(isCanvasNodeGenerating(queuedOutput)).toBe(false);

    const stateSrc = readFileSync(resolve(import.meta.dir, "../src/lib/canvas/canvas-batch-table-state.ts"), "utf8");
    expect(stateSrc).toContain('status: "idle" as const');
    expect(stateSrc).toContain('taskStatus: "queued" as const');
    const mediaSrc = readFileSync(resolve(import.meta.dir, "../src/components/canvas/canvas-node-media-content.tsx"), "utf8");
    expect(mediaSrc).toContain('props.node.metadata?.taskStatus === "queued"');
});

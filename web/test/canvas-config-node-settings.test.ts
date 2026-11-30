import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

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

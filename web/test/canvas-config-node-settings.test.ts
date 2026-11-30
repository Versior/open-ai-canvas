import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const panel = readFileSync(resolve(import.meta.dir, "../src/components/canvas/canvas-config-node-panel.tsx"), "utf8");
const batchDialog = readFileSync(resolve(import.meta.dir, "../src/components/canvas/batch-generation-settings-dialog.tsx"), "utf8");
const functionSettings = readFileSync(resolve(import.meta.dir, "../src/components/canvas/canvas-function-generation-settings.tsx"), "utf8");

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
    expect(functionSettings).toContain("<ImageProfileControls");
    expect(functionSettings).toContain("onChange");
});

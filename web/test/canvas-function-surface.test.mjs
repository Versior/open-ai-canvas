import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Window } from "happy-dom";
import postcss from "postcss";
import { studioTools } from "../src/lib/canvas/commerce-image-edits.mjs";

const source = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

test("浅色静止轮廓覆盖有无分类的缩放面板，但不覆盖普通图片、选中态或深色", () => {
    const css = postcss.parse(source("components/canvas/canvas-function-card.css"));
    const selectors = [];
    css.walkDecls("outline", (decl) => {
        if (decl.parent.selector?.includes(".canvas-node-shell")) selectors.push(decl.parent.selector);
    });
    const dom = new Window();
    try {
        const { document } = dom;
        const shell = document.createElement("div"),
            panel = document.createElement("div");
        shell.className = "canvas-node-shell";
        shell.dataset.nodeState = "idle";
        panel.className = "canvas-function-surface";
        document.body.append(shell);
        shell.append(panel);
        const outlined = () => selectors.some((selector) => shell.matches(selector));
        assert.equal(outlined(), true, "未分类的分镜/角色等面板也有轮廓");
        panel.dataset.functionGroup = "主体与图层";
        assert.equal(outlined(), true);
        shell.dataset.nodeState = "selected";
        assert.equal(outlined(), false);
        shell.dataset.nodeState = "idle";
        document.documentElement.classList.add("dark");
        assert.equal(outlined(), false);
        document.documentElement.classList.remove("dark");
        panel.remove();
        assert.equal(outlined(), false);
    } finally {
        dom.close();
    }
});

test("function nodes have their own group inside the left navigation, not a floating launcher", () => {
    const panel = source("components/canvas/canvas-workspace-panel.tsx");
    const rail = panel.match(/<nav[^>]*aria-label="画布工作区菜单"[\s\S]*?<\/nav>/)?.[0] ?? "";
    assert.match(rail, /entries.map/);
    assert.match(panel, /id: "functions", label: "功能节点"/);
    assert.match(panel, /tab === "functions"[^\n]*functionsOnly/);
    assert.equal(studioTools["studio-cutout"].searchAlias, "去除背景");
    assert.equal(studioTools["studio-psd"].searchAlias, "AI 图层拆分");
});

test("去除背景和 AI 图层拆分在同一首屏功能分组，而不是两个分散的分类", () => {
    assert.deepEqual(
        Object.entries(studioTools)
            .filter(([, tool]) => tool.group === "主体与图层")
            .map(([id]) => id),
        ["studio-cutout", "studio-psd"],
    );
    const palette = source("components/canvas/canvas-node-palette.tsx");
    assert.ok(palette.indexOf('"主体与图层"') < palette.indexOf('"图片精修"'));
});

test("the short-drama editor also renders the shared function-node launcher", () => {
    const project = source("pages/canvas/project.tsx");
    assert.match(project, /<CanvasWorkspacePanel\s+functionsOnly=\{dramaCanvas\}/);
    assert.match(source("components/canvas/canvas-workspace-panel.tsx"), /if \(functionsOnly\) return id === "functions"/);
});

test("mounted function panels do not depend on hover or zoom level; the world still culls nodes", () => {
    const node = source("components/canvas/canvas-node.tsx");
    assert.match(node, /effectiveRenderLOD[^\n]+functionBase[^\n]+"full"/);
    const model = source("pages/canvas/use-canvas-render-model.ts");
    assert.match(model, /selectCanvasVisibleNodes\(\{/);
});

test("failed access or image predecode can release the generation pack without a DOM img error", () => {
    const media = source("components/canvas/canvas-node-media-content.tsx");
    assert.match(media, /<CanvasImagePack[\s\S]*?resultUnavailable=/);
    assert.match(media, /<RetainedCanvasImage[\s\S]*?onUnavailable=/);
    const pack = source("components/image-pack/image-generation-pack.tsx");
    assert.match(pack, /useImagePackCycle\(\{[^}]*resultUnavailable/);
});

test("pending and failed image tasks stay visible before shell/preview fallback, including when an older image exists", () => {
    const content = source("components/canvas/canvas-node-content.tsx");
    assert.ok(content.indexOf("if (props.node.type === CanvasNodeType.Image) return <ImageNodeContent") >= 0);
    assert.ok(content.indexOf("if (props.node.type === CanvasNodeType.Image) return <ImageNodeContent") < content.indexOf('if (props.renderLOD === "shell")'));
    const media = source("components/canvas/canvas-node-media-content.tsx");
    assert.match(media, /content = failed \?\s*\(\s*<ErrorContent/);
});

test("a success receipt without an asset is not an image failure; old and decorative images cannot end its reveal", () => {
    const media = source("components/canvas/canvas-node-media-content.tsx");
    const pack = source("components/image-pack/image-generation-pack.tsx");
    assert.ok(!media.includes("resultUnavailable={!hasImage"));
    assert.ok(!pack.includes("onErrorCapture={awaitingResult ? complete"));
});

test("图片尺寸回写跟随可见的生成遮罩，不另等可能永远不会触发的动画回调", () => {
    const media = source("components/canvas/canvas-node-media-content.tsx");
    assert.equal(media.includes("setRevealed"), false);
    assert.ok(media.includes("deferFit={active}"));
    assert.ok(source("components/image-pack/image-generation-pack.tsx").includes("children(active)"));
});

test("visible panel nodes stay mounted in overview without turning off offscreen culling", () => {
    const model = source("pages/canvas/use-canvas-render-model.ts");
    assert.ok(!model.includes("overview && !getNodeDefinition(node.type)?.paletteGroup"));
    assert.ok(model.includes("selectCanvasVisibleNodes({"));
});

test("the image inspector keeps selected resolution separate from quality and from canvas geometry", () => {
    assert.ok(source("lib/canvas/canvas-project-generation.ts").includes("imageResolution: config.imageResolution"));
    const toolbar = source("components/canvas/canvas-node-toolbar.tsx");
    assert.ok(toolbar.includes('label="节点尺寸"'));
    assert.ok(!toolbar.includes('add("分辨率", metadata.vquality || metadata.quality)'));
});

test("图片工具栏的编辑弹窗常显具体型号与同一套规格控件，只在更换编辑对象时重建草稿", () => {
    const dialog = source("components/canvas/canvas-node-image-edit-dialog.tsx");
    assert.ok(dialog.includes("<ImageProfileControls"));
    assert.match(dialog, /<ModelPicker\s[^>]*\bexactModel\b/);
    assert.equal(dialog.includes("setGenerationConfig(config)"), false);
    const entry = source("pages/canvas/canvas-project-media-dialogs.tsx");
    assert.ok(entry.includes("key={`${imageEditNode.id}:${imageEditPreset"));
    assert.ok(entry.includes("<CanvasNodeImageEditDialog"));
});

test("功能节点的配置生成也显示公开型号和真实请求尺寸，不用笼统的系统模型标签", () => {
    const dialog = source("components/canvas/batch-generation-settings-dialog.tsx");
    assert.match(dialog, /<ModelPicker\s[^>]*\bexactModel\b/);
    assert.match(dialog, /<ImageRequestSizeSummary\b/);
    assert.match(source("components/canvas/canvas-node-image-edit-dialog.tsx"), /<ImageRequestSizeSummary\b/);
});

test("the settings entry points enable declared ratios and tiers without requiring a preset table", () => {
    for (const path of ["components/image-parameter-fields.tsx", "components/image-settings-panel.tsx", "pages/create/creation-workspace.tsx"]) {
        assert.ok(/<ImageSizePicker\s[^>]*\bdeclaredSizeOptions\b/.test(source(path)), path);
    }
    assert.ok(source("components/image-parameter-fields.tsx").includes("imageDeclaredSizePresets(profile)"));
});

test("批量与编辑的画质按钮按当前订单和各行原图计价，确认使用面板展示的规格", () => {
    const batch = source("components/canvas/batch-generation-settings-dialog.tsx");
    const edit = source("components/canvas/canvas-node-image-edit-dialog.tsx");
    assert.match(batch, /referenceCounts=\{needs\.referenceCounts\}/);
    assert.match(edit, /referenceCounts=\{\[editInput\.imageCount\]\}/);
    assert.match(batch, /onConfirm\(\{\s*\.\.\.settings,\s*spec,/);
    assert.match(source("pages/canvas/use-canvas-generation-executor.ts"), /confirmedBatchImageConfig\(\s*currentEffectiveConfig\(\)/);
});

test("新单、用户面板与发单校验共享启用档位；后台的分组参数编辑器不再覆盖候选列表", () => {
    assert.ok(source("lib/canvas/canvas-batch-image-model.ts").includes("initialBatchImageSize(profile,"));
    assert.ok(source("components/image-size-picker.tsx").includes("selectableImageResolutions(profile)"));
    assert.ok(source("lib/media-settings.ts").includes("selectableImageResolutions(profile, value.size)"));
    assert.equal(source("components/image-parameter-fields.tsx").includes("tiers={tiers}"), false);
});

test("批量确认用实时目录，并从表格边界核对逐行价格和原始确认规格", () => {
    const entry = source("pages/canvas/use-canvas-batch-table.ts");
    const prepare = source("lib/canvas/canvas-batch-table-state.ts");
    assert.ok(entry.includes("config: currentEffectiveConfig()"), "不能以打开弹窗时的目录入队");
    assert.match(prepare, /reviewBatchImageOrder\(mergedConfig, needs\)/);
    assert.match(source("lib/canvas/canvas-batch-image-model.ts"), /reviewBatchImageSettings\(config, needs\.referenceCounts, countLimit\)/);
    assert.match(prepare, /assertConfirmedImageRequestSpec\(settings\.spec,/);
});

test("区域修改与审批把实际原图数传给画质选择器，普通画布节点保留独立生成配置", () => {
    for (const path of ["canvas-node-region-edit-dialog", "canvas-agent-image-approval-settings"]) {
        assert.match(source(`components/canvas/${path}.tsx`), /referenceCounts=\{\[/, path);
    }
    const promptPanel = source("components/canvas/canvas-node-prompt-panel.tsx");
    assert.ok(promptPanel.includes("<CanvasImageSettingsPopover"));
    assert.ok(promptPanel.includes("<ModelPicker"));
    assert.ok(promptPanel.includes("onConfigChange={(key, value) => onConfigChange(node.id"));
    const popover = source("components/canvas/canvas-image-settings-popover.tsx");
    assert.ok(popover.includes("referenceCounts={referenceCounts}"));
    assert.ok(popover.includes("current.imageResolution"));
});

test("画布连线在静止状态保持可见，不依赖悬停或 Leafer 首帧", () => {
    const world = source("pages/canvas/canvas-project-world-layers.tsx");
    assert.match(world, /visualMode=\{[^}]*"bulk" : "full"\}/);
    assert.equal(world.includes('visualMode="hover-only"'), false);
});

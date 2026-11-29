import assert from "node:assert/strict";
import { assertMaskPixels, interceptStrictRequests } from "./canvas-try-on-check.mjs";

// Enter through the ordinary image toolbar, not the standalone Local Edit node.
export async function checkImageToolbar({ browser, contextOptions, observe, origin, files, project, asset, sourceId, fixture, waitForSave }) {
    for (const strict of [true, false]) {
        const ctx = await browser.newContext(contextOptions);
        try {
            const draft = { ...structuredClone(project), id: `toolbar-${strict ? "crop" : "reference"}` };
            const original = structuredClone(asset);
            original.data.storageKey = `resource:${sourceId}`;
            await ctx.route(/^https?:/, fixture(draft, original));
            const { uploads, tasks } = await interceptStrictRequests(ctx, origin, 1, { original: [640, 360], mask: [204, 222] });
            const page = await ctx.newPage();
            observe(page);
            await page.goto(`${origin}/canvas/${draft.id}`, { waitUntil: "domcontentloaded" });
            await page.locator('[data-node-id="source"]').click({ timeout: 90000 });
            await page.getByRole("button", { name: "区域标注", exact: true }).click();
            const dialog = page.getByRole("dialog", { name: "区域标注" });
            await dialog.getByRole("img", { name: "待标注图片" }).evaluate((img) => img.decode());
            await dialog.getByText("按像素添加区域", { exact: true }).click();
            const coords = dialog.getByRole("group", { name: "原图像素坐标" });
            for (const [name, values] of [
                ["修改区", [200, 170, 140, 175]],
                ["保护区", [217, 184, 32, 40]],
            ]) {
                await dialog.getByRole("button", { name, exact: true }).click();
                for (const [i, field] of ["左", "上", "宽", "高"].entries()) await coords.getByRole("spinbutton", { name: field, exact: true }).fill(String(values[i]));
                await coords.getByRole("button", { name: `添加${name}` }).click();
            }
            const editor = dialog.locator('[contenteditable="true"],textarea').first();
            await editor.press("Control+End");
            await page.keyboard.insertText("只把裤子换为蓝色");
            const pick = async (label) => {
                await dialog.locator('button[aria-haspopup="listbox"]').click();
                const list = page.getByRole("listbox");
                await list.getByRole("button", { name: /回环试穿/ }).click();
                await list.getByRole("option", { name: new RegExp(label) }).click();
            };
            await pick("未验双图");
            const generate = dialog.getByRole("button", { name: "生成", exact: true });
            assert.ok(await generate.isDisabled());
            await editor.press("Control+Enter");
            const reference = dialog.getByRole("radio", { name: "参考重绘" });
            assert.ok(await reference.isDisabled());
            assert.deepEqual([uploads.size, tasks.length], [0, 0]);
            if (strict) {
                await pick("已验双图");
                const settings = dialog.locator(".canvas-generation-settings-trigger");
                await settings.click();
                await page.locator(".canvas-image-settings-popover").getByRole("button", { name: "1:1", exact: true }).click();
                await settings.click();
                await dialog.getByText(/原图裁片 204 × 222 px → 模型输入 1024 × 1024 px/).waitFor();
            } else {
                await dialog.getByRole("complementary").getByRole("button", { name: "删除保护区2", exact: true }).click();
                assert.ok(await dialog.getByRole("radio", { name: "严格局改" }).isChecked());
                assert.ok(await generate.isDisabled(), "移除保护区不能自动切换到整图重绘");
                await dialog.getByText("参考重绘", { exact: true }).click();
                assert.match(await dialog.getByRole("status").innerText(), /整图变化.*不受保护/);
            }
            await generate.click();
            await waitForSave(() => tasks.length === 1, "普通工具栏应提交一个图片任务");
            const { config, metadata, mask, referenceImages, prompt } = tasks[0].input;
            assert.equal(tasks[0].projectId, draft.id);
            assert.deepEqual([config.channelId, config.model, String(config.count), metadata.sourceNodeId], ["local-try-on", `try-on-${strict}`, "1", "source"]);
            assert.equal(referenceImages.length, 1);
            assert.match(prompt, /只把裤子换为蓝色/);
            if (strict) {
                assert.deepEqual([metadata.edit, metadata.regionCrop, config.size], ["region-strict", { x: 168, y: 138, width: 204, height: 222 }, "1024x1024"]);
                assert.match(prompt, /相对裁片有效内容/);
                assert.match(prompt, /区域1：左 15\.7%，上 14\.4%/);
                assert.equal(referenceImages[0].id, "source");
                assert.deepEqual(uploads.get(referenceImages[0].storageKey)?.bytes, files.get(sourceId));
                const saved = uploads.get(mask.storageKey);
                assert.equal(saved?.name, "mask.png");
                await assertMaskPixels(page, saved.bytes, [32, 32, 140, 175], [49, 46, 32, 40]);
            } else {
                assert.equal(metadata.edit, "region-reference");
                assert.equal(metadata.regionCrop, undefined);
                assert.ok(!mask);
                assert.equal(referenceImages[0].storageKey, `resource:${sourceId}`);
                assert.equal(uploads.size, 0);
                assert.match(prompt, /相对原图宽高/);
            }
        } finally {
            await ctx.close();
        }
    }
    console.log(
        "PASS Chrome image toolbar: 204×222 exact crop mask and relative prompt on verified strict submission; protected reference mode blocked. Only explicit full-frame redraw used the original without a mask. Task API intercepted; no provider call.",
    );
}

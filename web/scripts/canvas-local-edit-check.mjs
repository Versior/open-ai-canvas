import assert from "node:assert/strict";
import { decode, encode } from "fast-png";
import { readFile } from "node:fs/promises";
import { addFunctionNode } from "./canvas-function-library.mjs";
import { assertMaskPixels, interceptRegionWrites, interceptStrictRequests } from "./canvas-try-on-check.mjs";

// Read the running catalog, but keep the synthetic project, auth, and all writes in the fixture.
export async function checkLocalCatalogDraft({ page, context, origin, project, asset, fixture, waitForSave }) {
    const draft = { ...structuredClone(project), id: "live-catalog-draft" };
    await context.route(/^https?:/, fixture(draft, asset));
    const { tasks } = await interceptRegionWrites(context, origin, { original: [640, 360], mask: [204, 222] });
    await context.route(`${origin}/api/model-catalog`, async (route) => {
        if (route.request().method() !== "GET") return route.abort();
        // The fixture session isn't a real account. Read the real guest catalogue, not an account-scoped endpoint.
        return route.fulfill({ response: await context.request.get(`${origin}/api/public/model-catalog`) });
    });
    const catalogResponse = page.waitForResponse((r) => r.url() === `${origin}/api/model-catalog` && r.request().method() === "GET", { timeout: 90000 });
    await page.goto(`${origin}/canvas/${draft.id}`, { waitUntil: "domcontentloaded" });
    const catalog = await (await catalogResponse).json();
    assert.equal(catalog.code, 0);
    const models = catalog.data.channels.flatMap((c) => c.models.filter((m) => m.available && m.capability === "image").map((m) => ({ key: `${c.id}::${m.modelKey}`, ...m })));
    const eligible = models.filter((m) => m.cropRedraw);
    const selected = eligible.at(-1);
    const verified = models.filter((m) => m.capabilityConfig?.image?.references?.strictRegionVerified);
    assert.ok(selected, "实际目录需要有可裁片型号");
    await page.locator('[data-node-id="source"]').click({ position: { x: 18, y: 24 }, timeout: 120000 });
    await addFunctionNode(page, "局部修改");
    const card = page.getByRole("region", { name: "局部修改工作区" });
    const dialog = page.getByRole("dialog", { name: "局部修改选区" });
    const open = () => card.getByRole("button", { name: /编辑选区/ }).click();
    await card.locator('button[aria-haspopup="listbox"]').click();
    const picker = page.getByRole("listbox");
    await picker
        .getByRole("button")
        .filter({ has: page.getByText(selected.displayName || selected.modelKey, { exact: true }) })
        .click();
    await picker
        .getByRole("option")
        .filter({ hasText: selected.modelKey })
        .filter({ hasText: selected.channelLabel || selected.modelKey })
        .click();
    await waitForSave(() => draft.nodes.some((n) => n.type === "local-edit" && n.metadata?.model === selected.key), "局部修改节点应保存已选型号");
    await open();
    await dialog.getByRole("img", { name: "待标注图片" }).evaluate((img) => img.decode());
    await dialog.getByText("按像素添加区域", { exact: true }).click();
    const coords = dialog.getByRole("group", { name: "原图像素坐标" });
    for (const [i, name] of ["左", "上", "宽", "高"].entries()) await coords.getByRole("spinbutton", { name, exact: true }).fill(String([200, 170, 140, 175][i]));
    await coords.getByRole("button", { name: "添加修改区" }).click();
    await dialog.locator('[contenteditable="true"],textarea').first().press("Control+End");
    await page.keyboard.insertText("只改选区颜色");
    const footer = dialog.locator("footer");
    const generate = footer.getByRole("button", { name: /生成$/ });
    if (!verified.length) {
        assert.ok(await dialog.getByRole("radio", { name: "严格蒙版" }).isChecked());
        assert.equal((await generate.textContent()).trim(), "用裁片重绘生成", "严格模式无可用型号时，底部主按钮应沿用节点选中的裁片型号");
        assert.ok((await footer.innerText()).includes(selected.modelKey));
        assert.match(await footer.innerText(), /\d+ × \d+/);
        const viewport = page.viewportSize(),
            body = dialog.locator(".rgn-body");
        await page.setViewportSize({ width: 1280, height: 620 });
        assert.equal(await body.evaluate((el) => getComputedStyle(el).scrollbarWidth), "none");
        await body.evaluate((el) => {
            el.scrollTop = 0;
        });
        await body.hover({ position: { x: 8, y: 20 } });
        await page.mouse.wheel(0, 230);
        await page.waitForFunction(() => document.querySelector(".rgn-body").scrollTop > 0);
        const assertReachable = () =>
            generate.evaluate((el) => {
                const b = el.getBoundingClientRect();
                return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
            });
        assert.ok(await assertReachable(), "短屏上滚动编辑区时底部操作不应移出视口");
        await page.setViewportSize({ width: 390, height: 844 });
        await generate.scrollIntoViewIfNeeded();
        assert.ok(await assertReachable(), "手机宽度仍须能滚到并点中底部主操作");
        await page.setViewportSize(viewport);
        await dialog.getByText("按像素添加区域", { exact: true }).click();
        await dialog.locator('[contenteditable="true"],textarea').first().press("Control+Enter");
        assert.ok(await generate.evaluate((el) => el === document.activeElement), "未确认替代模式时快捷键只定位到明确的主操作");
        if (process.env.CANVAS_LOCAL_EDIT_PREVIEW) await dialog.screenshot({ path: process.env.CANVAS_LOCAL_EDIT_PREVIEW });
    } else {
        await dialog.getByText("裁片重绘", { exact: true }).click();
        const choice = dialog.getByRole("button", { name: /选用裁片型号/ });
        if (await choice.count()) await choice.click();
        if (!(await generate.isEnabled())) await dialog.getByRole("button", { name: /^使用固定画幅/ }).click();
    }
    await dialog.getByText(/原图裁片 204 × 222 px → 模型输入 \d+ × \d+ px/).waitFor();
    assert.ok(await generate.isEnabled(), "公开目录中的裁片型号在真实前端应可提交");
    assert.equal(tasks.length, 0);
    await generate.click();
    await waitForSave(() => tasks.length === 1, "未从底部主按钮发出单个裁片请求");
    assert.deepEqual([tasks[0].input.metadata.edit, tasks[0].input.config.model], ["region-crop", selected.modelKey]);
    await waitForSave(() => draft.nodes.some((n) => n.metadata?.localEditDraft?.settings?.model === selected.key && n.metadata.localEditDraft.editMode === "crop"), "草稿没有记住本次实际采用的型号及模式");
    await page.reload({ waitUntil: "domcontentloaded" });
    await open();
    assert.equal(await dialog.getByRole("radio", { name: "裁片重绘" }).isChecked(), true);
    await dialog.getByText(/原图裁片 204 × 222 px → 模型输入 \d+ × \d+ px/).waitFor();
    assert.ok(await generate.isEnabled());
    await dialog.getByText("本地换色", { exact: true }).click();
    assert.ok(await dialog.getByRole("button", { name: "生成到画布" }).isEnabled());
    console.log(`PASS Chrome through ${origin}: actual catalog, ${eligible.length} crop, ${verified.length} verified mask. Footer sent one intercepted crop request; its draft reopened in crop mode. All writes intercepted; no live task or charge.`);
}

export async function checkLocalEdit({ page, context, origin, files, project, asset, sourceId, fixture, waitForSave }, mode = "local") {
    const large = mode === "large",
        redraw = mode === "crop";
    const draft = { ...structuredClone(project), id: `local-edit-${mode}` };
    const original = structuredClone(asset);
    if (large) {
        sourceId = "large-original";
        const width = 4000,
            height = 3000;
        const bytes = encode({ width, height, channels: 1, data: new Uint8Array(width * height).fill(160) });
        files.set(sourceId, Buffer.from(bytes));
        Object.assign(original.data, { width, height, bytes: bytes.length });
        Object.assign(draft.nodes[0].metadata, { naturalWidth: width, naturalHeight: height, storageKey: `resource:${sourceId}` });
    }
    original.data.storageKey = `resource:${sourceId}`;
    await context.route(/^https?:/, fixture(draft, original));
    const crop = large ? [1268, 1068, 1672, 1737] : [168, 138, 204, 222];
    const { tasks, uploads } = await interceptStrictRequests(context, origin, 1, { original: large ? [4000, 3000] : [640, 360], mask: crop.slice(2) });
    const visit = (id) => page.goto(`${origin}/canvas/${id}`, { waitUntil: "domcontentloaded" });
    await visit(draft.id);
    await page.locator('[data-node-id="source"]').click({ position: { x: 18, y: 24 }, timeout: 120000 });
    await addFunctionNode(page, "局部修改");
    const card = page.getByRole("region", { name: "局部修改工作区" });
    const dialog = page.getByRole("dialog", { name: "局部修改选区" });
    const open = () => card.getByRole("button", { name: /编辑选区/ }).click();
    await open();
    const source = dialog.getByRole("img", { name: "待标注图片" });
    await source.evaluate((img) => img.decode());
    const inspector = dialog.getByRole("complementary", { name: "局部修改设置" });
    assert.deepEqual(await inspector.getByRole("heading", { level: 3 }).allTextContents(), ["修改方式", "区域", "修改要求"]);
    const actions = inspector.getByRole("group", { name: "编辑器操作" });
    assert.equal(await actions.getByRole("button", { name: "保存草稿" }).count(), 1);
    const desktop = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 844 });
    await actions.evaluate(async (el) => {
        const animations = el.closest(".ant-modal")?.getAnimations() || [];
        await Promise.allSettled(animations.map((animation) => animation.finished));
    });
    const bounds = await actions.boundingBox();
    assert.ok(bounds && bounds.y >= 0 && bounds.y + bounds.height <= 844 && bounds.x + bounds.width <= 391, `窄屏底栏必须能直接操作：${JSON.stringify(bounds)}`);
    const content = inspector.getByRole("group", { name: "编辑参数" });
    assert.ok(
        await content.evaluate((el) => {
            el.scrollTop = el.scrollHeight;
            return el.clientHeight > 50 && el.scrollTop > 0 && el.scrollWidth <= el.clientWidth + 1 && getComputedStyle(el).scrollbarWidth === "none";
        }),
        "小屏参数可滚动且不显示原生轨道",
    );
    await page.setViewportSize(desktop);
    assert.equal(await dialog.getByText("参考重绘", { exact: true }).count(), 0);
    await dialog.getByText("按像素添加区域", { exact: true }).click();
    const coords = dialog.getByRole("group", { name: "原图像素坐标" });
    const rect = large ? [1300, 1100, 1608, 1673] : [200, 170, 140, 175],
        hand = large ? [1320, 1150, 121, 139] : [217, 184, 32, 40];
    for (const [name, values] of [
        ["修改区", rect],
        ["保护区", hand],
    ]) {
        await dialog.getByRole("button", { name, exact: true }).click();
        for (const [i, field] of ["左", "上", "宽", "高"].entries()) await coords.getByRole("spinbutton", { name: field, exact: true }).fill(String(values[i]));
        await coords.getByRole("button", { name: `添加${name}` }).click();
    }
    const instruction = "裤子换深蓝色";
    const editor = dialog.locator('[contenteditable="true"], textarea').first();
    await editor.press("Control+End");
    await page.keyboard.insertText(instruction);
    if (process.env.CANVAS_EDITOR_PANEL_PREVIEW) {
        await dialog.getByText("按像素添加区域", { exact: true }).click();
        await dialog.screenshot({ path: process.env.CANVAS_EDITOR_PANEL_PREVIEW });
    }
    const pick = async (label) => {
        const model = dialog.locator('button[aria-haspopup="listbox"]');
        if (!(await model.isVisible())) await dialog.locator("details > summary").filter({ hasText: "调整设置" }).click();
        await model.click();
        const menu = page.getByRole("listbox");
        await menu.getByRole("button", { name: /回环试穿/ }).click();
        await menu.getByRole("option", { name: new RegExp(label) }).click();
    };
    const generate = dialog.getByRole("button", { name: "生成", exact: true });
    await pick("未验双图");
    await dialog
        .getByRole("status")
        .filter({ hasText: /未通过严格蒙版实测/ })
        .waitFor();
    assert.equal(await generate.isDisabled(), true);
    await editor.press("Control+Enter");
    const save = () => dialog.getByRole("button", { name: "保存草稿" }).click();
    if (large) {
        const path = `${origin}/api/canvas-projects/${draft.id}/operations`;
        const rejectDraft = (route) => (route.request().postData()?.includes("localEditDraft") ? route.fulfill({ status: 503, json: { code: 503, msg: "草稿服务暂不可用" } }) : route.fallback());
        await context.route(path, rejectDraft);
        await save();
        await dialog
            .getByRole("alert")
            .filter({ hasText: /草稿未保存到服务器/ })
            .waitFor({ timeout: 20000 });
        assert.match(await editor.innerText(), new RegExp(instruction));
        assert.equal(await dialog.locator(".rgn-box.is-protect").count(), 1);
        await context.unroute(path, rejectDraft);
    }
    await save();
    const tool = () => draft.nodes.find((n) => n.type === "local-edit");
    const saved = () => tool()?.metadata?.localEditDraft;
    await waitForSave(() => saved()?.prompt.includes(instruction) && saved().settings.model.endsWith("try-on-false"), "未验型号也应能保存选区草稿");
    assert.ok(draft.connections.some((c) => c.fromNodeId === "source" && c.toNodeId === tool().id));
    assert.deepEqual(
        saved().regions.map(({ x, y, width, height, protect }) => [x, y, width, height, !!protect]),
        [
            [...rect, false],
            [...hand, true],
        ],
    );
    assert.deepEqual([uploads.size, tasks.length], [0, 0]);
    if (large) {
        const before = structuredClone(saved());
        assert.deepEqual(before.size, { width: 4000, height: 3000 });
        await page.reload({ waitUntil: "domcontentloaded" });
        await card.getByText("1 个修改区 · 1 个保护区", { exact: true }).waitFor();
        await open();
        await source.evaluate((img) => img.decode());
        assert.deepEqual(await source.evaluate((img) => [img.naturalWidth, img.naturalHeight]), [4000, 3000]);
        assert.equal(await dialog.locator(".rgn-box.is-protect").count(), 1);
        assert.match(await editor.innerText(), new RegExp(instruction));
        await dialog.getByText(/原图裁片 1672 × 1737 px/).waitFor();
        await save();
        assert.deepEqual(saved(), before);
        assert.deepEqual([uploads.size, tasks.length], [0, 0]);
        await open();
        await dialog.getByText("本地换色", { exact: true }).click();
        const color = dialog.getByLabel("目标颜色");
        await color.fill("#2450a0");
        assert.equal(await generate.count(), 0);
        await save();
        await waitForSave(() => saved()?.recolor?.color === "#2450a0", "本地换色的颜色和模式应能存草稿");
        await page.reload({ waitUntil: "domcontentloaded" });
        await open();
        assert.equal(await color.inputValue(), "#2450a0");
        const [download] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), dialog.getByRole("button", { name: "下载换色 PNG" }).click()]);
        const png = decode(await readFile(await download.path()), { checkCrc: true });
        assert.deepEqual([png.width, png.height, png.channels, png.depth], [4000, 3000, 4, 8]);
        const inside = ([l, t, w, h], x, y) => x >= l && x < l + w && y >= t && y < t + h;
        let changed = 0;
        for (let y = 0, i = 0; y < png.height; y++)
            for (let x = 0; x < png.width; x++, i += 4) {
                const [r, g, b, a] = png.data.subarray(i, i + 4);
                if (a !== 255) throw Error(`unexpected alpha at ${x},${y}`);
                if (inside(rect, x, y) && !inside(hand, x, y)) {
                    if (!(r < g && g < b)) throw Error(`not recolored at ${x},${y}`);
                    changed++;
                } else if (r !== 160 || g !== 160 || b !== 160) throw Error(`protected pixel changed at ${x},${y}`);
            }
        assert.equal(changed, rect[2] * rect[3] - hand[2] * hand[3]);
        assert.equal(await dialog.getByRole("button", { name: "生成到画布", exact: true }).isEnabled(), true);
        const path = `${origin}/api/resources`,
            receipts = [];
        const rejectOutput = (route) => {
            const key = route.request().headers()["x-idempotency-key"];
            if (!key?.startsWith("recolor:")) return route.fallback();
            receipts.push(key);
            return route.fulfill({ status: 503, json: { code: 503, msg: "成品存储暂不可用" } });
        };
        await context.route(path, rejectOutput);
        for (let i = 0; i < 2; i++) {
            await dialog.getByRole("button", { name: "生成到画布", exact: true }).click();
            await waitForSave(() => receipts.length === i + 1, "应上传本地成品，而不是调用图片模型");
            await dialog
                .getByRole("alert")
                .filter({ hasText: /成品存储暂不可用/ })
                .waitFor();
        }
        assert.equal(receipts[0], receipts[1]);
        assert.equal(draft.nodes.filter((n) => n.type === "image").length, 1, "上传失败不能出现假成品");
        await context.unroute(path, rejectOutput);
        await dialog.getByText("严格蒙版", { exact: true }).click();
        assert.equal(await generate.isDisabled(), true);
        assert.deepEqual([uploads.size, tasks.length], [0, 0]);
        console.log(`PASS Chrome: 4000×3000 draft round-trip including failed save and retry; decoded local PNG, ${changed} edited pixels, protection verified. Two rejected output uploads reused one key; no result or model task.`);
    }
    if (!large) await open();
    if (redraw) {
        await dialog.getByText("裁片重绘", { exact: true }).click();
        await pick("已验双图");
        assert.equal(await generate.isDisabled(), true, "严格蒙版标记不是裁片出站合同");
        await dialog.getByRole("button", { name: /选用裁片型号/ }).click();
    } else await pick("已验双图");
    const model = `try-on-${!redraw}`,
        edit = redraw ? "region-crop" : "region-strict";
    const settings = dialog.locator(".canvas-generation-settings-trigger");
    await settings.click();
    const panel = page.locator(".canvas-image-settings-popover");
    await panel.getByRole("button", { name: "1:1", exact: true }).click();
    await panel.getByRole("button", { name: "高", exact: true }).click();
    await panel.getByRole("button", { name: "2", exact: true }).click();
    await settings.click();
    await dialog.getByText(new RegExp(`原图裁片 ${crop[2]} × ${crop[3]} px → 模型输入 1024 × 1024 px`)).waitFor();
    await save();
    await waitForSave(() => saved()?.settings.count === "2" && saved().settings.quality === "high" && saved().settings.model.endsWith(model) && saved().editMode === (redraw ? "crop" : undefined), "模式、型号、画质、张数应写回工具节点");
    const stale = { ...structuredClone(draft), id: "local-edit-replaced" };
    await page.reload({ waitUntil: "domcontentloaded" });
    await card.getByText("1 个修改区 · 1 个保护区", { exact: true }).waitFor();
    const plate = card.getByRole("figure", { name: "原图与选区预览" });
    await plate.getByRole("img", { name: "局改原件预览" }).evaluate((img) => img.decode());
    const overlay = plate.locator("svg[data-region-overlay]");
    assert.equal(await overlay.getAttribute("viewBox"), "0 0 " + [saved().size.width, saved().size.height].join(" "));
    assert.deepEqual(await overlay.locator("rect[data-region-kind]").evaluateAll((rects) => rects.map((r) => [r.dataset.regionKind, ...["x", "y", "width", "height"].map((a) => Number(r.getAttribute(a)))])), [
        ["edit", ...rect],
        ["protect", ...hand],
    ]);
    if (process.env.CANVAS_DRAFT_PLATE_PREVIEW) await card.screenshot({ path: process.env.CANVAS_DRAFT_PLATE_PREVIEW });
    if (mode === "local") {
        // Keep the same saved project, key and declared dimensions. Only decoded pixels differ.
        const url = await plate.getByRole("img", { name: "局改原件预览" }).evaluate((img) => img.currentSrc);
        const resized = await context.newPage();
        try {
            const bytes = encode({ width: 320, height: 180, channels: 1, data: new Uint8Array(320 * 180) });
            await resized.route(url, (route) => route.fulfill({ contentType: "image/png", headers: { "Access-Control-Allow-Origin": origin }, body: Buffer.from(bytes) }));
            await resized.goto(`${origin}/canvas/${draft.id}`, { waitUntil: "domcontentloaded" });
            const preview = resized.getByRole("figure", { name: "原图与选区预览" });
            assert.deepEqual(
                await preview.getByRole("img").evaluate(async (img) => {
                    await img.decode();
                    return [img.naturalWidth, img.naturalHeight];
                }),
                [320, 180],
            );
            await preview.getByText("尺寸变化，未叠加选区", { exact: true }).waitFor();
            assert.equal(await preview.locator("[data-region-overlay]").count(), 0, "资源键相同也不能把旧框画在尺寸不符的原件上");
        } finally {
            await resized.close();
        }
    }
    await card.getByText(new RegExp(instruction)).waitFor();
    await open();
    await source.evaluate((img) => img.decode());
    assert.equal(await dialog.locator(".rgn-box.is-protect").count(), 1);
    assert.match(await editor.innerText(), new RegExp(instruction));
    if (redraw) {
        await dialog.getByText("模型只看裁片。", { exact: false }).waitFor();
        await dialog.getByText("严格蒙版", { exact: true }).click();
        assert.equal(await generate.isDisabled(), true, "无蒙版型号不得走严格编辑");
        await dialog.getByText("裁片重绘", { exact: true }).click();
    }
    assert.deepEqual([uploads.size, tasks.length], [0, 0]);
    await generate.click();
    await waitForSave(() => tasks.length === 2, "独立局改应创建两个不同的单张请求");
    assert.notEqual(tasks[0].input.metadata.nodeId, tasks[1].input.metadata.nodeId);
    for (const task of tasks) {
        const { config, metadata, mask, referenceImages, prompt } = task.input;
        assert.deepEqual([task.projectId, task.type, config.channelId, config.model, config.quality, String(config.count)], [draft.id, "canvas_image", "local-try-on", model, "high", "1"]);
        assert.match(prompt, new RegExp(instruction));
        assert.match(prompt, /相对裁片有效内容/);
        assert.deepEqual(metadata.regionCrop, { x: crop[0], y: crop[1], width: crop[2], height: crop[3] });
        assert.equal(config.size, "1024x1024");
        assert.deepEqual([metadata.edit, metadata.modelTryOn, metadata.annotationReference, referenceImages.length, referenceImages[0].id], [edit, undefined, undefined, 1, "source"]);
        assert.ok([mask, ...referenceImages].every((r) => !r.url && !r.dataUrl));
        assert.deepEqual(uploads.get(referenceImages[0].storageKey)?.bytes, files.get(sourceId));
        const uploaded = uploads.get(mask.storageKey);
        assert.equal(uploaded?.name, "mask.png");
        const relative = ([x, y, w, h]) => [x - crop[0], y - crop[1], w, h];
        await assertMaskPixels(page, uploaded.bytes, relative(rect), relative(hand));
    }
    if (redraw) {
        await waitForSave(() => draft.nodes.some((n) => n.metadata?.strictRegionSourceId && n.metadata.status === "error"), "拒绝入队的请求应保留为失败，而不是展示成品");
        const failed = draft.nodes.find((n) => n.metadata?.strictRegionSourceId && n.metadata.status === "error");
        const retry = page
            .locator(`[data-node-id="${failed.id}"]`)
            .getByRole("button", { name: /重试|重新生成/ })
            .first();
        await retry.click();
        await page.getByText(/请重新打开局部修改/).waitFor();
        assert.equal(tasks.length, 2, "重试不得降级成整图发单");
    }
    // Open an otherwise identical project against a new original key. Never apply pixel coordinates by title or by dimensions alone.
    const replaced = structuredClone(original);
    replaced.data.storageKey = "resource:local-edit-new-original";
    stale.nodes.find((n) => n.id === "source").metadata.storageKey = replaced.data.storageKey;
    files.set("local-edit-new-original", files.get(sourceId));
    // The old canvas may still flush operations while navigating. Keep its fixture in charge of its own project.
    const replacedFixture = fixture(stale, replaced);
    await context.route(/^https?:/, (route) => (new URL(route.request().url()).pathname.startsWith(`/api/canvas-projects/${draft.id}/`) ? route.fallback() : replacedFixture(route)));
    await visit(stale.id);
    await card.getByText(/原件或选区已变化/).waitFor();
    assert.equal(await card.locator("[data-region-kind]").count(), 0, "不能把旧框画在替换后的原图上");
    await open();
    await source.evaluate((img) => img.decode());
    assert.equal(await dialog.locator(".rgn-box").count(), 0);
    assert.equal(await generate.isDisabled(), true);
    assert.doesNotMatch(await dialog.innerText(), new RegExp(instruction));
    console.log(
        `PASS Chrome: ${edit}, ${large ? "4000×3000" : "640×360"} original draft retained; restored quality/count/model, two requests to the self-hosted API with ${crop[2]}×${crop[3]} exact masks, original recovery bytes and explicit output frame. Replaced original starts empty; no external generation.`,
    );
}

import assert from "node:assert/strict";

// The host supplies only loopback media and a disposable project. Never forward a task, quote or upload.
export async function checkPairedRegionEdit({ page, context, origin, mediaOrigin, files, project, asset, sourceId, fixture, fashionAssets, waitForSave, countLimitOnly = false }, kind) {
    const transfer = kind === "object-transfer";
    const garmentId = transfer ? "transfer-item" : "try-on-garment";
    const garment = await page.evaluate(() => {
        const c = document.createElement("canvas");
        c.width = 67;
        c.height = 91;
        const ctx = c.getContext("2d");
        ctx.fillStyle = "#d47e28";
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.fillStyle = "#763a12";
        for (let x = 0; x < c.width; x += 8) ctx.fillRect(x, 0, 3, c.height);
        return c.toDataURL().split(",")[1];
    });
    files.set(garmentId, Buffer.from(garment, "base64"));
    const personAsset = structuredClone(asset);
    personAsset.data.storageKey = `resource:${sourceId}`;
    const url = `${mediaOrigin}/${garmentId}`;
    const garmentAsset = {
        ...asset,
        id: `${garmentId}-asset`,
        title: transfer ? "条纹手提包" : "条纹样衣",
        coverUrl: url,
        data: { ...asset.data, dataUrl: url, storageKey: `resource:${garmentId}`, width: 67, height: 91, bytes: files.get(garmentId).length },
    };
    const draft = { ...structuredClone(project), id: `${kind}-check` };
    draft.nodes.push({
        id: garmentId,
        type: "image",
        title: garmentAsset.title,
        position: { x: 2200, y: 140 },
        width: 180,
        height: 245,
        metadata: { assetId: garmentAsset.id, storageKey: garmentAsset.data.storageKey, content: url, naturalWidth: 67, naturalHeight: 91, manualSize: true },
    });
    const toolId = `${kind}-tool`;
    draft.nodes.push({
        id: toolId,
        type: kind,
        title: transfer ? "万物迁移" : "模特换装",
        position: { x: 570, y: 140 },
        width: 388,
        height: 580,
        metadata: { [transfer ? "transferTargetId" : "tryOnPersonId"]: "source", model: "local-try-on::try-on-false", ...(countLimitOnly && { count: 2 }) },
    });
    draft.nodes.push({ ...draft.nodes[0], id: "same-original-copy" });
    draft.connections = [{ id: "source-paired", fromNodeId: "source", toNodeId: toolId }];
    fashionAssets.set(draft.id, new Map([personAsset, garmentAsset].map((a) => [a.id, a])));
    await context.route(/^https?:/, fixture(draft, personAsset));
    const features = { creditsEnabled: true };
    const runtimeLimits = { activeTaskLimit: countLimitOnly ? 1 : 9, resourceUploadMB: 50, recycleBinRetentionDays: 30 };
    await context.route(`${origin}/api/auth/session`, (route) => route.fulfill({ json: { code: 0, data: { user: { id: "region-tester", username: "region-tester", role: "user", status: "active" }, features, runtimeLimits } } }));
    await context.route(`${origin}/api/features`, (route) => route.fulfill({ json: { code: 0, data: { features } } }));
    const quotes = [];
    await context.route(`${origin}/api/model-catalog/quote`, (route) => {
        const payload = route.request().postDataJSON();
        quotes.push(payload);
        return route.fulfill({ json: { code: 0, data: { quote: { amountMicrocredits: 2_500_000, quantity: 1, billingMode: "fixed_request", estimated: true } } } });
    });
    const { uploads, tasks } = await interceptStrictRequests(context, origin, 2);
    await exercisePairedEdit({ page, origin, files, sourceId, waitForSave, draft, uploads, tasks, quotes, garmentAsset, garmentId, transfer, kind, countLimitOnly });
}

export async function interceptStrictRequests(context, origin, maxImages, dimensions = { original: [640, 360], mask: [640, 360] }) {
    const models = [false, true].map((verified) => ({
        id: `try-on-${verified}`,
        modelKey: `try-on-${verified}`,
        displayName: "回环试穿",
        channelLabel: verified ? "已验双图" : "未验双图",
        capability: "image",
        available: true,
        protocol: "openai-image",
        cropRedraw: maxImages === 1 && !verified,
        priceTiers: [{ selector: {}, resolution: "*", billingMode: "fixed_request", unitPriceMicrocredits: 1 }],
        capabilityConfig: {
            version: 1,
            image: {
                references: { promptMaxChars: 32000, maxImages, maxImageBytes: 3000000, maskSupported: maxImages > 1 || verified, strictRegionVerified: verified },
                size: { parameter: "size", values: ["auto", "1024x1024"], default: "auto", allowCustom: false },
                resolution: { supported: false, values: [], default: "auto" },
                quality: { supported: true, values: ["auto", "high"], default: "auto" },
                transparentBackground: { supported: false, default: false },
                responseFormat: { supported: false },
                outputFormat: { supported: false },
                maxOutputs: 2,
            },
        },
    }));
    await context.route(`${origin}/api/model-catalog`, (route) => route.fulfill({ json: { code: 0, data: { source: "system", channels: [{ id: "local-try-on", name: "回环试穿", displayName: "回环试穿", models }] } } }));
    return interceptRegionWrites(context, origin, dimensions);
}

export async function interceptRegionWrites(context, origin, dimensions) {
    const uploads = new Map(),
        tasks = [];
    await context.route(`${origin}/api/resources`, async (route) => {
        const req = route.request();
        if (req.method() !== "POST") return route.fallback();
        const form = await new Response(req.postDataBuffer(), { headers: { "Content-Type": req.headers()["content-type"] } }).formData();
        const file = form.get("file");
        assert.equal(form.get("kind"), "image");
        assert.equal(file.type, "image/png");
        assert.ok(["original.png", "mask.png"].includes(file.name));
        const bytes = Buffer.from(await file.arrayBuffer());
        assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
        const [width, height] = file.name === "mask.png" ? dimensions.mask : dimensions.original;
        assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [width, height], `尺寸错误：${file.name}`);
        const id = `try-on-upload-${uploads.size}`;
        uploads.set(`resource:${id}`, { name: file.name, bytes });
        await route.fulfill({ json: { code: 0, data: { resource: { id, kind: "image", status: "ready", mimeType: file.type, size: file.size, width, height } } } });
    });
    await context.route(`${origin}/api/tasks`, async (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        tasks.push(route.request().postDataJSON());
        // Stop at the request boundary; do not invent an accepted job, output image or bill.
        await route.fulfill({ status: 422, json: { code: 422, msg: "回环验收：已记录请求，未入队" } });
    });
    return { tasks, uploads };
}

async function exercisePairedEdit({ page, origin, files, sourceId, waitForSave, draft, uploads, tasks, quotes, garmentAsset, garmentId, transfer, kind, countLimitOnly }) {
    const name = transfer ? "万物迁移" : "模特换装";
    const subject = "右侧的条纹手提包";
    await page.goto(`${origin}/canvas/${draft.id}`, { waitUntil: "domcontentloaded" });
    const card = page.getByRole("region", { name: `${name}工作区` });
    const originals = card.getByRole("combobox", { name: transfer ? "从画布连接迁移原图" : "从画布连接换装原图", exact: true });
    await originals.waitFor({ timeout: 5000 });
    assert.deepEqual(await originals.locator("option").evaluateAll((options) => options.map((option) => option.value)), ["", garmentId]);
    await originals.selectOption(garmentId);
    await originals.waitFor({ state: "hidden" });
    const person = card.getByRole("combobox", { name: transfer ? "目标底图 · 图 1" : "人物原图" });
    const consent = card.getByRole("checkbox", { name: /有权使用这两张原图/ });
    const open = card.getByRole("button", { name: transfer ? "AI 迁移" : "框选换装区域", exact: true });
    assert.equal(await person.inputValue(), "source");
    assert.equal(await open.isDisabled(), true);
    if (transfer) {
        await consent.check();
        assert.equal(await open.isDisabled(), true);
        const input = card.getByRole("textbox", { name: "迁移对象" });
        await input.fill("另一个物件");
        await consent.check();
        await input.fill(subject);
        assert.equal(await consent.isChecked(), false);
    }
    await consent.check();
    await person.selectOption(garmentId);
    assert.equal(await consent.isChecked(), false);
    await person.selectOption("source");
    await consent.check();
    const tool = () => draft.nodes.find((n) => n.type === kind);
    await waitForSave(
        () => tool()?.metadata[transfer ? "transferTargetId" : "tryOnPersonId"] === "source" && (!transfer || tool().metadata.transferSubject === subject) && draft.connections.filter((c) => c.toNodeId === tool().id).length === 2,
        `${name}输入须确实保存`,
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await card.getByRole("paragraph").filter({ hasText: garmentAsset.title }).waitFor();
    assert.equal(await person.inputValue(), "source");
    assert.equal(await consent.isChecked(), false);
    assert.equal(await open.isDisabled(), true);
    if (transfer) {
        assert.equal(await card.getByRole("textbox", { name: "迁移对象" }).inputValue(), subject);
        assert.deepEqual([uploads.size, tasks.length], [0, 0]);
        assert.ok(
            await card
                .getByRole("paragraph")
                .filter({ hasText: garmentAsset.title })
                .evaluate((el) => el.clientWidth > 0 && el.clientWidth >= el.scrollWidth),
            "常见长度的来源图名称不应被缩略图挤断",
        );
        if (process.env.CANVAS_TRANSFER_PREVIEW) await page.screenshot({ path: process.env.CANVAS_TRANSFER_PREVIEW, animations: "disabled" });
    }
    const dialog = page.getByRole("dialog", { name: `${name}选区` });
    const generate = dialog.getByRole("button", { name: "生成", exact: true });
    await consent.check();
    assert.equal(await card.getByRole("button", { name: "透明素材贴入", exact: true }).count(), 0);
    await open.click();
    if (!countLimitOnly) await dialog.getByText(/选区提供位置，图片模型生成整张成品/).waitFor();
    await dialog.getByText("按像素添加区域", { exact: true }).click();
    const referenceCoords = dialog.getByRole("group", { name: "原图像素坐标" });
    for (const [i, field] of ["左", "上", "宽", "高"].entries()) await referenceCoords.getByRole("spinbutton", { name: field, exact: true }).fill(String([205, 180, 121, 148][i]));
    await referenceCoords.getByRole("button", { name: "添加修改区" }).click();
    if (countLimitOnly) {
        assert.equal(await generate.isDisabled(), true, "保存的两张超出当前账号上限，选区编辑器不能提交");
        await dialog.getByText("生成张数须为 1 张", { exact: true }).waitFor();
        assert.deepEqual([tasks.length, uploads.size], [0, 0]);
        assert.equal(quotes.length, 0);
        await dialog.getByRole("button", { name: "改为 1 张", exact: true }).click();
        await waitForSave(() => tool().metadata.count === 1, "手动调整的张数应写回同一功能节点");
        assert.equal(await dialog.locator(".rgn-box").count(), 1);
    }
    await dialog.getByText("预计 2.5 积分", { exact: true }).waitFor({ timeout: 4000 });
    assert.ok(quotes.some(({ channelId, modelKey, intent }) => channelId === "local-try-on" && modelKey === "try-on-false" && intent.operation === "image_to_image" && intent.inputs.image === 2 && intent.options.count === 1));
    await generate.click();
    await waitForSave(() => tasks.length === 1, `${name}应向选定的双参考图模型发出一次请求`);
    const referenceTask = tasks.shift();
    assert.equal(referenceTask.input.config.model, "try-on-false");
    assert.equal(referenceTask.input.metadata.edit, "region-reference");
    assert.equal(referenceTask.input.mask, undefined);
    assert.deepEqual(
        referenceTask.input.referenceImages.map((ref) => ref.storageKey),
        [`resource:${sourceId}`, `resource:${garmentId}`],
    );
    assert.equal(uploads.size, 0);
    await dialog.waitFor({ state: "hidden" });
    if (countLimitOnly) {
        console.log(`PASS Chrome: ${name} blocked the old two-image selection under a one-task limit and sent exactly one image with both originals after an explicit count change.`);
        return;
    }
    await card.locator('button[aria-haspopup="listbox"]').click();
    const menu = page.getByRole("listbox");
    await menu.getByRole("button", { name: /回环试穿/ }).click();
    assert.ok(await menu.getByRole("option", { name: /未验双图/ }).isEnabled());
    await menu.getByRole("option", { name: /已验双图/ }).click();
    const settings = card.locator(".canvas-generation-settings-trigger");
    const panel = page.locator(".canvas-image-settings-popover");
    await settings.click();
    await panel.getByRole("button", { name: "高", exact: true }).click();
    await panel.getByRole("button", { name: "2", exact: true }).click();
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
    await consent.check();
    await open.click();
    await dialog.getByText("严格蒙版", { exact: true }).click();
    const surface = dialog.getByRole("application");
    await dialog.getByRole("img", { name: "待标注图片" }).evaluate((img) => img.decode());
    await dialog.getByRole("img", { name: transfer ? "本次迁移的来源图" : "本次试穿的指定服装" }).evaluate((img) => img.decode());
    assert.equal(await dialog.getByText("参考重绘", { exact: true }).count(), 0);
    await surface.hover({ trial: true });
    await surface.evaluate(async (element) => {
        const modal = element.closest(".ant-modal");
        if (modal) await Promise.allSettled(modal.getAnimations().map((animation) => animation.finished));
    });
    const box = await surface.boundingBox();
    await page.mouse.move(box.x + box.width * 0.32, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.51, box.y + box.height * 0.91, { steps: 8 });
    await page.mouse.up();
    const rect = await dialog.locator(".rgn-box").evaluate((el) => ["left", "top", "width", "height"].map((key, i) => Math.round((parseFloat(el.style[key]) * (i % 2 ? 360 : 640)) / 100)));
    assert.ok(
        rect.every((v, i) => Math.abs(v - [205, 180, 121, 148][i]) <= 2),
        `unexpected original-pixel rectangle ${rect}; visible surface ${JSON.stringify(box)}`,
    );
    const protect = dialog.getByRole("button", { name: "保护区", exact: true });
    await protect.click({ timeout: 5000 });
    const instructions = dialog.locator('[contenteditable="true"], textarea').first();
    const originalPrompt = await instructions.innerText();
    await page.mouse.move(box.x + box.width * 0.37, box.y + box.height * 0.57);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.42, box.y + box.height * 0.68, { steps: 5 });
    await page.mouse.up();
    const handBox = dialog.locator(".rgn-box.is-protect");
    const hand = await handBox.evaluate((el) => ["left", "top", "width", "height"].map((key, i) => Math.round((parseFloat(el.style[key]) * (i % 2 ? 360 : 640)) / 100)));
    assert.ok(hand.every((v, i) => Math.abs(v - [237, 205, 32, 40][i]) <= 2));
    await dialog.getByRole("button", { name: /撤销/ }).click();
    assert.equal(await handBox.count(), 0);
    await dialog.getByRole("button", { name: /重做/ }).click();
    await handBox.waitFor();
    assert.equal(await instructions.innerText(), originalPrompt, "保护区不能增加或删改用户的修改要求");
    await dialog
        .getByRole("status")
        .filter({ hasText: /框外和保护区的原图像素/ })
        .waitFor();
    await dialog.getByText("按像素添加区域", { exact: true }).click();
    const coords = dialog.getByRole("group", { name: "原图像素坐标" });
    for (const [i, field] of ["左", "上", "宽", "高"].entries()) await coords.getByRole("spinbutton", { name: field, exact: true }).fill(String(rect[i]));
    await coords.getByRole("button", { name: "添加保护区" }).click();
    await instructions.press("Control+Enter");
    await dialog
        .getByRole("alert")
        .filter({ hasText: /没有可修改的像素/ })
        .waitFor();
    assert.deepEqual([uploads.size, tasks.length], [0, 0], "完全覆盖不能上传或发单");
    await dialog.getByRole("button", { name: /撤销/ }).click();
    // Add another edit rectangle after the hand. Last paint must not win over protection.
    await dialog.getByRole("button", { name: "修改区", exact: true }).click();
    for (const [i, field] of ["左", "上", "宽", "高"].entries()) await coords.getByRole("spinbutton", { name: field, exact: true }).fill(String(hand[i]));
    await coords.getByRole("button", { name: "添加修改区" }).click();
    assert.equal(await generate.isEnabled(), true);
    await dialog.getByText("预计 5 积分", { exact: true }).waitFor({ timeout: 4000 });
    assert.ok(quotes.some(({ channelId, modelKey, intent }) => channelId === "local-try-on" && modelKey === "try-on-true" && intent.inputs.image === 2 && intent.options.quality === "high" && intent.options.count === 1));
    await generate.click();
    try {
        await waitForSave(() => tasks.length === 2, "应截获两个独立图片任务");
    } catch (error) {
        throw new Error(
            `${error.message}; uploads=${uploads.size}; tasks=${tasks.length}; nodes=${draft.nodes.map((n) => `${n.type}:${n.metadata?.errorDetails || n.metadata?.status || ""}`)}; notices=${await page.locator("[role=alert],.ant-message-notice-content").allTextContents()}`,
        );
    }
    for (const task of tasks) {
        const { referenceImages: refs, mask, metadata, config } = task.input;
        assert.deepEqual([task.projectId, task.type, config.channelId, config.model, config.quality, String(config.count)], [draft.id, "canvas_image", "local-try-on", "try-on-true", "high", "1"]);
        assert.deepEqual(
            [metadata.edit, metadata.objectTransfer, metadata.transferRightsConfirmed, metadata.modelTryOn, metadata.tryOnRightsConfirmed, metadata.annotationReference],
            ["region-strict", transfer || undefined, transfer || undefined, transfer ? undefined : true, transfer ? undefined : true, undefined],
        );
        assert.equal(metadata.regionCrop, undefined, "双图任务保留目标全图蒙版，不得冒充单图裁片");
        if (transfer) {
            assert.ok(task.prompt.includes(subject));
            assert.ok(task.prompt.includes("第二张参考图是来源图"));
        }
        assert.deepEqual(
            refs.map((r) => [r.id, r.name]),
            [
                ["source", "original.png"],
                [garmentId, transfer ? "transfer-source" : "garment"],
            ],
        );
        assert.deepEqual(uploads.get(refs[0].storageKey)?.bytes, files.get(sourceId));
        assert.equal(refs[1].storageKey, garmentAsset.data.storageKey);
        assert.ok([mask, ...refs].every((r) => !r.url && !r.dataUrl));
        const uploaded = uploads.get(mask.storageKey);
        assert.equal(uploaded?.name, "mask.png");
        await assertMaskPixels(page, uploaded.bytes, rect, hand);
    }
    assert.ok(tasks.every((t) => t.input.metadata.nodeId) && tasks[0].input.metadata.nodeId !== tasks[1].input.metadata.nodeId, "两个候选不能写回同一节点");
    if (transfer) {
        await waitForSave(() => tasks.every((t) => draft.nodes.find((n) => n.id === t.input.metadata.nodeId)?.metadata.transferNodeId === tool().id), "结果节点须持久化来源工具");
        assert.equal(draft.nodes.find((n) => n.id === "source").metadata.storageKey, `resource:${sourceId}`);
        assert.equal(draft.nodes.find((n) => n.id === garmentId).metadata.storageKey, garmentAsset.data.storageKey);
    }
    console.log(
        `PASS Chrome: ${kind} sent the two ordered originals to the selected image model without a mask in reference mode. The verified strict model sent two high-quality requests; each 640×360 mask preserved ${hand[2] * hand[3]} protected pixels.`,
    );
}

export async function assertMaskPixels(page, bytes, rect, hand) {
    const wrong = await page.evaluate(
        async ({ base64, rect: [x, y, w, h], hand: [hx, hy, hw, hh] }) => {
            const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
            const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext("2d");
            ctx.drawImage(bmp, 0, 0);
            const pixels = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
            let wrong = 0;
            for (let j = 0; j < bmp.height; j++)
                for (let i = 0; i < bmp.width; i++) {
                    const inHand = i >= hx && i < hx + hw && j >= hy && j < hy + hh;
                    if (pixels[(j * bmp.width + i) * 4 + 3] !== (!inHand && i >= x && i < x + w && j >= y && j < y + h ? 0 : 255)) wrong++;
                }
            bmp.close();
            return wrong;
        },
        { base64: bytes.toString("base64"), rect, hand },
    );
    assert.equal(wrong, 0, "衣物选区减去手部保护区，登记顺序不得改变最终蒙版");
}

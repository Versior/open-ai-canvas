import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { encode } from "fast-png";
import { initializeCanvas, readPsd } from "ag-psd";
import { addFunctionNode, functionGroups, functionLibrary } from "./canvas-function-library.mjs";
import { interceptStrictRequests } from "./canvas-try-on-check.mjs";

export async function checkPsdImageOrder({ page, context, origin, project, fixture, waitForSave, sourceId, files }) {
    const tool = { id: "psd", type: "studio-psd", title: "PSD 拆分", position: { x: 570, y: 110 }, width: 380, height: 360, metadata: {} };
    const draft = { ...structuredClone(project), id: "psd-image-order" };
    draft.nodes.push(tool);
    draft.connections.push({ id: "psd-source", fromNodeId: "source", toNodeId: tool.id });
    await context.route(/^https?:/, fixture(draft));
    const model = "gpt-image-2";
    const channel = "psd-test";
    const tasks = [];
    const uploads = [];
    const receipts = new Map();
    const ok = (route, data) => route.fulfill({ json: { code: 0, msg: "", data } });
    await context.route(`${origin}/api/model-catalog`, (route) =>
        ok(route, {
            source: "system",
            channels: [
                {
                    id: channel,
                    name: "图层测试",
                    models: [
                        {
                            id: model,
                            modelKey: model,
                            displayName: model,
                            capability: "image",
                            protocol: "openai-image",
                            available: true,
                            priceTiers: [],
                            capabilityConfig: {
                                version: 1,
                                image: {
                                    references: { maxImages: 1, promptMaxChars: 32000, maxImageBytes: 3000000 },
                                    size: { parameter: "aspect_ratio", values: ["16:9"], default: "16:9", allowCustom: false },
                                    resolution: { supported: false, values: [], default: "auto" },
                                    quality: { supported: true, values: ["auto", "high"], default: "auto" },
                                    transparentBackground: { supported: true, default: false },
                                    responseFormat: { supported: false },
                                    outputFormat: { supported: false },
                                    maxOutputs: 1,
                                },
                            },
                        },
                    ],
                },
            ],
        }),
    );
    const width = 640;
    const height = 360;
    const colors = { background: [203, 218, 236, 255], foreground: [48, 69, 103, 255] };
    const outputs = Object.entries(colors).map(([kind, rgba]) => {
        const id = `psd-test-${kind}`;
        const data = new Uint8Array(width * height * 4);
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (kind === "background" || (x >= 200 && x < 340 && y >= 170 && y < 345)) data.set(rgba, 4 * (y * width + x));
        const png = Buffer.from(encode({ width, height, channels: 4, data }));
        files.set(id, png);
        return { storageKey: `resource:${id}`, width, height, bytes: png.length, mimeType: "image/png" };
    });
    await context.route(`${origin}/api/tasks`, (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        const request = route.request().postDataJSON();
        tasks.push(request);
        assert.equal(request.type, "canvas_image");
        const layer = request.input.config.transparentBackground === "true" ? 1 : 0;
        const date = new Date().toISOString();
        const task = {
            id: `psd-task-${layer}`,
            projectId: draft.id,
            type: request.type,
            prompt: request.prompt,
            operation: request.operation,
            attempts: 1,
            model,
            inputJson: JSON.stringify(request.input),
            resultJson: JSON.stringify({ images: [outputs[layer]] }),
            status: "succeeded",
            createdAt: date,
            updatedAt: date,
        };
        receipts.set(task.id, task);
        return ok(route, { ...task, status: "queued", resultJson: undefined });
    });
    await context.route(`${origin}/api/tasks/psd-task-*`, (route) => {
        const task = receipts.get(new URL(route.request().url()).pathname.split("/").at(-1));
        return task && route.request().method() === "GET" ? ok(route, task) : route.fallback();
    });
    await context.route(`${origin}/api/resources`, async (route) => {
        const request = route.request();
        if (request.method() !== "POST") return route.fallback();
        const form = await new Response(request.postDataBuffer(), { headers: { "Content-Type": request.headers()["content-type"] } }).formData();
        const file = form.get("file");
        const data = Buffer.from(await file.arrayBuffer());
        assert.deepEqual([file.type, data.readUInt32BE(16), data.readUInt32BE(20)], ["image/png", width, height]);
        const id = `psd-composite-${uploads.length}`;
        uploads.push(file.name);
        files.set(id, data);
        return ok(route, { resource: { id, kind: "image", status: "ready", mimeType: file.type, size: data.length, width, height } });
    });
    await page.goto(`${origin}/canvas/${draft.id}`, { waitUntil: "domcontentloaded" });
    const card = page.getByRole("region", { name: "PSD 拆分工作区" });
    await card.getByRole("button", { name: "配置图层拆分", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "AI 图层拆分", exact: true });
    await dialog.getByRole("img", { name: "待拆分图片" }).waitFor();
    assert.equal(await dialog.getByText("视觉规划模型", { exact: true }).count(), 0, "AI 图层拆分节点应只选择图片模型");
    const foregrounds = dialog.getByRole("textbox", { name: "前景图层" });
    const submit = dialog.getByRole("button", { name: "开始拆分", exact: true });
    assert.ok(await submit.isDisabled());
    await foregrounds.fill("深蓝色矩形主体\n深蓝色矩形主体");
    assert.ok(await submit.isDisabled(), "重复层不能发单");
    await foregrounds.fill("深蓝色矩形主体");
    await submit.click();
    await waitForSave(() => tasks.length >= 2, "所选图片模型应收到背景与前景订单");
    assert.equal(tasks.length, 2);
    for (const task of tasks) {
        assert.deepEqual([task.type, task.projectId, task.input.mode, task.input.config.channelId, task.input.config.model, task.input.config.count], ["canvas_image", draft.id, "image", channel, model, "1"]);
        assert.deepEqual(
            task.input.referenceImages.map((ref) => ref.storageKey),
            [`resource:${sourceId}`],
        );
        assert.equal(task.input.metadata.edit, "layer-extraction");
        assert.match(task.input.prompt, /深蓝色矩形主体/);
    }
    assert.deepEqual(tasks.map((task) => task.input.config.transparentBackground).sort(), ["false", "true"]);
    const download = card.getByRole("button", { name: "下载分层 PSD", exact: true });
    await download.waitFor({ timeout: 8000 }).catch(async (error) => {
        const states = draft.nodes.filter((node) => node.metadata?.functionResultKind === "studio-psd").map((node) => [node.title, node.metadata.status, node.metadata.taskId, node.metadata.errorDetails]);
        console.error(await card.innerText(), states);
        throw error;
    });
    const exported = page.waitForEvent("download", { timeout: 7000 });
    const exportFailed = card
        .getByRole("alert")
        .waitFor({ timeout: 7000 })
        .then(async () => {
            throw new Error(await card.getByRole("alert").innerText());
        });
    const [file] = await Promise.all([Promise.race([exported, exportFailed]), download.click({ timeout: 3500 })]);
    const bytes = await readFile(await file.path());
    assert.equal(bytes.subarray(0, 4).toString("ascii"), "8BPS");
    initializeCanvas(
        () => {
            throw Error("Unexpected canvas allocation");
        },
        (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    );
    const psd = readPsd(bytes, { useImageData: true });
    assert.deepEqual([psd.width, psd.height, ...psd.children.map((child) => child.name)], [width, height, "背景底图", "深蓝色矩形主体"]);
    const sample = (image, x, y) => Array.from(image.imageData.data.subarray(4 * (y * width + x), 4 * (y * width + x) + 4));
    assert.deepEqual(sample(psd.children[0], 0, 0), colors.background);
    assert.deepEqual(sample(psd.children[1], 205, 180), colors.foreground);
    assert.equal(sample(psd.children[1], 0, 0)[3], 0);
    assert.equal(uploads.length, 1, "只上传一次成品合成图");
    await waitForSave(() => draft.nodes.filter((node) => node.metadata?.functionResultKind === "studio-psd" && node.metadata?.status === "success").length === 3, "PSD 组与图层都应保存功能产出来源");
    console.log("PASS Chrome: PSD uses the chosen image model for both layers, reads existing originals, and exports an actual two-layer PSD with transparent foreground. No text planning task was sent.");
}

export async function checkStudioDirectOrder({ page, context, browser, contextOptions, observe, origin, project, fixture, waitForSave, sourceId, files, taskScenario }) {
    const draft = { ...structuredClone(project), id: "studio-direct-order" };
    const id = "hero";
    const copy = ["纯棉", "圆领", "包边", "短袖", "清爽", "透气", "叠穿", "通勤", "休闲", "明线", "收口", "弹力", "柔软", "宽松", "简洁", "亲肤", "耐洗", "好搭", "口袋", "轻薄"].join("\n");
    if (taskScenario) {
        await page.addInitScript(() => {
            window.studioDrawnCopy = [];
            const fillText = CanvasRenderingContext2D.prototype.fillText;
            CanvasRenderingContext2D.prototype.fillText = function (text, x, y, ...rest) {
                if (this.fillStyle === "#202625") {
                    const m = this.measureText(text);
                    window.studioDrawnCopy.push({
                        text,
                        width: this.canvas.width,
                        height: this.canvas.height,
                        left: x - m.actualBoundingBoxLeft,
                        right: x + m.actualBoundingBoxRight,
                        top: y - m.actualBoundingBoxAscent,
                        bottom: y + m.actualBoundingBoxDescent,
                    });
                }
                return Reflect.apply(fillText, this, [text, x, y, ...rest]);
            };
        });
    }
    draft.nodes.push({ ...draft.nodes[0], id: "preview-only", metadata: { content: draft.nodes[0].metadata.content } });
    draft.nodes.push({ id, type: "studio-hero", title: "卖点主图", position: { x: 570, y: 110 }, width: 380, height: 560, metadata: { batchTable: { operation: "creative", rows: [], concurrency: 1, studioOptions: { execution: "local" } } } });
    await context.route(/^https?:/, fixture(draft));
    const { tasks, uploads } = await interceptStrictRequests(context, origin, 1);
    const retry = taskScenario && (await interceptStudioTaskReceipts({ context, origin, files, sourceId, tasks, taskScenario }));
    await page.goto(`${origin}/canvas/${draft.id}`, { waitUntil: "domcontentloaded" });
    const card = page.getByRole("region", { name: "卖点主图工作区" });
    const brief = card.getByRole("textbox", { name: "已核实的卖点" });
    await brief.waitFor();
    const guide = page.getByRole("button", { name: "关闭模型配置引导", exact: true });
    if (await guide.isVisible()) await guide.click();
    const originals = card.getByRole("combobox", { name: "从画布连接原图", exact: true });
    await originals.waitFor({ timeout: 5000 });
    assert.deepEqual(await originals.locator("option").evaluateAll((options) => options.map((option) => option.value)), ["", "source"]);
    await originals.selectOption("source");
    await waitForSave(() => draft.connections.length === 1 && draft.connections[0].fromNodeId === "source" && draft.connections[0].toNodeId === id, "选择原图应保存一条画布连线");
    await originals.waitFor({ state: "hidden" });
    assert.equal(await card.getByRole("button", { name: "生成 1 张", exact: true }).isDisabled(), true);
    assert.equal(await card.getByRole("combobox", { name: "处理方式" }).count(), 0);
    await brief.fill(copy);
    await card.locator('button[aria-haspopup="listbox"]').click();
    const menu = page.getByRole("listbox");
    await menu.getByRole("button", { name: /回环试穿/ }).click();
    await menu.getByRole("option", { name: /已验双图/ }).click();
    const settings = card.locator(".canvas-generation-settings-trigger");
    const popup = page.getByRole("region", { name: "图像设置", exact: true });
    await settings.click();
    await popup.getByRole("button", { name: "2", exact: true }).click();
    await popup.getByRole("button", { name: "高", exact: true }).click();
    await popup.getByRole("button", { name: "1:1", exact: true }).click();
    await page.keyboard.press("Escape");
    await popup.waitFor({ state: "hidden" });

    const order = () => draft.nodes.find((n) => n.id === id)?.metadata;
    await waitForSave(() => Number(order()?.batchTable?.generationSettings?.count) === 2, "选定张数应保存到节点");
    await page.reload({ waitUntil: "domcontentloaded" });
    assert.equal(await brief.inputValue(), copy);
    await card.getByRole("button", { name: "生成 2 张", exact: true }).dblclick();
    await waitForSave(() => tasks.length >= 2, "卖点主图应直接向任务接口提交两张图");
    await waitForSave(() => order()?.generationBatches?.length > 0, "提交应保存批次快照");
    assert.equal(await page.getByRole("dialog", { name: "批量生成设置" }).count(), 0);
    assert.equal(order().generationBatches.length, 1);
    assert.equal(order().generationBatches[0].items.length, 2);
    assert.equal(tasks.length, 2);
    for (const task of tasks) {
        assert.deepEqual([task.type, task.projectId], ["canvas_image", draft.id]);
        const { config, referenceImages, prompt } = task.input;
        assert.deepEqual([config.channelId, config.model, config.size, config.quality, String(config.count)], ["local-try-on", "try-on-true", "1024x1024", "high", "1"]);
        assert.ok(prompt.includes(copy));
        assert.match(prompt, /只输出商品照片.*后续排版/);
        assert.deepEqual(
            referenceImages.map((ref) => ref.storageKey),
            [`resource:${sourceId}`],
        );
    }
    assert.equal(uploads.size, 0);
    if (retry) {
        const batch = () => order().generationBatches[0];
        await waitForSave(() => batch().items.some((item) => item.status === "failed") && batch().items.some((item) => item.status === "succeeded"), "测试原单应有一张失败和一张已保存的成品");
        const original = structuredClone(batch());
        const failed = original.items.find((item) => item.status === "failed");
        const ready = original.items.find((item) => item.status === "succeeded");
        if (taskScenario === "studio-billing-review") {
            const result = page.locator(`[data-node-id="${failed.nodeId}"]`);
            const retryOriginal = result.getByRole("button", { name: "按原参数重试", exact: true });
            await retryOriginal.waitFor();
            retry.revealBilling();
            await retryOriginal.press("Enter");
            await result.getByText("费用待核对", { exact: true }).waitFor({ timeout: 5000 });
            assert.equal(await retryOriginal.count(), 0);
            assert.ok(await card.getByText("待核对回执", { exact: true }).isVisible(), "上游握手超时且账单待核对时，功能卡应显示待核对回执");
            assert.equal(await card.getByRole("button", { name: "按原参数重试", exact: true }).count(), 0);
            await result.getByRole("button", { name: "查看详情", exact: true }).click();
            const details = page.getByRole("dialog", { name: "任务详情", exact: true });
            await details.getByText("待核对 3 积分", { exact: true }).waitFor();
            await page.keyboard.press("Escape");
            await details.waitFor({ state: "hidden" });
            await card.getByRole("button", { name: "更换模型", exact: true }).click();
            await page.getByRole("dialog", { name: "更换模型后重新生成" }).getByRole("alert").filter({ hasText: "原任务费用待核对" }).waitFor();
            assert.equal(tasks.length, 2);
            assert.deepEqual(retry.posts, []);
            assert.equal(batch().items.find((item) => item.id === ready.id).resultStorageKey, ready.resultStorageKey);
            console.log("PASS Chrome: a failed result with a stale receipt refreshes its pending bill and hides same-parameter retry. Changing models still needs explicit confirmation for a separate order.");
            return;
        }
        await card.getByRole("button", { name: "按原参数重试", exact: true }).dblclick();
        await waitForSave(() => retry.posts.length === 1, "原任务重试应已入队，浏览器的响应被断开");
        await waitForSave(() => retry.reads.length > 0, "重试响应丢失后必须查询原任务编号");
        await waitForSave(() => batch().status === "completed", "已接受的原任务必须回填原批次");
        assert.deepEqual(retry.posts, [failed.taskId]);
        assert.ok(retry.reads.every((id) => id === failed.taskId));
        assert.equal(tasks.length, 2);
        assert.equal(order().generationBatches.length, 1);
        assert.equal(batch().id, original.id);
        assert.deepEqual(
            batch().items.find((item) => item.id === ready.id),
            ready,
        );
        const recovered = batch().items.find((item) => item.id === failed.id);
        assert.equal(recovered.taskId, failed.taskId);
        assert.equal(recovered.nodeId, failed.nodeId);
        assert.equal(recovered.resultStorageKey, `resource:hero-typeset-${failed.taskId}`);
        for (const item of batch().items) {
            const png = retry.heroRenders.get(item.taskId);
            assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
            assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], item.taskId === failed.taskId ? [314, 400] : [640, 360]);
        }
        const lines = await page.evaluate(() => window.studioDrawnCopy);
        assert.ok(lines.every((line) => line.left >= Math.ceil(line.width * 0.07) && line.right <= line.width * 0.93 && line.top >= line.height * 0.6 && line.bottom < line.height));
        assert.equal(
            lines
                .map((line) => line.text)
                .join("")
                .replace(/\s/gu, ""),
            copy.replace(/\s/gu, "").repeat(2),
        );

        const reopened = await browser.newContext(contextOptions);
        try {
            const saved = structuredClone(draft);
            await reopened.route(/^https?:/, fixture(saved));
            await reopened.route(
                (url) => url.origin === origin && url.pathname === "/api/tasks",
                (route) => {
                    const request = route.request();
                    if (request.method() !== "GET") return route.fallback();
                    const activeOnly = new URL(request.url()).searchParams.has("activeOnly");
                    return route.fulfill({ json: { code: 0, msg: "", data: activeOnly ? [] : [...retry.records.values()] } });
                },
            );
            const writes = [];
            reopened.on("request", (request) => {
                const url = new URL(request.url());
                if (request.method() === "POST" && /^\/api\/(tasks|resources)(?:$|\/[^/]+\/retry$)/.test(url.pathname)) writes.push(url.pathname);
            });
            const freshPage = await reopened.newPage();
            observe(freshPage);
            const imageResponses = batch().items.map((item) => freshPage.waitForResponse((response) => new URL(response.url()).pathname === `/${item.resultStorageKey.slice("resource:".length)}`));
            await freshPage.goto(`${origin}/canvas/${saved.id}`, { waitUntil: "domcontentloaded" });
            const freshCard = freshPage.getByRole("region", { name: "卖点主图工作区" });
            await freshCard.getByText("已就绪", { exact: true }).first().waitFor();
            for (const [index, item] of batch().items.entries()) {
                const output = saved.nodes.find((node) => node.id === item.nodeId)?.metadata;
                assert.deepEqual([output?.taskId, output?.storageKey, output?.taskBillingStatus], [item.taskId, item.resultStorageKey, "settled"]);
                assert.deepEqual(await (await imageResponses[index]).body(), retry.heroRenders.get(item.taskId));
            }
            await freshPage.getByRole("navigation", { name: "画布工作区菜单" }).getByRole("button", { name: "历史", exact: true }).click();
            const history = freshPage.locator("#canvas-workspace-details");
            await history.locator('button[aria-expanded="false"]').filter({ hasText: "已完成" }).first().click();
            await history.getByText("已结算 3 积分", { exact: true }).waitFor();
            await freshPage.getByRole("navigation", { name: "画布工作区菜单" }).getByRole("button", { name: "历史", exact: true }).click();
            await freshCard.getByRole("button", { name: "再做一版", exact: true }).click();
            assert.equal(await freshCard.getByRole("textbox", { name: "已核实的卖点" }).inputValue(), copy);
            assert.deepEqual(writes, [], "重开画布及重新编辑时不应再次创建任务、重试或上传成品");
        } finally {
            await reopened.close();
        }
        console.log("PASS Chrome: both saved PNGs contain the full Chinese copy. A fresh browser reopens the original batch and its settled receipts, reads the same PNG bytes and can revise the same copy without submitting or uploading again.");
        return;
    }
    console.log("PASS Chrome: a saved hero card generated directly after reload; rapid double click saved one two-image batch with the selected model, size, quality and original. Requests stopped at the loopback task interface.");
}

async function interceptStudioTaskReceipts({ context, origin, files, sourceId, tasks, taskScenario }) {
    const original = files.get(sourceId);
    const date = new Date().toISOString();
    const retriedAt = new Date(Date.parse(date) + 1000).toISOString();
    const records = new Map();
    const posts = [];
    const reads = [];
    const heroRenders = new Map();
    const settled = { status: "settled", amountMicrocredits: 3_000_000, reservedMicrocredits: 3_000_000, chargedMicrocredits: 3_000_000, refundedMicrocredits: 0 };
    let showBilling = taskScenario !== "studio-billing-review";
    const ready = (id) => {
        const portrait = id === "hero-retry-recovered";
        const width = portrait ? 314 : 640;
        const height = portrait ? 400 : 360;
        const photo = portrait ? Buffer.from(encode({ width, height, channels: 3, data: new Uint8Array(width * height * 3).fill(130) })) : original;
        files.set(id, photo);
        return JSON.stringify({ images: [{ storageKey: `resource:${id}`, width, height, bytes: photo.length, mimeType: "image/png" }] });
    };
    const ok = (route, data) => route.fulfill({ json: { code: 0, msg: "", data } });
    await context.route(`${origin}/api/resources`, async (route) => {
        const request = route.request();
        if (request.method() !== "POST") return route.fallback();
        const key = request.headers()["x-idempotency-key"] || "";
        const match = key.match(/^studio-hero:(hero-qa-task-\d+):0$/);
        if (!match) return route.fallback();
        const form = await new Response(request.postDataBuffer(), { headers: { "Content-Type": request.headers()["content-type"] } }).formData();
        const file = form.get("file");
        assert.deepEqual([file.name, file.type], ["studio-hero.png", "image/png"]);
        const id = `hero-typeset-${match[1]}`;
        const png = Buffer.from(await file.arrayBuffer());
        files.set(id, png);
        heroRenders.set(match[1], png);
        return ok(route, { resource: { id, kind: "image", status: "ready", mimeType: "image/png", size: png.length, width: png.readUInt32BE(16), height: png.readUInt32BE(20) } });
    });
    await context.route(`${origin}/api/tasks`, (route) => {
        const request = route.request();
        if (request.method() !== "POST") return route.fallback();
        const input = request.postDataJSON();
        tasks.push(input);
        const id = `hero-qa-task-${tasks.length}`;
        const queued = { id, projectId: input.projectId, type: input.type, prompt: input.input.prompt, model: input.input.config.model, inputJson: JSON.stringify(input.input), status: "queued", attempts: 1, createdAt: date, updatedAt: date };
        const uncertain = taskScenario === "studio-billing-review";
        records.set(
            id,
            tasks.length === 1
                ? {
                      ...queued,
                      status: "failed",
                      stage: "任务失败",
                      error: uncertain ? 'Post "[链接已隐藏]": net/http: TLS handshake timeout' : "回环上游退回图片请求",
                      retryInPlaceSupported: true,
                      billing: { status: uncertain ? "uncertain" : "refunded", amountMicrocredits: 3_000_000, reservedMicrocredits: 3_000_000, refundedMicrocredits: uncertain ? 0 : 3_000_000 },
                  }
                : { ...queued, status: "succeeded", billing: settled, resultJson: ready("hero-retry-ready") },
        );
        return ok(route, queued);
    });
    await context.route(`${origin}/api/tasks/hero-qa-task-*/retry`, (route) => {
        const id = new URL(route.request().url()).pathname.split("/").at(-2);
        const task = records.get(id);
        assert.equal(route.request().method(), "POST");
        assert.equal(task.status, "failed");
        posts.push(id);
        records.set(id, { ...task, status: "succeeded", updatedAt: retriedAt, attempts: 2, error: undefined, billing: settled, resultJson: ready("hero-retry-recovered") });
        return route.abort("connectionreset");
    });
    await context.route(`${origin}/api/tasks/hero-qa-task-*`, (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        const id = new URL(route.request().url()).pathname.split("/").at(-1);
        if (posts.includes(id)) reads.push(id);
        const task = records.get(id);
        return ok(route, showBilling ? task : { ...task, billing: undefined });
    });
    await context.route(`${origin}/api/tasks/hero-qa-task-*/logs`, (route) => ok(route, []));
    return {
        posts,
        reads,
        heroRenders,
        records,
        revealBilling() {
            showBilling = true;
        },
    };
}

export async function checkStoryboardTableOrder({ page, context, origin, project, fixture, waitForSave, sourceId }) {
    const draft = { ...structuredClone(project), id: "batch-storyboard-order" };
    draft.nodes[0].position = { x: 180, y: 720 };
    draft.nodes.push({ id: "failed-output", type: "image", title: "旧失败结果", position: { x: 1600, y: 80 }, width: 320, height: 240, metadata: { status: "error", batchSourceNodeId: "table", batchRowId: "failed-shot" } });
    const cameraControl = { enabled: true, camera: "panavision_dxl2", lens: "arri_signature_prime", focalLength: 50, aperture: 2.8 };
    draft.nodes.push({
        id: "table",
        type: "batch-table",
        title: "分镜表",
        position: { x: 100, y: 80 },
        width: 1120,
        height: 560,
        metadata: {
            batchTable: {
                contentKind: "storyboard",
                operation: "creative",
                concurrency: 1,
                generationSettings: { cameraControl },
                rows: [
                    { id: "selected-shot", enabled: true, prompt: "雨后街道的远景", inputNodeIds: ["source"] },
                    { id: "disabled-shot", enabled: false, prompt: "停用的镜头", inputNodeIds: ["source"] },
                    { id: "failed-shot", enabled: true, prompt: "旧失败镜头", inputNodeIds: ["source"], outputNodeId: "failed-output" },
                ],
            },
        },
    });
    await context.route(/^https?:/, fixture(draft));
    await context.route(`${origin}/api/model-catalog/quote`, (route) => route.fulfill({ json: { code: 0, data: { quote: { amountMicrocredits: 3_000_000, quantity: 1, billingMode: "fixed_request", estimated: true } } } }));
    const { tasks, uploads } = await interceptStrictRequests(context, origin, 1);
    await page.goto(`${origin}/canvas/${draft.id}`, { waitUntil: "domcontentloaded" });
    const table = page.locator('[data-node-id="table"]');
    const generate = table.getByRole("button", { name: /只生成分镜图/ });
    await generate.waitFor();
    assert.match(await generate.innerText(), /·\s*1 张$/, "批量按钮只计入可提交的新镜头");
    const model = table.locator('button[aria-haspopup="listbox"]');
    assert.ok(await model.isVisible(), "分镜表必须在节点内提供同一套出图设置");
    await model.click();
    const menu = page.getByRole("listbox");
    await menu.getByRole("button", { name: /回环试穿/ }).click();
    await menu.getByRole("option", { name: /已验双图/ }).click();
    const settings = table.locator(".canvas-generation-settings-trigger");
    const popup = page.getByRole("region", { name: "图像设置", exact: true });
    await settings.click();
    await popup.getByRole("button", { name: "2", exact: true }).click();
    await popup.getByRole("button", { name: "高", exact: true }).click();
    await popup.getByRole("button", { name: "1:1", exact: true }).click();
    await page.keyboard.press("Escape");
    await popup.waitFor({ state: "hidden" });

    const order = () => draft.nodes.find((n) => n.id === "table").metadata;
    await waitForSave(() => {
        const saved = order().batchTable.generationSettings;
        return saved?.count === "2" && saved.quality === "high" && saved.size === "1024x1024";
    }, "分镜表应保存节点内的出图设置");
    await page.reload({ waitUntil: "domcontentloaded" });
    await table.getByRole("button", { name: "创建视频脚本", exact: true }).waitFor();
    assert.match(await generate.innerText(), /·\s*2 张$/, "批量按钮显示实际出图张数");
    await table.getByText("预计 6 积分", { exact: true }).waitFor();
    await generate.dblclick();
    assert.equal(await page.getByRole("dialog", { name: "批量生成设置" }).count(), 0);
    await waitForSave(() => tasks.length >= 2, "分镜表应直接提交已启用镜头的两张图");
    await waitForSave(() => order().generationBatches?.length > 0, "分镜表应保存生成回执");
    assert.equal(order().generationBatches.length, 1);
    assert.deepEqual(
        order().generationBatches[0].items.map((item) => item.rowId),
        ["selected-shot"],
    );
    assert.equal(tasks.length, 2);
    for (const { input } of tasks) {
        assert.deepEqual([input.config.channelId, input.config.model, input.config.size, input.config.quality, String(input.config.count)], ["local-try-on", "try-on-true", "1024x1024", "high", "1"]);
        assert.match(input.prompt, /雨后街道的远景/);
        assert.match(input.prompt, /Panavision DXL2/);
        assert.deepEqual(
            input.referenceImages.map((ref) => ref.storageKey),
            [`resource:${sourceId}`],
        );
    }
    assert.equal(uploads.size, 0);
    console.log("PASS Chrome: the storyboard table skips the disabled and previously failed shots, shows two images and six estimated credits, and submits one batch with two matching requests after a double click.");
}

export async function checkBatchTableWiring({ browser, contextOptions, observe, origin, project, fixture, waitForSave, files, sourceId }) {
    const data = { ...structuredClone(project), id: "batch-table-wiring", viewport: { x: 65, y: 100, k: 0.3 } };
    const original = data.nodes[0];
    original.position = { x: 0, y: 410 };
    data.nodes.push({
        ...original,
        id: "second",
        title: "第二张参考图",
        position: { x: 0, y: 990 },
        metadata: { ...original.metadata, assetId: undefined, storageKey: "resource:second-reference", generationType: "text", prompt: "普通图片的描述" },
    });
    files.set("second-reference", files.get(sourceId));
    const context = await browser.newContext({ ...contextOptions, viewport: { width: 2400, height: 960 }, reducedMotion: "reduce" });
    try {
        const page = await context.newPage();
        observe(page);
        await context.route(/^https?:/, fixture(data));
        const features = { creditsEnabled: true };
        await context.route(`${origin}/api/auth/session`, (route) => route.fulfill({ json: { code: 0, data: { user: { id: "region-tester", username: "region-tester", role: "user", status: "active" }, features } } }));
        await context.route(`${origin}/api/features`, (route) => route.fulfill({ json: { code: 0, data: { features } } }));
        const { tasks, uploads } = await interceptStrictRequests(context, origin, 2);
        await page.goto(`${origin}/canvas/${data.id}`, { waitUntil: "domcontentloaded" });
        const rail = page.getByRole("navigation", { name: "画布工作区菜单" });
        const palette = page.getByRole("region", { name: "创建节点" });
        const create = rail.getByRole("button", { name: "添加节点", exact: true });
        await create.click();
        await palette.getByRole("searchbox").fill("批量创作表");
        await palette.getByRole("button", { name: "添加批量创作表节点", exact: true }).click();
        const table = () => data.nodes.find((node) => node.type === "batch-table");
        await waitForSave(() => table(), "工具栏应保存新建的批量创作表");
        assert.equal(table().metadata.creationZoom, 0.3);
        if (await palette.isVisible()) await create.click();
        const node = page.locator(`[data-node-id="${table().id}"]`);
        const send = node.getByRole("button", { name: /^生成未完成项/ });
        assert.ok(await send.isDisabled(), "缺少参考图时不能发单");
        const labelHeight = await node.getByText("全局提示词", { exact: true }).evaluate((label) => {
            const range = document.createRange();
            range.selectNodeContents(label);
            return range.getBoundingClientRect().height;
        });
        assert.ok(labelHeight >= 13, `30% 新建节点文字过小：${labelHeight}px`);

        async function connect(fromId, target) {
            const source = page.locator(`[data-node-id="${fromId}"]`);
            await source.hover();
            const handle = source.getByRole("button", { name: /^输出连接点/ });
            await target.waitFor();
            const a = await handle.boundingBox();
            const b = await target.boundingBox();
            assert.ok(a && b, `可见的连接点：${fromId}`);
            const from = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
            const to = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
            await page.mouse.move(from.x, from.y);
            const outputHit = await handle.evaluate((el, p) => {
                const hit = document.elementFromPoint(p.x, p.y);
                return { reached: el.contains(hit), node: hit?.closest("[data-node-id]")?.getAttribute("data-node-id"), element: hit?.tagName };
            }, from);
            assert.ok(outputHit.reached, `输出连接点被遮住：${fromId} ${JSON.stringify({ from, outputHit })}`);
            await page.mouse.down();
            try {
                await page.mouse.move(to.x, to.y, { steps: 12 });
                const hit = await target.evaluate((el, p) => ({ reached: el.contains(document.elementFromPoint(p.x, p.y)), element: document.elementFromPoint(p.x, p.y)?.outerHTML.slice(0, 170) }), to);
                assert.ok(hit.reached, `目标连接点被遮住：${JSON.stringify(hit)}`);
            } finally {
                await page.mouse.up();
            }
        }

        const wire = (from, handle) => data.connections.find((edge) => edge.fromNodeId === from && edge.toNodeId === table().id && edge.toHandleId === handle);
        const row = () => table().metadata.batchTable.rows[0];
        await connect("source", node.getByRole("button", { name: "参考图 1连线点", exact: true }));
        await waitForSave(() => wire("source", "batch-reference:reference-1") && row()?.inputNodeIds[0] === "source", "列端口应保留连线并给第一行继承参考图");
        const firstRowId = row().id;
        const cell = node.getByRole("button", { name: "任务 1 · 参考图 2", exact: true });
        const cellHandle = `batch-cell:${encodeURIComponent(firstRowId)}:reference-2`;
        await connect("second", cell);
        try {
            await waitForSave(() => wire("second", cellHandle) && row().inputNodeIds[1] === "second", "参考格应保存独立连线及来源");
        } catch (error) {
            throw new Error(
                `${error.message} ${JSON.stringify({ refs: row().inputNodeIds, edges: data.connections.map(({ fromNodeId, toHandleId }) => [fromNodeId, toHandleId]), notices: await page.locator(".ant-message-notice-content").allTextContents() })}`,
                { cause: error },
            );
        }
        assert.deepEqual(row().inputNodeIds.slice(0, 2), ["source", "second"]);
        assert.deepEqual(row().referenceOverrides, ["reference-2"]);
        await page.reload({ waitUntil: "domcontentloaded" });
        await cell.waitFor();
        await page.locator(`[data-batch-cell-connections="${table().id}"] circle`).waitFor();
        assert.ok(wire("source", "batch-reference:reference-1") && wire("second", cellHandle));
        assert.equal(data.connections.length, 2);

        const promptEditor = page.getByRole("textbox", { name: "图片提示词", exact: true });
        await page.locator('[data-node-id="second"]').click({ position: { x: 20, y: 20 } });
        await promptEditor.waitFor();
        assert.equal(await promptEditor.inputValue(), "普通图片的描述");
        await page.keyboard.press("Escape");
        const rowPrompt = node.getByRole("textbox", { name: "任务 1 提示词", exact: true });
        await rowPrompt.click();
        await rowPrompt.press("ControlOrMeta+a");
        await page.keyboard.insertText("保留原件比例");
        await waitForSave(() => row().prompt === "保留原件比例", "键盘修改的行提示词应保存");
        await node.getByRole("textbox", { name: "全局提示词", exact: true }).fill("保留圆领和袖长");
        const header = node.locator(".canvas-batch-control-strip .canvas-function-generation-settings");
        await header.locator('button[aria-haspopup="listbox"]').click();
        const models = page.getByRole("listbox");
        await models.getByRole("button", { name: /回环试穿/ }).click();
        await models.getByRole("option", { name: /已验双图/ }).click();
        const settings = header.locator(".canvas-generation-settings-trigger");
        const popup = page.getByRole("region", { name: "图像设置", exact: true });
        await settings.click();
        await popup.getByRole("button", { name: "高", exact: true }).click();
        await popup.getByRole("button", { name: "1:1", exact: true }).click();
        await page.keyboard.press("Escape");
        await popup.waitFor({ state: "hidden" });
        await node.getByText(/^预计 .+ 积分$/).waitFor();
        assert.deepEqual(tasks, []);
        await send.click();
        await waitForSave(() => tasks.length === 1 && row()?.outputNodeId, "配置齐全后应从批量表直接保存一次提交");
        const { config, prompt, referenceImages } = tasks[0].input;
        assert.deepEqual([config.model, config.size, config.quality, String(config.count)], ["try-on-true", "1024x1024", "high", "1"]);
        assert.match(prompt, /保留圆领和袖长/);
        assert.equal(row().prompt, "保留原件比例");
        assert.deepEqual(
            referenceImages.map((image) => image.storageKey),
            [`resource:${sourceId}`, "resource:second-reference"],
        );
        assert.equal(uploads.size, 0);
        assert.equal(await page.getByRole("dialog", { name: "批量生成设置" }).count(), 0);
        const output = data.nodes.find((n) => n.id === row().outputNodeId);
        assert.equal(output?.metadata?.functionResultKind, "batch-table");
        await node.locator(`[data-batch-row-id="${firstRowId}"] .canvas-batch-thumbnail`).last().click();
        await page.locator(`[data-node-id="${output.id}"] .canvas-node-shell:is([data-node-state="selected"], [data-node-state="focus"])`).waitFor();
        await promptEditor.waitFor({ state: "hidden" });
        console.log(`PASS Chrome: toolbar creation at 30% (${labelHeight}px text), column and cell references survive reload. Ordinary image prompt stays editable. A single direct table request used both originals and the chosen settings after quoting.`);
    } finally {
        await context.close();
    }
}

export async function checkBatchCellAlignment({ browser, contextOptions, observe, origin, project, fixture }) {
    for (const zoom of [1, 0.3]) {
        const ctx = await browser.newContext(contextOptions);
        try {
            const data = { ...structuredClone(project), id: `batch-anchors-${zoom}`, viewport: { x: 135, y: 145, k: zoom } };
            const rows = Array.from({ length: 7 }, (_, index) => ({ id: `row-${index}`, enabled: true, prompt: "配图", inputNodeIds: index === 1 ? ["source"] : [], referenceOverrides: index === 1 ? ["reference-1"] : [] }));
            data.nodes.push({
                id: "table",
                type: "batch-table",
                title: "批量创作表",
                position: { x: 340 / zoom, y: 30 / zoom },
                width: 1280 / zoom,
                height: 560 / zoom,
                metadata: { creationZoom: zoom, batchTable: { operation: "creative", concurrency: 1, referenceMode: "cells", rows } },
            });
            data.connections = [{ id: "cell-link", fromNodeId: "source", fromHandleId: "output", toNodeId: "table", toHandleId: "batch-cell:row-1:reference-1", relation: "batch-input" }];
            await ctx.route(/^https?:/, fixture(data));
            const page = await ctx.newPage();
            observe(page);
            await page.goto(`${origin}/canvas/${data.id}`, { waitUntil: "domcontentloaded" });
            const table = page.locator('[data-node-id="table"]');
            const endpoint = page.locator('[data-batch-cell-connections="table"] circle');
            await endpoint.waitFor();
            const fontHeight = await table.locator('label[for="batch-global-prompt-table"]').evaluate((el) => {
                const range = document.createRange();
                range.selectNodeContents(el);
                return range.getBoundingClientRect().height;
            });
            assert.ok(fontHeight >= 13, `全局提示词字号过小 ${zoom}: ${fontHeight}px`);
            const offsets = () =>
                endpoint.evaluate(async (el) => {
                    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                    const point = el.getBoundingClientRect();
                    const row = document.querySelector('[data-node-id="table"] [data-batch-row-id="row-1"]').getBoundingClientRect();
                    const scroll = document.querySelector('[data-node-id="table"] [data-batch-scroll]').getBoundingClientRect();
                    return { row: point.top + point.height / 2 - (row.top + row.height / 2), clip: el.ownerSVGElement.getBoundingClientRect().top - (scroll.top + 36) };
                });
            const before = await offsets();
            assert.ok(Math.abs(before.row) < 2 && Math.abs(before.clip) < 2, `参考格连线与行中心或滚动区域错位 ${zoom}: ${JSON.stringify(before)}`);
            await table.locator("[data-batch-scroll]").evaluate((el) => (el.scrollTop = 70));
            await page.waitForFunction(
                () => {
                    const el = document.querySelector('[data-batch-cell-connections="table"] circle');
                    const row = document.querySelector('[data-node-id="table"] [data-batch-row-id="row-1"]');
                    if (!el || !row) return false;
                    const a = el.getBoundingClientRect();
                    const b = row.getBoundingClientRect();
                    return Math.abs(a.top + a.height / 2 - (b.top + b.height / 2)) < 2;
                },
                undefined,
                { timeout: 3500 },
            );
            const after = await offsets();
            assert.ok(Math.abs(after.clip) < 2);
            const body = table.locator("[data-batch-scroll]");
            const originalHeader = await body.evaluate((el) => el.offsetTop);
            await table.getByRole("switch", { name: "启用任务 2" }).click();
            await table.locator(".canvas-batch-workbench-header").evaluate((el) => {
                el.style.paddingBottom = "24px";
            });
            await page.waitForFunction(
                (height) => {
                    const scroll = document.querySelector('[data-node-id="table"] [data-batch-scroll]');
                    const lines = document.querySelector('[data-batch-cell-connections="table"]');
                    return scroll?.offsetTop > height && lines && Math.abs(lines.getBoundingClientRect().top - (scroll.getBoundingClientRect().top + 36)) < 2;
                },
                originalHeader,
                { timeout: 3500 },
            );
            const resized = await offsets();
            assert.ok(Math.abs(resized.row) < 2 && Math.abs(resized.clip) < 2, `生成设置高度变化时参考格连线也必须对齐 ${JSON.stringify(resized)}`);
            console.log(`PASS Chrome: batch-cell alignment after scroll and a header resize at ${zoom * 100}% zoom: ${JSON.stringify({ before, after, resized, fontHeight })}`);
        } finally {
            await ctx.close();
        }
    }
}

export async function checkFunctionCard({ page, context, browser, contextOptions, observe, origin, project, fixture, waitForSave, layoutOnly }) {
    await withProject(
        { ...structuredClone(project), id: "empty-local-card-check", nodes: [], connections: [] },
        async (p) => {
            await addFunctionNode(p, "局部修改");
            const card = p.getByRole("region", { name: "局部修改工作区" });
            assert.ok(await card.getByRole("button", { name: "编辑选区" }).isDisabled());
            assert.equal(await card.getByRole("figure", { name: "连接原图提示" }).count(), 1, "没有原图时应展示接线示意，不用空白草稿占位");
            assert.equal(await card.locator("img, [data-region-kind]").count(), 0, "示意不能冒充用户素材或真实选区");
            assert.equal(await card.getByRole("group", { name: "局部修改操作", exact: true }).count(), 1, "素材和草稿之外应有独立操作区");
            const layout = await card.getByRole("group", { name: "局部修改内容" }).evaluate((el) => ({
                rail: getComputedStyle(el).scrollbarWidth,
                excess: el.scrollHeight - el.clientHeight,
                height: el.clientHeight,
                children: [...el.children].map((c) => [c.tagName, c.offsetHeight]),
            }));
            assert.ok(layout.excess <= 1, `空的局改节点应完整放下：${JSON.stringify(layout)}`);
            if (process.env.CANVAS_ATLAS_PREVIEW) {
                const { trigger, panel } = functionLibrary(p);
                await trigger.click();
                await panel.getByRole("searchbox").fill("");
                const lib = await panel.boundingBox(),
                    tile = await card.boundingBox();
                const x = Math.floor(Math.min(lib.x, tile.x)),
                    y = Math.floor(Math.min(lib.y, tile.y));
                await p.screenshot({
                    path: process.env.CANVAS_ATLAS_PREVIEW,
                    animations: "disabled",
                    clip: { x, y, width: Math.ceil(Math.max(lib.x + lib.width, tile.x + tile.width)) - x + 3, height: Math.ceil(Math.max(lib.y + lib.height, tile.y + tile.height)) - y + 3 },
                });
            }
        },
        "light",
    );
    const data = {
        ...structuredClone(project),
        id: "function-layout-check",
        viewport: { x: 0, y: 0, k: 1 },
        nodes: [{ id: "multi", type: "multi-model", title: "一图多模", width: 388, height: 440, position: { x: -240, y: -290 }, metadata: { status: "idle", batchTable: { operation: "try_on", concurrency: 1, rows: [] } } }],
    };
    await context.route(/^https?:/, fixture(data));
    await page.goto(`${origin}/canvas/${data.id}`, { waitUntil: "domcontentloaded" });
    const node = page.locator('[data-node-id="multi"]');
    const card = node.getByRole("region", { name: "一图多模工作区" });
    const title = card.locator("header").getByText("一图多模", { exact: true });
    await title.click({ timeout: 90000 });
    const metrics = () =>
        card.evaluate((el) => {
            const range = document.createRange();
            const title = el.querySelector("header strong,header h2");
            range.selectNodeContents(title);
            return { text: range.getBoundingClientRect().height, control: el.querySelector("footer button").getBoundingClientRect().height, overflow: el.scrollWidth - el.clientWidth };
        });
    const before = await metrics();
    const resize = node.locator('[data-resize-corner="bottom-right"]');
    const handle = await resize.boundingBox();
    assert.ok(handle);
    const x = handle.x + handle.width * 0.32,
        y = handle.y + handle.height * 0.32;
    const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.outerHTML.slice(0, 220), [x, y]);
    assert.match(hit || "", /data-resize-corner="bottom-right"/, `拖角未命中：${JSON.stringify({ handle, hit })}`);
    const screen = await node.boundingBox(),
        k = screen.width / data.nodes[0].width;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 198 * k, y + 192 * k, { steps: 12 });
    const during = await metrics();
    await page.mouse.up();
    await waitForSave(() => data.nodes[0].width > 550 && data.nodes[0].height > 600, `真实拖角没有保存新的几何尺寸：${JSON.stringify({ handle, screen, dom: await node.boundingBox(), stored: data.nodes[0].width })}`);
    const after = await metrics();
    for (const m of [during, after]) assert.ok(m.text > before.text * 1.28 && m.control > before.control * 1.28, `拖角中及释放后文字和控件都应增长：${JSON.stringify({ before, during, after })}`);
    assert.ok(after.overflow <= 1);
    const oldZoom = await page
        .locator("[data-canvas-viewport]")
        .first()
        .evaluate((el) => +getComputedStyle(el).getPropertyValue("--canvas-committed-scale"));
    await page.mouse.move(1150, 675);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, 140);
    await page.keyboard.up("Control");
    await page.waitForFunction((k) => +getComputedStyle(document.querySelector("[data-canvas-viewport]")).getPropertyValue("--canvas-committed-scale") < k, oldZoom);
    const zoomed = await metrics();
    assert.ok(zoomed.text < after.text && zoomed.control < after.control);
    assert.ok(Math.abs(zoomed.text / after.text - zoomed.control / after.control) < 0.06);
    if (process.env.CANVAS_CARD_PREVIEW) await page.screenshot({ path: process.env.CANVAS_CARD_PREVIEW });
    console.log("PASS Chrome: functional card resize & viewport zoom, rendered text/control heights:", before, after, zoomed);
    await context.close();
    for (const [type, title] of [
        ["multi-model", "一图多模"],
        ["studio-psd", "PSD 拆分"],
    ]) {
        const draft = { ...structuredClone(project), id: `manual-input-${type}` };
        draft.nodes.push({ id: type, type, title, position: { x: 570, y: 140 }, width: 388, height: 580, metadata: {} });
        await withProject(draft, async (p) => {
            const region = p.getByRole("region", { name: `${title}工作区`, exact: true });
            const source = p.locator('[data-node-id="source"]');
            await source.hover();
            await source.getByRole("button", { name: /^输出连接点/ }).dragTo(p.locator(`[data-node-id="${type}"]`).getByRole("button", { name: /^输入连接点/ }));
            await waitForSave(() => draft.connections.some((edge) => edge.fromNodeId === "source" && edge.toNodeId === type), `${title}应保存从卡片接入的画布连线`);
            await region.locator('.canvas-function-source[data-connected="true"]').getByText(project.nodes[0].title, { exact: true }).waitFor();
        });
    }
    async function withProject(draft, inspect, theme = "dark") {
        const ctx = await browser.newContext({ ...contextOptions, viewport: { width: 1680, height: 1100 } });
        try {
            await ctx.addInitScript((theme) => localStorage.setItem("yingce:theme_store", JSON.stringify({ state: { theme }, version: 0 })), theme);
            await ctx.route(/^https?:/, fixture(draft));
            const p = await ctx.newPage();
            observe(p);
            await p.goto(`${origin}/canvas/${draft.id}`, { waitUntil: "domcontentloaded" });
            await inspect(p);
        } finally {
            await ctx.close();
        }
    }
    if (!layoutOnly) await checkLibraryCards({ project, withProject, waitForSave });
}

async function checkLibraryCards({ project, withProject, waitForSave }) {
    const seed = { ...structuredClone(project), id: "card-library-specs" };
    const specimens = [];
    await withProject(seed, async (page) => {
        const { trigger, panel } = functionLibrary(page);
        await trigger.click();
        const names = await panel
            .getByRole("group", { name: "可创建节点" })
            .getByRole("button")
            .evaluateAll((items) => items.map((el) => el.getAttribute("aria-label").slice(2, -2)));
        assert.deepEqual([...names].sort(), Object.values(functionGroups).flat().sort(), "独立功能库应只含当前上架节点，且不重复");
        const focus = process.env.CANVAS_FUNCTION_CARD;
        if (focus) assert.ok(names.includes(focus), `功能库中没有「${focus}」`);
        for (const name of focus ? [focus] : names) {
            const existing = new Set(seed.nodes.map((n) => n.id));
            await addFunctionNode(page, name);
            await waitForSave(() => seed.nodes.some((n) => !existing.has(n.id)), `${name} 未通过实际入口创建`);
            specimens.push([name, structuredClone(seed.nodes.find((n) => !existing.has(n.id)))]);
        }
    });
    const summary = [];
    for (const [name, node] of specimens) {
        const cardTitle = { 去除背景: "AI 抠图", "AI 图层拆分": "PSD 拆分" }[name] ?? name;
        // Isolate the real library-created node with one connected original; don't measure overlapping cards.
        const draft = { ...structuredClone(project), id: `card-layout-${node.type}`, viewport: { x: 0, y: 0, k: 1 } };
        draft.nodes[0].position = { x: -660, y: -270 };
        Object.assign(node, { position: { x: -240, y: -290 } });
        const initialWidth = node.width,
            initialHeight = node.height;
        draft.nodes.push(node);
        draft.connections = [{ id: "wire", fromNodeId: "source", toNodeId: node.id }];
        await withProject(
            draft,
            async (page) => {
                const el = page.locator(`[data-node-id="${node.id}"]`),
                    card = el.getByRole("region", { name: `${cardTitle}工作区`, exact: true });
                await card.getByRole("heading", { name: cardTitle, exact: true }).click();
                assert.equal(await card.getAttribute("data-tool"), node.type);
                assert.equal(await card.locator("header .canvas-function-icon svg").count(), 1, `${name}卡头应展示工具图标`);
                const metrics = () =>
                    card.evaluate((el) => {
                        const title = document.createRange();
                        title.selectNodeContents(el.querySelector("h2"));
                        const action = [...el.querySelectorAll("button")].findLast((b) => b.getBoundingClientRect().height > 0 && (b.textContent.trim() || b.getAttribute("aria-label")));
                        if (!action) throw Error(`没有可识别操作：${el.getAttribute("aria-label")}`);
                        const bodyScroll = el.querySelector(".canvas-function-body");
                        const footer = el.querySelector("footer[role=group]");
                        if (!bodyScroll || !footer || !footer.contains(action)) throw Error("主操作不在独立的底栏");
                        const topBefore = action.getBoundingClientRect().top;
                        const overflowY = bodyScroll.scrollHeight - bodyScroll.clientHeight;
                        bodyScroll.scrollTop = bodyScroll.scrollHeight;
                        const reachable = (overflowY < 2 || bodyScroll.scrollTop >= overflowY - 1) && Math.abs(action.getBoundingClientRect().top - topBefore) < 1;
                        const visible = action.getBoundingClientRect(),
                            body = el.getBoundingClientRect();
                        action.scrollIntoView({ block: "nearest", inline: "nearest", container: "nearest" });
                        const b = action.getBoundingClientRect();
                        const actionReachable = b.top >= body.top - 1 && b.bottom <= body.bottom + 1 && b.left >= body.left - 1 && b.right <= body.right + 1;
                        bodyScroll.scrollTop = 0;
                        return { title: title.getBoundingClientRect().height, control: visible.height, action: action.textContent.trim() || action.getAttribute("aria-label"), horizontal: el.scrollWidth - el.clientWidth, reachable, actionReachable };
                    });
                const before = await metrics();
                if (name === "印花提取") {
                    await card.locator('[aria-label="生成设置"] button[aria-haspopup="listbox"]').waitFor();
                    await card.getByRole("button", { name: /^开始生成( \d+ 张)?$/ }).waitFor();
                }
                if (name === "局部修改") {
                    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), false);
                    await card
                        .getByRole("figure", { name: "原图与选区预览" })
                        .getByRole("img", { name: "局改原件预览" })
                        .evaluate((img) => img.decode());
                    assert.equal(await card.locator("[data-region-kind]").count(), 0, "未框选时不画示例框");
                    if (process.env.CANVAS_SOURCE_PREVIEW) await card.screenshot({ path: process.env.CANVAS_SOURCE_PREVIEW });
                }
                const box = await el.boundingBox(),
                    handle = await el.locator('[data-resize-corner="bottom-right"]').boundingBox();
                assert.ok(box && handle, `${name} 缺少拖角`);
                const x = handle.x + handle.width * 0.32,
                    y = handle.y + handle.height * 0.32;
                await page.mouse.move(x, y);
                await page.mouse.down();
                await page.mouse.move(x + box.width * 0.4, y + box.height * 0.4, { steps: 9 });
                const moving = await metrics();
                await page.mouse.up();
                await waitForSave(() => draft.nodes.some((n) => n.id === node.id && n.width > initialWidth * 1.32 && n.height > initialHeight * 1.32), `${name} 拖角后未保存`);
                const after = await metrics();
                for (const m of [before, moving, after]) assert.ok(m.horizontal <= 1 && m.reachable && m.actionReachable, `${name} 排版或操作溢出：${JSON.stringify(m)}`);
                for (const m of [moving, after]) assert.ok(m.title > before.title * 1.28 && m.control > before.control * 1.28, `${name} 文字或按钮未随节点放大：${JSON.stringify({ before, m })}`);
                summary.push(`${name} ${before.title.toFixed(1)}→${after.title.toFixed(1)}`);
            },
            name === "局部修改" ? "light" : "dark",
        );
    }
    console.log(`PASS Chrome: ${summary.length} actual library cards; reachable actions, scroll & 1.4× drag resize. Heading heights (px): ${summary.join("; ")}`);
}

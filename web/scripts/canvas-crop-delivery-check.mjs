import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { decode, encode } from "fast-png";
import { addFunctionNode } from "./canvas-function-library.mjs";
import { createEditProject, enterEditRegions } from "./canvas-local-edit-storage-check.mjs";

// One independently specified fixture: a two-colour crop surrounded by pixels that must never reach the provider.
const w = 4000,
    h = 3000,
    frame = 1024,
    modelKey = "gpt-image-2";
const rect = [1300, 1100, 1608, 1673],
    hand = [1320, 1150, 121, 139];
const crop = { x: 1268, y: 1068, width: 1672, height: 1737 };
const left = Buffer.from([201, 30, 44, 255]),
    right = Buffer.from([45, 143, 72, 255]);
const blue = Buffer.from([4, 37, 220, 255]),
    navy = Buffer.from([8, 18, 88, 255]),
    pad = [128, 128, 128];
function paint(data, stride, [x, y, width, height], color) {
    for (let row = y; row < y + height; row++) data.fill(color, (row * stride + x) * 4, (row * stride + x + width) * 4);
}

function localProvider() {
    const candidate = Buffer.alloc(frame * frame * 4, blue);
    paint(candidate, frame, [0, frame / 2, frame, frame / 2], navy);
    const output = Buffer.from(encode({ width: frame, height: frame, data: candidate, channels: 4 })).toString("base64");
    const state = { calls: 0, failure: null };
    const server = createServer(async (req, res) => {
        try {
            state.calls++;
            assert.deepEqual([state.calls, req.method, req.url], [1, "POST", "/v1/images/edits"]);
            const form = await new Response(req, { headers: { "content-type": req.headers["content-type"] } }).formData();
            assert.equal(form.get("size"), "1024x1024");
            assert.equal(form.get("model"), modelKey);
            assert.match(form.get("prompt"), /裤子换深蓝色/);
            assert.deepEqual(
                [...form].filter(([, value]) => typeof value !== "string").map(([name]) => name),
                ["image"],
            );
            for (const [, value] of form) if (typeof value === "string") assert.doesNotMatch(value, /resource:|\/api\/resources|:\/\/|data:image/);
            const png = decode(new Uint8Array(await form.get("image").arrayBuffer()), { checkCrc: true });
            assert.deepEqual([png.width, png.height, png.depth], [frame, frame, 8]);
            assert.ok([3, 4].includes(png.channels));
            for (let y = 0, i = 0; y < frame; y++)
                for (let x = 0; x < frame; x++, i += png.channels) {
                    // 1672:1737 fits this square in 986 columns with 19 neutral pixels on each side.
                    const color = x < 19 || x >= 1005 ? pad : x < 512 ? left : right;
                    if (png.data[i] !== color[0] || png.data[i + 1] !== color[1] || png.data[i + 2] !== color[2] || (png.channels === 4 && png.data[i + 3] !== 255)) throw Error(`wrong outbound crop pixel at ${x},${y}`);
                }
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ data: [{ b64_json: output }] }));
        } catch (error) {
            state.failure = error;
            res.writeHead(422).end();
        }
    });
    return { server, state };
}

// The caller starts a new backend with an empty database, no inherited provider settings and a loopback-only test channel.
export async function checkCropDelivery({ browser, ctx, origin, read }) {
    const { server, state } = localProvider(),
        api = ctx.request;
    await new Promise((done, reject) => server.once("error", reject).listen(0, "127.0.0.1", done));
    try {
        const { channel } = await read(
            api.post("/api/admin/channels", { data: { name: "裁片回环", apiFormat: "openai", baseUrl: `http://127.0.0.1:${server.address().port}/v1`, apiKey: randomBytes(24).toString("hex"), enabled: true } }),
            "seed isolated channel",
        );
        const { model } = await read(
            api.post(`/api/admin/channels/${channel.id}/models`, {
                data: {
                    modelKey,
                    providerModelKey: modelKey,
                    capability: "image",
                    protocol: "openai-image",
                    enabled: true,
                    billingMode: "fixed_request",
                    unitPriceMicrocredits: 0,
                    priceConfigured: true,
                    capabilityConfig: {
                        version: 1,
                        image: {
                            maxOutputs: 1,
                            references: { promptMaxChars: 32000, maxImages: 1, maxImageBytes: 8 * 1024 * 1024 },
                            size: { parameter: "size", values: ["1:1"], default: "1:1", defaultTier: "1k", presets: [{ tier: "1k", ratio: "1:1", size: "1024x1024", width: frame, height: frame }] },
                        },
                    },
                },
            }),
            "seed fixed-size image model",
        );
        assert.match(model.protocolRelease, /^[a-f0-9]{64}$/);
        const catalog = await read(api.get("/api/model-catalog"), "new account catalog");
        assert.deepEqual(
            catalog.channels.flatMap((c) => c.models.map((m) => [c.id, m.modelKey, m.available, m.cropRedraw])),
            [[channel.id, modelKey, true, true]],
        );
        const onlyOrigin = (route) => (new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        await ctx.route(/^https?:/, onlyOrigin);
        const original = Buffer.alloc(w * h * 4, Buffer.from([17, 35, 71, 83]));
        paint(original, w, [0, 0, w, 300], Buffer.from([63, 14, 92, 0]));
        paint(original, w, [crop.x, crop.y, crop.width / 2, crop.height], left);
        paint(original, w, [crop.x + crop.width / 2, crop.y, crop.width / 2, crop.height], right);
        const bytes = Buffer.from(encode({ width: w, height: h, channels: 4, data: original }));
        const { project, sourceId, url, id, visit } = await createEditProject({ api, origin, read, w, h, bytes });
        const page = await ctx.newPage();
        await visit(page);
        await page.locator(`[data-node-id="${sourceId}"]`).click({ position: { x: 18, y: 24 }, timeout: 90000 });
        await addFunctionNode(page, "局部修改");
        const card = page.getByRole("region", { name: "局部修改工作区" }),
            dialog = page.getByRole("dialog", { name: "局部修改选区" });
        await card.getByRole("button", { name: /编辑选区/ }).click();
        await dialog.getByRole("img", { name: "待标注图片" }).evaluate((img) => img.decode());
        await enterEditRegions(dialog, rect, hand);
        const footer = dialog.locator("footer");
        const generate = footer.getByRole("button", { name: "用裁片重绘生成", exact: true });
        assert.ok(await dialog.getByRole("radio", { name: "严格蒙版" }).isChecked());
        assert.ok((await footer.innerText()).includes(modelKey));
        assert.match(await footer.innerText(), /1024 × 1024/);
        const frameHint = dialog.getByText(/原图裁片 1672 × 1737 px → 模型输入 1024 × 1024 px/);
        await frameHint.waitFor();
        assert.ok(await generate.isDisabled(), "选好型号和画幅后，只有区域标记仍不能生图");
        const editor = dialog.locator('[contenteditable="true"],textarea').first();
        await editor.press("Control+Enter");
        await dialog
            .getByRole("alert")
            .filter({ hasText: /写下修改要求/ })
            .waitFor();
        await dialog.getByRole("button", { name: "保存草稿" }).click();
        await dialog.waitFor({ state: "hidden" });
        const { project: marked } = await read(api.get(project), "persist marker-only draft");
        const draft = marked.nodes.find((n) => n.type === "local-edit").metadata.localEditDraft;
        assert.deepEqual([draft.prompt.trim(), draft.editMode, draft.regions.length], ["@区域1", undefined, 2], "保存草稿不等于同意裁片发单");
        await page.reload({ waitUntil: "domcontentloaded" });
        await card.getByRole("button", { name: /编辑选区/ }).click();
        await frameHint.waitFor();
        assert.ok(await generate.isDisabled());
        assert.equal((await read(api.get(`/api/tasks?projectId=${id}`), "marker-only task count")).length, 0);
        assert.equal(state.calls, 0);
        await editor.press("Control+End");
        await page.keyboard.insertText("裤子换深蓝色");
        assert.ok(await generate.isEnabled());
        const [response] = await Promise.all([page.waitForResponse((r) => new URL(r.url()).pathname === "/api/tasks" && r.request().method() === "POST", { timeout: 45000 }), generate.click()]);
        const created = await read(response, "admit browser task");
        const submitted = response.request().postDataJSON();
        assert.deepEqual([submitted.projectId, submitted.input.metadata.edit, submitted.input.metadata.regionCrop], [id, "region-crop", crop]);
        let result;
        for (let n = 0; n < 150; n++) {
            if (state.failure) throw state.failure;
            const task = await read(api.get(`/api/tasks/${created.id}`), "queued task");
            if (["failed", "cancelled"].includes(task.status)) throw Error(`crop task ${task.status} (${task.errorCode || task.stage || "no code"})`);
            if (task.status === "succeeded") {
                result = JSON.parse(task.resultJson).images?.[0];
                assert.ok(result?.resourceId, "succeeded without a composed resource");
                break;
            }
            await delay(300);
        }
        assert.ok(result && state.calls === 1, "expected one successful worker delivery");
        let child;
        for (let n = 0; n < 100; n++) {
            const { project: saved } = await read(api.get(project), "durable canvas");
            const tool = saved.nodes.find((v) => v.type === "local-edit");
            child = saved.nodes.find((v) => v.metadata?.taskId === created.id && v.metadata.assetId && v.metadata.storageKey);
            if (child) {
                const used = tool.metadata.localEditDraft;
                assert.deepEqual([saved.nodes.length, saved.connections.length, used.editMode, used.settings.model, used.settings.size], [3, 2, "crop", `${channel.id}::${modelKey}`, "1:1"]);
                assert.ok(saved.connections.some((c) => c.fromNodeId === tool.id && c.toNodeId === child.id));
                break;
            }
            await delay(300);
        }
        assert.ok(child, "the browser did not persist a linked image after task success");
        await page.close();
        const fresh = await browser.newContext({ baseURL: origin, serviceWorkers: "block" });
        try {
            await fresh.route(/^https?:/, onlyOrigin);
            const file = `/api/resources/${result.resourceId}/file`;
            assert.ok([401, 403, 404].includes((await fresh.request.get(file)).status()));
            await fresh.addCookies(await ctx.cookies());
            const reopened = await fresh.newPage();
            await visit(reopened);
            await reopened.locator(`[data-node-id="${child.id}"]`).waitFor({ state: "attached", timeout: 90000 });
            const { asset } = await read(fresh.request.get(`/api/assets/${child.metadata.assetId}`), "reopened linked asset");
            assert.equal(asset.data.storageKey, `resource:${result.resourceId}`);
            assert.equal(child.metadata.storageKey, asset.data.storageKey);
            const response = await fresh.request.get(file);
            assert.equal(response.status(), 200);
            const png = decode(await response.body(), { checkCrc: true });
            assert.deepEqual([png.width, png.height, png.depth, png.channels], [w, h, 8, 4]);
            const splitY = crop.y + Math.floor(crop.height / 2);
            let protectedPixels = 0,
                blended = 0,
                core = 0,
                rim = 0;
            for (let y = 0, i = 0; y < h; y++)
                for (let x = 0; x < w; x++, i += 4) {
                    const edge = Math.min(x - rect[0] + 1, rect[0] + rect[2] - x, y - rect[1] + 1, rect[1] + rect[3] - y);
                    const toHand = Math.max(hand[0] - x, x - hand[0] - hand[2] + 1, hand[1] - y, y - hand[1] - hand[3] + 1);
                    const distance = Math.min(edge, toHand);
                    const c = y < splitY ? blue : navy;
                    const old = (k) => original[i + k],
                        actual = (k) => png.data[i + k];
                    if (distance <= 1 || distance > 32) {
                        const useCandidate = distance > 32;
                        for (let k = 0; k < 4; k++) if (actual(k) !== (useCandidate ? c[k] : old(k))) throw Error(`wrong ${useCandidate ? "core" : "original"} pixel ${x},${y}`);
                        if (useCandidate) core++;
                        else if (distance === 1) rim++;
                        else protectedPixels++;
                    } else {
                        for (let k = 0; k < 4; k++) if (actual(k) < Math.min(old(k), c[k]) || actual(k) > Math.max(old(k), c[k])) throw Error(`invalid blended pixel ${x},${y}`);
                        if (actual(2) > old(2) && actual(2) < c[2]) blended++;
                    }
                }
            assert.equal(protectedPixels, w * h - rect[2] * rect[3] + hand[2] * hand[3]);
            assert.ok(core > 0 && rim > 0 && blended > 0, "missing core, original-side seam or gradual transition");
            assert.ok((await (await fresh.request.get(url)).body()).equals(bytes), "overwrote original");
            assert.equal((await read(fresh.request.get(`/api/tasks?projectId=${id}`), "task count after reopen")).length, 1);
            assert.equal(state.calls, 1);
            console.log(
                `PASS Chrome → Go queue → private PNG after reopen: one loopback edit, 1672×1737 crop of 4000×3000, ${protectedPixels} untouched outside/protected, ${rim} original rim, ${blended} intermediate tones and ${core} exact core pixels; original bytes intact.`,
            );
        } finally {
            await fresh.close();
        }
    } finally {
        await new Promise((done) => server.close(done));
    }
}

import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { decode, encode } from "fast-png";
import { build } from "vite";
import { addFunctionNode } from "./canvas-function-library.mjs";

// Called only by canvas-transfer-storage-check: an empty database, loopback backend and the actual production bundle.
async function eventually(read, label) {
    for (let i = 0; i < 120; i++) {
        const value = await read();
        if (value) return value;
        await delay(250);
    }
    throw Error(label);
}
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
function rectangleBytes(r, x, y, w, h) {
    const pixels = Buffer.from(r.data.buffer, r.data.byteOffset, r.data.byteLength);
    return Buffer.concat(Array.from({ length: h }, (_, row) => pixels.subarray(((y + row) * r.width + x) * 4, ((y + row) * r.width + x + w) * 4)));
}
async function originalPixelHash(page, url, box) {
    return page.evaluate(
        async ({ url, box }) => {
            const response = await fetch(url);
            if (!response.ok) throw Error("missing source pixels");
            const bitmap = await createImageBitmap(await response.blob());
            try {
                const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d", { willReadFrequently: true });
                ctx.drawImage(bitmap, 0, 0);
                const hash = await crypto.subtle.digest("SHA-256", ctx.getImageData(...box).data);
                return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
            } finally {
                bitmap.close();
            }
        },
        { url, box },
    );
}
function pattern(w, h, background) {
    const pixels = Buffer.alloc(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) pixels.set(background ? [16, 83, 126, 255] : x > w / 4 && x < (w * 3) / 4 && y > h / 8 && y < (h * 7) / 8 ? [118 + (x % 52), 36, 53 + (y % 38), 255] : [235, 235, 225, 255], 4 * (y * w + x));
    return Buffer.from(encode({ width: w, height: h, channels: 4, data: pixels }));
}
async function original(ctx, read, idx, bytes, mime) {
    const page = await ctx.newPage();
    const [width, height] = await page.evaluate(
        async ([b64, type]) => {
            const blob = await (await fetch(`data:${type};base64,${b64}`)).blob(),
                bitmap = await createImageBitmap(blob);
            const size = [bitmap.width, bitmap.height];
            bitmap.close();
            return size;
        },
        [bytes.toString("base64"), mime],
    );
    await page.close();
    const id = `source-${idx}`,
        title = `原件 ${idx + 1}`,
        assetId = randomUUID(),
        date = new Date().toISOString();
    const { resource } = await read(
        ctx.request.post("/api/resources", { multipart: { kind: "image", width: String(width), height: String(height), file: { name: mime === "image/png" ? "original.png" : "original.jpg", mimeType: mime, buffer: bytes } } }),
        "original resource",
    );
    const key = `resource:${resource.id}`,
        url = `/api/resources/${resource.id}/file`;
    await read(
        ctx.request.put(`/api/assets/${assetId}`, {
            data: {
                asset: {
                    id: assetId,
                    kind: "image",
                    title,
                    coverUrl: url,
                    category: "material",
                    status: "confirmed",
                    tags: [],
                    createdAt: date,
                    updatedAt: date,
                    data: { storageKey: key, dataUrl: url, mimeType: mime, bytes: bytes.length, width, height },
                },
            },
        }),
        "original asset",
    );
    return { id, type: "image", title, width: 160, height: (160 * height) / width, position: { x: -400 + idx * 185, y: 60 }, metadata: { assetId, storageKey: key, content: url, naturalWidth: width, naturalHeight: height, manualSize: true } };
}
async function openCard({ ctx, origin, read }, name, inputs, connect = true) {
    const id = randomUUID(),
        project = `/api/canvas-projects/${id}`,
        url = `${origin}/canvas/${id}`;
    await read(ctx.request.patch(`${project}/operations`, { data: { mutationId: randomUUID(), operations: [{ type: "create_canvas", patch: { title: name } }, ...inputs.map((node) => ({ type: "create_node", node }))] } }), "create test project");
    const page = await ctx.newPage();
    page.setDefaultTimeout(25000);
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await addFunctionNode(page, name);
    const card = page.getByRole("region", { name: `${name}工作区`, exact: true });
    if (connect) for (const n of inputs) await card.getByRole("combobox", { name: "从画布连接原图" }).selectOption(n.id);
    return { page, card, id, project, url, stored: async () => (await read(ctx.request.get(project), "read persisted canvas")).project };
}
async function verifyGLB(page, bytes) {
    const bundle = await build({ configFile: false, logLevel: "error", build: { write: false, minify: true, lib: { entry: createRequire(import.meta.url).resolve("three/addons/loaders/GLTFLoader.js"), name: "StudioQA", formats: ["iife"] } } });
    await page.addScriptTag({ content: bundle[0].output.find((f) => f.type === "chunk").code });
    const stats = await page.evaluate(async (b64) => {
        const b = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const { scene } = await new globalThis.StudioQA.GLTFLoader().parseAsync(b.buffer, "");
        const mesh = scene.children.find((n) => n.isMesh);
        mesh.geometry.computeBoundingBox();
        const bb = mesh.geometry.boundingBox;
        return { vertices: mesh.geometry.attributes.position.count, triangles: mesh.geometry.index.count / 3, depth: bb.max.z - bb.min.z, texture: mesh.material.map.image.width };
    }, bytes.toString("base64"));
    assert.ok(stats.vertices > 16 && stats.triangles > 12 && Math.abs(stats.depth - 0.008) < 0.0001 && stats.texture > 1);
    return stats;
}
export async function checkStudioFiles(env) {
    const { ctx, origin, read, browser } = env,
        external = [],
        costWrites = [];
    await ctx.route(/^https?:/, (route) => {
        const req = route.request(),
            u = new URL(req.url());
        if (u.origin !== origin) {
            external.push(u.origin);
            return route.abort();
        }
        if (req.method() === "POST" && /^\/api\/(tasks|ai|billing|wallet)(?:\/|$)/.test(u.pathname)) {
            costWrites.push(u.pathname);
            return route.abort();
        }
        return route.continue();
    });
    const opaque = process.env.STUDIO_GARMENT_JPEG ? await readFile(process.env.STUDIO_GARMENT_JPEG) : pattern(200, 240, false);
    const garment = await original(ctx, read, 0, opaque, process.env.STUDIO_GARMENT_JPEG ? "image/jpeg" : "image/png"),
        background = await original(ctx, read, 1, pattern(161, 123, true), "image/png");
    const w = garment.metadata.naturalWidth,
        h = garment.metadata.naturalHeight;
    let cutout;
    for (const [kind, name] of [
        ["cutout", "AI 抠图"],
        ["scene", "场景替换"],
        ["expand", "智能扩图"],
        ["detail", "服装工艺细节"],
        ["retouch", "商品精修"],
        ["hero", "卖点主图"],
        ["mesh", "平铺转3D"],
    ]) {
        const inputs = kind === "scene" ? [background, garment] : [garment];
        const { page, card, url, stored } = await openCard(env, name, inputs);
        if (kind === "hero") await card.getByLabel("已核实的卖点").fill(process.env.STUDIO_GARMENT_JPEG ? "商品细节展示" : "测试样品");
        if (kind === "scene") await card.getByRole("combobox", { name: "指定商品原图" }).selectOption(garment.id);
        const mesh = kind === "mesh",
            file = page.waitForEvent("download", { timeout: 120000 });
        const [download] = await Promise.all([
            Promise.race([
                file,
                card
                    .getByRole("alert")
                    .waitFor({ timeout: 120000 })
                    .then(async () => {
                        throw Error(`${name}: ${await card.getByRole("alert").innerText()}`);
                    }),
            ]),
            card.getByRole("button", { name: mesh ? "下载 GLB" : "下载 PNG" }).click(),
        ]);
        const bytes = await readFile(await download.path());
        assert.ok(download.suggestedFilename().endsWith(mesh ? ".glb" : ".png"));
        if (process.env.STUDIO_OUTPUT_DIR) await writeFile(join(process.env.STUDIO_OUTPUT_DIR, `${kind}.${mesh ? "glb" : "png"}`), bytes);
        if (mesh) {
            const stats = await verifyGLB(page, bytes);
            console.log(`PASS ${name}: independent Three.js GLTFLoader, ${stats.vertices} vertices, ${stats.triangles} triangles, embedded ${stats.texture}px texture`);
            await page.close();
            continue;
        }
        const png = decode(bytes, { checkCrc: true }),
            dims = { cutout: [w, h], scene: [161, 123], expand: [Math.round(w * 1.5), Math.round(h * 1.5)], detail: [Math.round(w * 0.4), Math.round(h * 0.4)], retouch: [w, h], hero: [1200, 1500] };
        assert.deepEqual([png.width, png.height, png.channels, png.depth], [...dims[kind], 4, 8]);
        const px = (x, y) => Array.from(png.data.slice((y * png.width + x) * 4, (y * png.width + x) * 4 + 4));
        if (kind === "cutout") {
            const a = png.data.filter((_, i) => i % 4 === 3),
                solid = a.filter((v) => v > 220).length,
                clear = a.filter((v) => v === 0).length;
            assert.ok(clear > w * h * 0.15 && solid > w * h * 0.15 && px(0, 0)[3] === 0 && px(w >> 1, h >> 1)[3] > 240, "inference did not separate foreground and background");
            cutout = png;
        }
        if (kind === "expand") {
            const ox = Math.floor((png.width - w) / 2),
                oy = Math.floor((png.height - h) / 2);
            const center = rectangleBytes(png, ox, oy, w, h);
            assert.equal(digest(center), await originalPixelHash(page, garment.metadata.content, [0, 0, w, h]), "expanded image redrew the original");
            const backgroundColors = new Set();
            for (let p = 0; p < w * h; p++) if (cutout.data[4 * p + 3] <= 12) backgroundColors.add(center.readUInt32LE(4 * p));
            const pixels = Buffer.from(png.data.buffer, png.data.byteOffset, png.data.byteLength);
            for (let y = 0; y < png.height; y++)
                for (let x = 0; x < png.width; x++) {
                    if (x >= ox && x < ox + w && y >= oy && y < oy + h) continue;
                    assert.ok(backgroundColors.has(pixels.readUInt32LE((y * png.width + x) * 4)), "new margin sampled foreground rather than background");
                }
            console.log(`PASS subject-protected expansion: ${w * h} original pixels identical, ${png.width * png.height - w * h} margin pixels sampled from background`);
        }
        if (kind === "detail") {
            assert.equal(digest(png.data), await originalPixelHash(page, garment.metadata.content, [Math.round((w - png.width) / 2), Math.round((h - png.height) / 2), png.width, png.height]), "detail crop synthesized or resampled the garment");
        }
        if (kind === "retouch") {
            assert.notEqual(digest(png.data), await originalPixelHash(page, garment.metadata.content, [0, 0, w, h]), "retouch did not change the photo");
        }
        if (kind === "scene") {
            assert.deepEqual(px(0, 0), [16, 83, 126, 255]);
            assert.notDeepEqual(px(80, 61), px(0, 0));
        }
        if (kind === "hero") {
            const white = png.data.filter((v, i) => i >= png.width * 1120 * 4 && i % 4 === 0 && v > 235).length;
            assert.ok(white > 100, "missing sell-point glyphs");
        }
        await card.getByRole("button", { name: "生成到画布" }).click();
        const child = await eventually(async () => {
            const s = await stored(),
                tool = s.nodes.find((n) => n.title === name);
            return s.nodes.find((n) => n.type === "image" && n.metadata?.assetId && s.connections.some((e) => e.fromNodeId === tool?.id && e.toNodeId === n.id));
        }, `${name}: no persisted result`);
        const fresh = await browser.newContext({ baseURL: origin });
        try {
            const fileURL = `/api/resources/${child.metadata.storageKey.replace(/^resource:/, "")}/file`;
            assert.ok([401, 403, 404].includes((await fresh.request.get(fileURL)).status()));
            await fresh.addCookies(await ctx.cookies());
            const restored = await fresh.newPage();
            await restored.goto(url, { waitUntil: "domcontentloaded" });
            await restored.locator(`[data-node-id="${child.id}"]`).waitFor({ state: "attached" });
            const { asset } = await read(fresh.request.get(`/api/assets/${child.metadata.assetId}`), "saved result asset");
            assert.equal(asset.data.storageKey, child.metadata.storageKey);
            const response = await fresh.request.get(fileURL);
            assert.ok(response.ok());
            assert.equal(digest(await response.body()), digest(bytes), "download and canvas placement must use identical inputs, roles and settings");
        } finally {
            await fresh.close();
        }
        console.log(`PASS ${name}: ${png.width} x ${png.height} PNG, identical download + persisted asset + fresh-session reopen`);
        await page.close();
    }
    // An interior hole plus a single transparent corner is not an already-removed background.
    const punched = decode(pattern(200, 240, false));
    for (let y = 96; y < 144; y++) for (let x = 84; x < 116; x++) punched.data[(y * punched.width + x) * 4 + 3] = 0;
    punched.data[3] = 0;
    const perforated = await original(ctx, read, 2, Buffer.from(encode(punched)), "image/png");
    const hole = await openCard(env, "AI 抠图", [perforated]);
    const [holeFile] = await Promise.all([hole.page.waitForEvent("download", { timeout: 120000 }), hole.card.getByRole("button", { name: "下载 PNG" }).click()]);
    const { data: alpha } = decode(await readFile(await holeFile.path()), { checkCrc: true });
    assert.ok(alpha[(200 * 24 + 10) * 4 + 3] === 0 && alpha[(200 * 110 + 100) * 4 + 3] === 0 && alpha[(200 * 75 + 100) * 4 + 3] > 220, "an interior hole incorrectly bypassed foreground inference");
    await hole.page.close();
    console.log("PASS AI 抠图: existing interior transparency preserved without treating the opaque outer background as a cutout");
    assert.equal(digest(await (await ctx.request.get(garment.metadata.content)).body()), digest(opaque));
    assert.deepEqual([external, costWrites], [[], []]);
}

// A loopback provider exercises the real task queue and reference transport. Its fixed receipt is NOT a model-quality sample.
export async function checkStudioModels(env, cast = false) {
    const { ctx, origin, read } = env,
        key = "gpt-image-2",
        received = [];
    const result = pattern(180, 180, false);
    let relayError;
    const relay = createServer(async (req, res) => {
        try {
            assert.equal(req.url, "/v1/images/edits");
            const form = await new Response(req, { headers: { "content-type": req.headers["content-type"] } }).formData();
            assert.equal(form.get("model"), key);
            const refs = [];
            for (const [, entry] of form) if (typeof entry !== "string") refs.push(digest(Buffer.from(await entry.arrayBuffer())));
            received.push({ refs, prompt: form.get("prompt") });
            res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ data: [{ b64_json: result.toString("base64") }] }));
        } catch (e) {
            relayError = e;
            res.writeHead(422).end();
        }
    });
    await new Promise((done, fail) => relay.once("error", fail).listen(0, "127.0.0.1", done));
    try {
        const { channel } = await read(
            ctx.request.post("/api/admin/channels", { data: { name: "独立回环", apiFormat: "openai", baseUrl: `http://127.0.0.1:${relay.address().port}/v1`, apiKey: randomBytes(24).toString("hex"), enabled: true } }),
            "loopback channel",
        );
        await read(
            ctx.request.post(`/api/admin/channels/${channel.id}/models`, {
                data: {
                    modelKey: key,
                    providerModelKey: key,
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
                            references: { promptMaxChars: 32000, maxImages: 6, maxImageBytes: 8 * 1024 * 1024 },
                            size: { parameter: "size", values: ["1:1"], default: "1:1", defaultTier: "1k", presets: [{ tier: "1k", ratio: "1:1", size: "1024x1024", width: 1024, height: 1024 }] },
                        },
                    },
                },
            }),
            "image reference model",
        );
        await ctx.route(/^https?:/, (route) => (new URL(route.request().url()).origin === origin ? route.continue() : route.abort()));
        if (cast)
            return await checkLibraryInputs(env, received, () => {
                if (relayError) throw relayError;
            });
        const photos = [pattern(80, 80, false), pattern(91, 90, true), pattern(95, 84, false)],
            originals = [];
        for (const [i, b] of photos.entries()) originals.push(await original(ctx, read, i, b, "image/png"));
        for (const [kind, name, num, count] of [
            ["flatlay", "服装平铺生成", 1, 1],
            ["try-on", "虚拟试穿", 2, 1],
            ["on-model", "平铺转模特", 1, 1],
            ["outfit", "多单品搭配融合", 3, 1],
            ["angles", "多角度商品摄影", 1, 3],
            ["recast", "模特替换", 2, 1],
        ]) {
            const inputs = originals.slice(0, num),
                { page, card, stored, id } = await openCard(env, name, inputs);
            const save = card.getByRole("button", { name: "保存生成草稿" });
            if (num === 2) {
                const consent = card.getByRole("checkbox");
                assert.ok(await save.isDisabled());
                await consent.check();
                const select = card.getByRole("combobox", { name: /^指定/ });
                await select.selectOption(inputs[1].id);
                await select.selectOption(inputs[0].id);
                assert.ok(!(await consent.isChecked()), "changing then restoring input roles must revoke consent");
                await consent.check();
            }
            await save.click();
            await eventually(async () => (await stored()).nodes.find((n) => n.type === `studio-${kind}`)?.metadata.batchTable.rows.length === count, "draft not saved");
            await page.reload({ waitUntil: "domcontentloaded" });
            const config = card.getByRole("button", { name: `配置生成 ${count} 张` }),
                dialog = page.getByRole("dialog", { name: "批量生成设置" });
            await config.click();
            await dialog.getByRole("button", { name: "取消" }).click();
            assert.equal((await read(ctx.request.get(`/api/tasks?projectId=${id}`), "draft must not generate")).length, 0);
            const before = received.length;
            await config.click();
            await dialog.getByRole("button", { name: `开始生成 ${count} 个任务` }).click();
            const done = await eventually(async () => {
                if (relayError) throw relayError;
                const tasks = await read(ctx.request.get(`/api/tasks?projectId=${id}`), "isolated task queue");
                const failed = tasks.find((t) => ["failed", "cancelled"].includes(t.status));
                if (failed) throw Error(`${name}: ${failed.status} (${failed.errorCode || failed.stage})`);
                return tasks.length === count && tasks.every((t) => t.status === "succeeded") && tasks;
            }, `${name} tasks not completed`);
            assert.deepEqual(
                received.slice(before).map((r) => r.refs),
                Array.from({ length: count }, () => photos.slice(0, num).map(digest)),
            );
            assert.equal(new Set(received.slice(before).map((r) => r.prompt)).size, count);
            await eventually(async () => {
                const s = await stored();
                return done.every((t) => s.nodes.some((n) => n.metadata?.taskId === t.id && n.metadata?.storageKey && n.metadata?.assetId));
            }, `${name} completed receipts not linked to assets`);
            console.log(`PASS ${name}: ${num} ordered original(s), ${count} real local queued task(s), returned image assets (loopback, not a live model)`);
            await page.close();
        }
    } finally {
        await new Promise((done) => relay.close(done));
    }
}

// The administrator publishes; a different, ordinary account picks on the canvas. No library or resource API is mocked.
async function checkLibraryInputs(env, received, checkRelay) {
    const { ctx: admin, browser, read, origin } = env;
    const pngs = [pattern(120, 161, false), pattern(131, 172, false), pattern(151, 183, true), pattern(157, 191, true), pattern(149, 103, false)];
    const names = ["试衣人甲", "试衣人乙", "站姿甲", "站姿乙"];
    for (const [i, name] of names.entries()) {
        const file = { name: `sample-${i}.png`, mimeType: "image/png", buffer: pngs[i] };
        const model = i < 2;
        await read(
            admin.request.post(model ? "/api/admin/studio-models/import" : "/api/admin/pose-library/items", {
                multipart: model ? { kind: "figure", name, category: "测试", tags: "[]", consent: "true", enabled: "true", file } : { name, system: "测试", category: "站姿", angle: "正面", file },
            }),
            `publish ${name}`,
        );
    }
    const username = "cast-client",
        password = randomBytes(32).toString("hex");
    const { user } = await read(admin.request.post("/api/admin/users", { data: { username, password, displayName: "画布测试", role: "user", status: "active" } }), "create canvas user");
    const ctx = await browser.newContext({ baseURL: origin, locale: "zh-CN", viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
    try {
        await read(ctx.request.post("/api/auth/login", { data: { username, password } }), "canvas user login");
        assert.equal((await ctx.request.get("/api/ecommerce/studio/models?kind=figure")).status(), 403, "a closed studio must not expose its model library to ordinary accounts");
        await read(admin.request.patch("/api/admin/settings/features", { data: { ecommerceStudioEnabled: true } }), "enable model library only in isolated database");
        await ctx.route(/^https?:/, (route) => (new URL(route.request().url()).origin === origin ? route.continue() : route.abort()));
        const garment = await original(ctx, read, 0, pngs[4], "image/png");
        for (const [name, roles, draft, order] of [
            ["平铺转模特", [2, 0], "保存生成草稿", [[4, 0, 2]]],
            ["虚拟试穿", [0], "保存生成草稿", [[0, 4]]],
            ["模特替换", [0], "保存生成草稿", [[4, 0]]],
            ["姿势裂变", [0, 2], "编排姿势草稿", [[0, 2]]],
            [
                "动作裂变",
                [0, 3, 2],
                "编排动作关键帧",
                [
                    [0, 3],
                    [0, 2],
                ],
            ],
            [
                "一图多模",
                [1, 0],
                "编排模特草稿",
                [
                    [1, 4],
                    [0, 4],
                ],
            ],
            ["模特换装", [0], "框选换装区域", []],
        ]) {
            const edit = name === "模特换装",
                hasGarment = edit || order.flat().includes(4);
            const { page, card, id, stored } = await openCard({ ...env, ctx }, name, hasGarment ? [garment] : [], false);
            page.on("pageerror", (e) => console.error("Canvas UI error:", e.message));
            const pick = async (i) => {
                const model = i < 2;
                await card.getByRole("button", { name: model ? /^从模特库/ : /^从姿势库/ }).click();
                const dialog = page.getByRole("dialog");
                const copy = page.waitForResponse((r) => r.request().method() === "POST" && (model ? r.url().endsWith("/attach") : r.url().endsWith("/pose-library/use")));
                await dialog.getByRole("button", { name: model ? `选用全身模特：${names[i]}` : `选择 ${names[i]} 正面`, exact: true }).click();
                if (!model) await dialog.getByRole("button", { name: "连接到当前节点" }).click();
                const data = await read(copy, "copy from library");
                const resourceId = model ? data.resourceId : data.items[0].resource.id;
                const { resource } = await read(ctx.request.get(`/api/resources/${resourceId}`), "current user's original");
                assert.deepEqual([resource.userId, resource.status, resource.kind], [user.id, "ready", "image"]);
                assert.equal(digest(await (await ctx.request.get(`/api/resources/${resourceId}/file`)).body()), digest(pngs[i]));
                await dialog.waitFor({ state: "hidden" });
                return `resource:${resourceId}`;
            };
            if (name === "平铺转模特") {
                await card.getByRole("button", { name: "从模特库选择" }).click();
                await page
                    .getByRole("dialog")
                    .getByRole("button", { name: `选用全身模特：${names[0]}` })
                    .waitFor()
                    .catch(async (e) => {
                        console.error("Library UI:", await page.locator("[role=dialog], .ant-message, [role=alert], h1").allTextContents());
                        throw e;
                    });
                await page.keyboard.press("Escape");
                await page.getByRole("dialog").waitFor({ state: "hidden" });
                assert.equal((await stored()).connections.length, 0, "cancel must not create a wire");
            }
            for (const i of roles) await pick(i);
            if (hasGarment) await card.getByRole("combobox", { name: edit ? "从画布连接换装原图" : "从画布连接原图" }).selectOption(garment.id);
            if (name === "一图多模") await card.getByRole("combobox", { name: "同款服装原图" }).selectOption(garment.id);
            const save = card.getByRole("button", { name: draft, exact: true });
            const consent = card.getByRole("checkbox");
            if (await consent.count()) {
                assert.ok(await save.isDisabled(), "material consent must not be preselected");
                await consent.check();
                if (edit || name === "虚拟试穿") {
                    await pick(1);
                    assert.ok(!(await consent.isChecked()), "replacing a model must revoke consent");
                    await pick(0);
                    await consent.check();
                }
            }
            const before = received.length;
            await save.click();
            if (edit) {
                const dialog = page.getByRole("dialog");
                await dialog.waitFor();
                assert.equal(await dialog.getByRole("button", { name: /生成/ }).last().isDisabled(), true, "must select a mask, never submit a full image");
                assert.equal((await read(ctx.request.get(`/api/tasks?projectId=${id}`), "mask gate")).length, 0);
                assert.equal(received.length, before);
            } else {
                await eventually(async () => (await stored()).nodes.find((n) => n.title === name)?.metadata?.batchTable?.rows.length === order.length, `${name} draft persistence`);
                await page.reload({ waitUntil: "domcontentloaded" });
                await card.getByRole("button", { name: `配置生成 ${order.length} 张` }).click();
                await page
                    .getByRole("dialog")
                    .getByRole("button", { name: `开始生成 ${order.length} 个任务` })
                    .click();
                await eventually(async () => {
                    checkRelay();
                    const tasks = await read(ctx.request.get(`/api/tasks?projectId=${id}`), "canvas user queue");
                    const fail = tasks.find((t) => t.status === "failed" || t.status === "cancelled");
                    if (fail) throw Error(`${name}: ${fail.status} (${fail.errorCode || fail.stage})`);
                    return tasks.length === order.length && tasks.every((t) => t.status === "succeeded");
                }, `${name}: no successful jobs`);
                assert.deepEqual(
                    received.slice(before).map((r) => r.refs),
                    order.map((row) => row.map((i) => digest(pngs[i]))),
                );
            }
            console.log(`PASS 后台图库 → 普通用户画布 → ${name}: 原件归属/字节、${edit ? "换装蒙版门禁" : `${order.length} 个队列任务和原图顺序`}`);
            await page.close();
        }
    } finally {
        await ctx.close();
    }
}

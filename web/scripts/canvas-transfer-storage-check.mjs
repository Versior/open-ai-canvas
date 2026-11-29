// Start a fresh loopback backend for this test; never accept an existing API or user database.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { basename, dirname, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { decode, encode } from "fast-png";
import { preview } from "vite";
import { prepareTransparentPaste } from "./canvas-transfer-paste-check.mjs";
import { checkStoredLocalEdit } from "./canvas-local-edit-storage-check.mjs";
import { checkCropDelivery } from "./canvas-crop-delivery-check.mjs";
import { checkStudioFiles, checkStudioModels } from "./canvas-commerce-studio-check.mjs";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const serverBin = process.argv[2];
assert.ok(serverBin, "Pass an existing backend executable and use its matching web/dist artifact.");
const cropOnly = process.argv[3] === "--crop-delivery";
const studioFiles = process.argv[3] === "--studio-files",
    cast = process.argv[3] === "--cast",
    studioModels = cast || process.argv[3] === "--studio-models";
assert.ok(process.argv.length === 3 || (process.argv.length === 4 && (cropOnly || studioFiles || studioModels)), "Unknown test mode");
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(resolve(process.env.PLAYWRIGHT_MODULE)).href : "playwright");
const debug = resolve(web, "../.local/project-workbench-debug");
await mkdir(debug, { recursive: true });
const dataDir = await mkdtemp(resolve(debug, "transfer-check-"));
const portProbe = createServer();
await new Promise((done) => portProbe.listen(0, "127.0.0.1", done));
const addr = `127.0.0.1:${portProbe.address().port}`;
await new Promise((done) => portProbe.close(done));
const start = performance.now();
const backend = spawn(resolve(serverBin), [], {
    cwd: resolve(web, "../backend"),
    windowsHide: true,
    stdio: ["ignore", "ignore", "pipe"],
    env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(path|systemroot|windir|temp|tmp|home|userprofile|localappdata)$/i.test(name))),
        ...((cropOnly || studioModels) && { CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS: "127.0.0.1" }),
        GIN_MODE: "release",
        CANVAS_LOG_FORMAT: "json",
        CANVAS_DATABASE_DRIVER: "sqlite",
        CANVAS_BACKEND_DATA_DIR: dataDir,
        CANVAS_BACKEND_ADDR: addr,
    },
});
// Report only known startup milestones, never raw backend logs, SQL or response bodies.
const milestones = new Set(["builtin interior catalog ready", "builtin interior knowledge ready", "builtin ecommerce knowledge ready", "industry taxonomy ready", "backend listening"]);
const elapsed = () => `${((performance.now() - start) / 1000).toFixed(1)}s`;
let stage = "process startup",
    probe = "no response";
const logs = createInterface({ input: backend.stderr, crlfDelay: Infinity });
logs.on("line", (line) => {
    let msg;
    try {
        msg = JSON.parse(line).msg;
    } catch {
        return;
    }
    if (milestones.has(msg)) {
        stage = msg;
        console.log(`Test backend ${elapsed()}: ${stage}`);
    }
});
let browser, frontend;
try {
    await once(backend, "spawn");
    for (;;) {
        if (backend.exitCode !== null || backend.signalCode) throw new Error(`Test backend exited after ${elapsed()}: ${backend.exitCode ?? backend.signalCode}; stage: ${stage}`);
        const res = await fetch(`http://${addr}/api/health/ready`, { signal: AbortSignal.timeout(2000) }).catch((error) => {
            probe = error.cause?.code === "ECONNREFUSED" ? "not listening" : error.name === "TimeoutError" ? "probe timeout" : "connection error";
            return null;
        });
        if (res) {
            probe = `HTTP ${res.status}`;
            if (res.ok) {
                const body = await res.json();
                assert.ok(body.code === 0 && body.data?.ready === true, "Invalid readiness response");
                break;
            }
            await res.body?.cancel();
            assert.equal(res.status, 503, `Unexpected readiness status: ${probe}`);
        }
        if (performance.now() - start >= 90000) throw new Error(`Test backend not ready after ${elapsed()}; stage: ${stage}; probe: ${probe}`);
        await delay(250);
    }
    console.log(`Test backend ready in ${elapsed()} (${probe}).`);
    logs.close();
    backend.stderr.resume();
    frontend = await preview({ root: web, configFile: false, envFile: false, logLevel: "error", preview: { host: "127.0.0.1", port: 0, proxy: { "/api": { target: `http://${addr}`, changeOrigin: true, ws: true } } } });
    const origin = `http://127.0.0.1:${frontend.httpServer.address().port}`;
    browser = await chromium.launch(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: "chrome" });
    const ctx = await browser.newContext({ baseURL: origin, locale: "zh-CN", viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
    const api = ctx.request;
    const read = async (pending, label) => {
        const response = await pending,
            body = await response.json();
        assert.ok(response.ok() && body.code === 0, `${label}: HTTP ${response.status()} code ${body.code}`);
        return body.data;
    };
    assert.equal((await read(api.get("/api/auth/settings"), "fresh database")).firstUser, true);
    await read(api.post("/api/auth/register", { data: { username: "transfer-check", password: randomBytes(32).toString("hex"), acceptedTerms: true } }), "local test session");
    if (studioFiles) await checkStudioFiles({ browser, ctx, origin, read });
    else if (studioModels) await checkStudioModels({ browser, ctx, origin, read }, cast);
    else if (cropOnly) await checkCropDelivery({ browser, ctx, origin, read });
    else await checkWithoutModel({ browser, ctx, api, origin, read });
} finally {
    try {
        await browser?.close();
    } finally {
        try {
            await frontend?.close();
        } finally {
            if (backend.pid && backend.exitCode === null && backend.signalCode === null) {
                const exited = once(backend, "exit");
                backend.kill();
                await exited;
            }
            const testDir = await realpath(dataDir);
            assert.equal(dirname(testDir), await realpath(debug));
            assert.equal(basename(testDir), basename(dataDir));
            await rm(testDir, { recursive: true, maxRetries: 3 });
        }
    }
}

async function checkWithoutModel({ browser, ctx, api, origin, read }) {
    const costWrites = [];
    const localOnly = (route) => {
        const request = route.request(),
            url = new URL(request.url());
        if (url.origin !== origin) return route.abort();
        if (request.method() !== "GET" && /^\/api\/(?:tasks|ai|wallet|billing|.*quote)(?:\/|$)/.test(url.pathname)) {
            costWrites.push(url.pathname);
            return route.abort();
        }
        return route.continue();
    };
    await ctx.route(/^https?:/, localOnly);
    const w = 160,
        h = 96,
        base = new Uint8Array(w * h * 4),
        stamp = new Uint8Array(32 * 32 * 4);
    for (let i = 0; i < w * h; i++) base.set([13, 121, 79, [0, 9, 255][i % 3]], i * 4);
    for (let y = 1; y < 31; y++) for (let x = 1; x < 31; x++) stamp.set([224, 137, 18, 255], (y * 32 + x) * 4);
    const project = `/api/canvas-projects/${randomUUID()}`;
    const inputs = [];
    for (const [nodeId, title, width, height, data, x] of [
        ["paste-target", "商品底图", w, h, base, 180],
        ["paste-source", "透明商品", 32, 32, stamp, 2200],
    ]) {
        const bytes = Buffer.from(encode({ width, height, channels: 4, data }));
        const { resource } = await read(api.post("/api/resources", { multipart: { kind: "image", width: String(width), height: String(height), file: { name: `${nodeId}.png`, mimeType: "image/png", buffer: bytes } } }), "original upload");
        const url = `/api/resources/${resource.id}/file`,
            storageKey = `resource:${resource.id}`,
            assetId = randomUUID(),
            date = new Date().toISOString();
        await read(
            api.put(`/api/assets/${assetId}`, {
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
                        data: { storageKey, dataUrl: url, mimeType: "image/png", bytes: bytes.length, width, height },
                    },
                },
            }),
            "original asset",
        );
        inputs.push({
            url,
            bytes,
            node: { id: nodeId, type: "image", title, position: { x, y: 140 }, width: 320, height: (320 * height) / width, metadata: { assetId, storageKey, content: url, naturalWidth: width, naturalHeight: height, manualSize: true } },
        });
    }
    await read(api.patch(`${project}/operations`, { data: { mutationId: randomUUID(), operations: [{ type: "create_canvas", patch: { title: "透明贴入联调" } }, ...inputs.map(({ node }) => ({ type: "create_node", node }))] } }), "project creation");
    const page = await ctx.newPage();
    const projectUrl = `${origin}/canvas/${project.split("/").pop()}`;
    const { dialog, paste } = await prepareTransparentPaste(page, projectUrl);
    await paste.click();
    await dialog.waitFor({ state: "hidden", timeout: 20000 });
    let saved, result;
    for (let i = 0; i < 80; i++) {
        ({ project: saved } = await read(api.get(project), "reopen saved project"));
        result = saved.nodes.find((n) => n.metadata?.transferNodeId);
        if (result?.metadata.assetId && saved.connections.some((c) => c.fromNodeId === result.metadata.transferNodeId && c.toNodeId === result.id)) break;
        await delay(200);
    }
    assert.equal(saved.nodes.length, 4);
    assert.equal(saved.connections.length, 3);
    assert.equal(result.title, "贴入 · 透明商品");
    assert.ok(saved.connections.some((c) => c.fromNodeId === result.metadata.transferNodeId && c.toNodeId === result.id));
    const { asset } = await read(api.get(`/api/assets/${result.metadata.assetId}`), "saved result asset");
    assert.equal(asset.data.storageKey, result.metadata.storageKey);
    const resourceId = asset.data.storageKey.replace(/^resource:/, ""),
        file = `/api/resources/${resourceId}/file`;
    const fetched = await api.get(file);
    assert.equal(fetched.status(), 200);
    const png = decode(await fetched.body(), { checkCrc: true });
    const expected = base.slice();
    let placed = 0;
    for (let y = 17; y < 47; y++)
        for (let x = 17; x < 47; x++)
            if (!(x >= 24 && x < 36 && y >= 24 && y < 36)) {
                expected.set([224, 137, 18, 255], (y * w + x) * 4);
                placed++;
            }
    assert.deepEqual([png.width, png.height, png.channels, png.depth], [w, h, 4, 8]);
    assert.ok(Buffer.from(png.data).equals(expected), "stored PNG must preserve all four sample channels");
    for (const { url, bytes } of inputs) assert.ok((await (await api.get(url)).body()).equals(bytes), "original bytes changed");
    const fresh = await browser.newContext({ baseURL: origin });
    await fresh.route(/^https?:/, localOnly);
    assert.ok([401, 403, 404].includes((await fresh.request.get(file)).status()), "private PNG must not be readable anonymously");
    await fresh.addCookies(await ctx.cookies());
    const reopened = await fresh.newPage();
    await reopened.goto(projectUrl);
    await reopened.getByRole("region", { name: "万物迁移工作区" }).waitFor();
    assert.equal(await reopened.getByRole("region", { name: "万物迁移工作区" }).getByRole("checkbox").isChecked(), false);
    const { project: reopenedProject } = await read(fresh.request.get(project), "saved project in fresh session");
    assert.ok(reopenedProject.connections.some((c) => c.fromNodeId === result.metadata.transferNodeId && c.toNodeId === result.id));
    const reopenedResult = reopenedProject.nodes.find((n) => n.id === result.id);
    assert.equal(reopenedResult?.metadata.storageKey, `resource:${resourceId}`);
    const restored = await fresh.request.get(file);
    assert.equal(restored.status(), 200);
    assert.ok((await restored.body()).equals(await fetched.body()), "fresh session must retrieve the identical private PNG");
    assert.deepEqual(costWrites, []);
    console.log(`PASS Chrome production build + real Go/SQLite/local files: two originals unchanged, one linked private PNG in a fresh browser context; ${placed} placed, ${w * h - placed} untouched RGBA pixels, no model requests.`);
    await fresh.close();
    await page.close();
    await checkStoredLocalEdit({ browser, ctx, origin, read, localOnly });
    assert.deepEqual(costWrites, []);
}

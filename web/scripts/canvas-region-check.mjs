// Run against the existing frontend on loopback. Only HTTP fixtures are substituted;
// the router, project, image toolbar, pointer selection and editor are real.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { unzipSync } from "fflate";
import { checkPairedRegionEdit, interceptStrictRequests } from "./canvas-try-on-check.mjs";
import { checkTransparentTransfer } from "./canvas-transfer-paste-check.mjs";
import { checkPrintVector } from "./canvas-print-vector-check.mjs";
import { checkLocalEdit, checkLocalCatalogDraft } from "./canvas-local-edit-check.mjs";
import { checkImageToolbar } from "./canvas-toolbar-region-check.mjs";
import { checkActionVariation } from "./canvas-action-variation-check.mjs";
import { checkCreationZoom, checkFunctionOverview, checkImageSettingsMatrix, checkPalette } from "./canvas-palette-check.mjs";
import { checkCanvasTheme } from "./canvas-theme-check.mjs";
import { checkPrintEdges } from "./canvas-print-edge-check.mjs";
import { checkPrintHandoff } from "./canvas-print-handoff-check.mjs";
import { addFunctionNode } from "./canvas-function-library.mjs";
import { checkBatchCellAlignment, checkBatchTableWiring, checkFunctionCard, checkStoryboardTableOrder, checkStudioDirectOrder } from "./canvas-function-card-check.mjs";
import { checkMediaCards } from "./canvas-media-card-check.mjs";
import { checkPngUtilities } from "./canvas-png-utilities-check.mjs";

const origin = new URL(process.argv[2] || "http://127.0.0.1:3000").origin;
assert.equal(new URL(origin).hostname, "127.0.0.1");
const entry = await fetch(origin, { redirect: "error", signal: AbortSignal.timeout(5000) });
assert.ok(entry.ok, `预览入口返回 HTTP ${entry.status}`);
const index = await entry.text();
const vite = index.includes("/@vite/client");
assert.ok(vite ? process.env.CANVAS_REGION_VITE === "1" : /<script\b(?=[^>]*\btype=["']module["'])[^>]*\bsrc=["']\/assets\/[^"']+\.js["']/i.test(index), "需要现有前端。验证本机 Vite 时请设置 CANVAS_REGION_VITE=1。");
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(resolve(process.env.PLAYWRIGHT_MODULE)).href : "playwright");
const launchOptions = {
    ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: "chrome" }),
    args: [
        "--no-sandbox",
        "--disable-gpu",
        "--disable-software-rasterizer",
        "--disable-dev-shm-usage",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-networking",
        "--disable-component-update",
        "--disable-features=OptimizationHints,MediaRouter",
    ],
};
const persistentRoot = process.env.PLAYWRIGHT_USER_DATA_DIR;
const contexts = [];
const browser = process.env.PLAYWRIGHT_CDP_URL
    ? await chromium.connectOverCDP(process.env.PLAYWRIGHT_CDP_URL)
    : persistentRoot
      ? {
            newContext: async (options = {}) => {
                const context = await chromium.launchPersistentContext(resolve(persistentRoot, `context-${contexts.length}`), { ...launchOptions, ...options, timeout: 30000 });
                contexts.push(context);
                return context;
            },
            close: async () => Promise.all(contexts.map((context) => context.close())),
        }
      : await chromium.launch(launchOptions);
// Chrome's download manager may fetch an attachment outside Playwright's page routing.
// Serve the bytes from a real loopback media origin rather than Vite's index.html fallback.
const files = new Map();
const media = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const body = files.get(url.pathname.slice(1));
    if (!body || req.method !== "GET") return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": "image/png", "Access-Control-Allow-Origin": origin, "Cache-Control": "no-store", ...(url.searchParams.has("download") ? { "Content-Disposition": 'attachment; filename="print.png"' } : {}) });
    res.end(body);
});
async function waitForSave(check, message) {
    const deadline = Date.now() + 15000;
    while (!check() && Date.now() < deadline) await new Promise((done) => setTimeout(done, 100));
    assert.ok(check(), message);
}
async function downloadPNG(page, button) {
    const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
    assert.match(download.suggestedFilename(), /\.png$/i);
    const bytes = await readFile(await download.path());
    assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    return bytes;
}
async function runChecks() {
    await new Promise((done) => media.listen(0, "127.0.0.1", done));
    const mediaOrigin = `http://127.0.0.1:${media.address().port}`;
    const contextOptions = { viewport: { width: 1440, height: 900 }, locale: "zh-CN", serviceWorkers: "block" };
    let context = await browser.newContext(contextOptions);
    let page = await context.newPage();
    const pageErrors = [];
    function observe(page) {
        page.setDefaultTimeout(15000);
        page.on("pageerror", (err) => pageErrors.push(err.message));
    }
    observe(page);
    const image = await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = 640;
        canvas.height = 360;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#cadaec";
        ctx.fillRect(0, 0, 640, 360);
        ctx.fillStyle = "#304567";
        ctx.fillRect(200, 170, 140, 175);
        // Four distinct corner marks outside the print crop reveal any clipping/flip in SKU exports.
        for (const [x, y, color] of [
            [0, 0, "#ff0000"],
            [628, 0, "#00ff00"],
            [0, 348, "#0000ff"],
            [628, 348, "#ff00ff"],
        ]) {
            ctx.fillStyle = color;
            ctx.fillRect(x, y, 12, 12);
        }
        ctx.clearRect(20, 20, 12, 12);
        return canvas.toDataURL("image/png").split(",")[1];
    });
    const date = new Date().toISOString();
    const savedId = "print-output";
    const sourceId = "print-source";
    files.set(sourceId, Buffer.from(image, "base64"));
    const uploadKeys = [];
    const accesses = [];
    const asset = {
        id: "region-sample",
        kind: "image",
        title: "裤装样片",
        coverUrl: `${origin}/__sample.png`,
        tags: [],
        createdAt: date,
        updatedAt: date,
        status: "confirmed",
        category: "material",
        data: { dataUrl: `${origin}/__sample.png`, width: 640, height: 360, mimeType: "image/png", bytes: Buffer.from(image, "base64").length },
    };
    const project = {
        id: "region-check",
        title: "局改验收",
        revision: 1,
        createdAt: date,
        updatedAt: date,
        nodes: [
            {
                id: "source",
                type: "image",
                title: "裤装样片",
                position: { x: 180, y: 140 },
                width: 320,
                height: 180,
                metadata: { assetId: asset.id, storageKey: `resource:${sourceId}`, content: `${origin}/__sample.png`, naturalWidth: 640, naturalHeight: 360, manualSize: true },
            },
        ],
        connections: [],
        chatSessions: [],
        activeChatId: null,
        viewport: { x: 120, y: 145, k: 1 },
    };
    const unexpected = [];
    const receipts = new Map();
    const poses = ["侧身", "回望"].map((name, i) => ({ key: `p${i}`, name, system: "测试图库", category: "站姿", items: [{ id: `pose-${i}`, angle: "正面", width: 640, height: 360, version: 1 }] }));
    const poseCopies = [];
    const fashionAssets = new Map(["pose-check", "multi-check"].map((id) => [id, new Map([[asset.id, asset]])]));
    const fixture =
        (project, sourceAsset = asset) =>
        async (route) => {
            const req = route.request();
            const url = new URL(req.url());
            if (url.origin === mediaOrigin) return route.continue();
            if (url.origin !== origin) return route.abort();
            const path = url.pathname;
            if (path === "/__sample.png") return route.fulfill({ contentType: "image/png", body: Buffer.from(image, "base64") });
            if (!path.startsWith("/api/")) return route.continue();
            const projectAssets = fashionAssets.get(project.id);
            let data;
            if (path === "/api/auth/session") data = { user: { id: "region-tester", username: "region-tester", role: "user", status: "active" } };
            else if (path === `/api/canvas-projects/${project.id}` && req.method() === "GET") data = { project };
            else if (path === "/api/user-data/snapshot") data = { projects: [project], assets: [sourceAsset], folders: [] };
            else if (projectAssets && path === "/api/assets/batch" && req.method() === "POST") data = { assets: req.postDataJSON().ids.flatMap((id) => (projectAssets.has(id) ? [projectAssets.get(id)] : [])) };
            else if (projectAssets && /^\/api\/assets\/[^/]+$/.test(path) && ["GET", "PUT"].includes(req.method())) {
                const id = decodeURIComponent(path.split("/").pop());
                if (req.method() === "PUT") {
                    const input = req.postDataJSON().asset;
                    assert.equal(input.id, id);
                    assert.match(input.data.storageKey, project.id === "transfer-paste-check" ? /^resource:transfer-png$/ : project.id === "pose-check" ? /^resource:pose-[01]$/ : /^resource:(model-[ab]|new-portrait)$/);
                    projectAssets.set(id, input);
                }
                if (!projectAssets.has(id)) return route.fulfill({ status: 404, json: { code: 404, msg: "素材不存在" } });
                data = { asset: projectAssets.get(id) };
            } else if (path === `/api/assets/${sourceAsset.id}`) data = { asset: sourceAsset };
            else if (/^\/api\/assets\/[^/]+$/.test(path) && req.method() === "GET") return route.fulfill({ status: 404, json: { code: 404, msg: "素材不存在" } });
            else if (/^\/api\/assets\/[^/]+$/.test(path) && req.method() === "PUT") {
                const input = req.postDataJSON().asset;
                assert.equal(input.id, decodeURIComponent(path.split("/").pop()));
                data = { asset: input };
            } else if (path === "/api/assets/batch") data = { assets: [sourceAsset] };
            else if (path === "/api/pose-library/poses") data = { poses, total: 2, page: 1, pageSize: 24, facets: { systems: [{ name: "测试图库", count: 2 }], categories: [], angles: [] } };
            else if (/^\/api\/pose-library\/items\/pose-[01]\/(thumb|image)$/.test(path)) return route.fulfill({ contentType: "image/png", body: files.get(sourceId) });
            else if (path === "/api/pose-library/use" && req.method() === "POST") {
                const { ids } = req.postDataJSON();
                poseCopies.push(ids);
                data = {
                    items: ids.map((id) => {
                        const pose = poses.find((p) => p.items[0].id === id);
                        assert.ok(pose);
                        files.set(id, files.get(sourceId));
                        return { itemId: id, name: pose.name, angle: "正面", category: "站姿", resource: { id, kind: "image", mimeType: "image/png", size: files.get(id).length, width: 640, height: 360 } };
                    }),
                };
            } else if (path === "/api/resources/access" && req.method() === "POST") {
                data = {
                    items: req.postDataJSON().map(({ resourceId, purpose, variant }) => {
                        accesses.push({ resourceId, purpose, variant });
                        return files.has(resourceId)
                            ? {
                                  resourceId,
                                  access: {
                                      resourceId,
                                      requestedVariant: variant,
                                      actualVariant: "original",
                                      url: `${mediaOrigin}/${resourceId}${purpose === "download" ? "?download" : ""}`,
                                      delivery: "origin",
                                      issuedAt: date,
                                      refreshAt: new Date(Date.now() + 60000).toISOString(),
                                      revision: "1",
                                  },
                              }
                            : { resourceId, error: { msg: "资源不存在" } };
                    }),
                };
            } else if (path === "/api/resources" && req.method() === "POST") {
                const form = await new Response(req.postDataBuffer(), { headers: { "Content-Type": req.headers()["content-type"] } }).formData();
                const file = form.get("file");
                assert.equal(file.type, "image/png");
                assert.deepEqual([form.get("kind"), form.get("width"), form.get("height")], ["image", "360", "360"]);
                uploadKeys.push(req.headers()["x-idempotency-key"]);
                if (uploadKeys.length === 1) return route.fulfill({ status: 503, json: { code: 503, msg: "成品存储暂不可用" } });
                files.set(savedId, Buffer.from(await file.arrayBuffer()));
                data = { resource: { id: savedId, kind: "image", status: "ready", mimeType: file.type, size: file.size, width: 360, height: 360 } };
            } else if (path === "/api/tasks" && req.method() === "GET") data = [];
            else if (path === "/api/model-catalog/quote" && req.method() === "POST") data = { quote: { amountMicrocredits: 1, quantity: 1, billingMode: "fixed_request", estimated: true } };
            else if (path === "/api/traffic/events") data = { accepted: req.postDataJSON().events.length };
            else if (path === `/api/canvas-projects/${project.id}/sync-status`) data = { revision: project.revision, leases: [], serverTime: date };
            else if (path === `/api/canvas-projects/${project.id}/operations` && req.method() === "PATCH") {
                const { operations, mutationId } = req.postDataJSON();
                const receiptKey = `${project.id}:${mutationId}`;
                if (receipts.has(receiptKey)) return route.fulfill({ json: { code: 0, msg: "", data: receipts.get(receiptKey) } });
                for (const op of operations) {
                    if (op.type === "create_node") {
                        const existing = project.nodes.find((n) => n.id === op.node.id);
                        if (!existing) project.nodes.push(op.node);
                        else {
                            const { updatedAt: _old, ...before } = existing,
                                { updatedAt: _new, ...after } = op.node;
                            assert.deepEqual(before, after, "conflicting explicit create_node");
                        }
                    } else if (op.type === "remove_node") {
                        project.nodes = project.nodes.filter((n) => n.id !== op.id);
                        project.connections = project.connections.filter((c) => c.fromNodeId !== op.id && c.toNodeId !== op.id);
                    } else if (op.type === "patch_node") {
                        const node = project.nodes.find((n) => n.id === op.id);
                        assert.ok(node, "patch must target an existing node");
                        for (const [path, value] of Object.entries(op.patch)) {
                            const keys = path.split(".");
                            const last = keys.pop();
                            const parent = keys.reduce((at, key) => (at[key] ??= {}), node);
                            if (value === null) delete parent[last];
                            else parent[last] = value;
                        }
                    } else if (op.type === "create_connection") {
                        assert.ok(
                            [op.connection.fromNodeId, op.connection.toNodeId].every((id) => project.nodes.some((n) => n.id === id)),
                            "both ends must exist",
                        );
                        if (!project.connections.some((c) => c.id === op.connection.id)) project.connections.push(op.connection);
                    } else if (op.type === "remove_connection") project.connections = project.connections.filter((c) => c.id !== op.id);
                    else if (op.type === "set_field" && ["activeChatId", "chatSessions", "kind", "appearance", "backgroundMode", "showImageInfo", "starterMode", "previsScenes", "timeline", "projectId", "title"].includes(op.field))
                        project[op.field] = op.value;
                    else unexpected.push(`unexpected project operation ${op.type}`);
                }
                data = { mutationId, project: { id: project.id, updatedAt: date, revision: ++project.revision } };
                receipts.set(receiptKey, data);
            } else if (path === "/api/model-catalog")
                data = {
                    source: "system",
                    logicalModels: [],
                    channels: /^(pose|multi)-check/.test(project.id)
                        ? [
                              {
                                  id: "local-fixture",
                                  name: "本地测试",
                                  displayName: "本地测试",
                                  models: [{ id: "fixture-image", modelKey: "gpt-image-2", displayName: "本地图片测试型号", capability: "image", available: true, priceTiers: [], pricingMode: "fixed_request" }],
                              },
                          ]
                        : [],
                };
            else if (req.method() === "GET") data = { items: [], assets: [], folders: [], projects: [], tasks: [], plugins: [] };
            else {
                unexpected.push(`${req.method()} ${path}`);
                return route.abort();
            }
            return route.fulfill({ json: { code: 0, msg: "", data } });
        };
    const checkMode = process.argv[3];
    if (checkMode === "function-task-details") {
        const id = "function-task-details";
        const samples = [
            { id: "marked", status: "failed", origin: { functionResultKind: "studio-hero" } },
            { id: "legacy", status: "queued", origin: { batchRootId: "legacy-root" } },
            { id: "ordinary", status: "running", origin: {} },
        ];
        const tasks = samples.map(({ id: sample, status }) => ({
            id: `task-${sample}`,
            projectId: id,
            type: "canvas_image",
            status,
            prompt: `${sample} 任务提示词测试文本`,
            model: "gpt-image-2",
            inputJson: JSON.stringify({ config: { size: "1024x1024", count: 1 } }),
            error: status === "failed" ? "上游样片生成失败" : undefined,
            attempts: 1,
            createdAt: date,
            updatedAt: date,
        }));
        const original = project.nodes[0];
        const draft = {
            ...project,
            id,
            nodes: samples.map(({ id: sample, status, origin }, i) => ({
                ...original,
                id: sample,
                title: sample,
                position: { x: 148 + i * 450, y: 160 },
                height: 300,
                metadata: { status: status === "failed" ? "error" : "loading", taskId: tasks[i].id, taskStatus: status, prompt: `${sample} 节点提示词测试文本`, ...origin },
            })),
        };
        draft.nodes.push({
            ...original,
            id: "legacy-root",
            title: "旧批次",
            position: { x: 600, y: 550 },
            metadata: { ...original.metadata, isBatchRoot: true, imageBatchExpanded: true, batchChildIds: ["legacy"], batchSourceNodeId: "old-table", batchRowId: "old-row" },
        });
        await context.route(/^https?:/, fixture(draft));
        await context.route(
            (url) => url.origin === origin && (url.pathname === "/api/tasks" || url.pathname.startsWith("/api/tasks/")),
            (route) => {
                const req = route.request();
                if (req.method() !== "GET") return route.fallback();
                const url = new URL(req.url());
                const [, taskId, logs] = url.pathname.slice("/api/".length).split("/");
                const task = tasks.find((item) => item.id === taskId);
                const data = url.pathname === "/api/tasks" ? tasks.filter((item) => !url.searchParams.has("activeOnly") || item.status !== "failed") : task && (logs === "logs" ? [{ level: "info", message: "调度回执已核对", createdAt: date }] : task);
                return data ? route.fulfill({ json: { code: 0, msg: "", data } }) : route.fallback();
            },
        );
        await page.goto(`${origin}/canvas/${draft.id}`, { waitUntil: "domcontentloaded" });
        const dialog = page.getByRole("dialog", { name: "任务详情" });
        const detailPrompts = [];
        for (const [i, task] of tasks.entries()) {
            const node = page.locator(`[data-node-id="${samples[i].id}"]`);
            await node.getByRole("button", { name: "查看详情" }).click();
            await dialog.getByText("1024x1024", { exact: true }).waitFor();
            await dialog.getByText(/调度回执已核对/).waitFor();
            await dialog.getByText(task.id, { exact: true }).waitFor();
            assert.equal(await dialog.getByText("提示词", { exact: true }).isVisible(), samples[i].id === "ordinary");
            detailPrompts.push(await dialog.getByText(task.prompt, { exact: true }).isVisible());
            await page.keyboard.press("Escape");
            await dialog.waitFor({ state: "hidden" });
        }
        const menu = page.getByRole("navigation", { name: "画布左侧菜单" });
        const panel = page.locator("#canvas-workspace-details");
        const panelPrompts = [];
        for (const label of ["任务", "历史"]) {
            await menu.getByRole("button", { name: label, exact: true }).click();
            await panel.getByText(tasks[2].prompt, { exact: true }).waitFor();
            await panel.locator('button[aria-expanded="false"]').filter({ hasText: "排队中" }).click();
            await panel.getByText("当前阶段", { exact: true }).waitFor();
            assert.equal(await panel.getByTitle("画布生图", { exact: true }).count(), label === "任务" ? 1 : 2);
            assert.equal(await panel.getByText("提示词", { exact: true }).count(), 0);
            panelPrompts.push(await Promise.all(tasks.map(async (task) => (await panel.getByText(task.prompt, { exact: true }).count()) > 0 || (await panel.getByTitle(new RegExp(task.prompt)).count()) > 0)));
        }
        assert.deepEqual(
            { detailPrompts, panelPrompts },
            {
                detailPrompts: [false, false, true],
                panelPrompts: [
                    [false, false, true],
                    [false, false, true],
                ],
            },
        );
        assert.deepEqual(unexpected, []);
        assert.deepEqual(pageErrors, []);
        console.log("PASS Chrome: canvas task details, active list and history suppress prompts for marked and legacy function images. Ordinary image prompts and task diagnostics are visible.");
        return;
    }
    if (checkMode === "function-search") {
        const imageNode = project.nodes[0];
        const internal = "旧批次内部校验词";
        const storedCopyPrompt = "旧副本内部校验词";
        const versionPrompt = "印花历史内部校验词";
        const ordinary = "普通图片校验词";
        const oldPrint = "print-archive";
        files.set(oldPrint, files.get(sourceId));
        const draft = {
            ...project,
            nodes: [
                { ...imageNode, id: "search-root", title: "旧批次", metadata: { ...imageNode.metadata, batchSourceNodeId: "old-table", batchRowId: "old-row", batchChildIds: ["search-child"] } },
                { ...imageNode, id: "search-child", title: "旧批次成品", metadata: { ...imageNode.metadata, batchRootId: "search-root", prompt: internal } },
                { ...imageNode, id: "search-ordinary", title: "普通图片", metadata: { ...imageNode.metadata, prompt: ordinary } },
                { ...imageNode, id: "stored-copy", title: "已保存的旧副本", metadata: { ...imageNode.metadata, copiedFromNodeId: "search-child", prompt: storedCopyPrompt } },
                { ...imageNode, id: "print-tool", type: "print-extraction", title: "印花工具", position: { x: 600, y: 550 }, metadata: {} },
                {
                    ...imageNode,
                    id: "print-result",
                    title: "旧印花成品",
                    position: { x: 600, y: 140 },
                    metadata: {
                        ...imageNode.metadata,
                        copiedFromNodeId: "print-tool",
                        mimeType: "image/png",
                        mediaVersions: [{ id: "print-v1", number: 1, createdAt: date, source: "generate", media: { storageKey: `resource:${oldPrint}`, content: `${mediaOrigin}/${oldPrint}` }, generation: { prompt: versionPrompt } }],
                    },
                },
            ],
            connections: [],
        };
        await context.route(/^https?:/, fixture(draft));
        await page.goto(`${origin}/canvas/${draft.id}`, { waitUntil: "domcontentloaded" });
        await page.locator('[data-node-id="search-ordinary"]').waitFor();
        await page.keyboard.press("Control+f");
        const dialog = page.getByRole("dialog", { name: "搜索画布节点" });
        const search = dialog.getByRole("textbox");
        await search.fill("已保存的旧副本");
        const legacyCopy = dialog.getByRole("option").filter({ hasText: "已保存的旧副本" });
        await legacyCopy.waitFor();
        assert.equal(await legacyCopy.getByTitle(storedCopyPrompt, { exact: true }).count(), 0, "读取已有副本时应隐藏内部提示词");
        await search.fill("旧批次成品");
        const result = dialog.getByRole("option").filter({ hasText: "旧批次成品" });
        await result.waitFor();
        assert.ok(!(await result.innerText()).includes(internal));
        assert.equal(await result.getByTitle(internal, { exact: true }).count(), 0);
        await search.press("Enter");
        await dialog.waitFor({ state: "hidden" });
        await page.keyboard.press("Control+c");
        await page.keyboard.press("Control+v");
        const copied = () => draft.nodes.find((node) => node.id !== "stored-copy" && node.metadata?.copiedFromNodeId === "search-child");
        await waitForSave(() => copied(), "剪贴板应保存独立的旧批次子图副本");
        assert.equal(copied().metadata.functionResultKind, "batch-table");
        assert.equal(copied().metadata.batchRootId, undefined);

        await page
            .locator('[data-node-id="print-result"]')
            .getByRole("button", { name: /打开版本历史/ })
            .click();
        await page.getByRole("button", { name: "另存为新节点", exact: true }).click();
        const extracted = () => draft.nodes.find((node) => node.metadata?.copiedFromNodeId === "print-result");
        await waitForSave(() => extracted(), "历史版本应保存为独立节点");
        assert.equal(extracted().metadata.functionResultKind, "print-extraction");
        assert.equal(extracted().metadata.storageKey, `resource:${oldPrint}`);

        await page.reload({ waitUntil: "domcontentloaded" });
        await page.locator('[data-node-id="search-ordinary"]').waitFor();
        await page.keyboard.press("Control+f");
        await search.fill(internal);
        await dialog.getByText("没有匹配节点", { exact: true }).waitFor();
        await search.fill(storedCopyPrompt);
        await dialog.getByText("没有匹配节点", { exact: true }).waitFor();
        await search.fill(versionPrompt);
        await dialog.getByText("没有匹配节点", { exact: true }).waitFor();
        await search.fill(ordinary);
        await dialog.getByRole("option").getByTitle(ordinary, { exact: true }).waitFor();
        assert.deepEqual(unexpected, []);
        assert.deepEqual(pageErrors, []);
        console.log("PASS Chrome: a copied legacy batch image and a saved print version retain their origins after reload. Their prompts stay hidden in search and ordinary prompts stay searchable.");
        return;
    }
    if (["image-settings", "studio-order", "studio-lost-retry", "studio-billing-review", "batch-storyboard-order", "batch-cell-layout", "batch-table-wiring"].includes(checkMode)) {
        if (checkMode === "batch-table-wiring") await checkBatchTableWiring({ browser, contextOptions, origin, project, fixture, observe, waitForSave, files, sourceId });
        else if (checkMode === "batch-cell-layout") await checkBatchCellAlignment({ browser, contextOptions, origin, project, fixture, observe });
        else if (checkMode === "image-settings") await checkImageSettingsMatrix({ browser, contextOptions, origin, project, fixture, observe });
        else if (checkMode === "batch-storyboard-order") await checkStoryboardTableOrder({ page, context, origin, project, fixture, waitForSave, sourceId });
        else await checkStudioDirectOrder({ page, context, origin, project, fixture, waitForSave, sourceId, files, taskScenario: checkMode === "studio-order" ? undefined : checkMode });
        assert.deepEqual(unexpected, []);
        assert.deepEqual(pageErrors, []);
        return;
    }
    const deliveryInputs = { contextOptions, fixture, project, asset, date, mediaOrigin, sourceId, image, observe, accesses, uploadKeys, unexpected, pageErrors, savedId };
    if (["print-delivery", "delivery", "detail-order"].includes(checkMode)) {
        await context.route(/^https?:/, fixture(project));
        const detailRequests = checkMode === "detail-order" ? (await interceptStrictRequests(context, origin, 1)).tasks : undefined;
        await page.goto(`${origin}/canvas/${project.id}`, { waitUntil: "domcontentloaded" });
        const check = checkMode === "print-delivery" ? checkLocalPrintDelivery : checkFileDelivery;
        await check({ ...deliveryInputs, page, context, detailRequests });
        assert.deepEqual(unexpected, []);
        assert.deepEqual(pageErrors, []);
        return;
    }
    if (checkMode === "theme") {
        await checkCanvasTheme({ browser, contextOptions, origin, fixture, project });
        assert.deepEqual(unexpected, []);
        return;
    }
    if (checkMode === "function-overview") {
        await checkFunctionOverview({ browser, contextOptions, origin, fixture, project });
        assert.deepEqual(unexpected, []);
        return;
    }
    if (checkMode === "creation-zoom") {
        await checkCreationZoom({ browser, contextOptions, origin, fixture, project, waitForSave });
        assert.deepEqual(unexpected, []);
        return;
    }
    if (checkMode === "live-catalog") {
        await checkLocalCatalogDraft({ page, context, origin, project, asset, fixture, waitForSave });
        assert.deepEqual(unexpected, []);
        assert.deepEqual(pageErrors, []);
        return;
    }
    if (checkMode === "action") {
        await checkActionVariation({ page, context, browser, contextOptions, origin, mediaOrigin, files, project, asset, sourceId, fixture, fashionAssets, waitForSave });
        assert.deepEqual(unexpected, []);
        assert.deepEqual(pageErrors, []);
        return;
    }
    if (checkMode === "fashion-direct") {
        await checkFashionEntries();
        return;
    }
    if (!checkMode || checkMode === "toolbar") {
        await checkImageToolbar({ browser, contextOptions, observe, origin, files, project, asset, sourceId, fixture, waitForSave });
        assert.deepEqual(unexpected, []);
        assert.deepEqual(pageErrors, []);
        if (checkMode === "toolbar") return;
    }
    if (checkMode === "media") {
        await checkMediaCards({ page, context, browser, origin, project, fixture, files, waitForSave });
        assert.deepEqual(pageErrors, []);
        assert.deepEqual(unexpected, []);
        return;
    }
    if (checkMode === "utilities") {
        await checkPngUtilities({ page, context, browser, contextOptions, observe, origin, mediaOrigin, files, project, asset, fixture, accesses, uploadKeys, waitForSave });
        assert.deepEqual(unexpected, []);
        assert.deepEqual(pageErrors, []);
        return;
    }
    if (checkMode === "card" || checkMode === "card-layout") {
        await checkFunctionCard({ page, context, browser, contextOptions, observe, origin, project, fixture, waitForSave, layoutOnly: checkMode === "card-layout" });
        assert.deepEqual(unexpected, []);
        assert.deepEqual(pageErrors, []);
        return;
    }
    if (["local", "large", "crop"].includes(checkMode)) {
        await checkLocalEdit({ page, context, origin, files, project, asset, sourceId, fixture, waitForSave }, checkMode);
        assert.deepEqual(unexpected, []);
        assert.deepEqual(pageErrors, []);
        return;
    }
    if (!["palette", "paired", "transfer"].includes(checkMode)) {
        const cutout = checkMode === "cutout-paste";
        const opaque = cutout || checkMode === "opaque-paste";
        const wideGamutTarget = checkMode === "color-paste";
        const originals = opaque && process.argv[4] && process.argv[5] ? await Promise.all([readFile(process.argv[4]), readFile(process.argv[5])]) : undefined;
        await checkTransparentTransfer({ page, context, origin, mediaOrigin, files, project, asset, fixture, fashionAssets, accesses, waitForSave, opaque, cutout, wideGamutTarget, originals });
        assert.deepEqual(unexpected, []);
        assert.deepEqual(pageErrors, []);
        if (checkMode === "paste" || opaque || wideGamutTarget) return;
    }
    await context.close();
    context = await browser.newContext(contextOptions);
    page = await context.newPage();
    observe(page);
    if (!["paired", "transfer"].includes(checkMode)) await checkPalette({ browser, contextOptions, origin, fixture, project, waitForSave });
    assert.deepEqual(unexpected, []);
    if (checkMode === "palette") return;
    for (const kind of checkMode === "transfer" ? ["object-transfer"] : ["object-transfer", "model-try-on"]) {
        const pairedContext = await browser.newContext(contextOptions);
        try {
            const pairedPage = await pairedContext.newPage();
            observe(pairedPage);
            await checkPairedRegionEdit({ page: pairedPage, context: pairedContext, origin, mediaOrigin, files, project, asset, sourceId, fixture, fashionAssets, waitForSave }, kind);
            assert.deepEqual(unexpected, []);
            assert.deepEqual(pageErrors, []);
        } finally {
            await pairedContext.close();
        }
    }
    if (checkMode === "paired" || checkMode === "transfer") return;
    await checkPrintEdges({ browser, contextOptions, origin, mediaOrigin, project, asset, fixture, files, downloadPNG, waitForSave });
    assert.equal(uploadKeys.length, 0, "local print comparison must not upload");
    assert.deepEqual(unexpected, []);
    if (process.env.CANVAS_SKIP_ACTION !== "1") await checkActionVariation({ page, context, browser, contextOptions, origin, mediaOrigin, files, project, asset, sourceId, fixture, fashionAssets, waitForSave });
    assert.deepEqual(unexpected, []);
    assert.deepEqual(pageErrors, []);
    await context.close();
    context = await browser.newContext(contextOptions);
    page = await context.newPage();
    observe(page);
    await checkLocalEdit({ page, context, origin, files, project, asset, sourceId, fixture, waitForSave });
    assert.deepEqual(unexpected, []);
    assert.deepEqual(pageErrors, []);
    await context.close();
    context = await browser.newContext(contextOptions);
    page = await context.newPage();
    observe(page);
    await checkPrintVector({ page, context, origin, mediaOrigin, files, project, asset, fixture, accesses, uploadKeys, waitForSave });
    assert.deepEqual(unexpected, []);
    assert.deepEqual(pageErrors, []);
    await checkFashionEntries();

    async function checkFashionEntries() {
        async function sendSelected(card, tasks, originalKeys) {
            await card.locator('button[aria-haspopup="listbox"]').click();
            const models = page.getByRole("listbox");
            await models.getByRole("button", { name: /回环试穿/ }).click();
            await models.getByRole("option", { name: /已验双图/ }).click();
            await card.getByRole("button", { name: "生成 1 张", exact: true }).click();
            await waitForSave(() => tasks.length === 1, "只向回环接口提交勾选的一行");
            assert.equal(await page.getByRole("dialog", { name: "批量生成设置" }).count(), 0);
            const { config, referenceImages } = tasks[0].input;
            assert.equal(config.model, "try-on-true");
            assert.deepEqual(
                referenceImages.map((ref) => ref.storageKey),
                originalKeys,
            );
        }
        await context.close();
        context = await browser.newContext(contextOptions);
        page = await context.newPage();
        observe(page);
        // Deliberately connect B before A: canvas paint order must not change which portrait a row uses.
        {
            const garment = structuredClone(project.nodes[0]);
            const portrait = (id, title, y) => ({ ...structuredClone(garment), id, title, position: { x: 2200, y }, metadata: { ...garment.metadata, assetId: `${id}-asset`, storageKey: `resource:${id}` } });
            const models = [portrait("model-a", "合成模特 A", 0), portrait("model-b", "合成模特 B", 260)];
            const tool = { id: "multi-tool", type: "multi-model", title: "一图多模", position: { x: 570, y: 140 }, width: 388, height: 560, metadata: { batchTable: { operation: "try_on", concurrency: 1, rows: [], multiModel: { garmentId: "source" } } } };
            const multi = { ...structuredClone(project), id: "multi-check", nodes: [garment, ...models, tool], connections: ["source", "model-b", "model-a"].map((id) => ({ id: `${id}-multi`, fromNodeId: id, toNodeId: tool.id })) };
            for (const model of models) {
                files.set(model.id, files.get(sourceId));
                const key = model.metadata.assetId;
                fashionAssets.get(multi.id).set(key, { ...structuredClone(asset), id: key, title: model.title, data: { ...asset.data, storageKey: model.metadata.storageKey } });
            }
            const root = () => multi.nodes.find((n) => n.type === "multi-model");
            const card = () => page.getByRole("region", { name: "一图多模工作区" });
            const traffic = [];
            page.on("response", (r) => {
                const url = new URL(r.url());
                if (url.origin === origin && url.pathname.startsWith("/api/")) traffic.push(`${r.request().method()} ${url.pathname} ${r.status()}`);
            });
            page.on("requestfailed", (req) => {
                const url = new URL(req.url());
                if (url.origin === origin && url.pathname.startsWith("/api/")) traffic.push(`${req.method()} ${url.pathname} failed`);
            });
            await context.route(/^https?:/, fixture(multi));
            const { tasks } = await interceptStrictRequests(context, origin, 2);
            await page.goto(`${origin}/canvas/${multi.id}`, { waitUntil: "domcontentloaded" });
            const anchor = card().getByRole("combobox", { name: "同款服装原图" });
            assert.equal(await anchor.inputValue(), "source");
            const confirm = card().getByRole("checkbox", { name: /我有权使用/ });
            const plan = card().getByRole("button", { name: /^生成(?: \d+ 张)?$/ });
            assert.equal(await plan.isDisabled(), true);
            await confirm.check();
            await anchor.selectOption("model-b");
            await anchor.selectOption("source");
            assert.equal(await confirm.isChecked(), false);
            assert.equal(await plan.isDisabled(), true);
            await confirm.check();
            const exclude = card().getByRole("checkbox", { name: "生成 合成模特 B", exact: true });
            await exclude.uncheck();
            try {
                await waitForSave(() => root()?.metadata?.batchTable?.excludedVariantIds?.includes("model-b"), "一图多模应保存提交前勾选");
            } catch (error) {
                await page.keyboard.press("Control+s");
                const notice = await page
                    .locator(".ant-message-notice-content")
                    .last()
                    .innerText({ timeout: 5000 })
                    .catch(() => "无保存提示");
                throw new Error(`${error.message}; revision=${multi.revision}; edges=${multi.connections.length}; notice=${notice}; requests=${traffic.join("; ")}; writes=${unexpected}; errors=${pageErrors}`);
            }
            assert.equal(root().metadata.batchTable.rows.length, 0);
            await page.reload({ waitUntil: "domcontentloaded" });
            await exclude.waitFor();
            assert.equal(await exclude.isChecked(), false);
            assert.ok(await card().getByRole("checkbox", { name: "生成 合成模特 A", exact: true }).isChecked());
            await confirm.check();
            await sendSelected(card(), tasks, ["resource:model-a", `resource:${sourceId}`]);
            await waitForSave(() => root()?.metadata?.batchTable?.rows?.length === 2, "发单应保存两行的原件绑定和勾选状态");
            assert.deepEqual(
                root().metadata.batchTable.rows.map((r) => r.inputNodeIds),
                [
                    ["model-b", "source"],
                    ["model-a", "source"],
                ],
            );
            assert.deepEqual(
                root().metadata.batchTable.rows.map((row) => row.enabled),
                [false, true],
            );
            await context.close();
            context = await browser.newContext(contextOptions);
            const stale = structuredClone(multi);
            stale.nodes.find((n) => n.id === "model-a").metadata.storageKey = "resource:new-portrait";
            await context.route(/^https?:/, fixture(stale));
            page = await context.newPage();
            observe(page);
            await page.goto(`${origin}/canvas/${multi.id}`, { waitUntil: "domcontentloaded" });
            await card()
                .getByRole("status")
                .filter({ hasText: /断开或换版/ })
                .waitFor();
            const afterRevision = card().getByRole("button", { name: /^生成(?: \d+ 张)?$/ });
            if (await afterRevision.count()) assert.ok(await afterRevision.isDisabled());
            assert.deepEqual(unexpected, []);
            assert.deepEqual(pageErrors, []);
            console.log("PASS Chrome: one-garment multi-model card required renewed consent after role changes, persisted unchecked B after reopening and sent only A with the garment. A revised original blocked submission.");
            await context.close();
            context = await browser.newContext(contextOptions);
            page = await context.newPage();
            observe(page);
        }
        // Drive the pose picker, autosave and direct submission against isolated HTTP fixtures.
        {
            const poseProject = { ...structuredClone(project), id: "pose-check", nodes: [structuredClone(project.nodes[0])], connections: [] };
            const card = () => page.getByRole("region", { name: "姿势裂变工作区" });
            const root = () => poseProject.nodes.find((n) => n.type === "pose-variation");
            await context.route(/^https?:/, fixture(poseProject));
            const { tasks } = await interceptStrictRequests(context, origin, 2);
            await page.goto(`${origin}/canvas/${poseProject.id}`, { waitUntil: "domcontentloaded" });
            await page.locator('[data-node-id="source"]').click({ position: { x: 18, y: 24 }, timeout: 120000 });
            await addFunctionNode(page, "姿势裂变");
            const subjectPicker = card().getByRole("combobox", { name: "目标模特原图" });
            assert.equal(await subjectPicker.inputValue(), "source");
            const generate = card().getByRole("button", { name: /^生成(?: \d+ 张)?$/ });
            assert.equal(await generate.isDisabled(), true);
            const library = page.getByRole("dialog");
            await card().getByRole("button", { name: "从姿势库选择" }).click();
            for (const name of ["回望", "侧身"]) await library.getByRole("button", { name: `选择 ${name} 正面`, exact: true }).click();
            await library.getByRole("button", { name: "连接到当前节点" }).click();
            try {
                await waitForSave(() => root() && poseProject.connections.filter((e) => e.toNodeId === root().id).length === 3, "three saved pose inputs");
            } catch (error) {
                throw new Error(
                    `${error.message}; nodes=${poseProject.nodes.map((n) => n.type)}, links=${poseProject.connections.length}, copies=${JSON.stringify(poseCopies)}, writes=${unexpected}, errors=${pageErrors}, card=${await card().allTextContents()}, notices=${await page.locator(".ant-message-notice-content").allTextContents()}`,
                );
            }
            assert.deepEqual(poseCopies, [["pose-1", "pose-0"]]);
            const poseId = (key) => poseProject.nodes.find((n) => n.metadata?.storageKey === `resource:${key}`).id;
            await subjectPicker.selectOption(poseId("pose-0"));
            await subjectPicker.selectOption("source");
            await card().getByRole("button", { name: "从姿势库选择" }).click();
            await library.getByRole("button", { name: "选择 回望 正面", exact: true }).click();
            await library.getByRole("button", { name: "连接到当前节点" }).click();
            await page.getByText("该原件已连接，请勿重复添加", { exact: true }).waitFor();
            await page.keyboard.press("Escape");
            await library.waitFor({ state: "hidden" });
            const checks = card().getByRole("checkbox");
            assert.equal(await checks.count(), 2);
            const exclude = card().getByRole("checkbox", { name: /^生成 .*回望/ });
            await exclude.uncheck();
            await waitForSave(() => root()?.metadata.batchTable?.excludedVariantIds?.includes(poseId("pose-1")), "姿势裂变应保存提交前勾选");
            assert.equal(root().metadata.batchTable.rows.length, 0);
            assert.equal(poseProject.nodes.length, 4, "reused pose must not leave loose nodes");
            await page.reload({ waitUntil: "domcontentloaded" });
            await exclude.waitFor();
            assert.equal(await exclude.isChecked(), false);
            await sendSelected(card(), tasks, [`resource:${sourceId}`, "resource:pose-0"]);
            await waitForSave(() => root()?.metadata.batchTable?.rows?.length === 2, "姿势发单后的原件绑定应保存");
            assert.deepEqual(
                root().metadata.batchTable.rows.map((r) => r.inputNodeIds),
                [
                    ["source", poseId("pose-1")],
                    ["source", poseId("pose-0")],
                ],
            );
            assert.deepEqual(
                root().metadata.batchTable.rows.map((row) => row.enabled),
                [false, true],
            );
            for (const change of ["换版", "断线"]) {
                await context.close();
                context = await browser.newContext(contextOptions);
                const stale = structuredClone(poseProject);
                if (change === "换版") stale.nodes.find((n) => n.id === "source").metadata.storageKey = "resource:replaced";
                else stale.connections = stale.connections.filter((e) => e.fromNodeId !== poseId("pose-0"));
                await context.route(/^https?:/, fixture(stale));
                page = await context.newPage();
                observe(page);
                await page.goto(`${origin}/canvas/${stale.id}`, { waitUntil: "domcontentloaded" });
                await card()
                    .getByRole("status")
                    .filter({ hasText: /断开或换版/ })
                    .waitFor();
                const afterRevision = card().getByRole("button", { name: /^生成(?: \d+ 张)?$/ });
                if (await afterRevision.count()) assert.ok(await afterRevision.isDisabled());
            }
            assert.deepEqual(unexpected, []);
            assert.deepEqual(pageErrors, []);
            console.log("PASS Chrome: picked two gallery poses, refused duplicates, reopened the chosen pose and submitted only its two originals. A disconnected or revised original blocked submission.");
        }
    }
    await context.close();
    context = await browser.newContext(contextOptions);
    page = await context.newPage();
    observe(page);
    await context.route(/^https?:/, fixture(project));
    await page.goto(`${origin}/canvas/region-check`, { waitUntil: "domcontentloaded" });
    await page.locator('[data-node-id="source"]').click({ timeout: 120_000 });
    await page.getByRole("button", { name: "区域标注", exact: true }).click();
    const dialog = page.getByRole("dialog");
    const surface = dialog.getByRole("application");
    await surface.waitFor();
    await dialog.getByRole("img", { name: "待标注图片" }).evaluate((img) => img.decode());
    await surface.hover({ trial: true });
    const box = await surface.boundingBox();
    const startX = box.x + box.width * 0.31,
        startY = box.y + box.height * 0.48;
    assert.equal(await surface.evaluate((el, p) => el.contains(document.elementFromPoint(...p)), [startX, startY]), true, `region surface must receive the pointer at ${JSON.stringify(box)}`);
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.54, box.y + box.height * 0.89, { steps: 8 });
    await page.mouse.up();
    await dialog.locator(".rgn-box").waitFor();
    const editor = dialog.locator('[contenteditable="true"], textarea').first();
    await editor.press("End");
    await page.keyboard.insertText(" 只改裤子颜色，脸和动作不动");
    const generate = dialog.getByRole("button", { name: "生成", exact: true });
    assert.match(await dialog.getByRole("status").innerText(), /没有通过严格蒙版实测的可用型号/);
    assert.equal(await generate.isDisabled(), true);
    await editor.press("Control+Enter");
    await dialog.getByRole("button", { name: "保护区", exact: true }).click();
    await page.mouse.move(box.x + box.width * 0.38, box.y + box.height * 0.58);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.67, { steps: 4 });
    await page.mouse.up();
    await dialog.locator(".rgn-box.is-protect").waitFor();
    assert.equal(await dialog.getByRole("radio", { name: "参考重绘" }).isDisabled(), true);
    await dialog.getByRole("button", { name: /撤销/ }).click();
    assert.equal(await dialog.locator(".rgn-box.is-protect").count(), 0);
    await dialog.getByText("参考重绘", { exact: true }).click();
    assert.match(await dialog.getByRole("status").innerText(), /整图变化.*不受保护/);
    await dialog.getByText("严格局改", { exact: true }).click();
    assert.equal(await generate.isDisabled(), true);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    console.log("PASS Chrome: strict region blocks an untested model and keyboard submission; reference redraw stays disabled while a protection rectangle exists, available only after undo.");

    const rail = page.getByRole("navigation", { name: "画布左侧菜单" });
    const create = rail.getByRole("button", { name: "更多节点", exact: true });
    await create.click({ timeout: 3500 });
    const palette = page.getByRole("region", { name: "创建节点" });
    const search = palette.getByRole("searchbox");
    await search.fill("text");
    const text = palette.getByRole("button", { name: "添加文本节点", exact: true });
    assert.equal(await palette.getByRole("button", { name: /^添加.+节点$/ }).count(), 1);
    await text.press("Enter");
    const drafts = page.locator('[data-node-id^="text-"]');
    await drafts.first().waitFor();
    await text.click();
    await page.waitForFunction(() => document.querySelectorAll('[data-node-id^="text-"]').length === 2);
    const waitForCount = (count) => page.waitForFunction((n) => document.querySelectorAll('[data-node-id^="text-"]').length === n, count);
    await page.keyboard.press("Control+z");
    await waitForCount(1);
    const firstId = await drafts.first().getAttribute("data-node-id");
    const viewport = page.locator("[data-canvas-viewport]").first();
    const readScale = () => viewport.evaluate((el) => Number(getComputedStyle(el).getPropertyValue("--canvas-committed-scale")));
    const originalScale = await readScale();
    await page.mouse.move(1050, 570);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -120);
    await page.keyboard.up("Control");
    await page.waitForFunction((scale) => Number(getComputedStyle(document.querySelector("[data-canvas-viewport]")).getPropertyValue("--canvas-committed-scale")) !== scale, originalScale);
    const card = await text.boundingBox();
    const start = async () => {
        await page.mouse.move(card.x + card.width / 2, card.y + card.height / 2);
        await page.mouse.down();
        await page.mouse.move(1020, 590, { steps: 8 });
    };
    for (const cancel of [() => page.keyboard.press("Escape"), () => page.evaluate(() => window.dispatchEvent(new Event("blur"))), () => page.mouse.move(10, 20)]) {
        await start();
        await cancel();
        await page.mouse.up();
        assert.equal(await drafts.count(), 1, "cancel or release outside must not add a draft");
    }
    await start();
    await page.mouse.up();
    await waitForCount(2);
    const placed = page.locator(`[data-node-id^="text-"]:not([data-node-id="${firstId}"])`);
    const placedId = await placed.getAttribute("data-node-id");
    const placedBox = await placed.boundingBox();
    assert(Math.abs(placedBox.x + placedBox.width / 2 - 1020) < 3 && Math.abs(placedBox.y + placedBox.height / 2 - 590) < 3, "zoomed drop must center the actual node under the pointer");
    await page.mouse.click(1270, 760);
    await page.keyboard.press("Control+z");
    await waitForCount(1);
    await page.keyboard.press("Control+Shift+z");
    await waitForCount(2);
    await waitForSave(() => project.nodes.some((node) => node.id === placedId), "draft did not reach the fixture via real project save");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator(`[data-node-id="${placedId}"]`).waitFor();
    console.log("PASS Chrome: left rail search, keyboard/click, cancel, zoomed drop, undo/redo, save and reopen; no generation or billing write.");

    await checkLocalPrintDelivery({ ...deliveryInputs, page });
    await checkFileDelivery({ ...deliveryInputs, page, context });
}

async function checkLocalPrintDelivery({ page, contextOptions, project, fixture, savedId, sourceId, accesses, uploadKeys, unexpected }) {
    await page.locator('[data-node-id="source"]').click({ position: { x: 18, y: 24 } });
    await addFunctionNode(page, "印花提取");
    const print = page.getByRole("region", { name: "印花提取工作区" });
    const printMode = print.getByRole("combobox", { name: "处理方式" });
    assert.equal(await printMode.inputValue(), "model");
    await printMode.selectOption("local");
    await print.getByRole("button", { name: "选择区域" }).click();
    const crop = page.getByRole("dialog", { name: "选择印花区域" });
    await crop.getByRole("button", { name: "1:1", exact: true }).click();
    await crop.getByText("输出 360 × 360 px").waitFor();
    await crop.getByRole("button", { name: "应用选区" }).click();
    const slider = print.getByRole("slider", { name: "底色容差" });
    await slider.press("ArrowRight");
    assert.equal(await slider.inputValue(), "25");
    await print.getByRole("button", { name: "提取预览" }).click();
    const png = print.getByRole("button", { name: "下载 PNG", exact: true });
    const bytes = await downloadPNG(page, png);
    const pixels = await page.evaluate(async (base64) => {
        const file = new Blob([Uint8Array.from(atob(base64), (v) => v.charCodeAt(0))], { type: "image/png" });
        const bmp = await createImageBitmap(file);
        const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext("2d");
        ctx.drawImage(bmp, 0, 0);
        const { data } = ctx.getImageData(0, 0, bmp.width, bmp.height);
        let foreground = 0,
            transparent = 0,
            wrong = 0;
        for (let i = 0; i < data.length; i += 4) {
            const x = (i / 4) % bmp.width,
                y = Math.floor(i / 4 / bmp.width);
            if (x >= 60 && x < 200 && y >= 170 && y < 345) {
                if (data[i] === 48 && data[i + 1] === 69 && data[i + 2] === 103 && data[i + 3] === 255) foreground++;
                else wrong++;
            } else if (data[i + 3] === 0) transparent++;
            else wrong++;
        }
        return [bmp.width, bmp.height, foreground, transparent, wrong];
    }, bytes.toString("base64"));
    assert.deepEqual(pixels, [360, 360, 24500, 105100, 0]);
    const save = print.getByRole("button", { name: "保存到节点" });
    assert.equal(await print.getByRole("button", { name: "使用结果图" }).count(), 0, "an unsaved preview cannot be handed off");
    assert.equal(uploadKeys.length, 0, "preview and download must not upload a file");
    await save.click();
    await print.getByRole("alert").waitFor();
    assert.equal(files.has(savedId), false);
    assert.deepEqual(await downloadPNG(page, png), bytes, "failed upload must not discard local PNG");
    await save.click();
    await print.getByText(/360 × 360 px · 已保存到节点/).waitFor();
    const output = () => project.nodes.find((n) => n.type === "print-extraction");
    await waitForSave(() => output()?.metadata?.storageKey === `resource:${savedId}`, "saved resource must reach project operations");
    assert.deepEqual(files.get(savedId), bytes, "upload must contain the actual downloaded PNG");
    assert.ok(uploadKeys[0]);
    assert.deepEqual(uploadKeys, [uploadKeys[0], uploadKeys[0]], "retry must reuse the upload idempotency key");
    assert.deepEqual(output().metadata.printExtraction.crop, { x: 0.21875, y: 0, width: 0.5625, height: 1 });
    assert.equal(output().metadata.printExtraction.tolerance, 25);
    assert.ok(project.connections.some((c) => c.fromNodeId === "source" && c.toNodeId === output().id));
    await page.reload({ waitUntil: "domcontentloaded" });
    await print.getByRole("img", { name: "已保存的印花" }).evaluate((img) => img.decode());
    assert.equal(await slider.inputValue(), "25");
    assert.deepEqual(await downloadPNG(page, png), bytes, "reopened node must download the same stored file");
    assert.ok(accesses.some((a) => a.resourceId === sourceId && a.purpose === "browser-process" && a.variant === "original"));
    assert.ok(accesses.some((a) => a.resourceId === savedId && a.purpose === "download" && a.variant === "original"));
    console.log("PASS Chrome: original -> cropped print PNG 360x360; 24,500 foreground / 105,100 transparent / 0 wrong pixels; upload failure, retry, same bytes after reopening.");
    await checkPrintHandoff({ browser, contextOptions, origin, project, fixture, savedId, bytes, uploadKeys, waitForSave, unexpected });
    assert.deepEqual(unexpected, []);
}

async function checkFileDelivery({ page, context, contextOptions, fixture, project, asset, date, mediaOrigin, sourceId, image, observe, accesses, uploadKeys, unexpected, pageErrors, detailRequests }) {
    await page.locator('[data-node-id="source"]').click({ position: { x: 18, y: 24 } });
    await addFunctionNode(page, "一键详情页");
    const detail = page.getByRole("region", { name: "一键详情页工作区" });
    const facts = detail.getByRole("textbox", { name: "已核实的商品事实" });
    assert.equal(await detail.getByRole("button", { name: "生成 3 屏" }).isDisabled(), true);
    await facts.fill("货号 T1，授权实拍。未确认材质和售价。");
    const headings = detail.getByRole("textbox", { name: /本地标题/ });
    assert.equal(await headings.count(), 3);
    await headings.first().fill("实拍展示");
    await detail.getByRole("checkbox").nth(1).uncheck();
    assert.equal(await detail.getByRole("button", { name: "生成 2 屏" }).isEnabled(), true);
    assert.equal(await detail.getByRole("button", { name: "下载详情页 ZIP" }).isDisabled(), true);
    const suite = () => project.nodes.find((n) => n.type === "product-detail-page");
    await waitForSave(
        () => suite()?.metadata.batchTable.rows[0]?.cells?.headline === "实拍展示" && suite().metadata.batchTable.rows[1]?.enabled === false && suite().metadata.batchTable.productLock?.includes("货号 T1"),
        "detail draft and copy must persist",
    );
    await page.reload();
    await facts.waitFor();
    assert.equal(await headings.first().inputValue(), "实拍展示");
    assert.equal(await detail.getByRole("checkbox").nth(1).isChecked(), false);
    assert.equal(await detail.getByRole("button", { name: "生成 2 屏" }).isEnabled(), true);
    if (detailRequests) {
        await detail.locator('button[aria-haspopup="listbox"]').click();
        const models = page.getByRole("listbox");
        await models.getByRole("button", { name: /回环试穿/ }).click();
        await models.getByRole("option", { name: /已验双图/ }).click();
        await detail.getByRole("button", { name: "生成 2 屏", exact: true }).click();
        await waitForSave(() => detailRequests.length === 2 && suite()?.metadata.generationBatches?.[0]?.items?.length === 2, "详情页应提交且只提交所选的两屏");
        assert.equal(await page.getByRole("dialog", { name: "批量生成设置" }).count(), 0);
        assert.deepEqual(
            suite().metadata.generationBatches[0].items.map((item) => item.rowId),
            ["detail-1", "detail-6"],
        );
        for (const { input } of detailRequests) {
            assert.deepEqual([input.config.model, String(input.config.count)], ["try-on-true", "1"]);
            assert.match(input.prompt, /货号 T1/);
            assert.deepEqual(
                input.referenceImages.map((ref) => ref.storageKey),
                [`resource:${sourceId}`],
            );
        }
        console.log("PASS Chrome: detail page reopened the edited screens and sent only the checked first and last screens without a draft or second model dialog.");
        return;
    }
    console.log("PASS Chrome: independent detail node, connected SKU, 3-screen draft, checked facts, editable copy, selected counts and saved draft after reopening.");

    // Simulate reopening the project after its first screen was saved by task recovery. Export must use
    // the real renderer, real original bytes, local headline and real browser download.
    // A separate project AND storage context: late saves from the editable draft must
    // never overwrite the completed fixture between seeding receipts and reading them.
    const delivery = structuredClone(project);
    delivery.id = "region-delivery";
    assert.equal(new Set(delivery.nodes.map((n) => n.id)).size, delivery.nodes.length, "fixture reapplying create_node must not duplicate saved nodes");
    const revision = delivery.nodes.find((n) => n.id === suite().id);
    const colors = ["#204060", "#406020", "#602040"];
    const items = [];
    for (const [i, row] of revision.metadata.batchTable.rows.entries()) {
        const key = `detail-output-${i + 1}`;
        const png = await page.evaluate((color) => {
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 750;
            const ctx = canvas.getContext("2d");
            ctx.fillStyle = color;
            ctx.fillRect(0, 0, 750, 750);
            return canvas.toDataURL().split(",")[1];
        }, colors[i]);
        files.set(key, Buffer.from(png, "base64"));
        row.outputNodeId = key;
        items.push({
            id: `item-${key}`,
            nodeId: key,
            rowId: row.id,
            status: i === 0 ? "failed" : "succeeded",
            taskId: `task-${key}`,
            resultStorageKey: i === 0 ? undefined : `resource:${key}`,
            costUncertain: i === 0,
            retryCount: 0,
        });
        delivery.nodes.push({
            id: key,
            type: "image",
            title: key,
            position: { x: 1800, y: i * 800 },
            width: 300,
            height: 300,
            metadata: { status: "success", taskStatus: "succeeded", taskId: `task-${key}`, batchSourceNodeId: revision.id, batchRowId: row.id, storageKey: `resource:${key}`, content: `${mediaOrigin}/${key}` },
        });
        delivery.connections.push({ id: `edge-${key}`, fromNodeId: revision.id, toNodeId: key, relation: "batch-output", storyboardRowId: row.id });
    }
    revision.metadata.generationBatches = [{ id: "detail-suite-batch", mode: "batch_image", sourceNodeId: revision.id, projectId: delivery.id, userScope: "region-tester", status: "partial_failed", items, createdAt: date, updatedAt: date }];
    await context.close();
    context = await browser.newContext(contextOptions);
    await context.route(/^https?:/, fixture(delivery));
    page = await context.newPage();
    observe(page);
    await page.goto(`${origin}/canvas/${delivery.id}`, { waitUntil: "domcontentloaded" });
    const deliveryCard = page.getByRole("region", { name: "一键详情页工作区" });
    const zipButton = deliveryCard.getByRole("button", { name: "下载详情页 ZIP" });
    const recoveredReceipts = () => revision.metadata.generationBatches[0];
    await waitForSave(() => recoveredReceipts().status === "completed", "详情页重新打开后应使用已恢复原件更新原批次");
    assert.equal(revision.metadata.generationBatches.length, 1);
    assert.equal(recoveredReceipts().items[0].taskId, items[0].taskId);
    assert.equal(recoveredReceipts().items[0].resultStorageKey, "resource:detail-output-1");
    await zipButton.click({ trial: true }).catch(async (cause) => {
        const state = delivery.nodes.filter((n) => n.id.startsWith("detail-output")).map(({ id, metadata: m }) => ({ id, status: m.status, task: m.taskStatus, key: m.storageKey, owner: m.batchSourceNodeId, row: m.batchRowId }));
        const cards = delivery.nodes.filter((n) => n.type === "product-detail-page").map((n) => ({ id: n.id, rows: n.metadata.batchTable.rows.map((r) => r.outputNodeId), batches: n.metadata.generationBatches?.length }));
        throw new Error(`详情页尚未就绪：${await deliveryCard.innerText()}；夹具回写：${JSON.stringify({ cards, state, shown: await deliveryCard.locator("xpath=ancestor::*[@data-node-id][1]").getAttribute("data-node-id") })}；${cause.message}`);
    });
    const [zipDownload] = await Promise.all([page.waitForEvent("download"), zipButton.click()]).catch(async (e) => {
        throw new Error(
            `详情页未下载：${await deliveryCard.innerText()}；原件读取：${accesses
                .filter((a) => a.resourceId.startsWith("detail-output"))
                .map((a) => a.resourceId + ":" + a.purpose)
                .join(",")}；${e.message}`,
        );
    });
    assert.match(zipDownload.suggestedFilename(), /\.zip$/i);
    const zip = unzipSync(await readFile(await zipDownload.path()));
    const screens = Object.keys(zip)
        .filter((n) => n.startsWith("分屏/"))
        .sort();
    const slices = Object.keys(zip)
        .filter((n) => n.startsWith("切片/"))
        .sort();
    assert.equal(screens.length, 3);
    assert.equal(slices.length, 2);
    const manifest = JSON.parse(Buffer.from(zip["manifest.json"]).toString("utf8"));
    assert.deepEqual(
        manifest.screens.map((s) => s.headline),
        ["实拍展示", "", ""],
    );
    const decoded = await page.evaluate(
        async ({ parts, screens, slices }) => {
            async function decode(name) {
                const response = await fetch(`data:image/png;base64,${parts[name]}`);
                const bmp = await createImageBitmap(await response.blob());
                const c = document.createElement("canvas");
                c.width = bmp.width;
                c.height = bmp.height;
                const ctx = c.getContext("2d");
                ctx.drawImage(bmp, 0, 0);
                bmp.close();
                return [c.width, c.height, ctx.getImageData(0, 0, c.width, c.height).data];
            }
            const [width, height, pixels] = await decode("详情页长图.png");
            const colors = [];
            let above = 0,
                marked = 0;
            for (const n of screens) {
                const [w, h, rgba] = await decode(n);
                if (w !== 750 || h !== 750) throw Error("bad screen dimensions");
                colors.push(Array.from(rgba.slice(0, 3)));
                for (let i = 0; i < rgba.length; i++) {
                    if (rgba[i] !== pixels[above * width * 4 + i]) throw Error("long image changed the screen pixels");
                    if (above === 0 && i % 4 === 0 && rgba[i] !== rgba[0]) marked++;
                }
                above += h;
            }
            let top = 0;
            const heights = [];
            for (const n of slices) {
                const [w, h, rgba] = await decode(n);
                if (w !== width) throw Error("bad slice width");
                for (let i = 0; i < rgba.length; i++) if (rgba[i] !== pixels[top * w * 4 + i]) throw Error("slice differs from long image");
                top += h;
                heights.push(h);
            }
            return { width, height, colors, marked, top, heights };
        },
        {
            parts: Object.fromEntries(
                Object.entries(zip)
                    .filter(([n]) => n.endsWith(".png"))
                    .map(([n, b]) => [n, Buffer.from(b).toString("base64")]),
            ),
            screens,
            slices,
        },
    );
    assert.deepEqual([decoded.width, decoded.height, decoded.top], [750, 2250, 2250]);
    assert.deepEqual(decoded.colors, [
        [32, 64, 96],
        [64, 96, 32],
        [96, 32, 64],
    ]);
    assert.ok(decoded.marked > 100, "local text should actually be painted on the first screen");
    assert.ok(decoded.heights.every((h) => h <= 1500));
    assert.ok(recoveredReceipts().items.every((i) => accesses.some((a) => `resource:${a.resourceId}` === i.resultStorageKey && a.purpose === "browser-process" && a.variant === "original")));
    console.log(
        `PASS Chrome: the recovered task keeps its original receipt and unlocks ZIP export. Six decoded PNGs include three 750px screens, the local headline, a 750x2250 long image and ${decoded.heights.join("+")} slices matching every output pixel.`,
    );

    // Separate anonymous browser. Match the public Go projection, not the editor's private graph.
    await context.close();
    context = await browser.newContext(contextOptions);
    const sharePath = "/api/public/canvas-shares/synthetic-local-preview";
    let publicReads = 0;
    await context.route(/^https?:/, async (route) => {
        const req = route.request(),
            url = new URL(req.url());
        if (url.origin !== origin) return route.abort();
        if (!url.pathname.startsWith("/api/")) return route.continue();
        if (req.method() === "GET" && url.pathname === sharePath) {
            publicReads++;
            const sharedNode = {
                id: revision.id,
                title: "一键详情页",
                type: revision.type,
                position: { x: 100, y: 100 },
                width: 420,
                height: 420,
                metadata: { sharedDetailScreens: revision.metadata.batchTable.rows.map((row) => ({ id: row.id, headline: row.cells?.headline || "" })) },
            };
            const sharedPose = { id: "public-pose", title: "姿势裂变", type: "pose-variation", position: { x: 570, y: 100 }, width: 360, height: 340, metadata: {} };
            const sharedMulti = { ...sharedPose, id: "public-models", title: "一图多模", type: "multi-model", position: { x: 570, y: 490 } };
            const sharedVariation = { ...sharedPose, id: "public-scenes", title: "商品裂变", type: "product-variation", position: { x: 950, y: 110 } };
            const sharedVector = { ...sharedPose, id: "public-vector", title: "印花矢量描摹", type: "print-vector", position: { x: 950, y: 490 } };
            const sharedLocalEdit = { ...sharedPose, id: "public-local-edit", title: "局部修改", type: "local-edit", position: { x: 100, y: 570 } };
            const sharedAction = { ...sharedPose, id: "public-action", title: "动作裂变", type: "action-variation", position: { x: 100, y: 925 } };
            return route.fulfill({
                json: {
                    code: 0,
                    data: { project: { id: "public-only", title: "只读样例", nodes: [sharedNode, sharedPose, sharedMulti, sharedVariation, sharedVector, sharedLocalEdit, sharedAction], connections: [], viewport: { x: 20, y: 20, k: 1 } } },
                    msg: "",
                },
            });
        }
        if (req.method() !== "GET" || /^\/api\/(canvas-projects|resources|tasks|ai|user-data)(\/|$)/.test(url.pathname)) {
            unexpected.push(`share: ${req.method()} ${url.pathname}`);
            return route.abort();
        }
        return route.fulfill({ json: { code: 0, data: {}, msg: "" } });
    });
    page = await context.newPage();
    observe(page);
    await page.goto(`${origin}/share/canvas/synthetic-local-preview`, { waitUntil: "domcontentloaded" });
    const shared = page.getByRole("region", { name: "一键详情页只读预览" });
    await shared.getByText("实拍展示", { exact: true }).waitFor();
    assert.equal(await shared.getByRole("listitem").count(), 3);
    assert.equal(await shared.locator("input,textarea,button,[contenteditable=true]").count(), 0);
    assert.doesNotMatch(await shared.innerText(), /货号 T1|配置生成|编排三屏草稿|下载详情页/);
    const sharedPose = page.getByRole("region", { name: "姿势裂变只读预览" });
    await sharedPose.waitFor();
    assert.equal(await sharedPose.locator("input,textarea,select,button,[contenteditable=true]").count(), 0);
    const sharedMulti = page.getByRole("region", { name: "一图多模只读预览" });
    await sharedMulti.waitFor();
    assert.equal(await sharedMulti.locator("input,textarea,select,button,[contenteditable=true]").count(), 0);
    const sharedScenes = page.getByRole("region", { name: "商品裂变只读预览" });
    await sharedScenes.waitFor();
    assert.equal(await sharedScenes.locator("input,textarea,select,button,img").count(), 0);
    const sharedVector = page.getByRole("region", { name: "印花矢量描摹只读预览" });
    await sharedVector.waitFor();
    assert.equal(await sharedVector.locator("input,textarea,select,button,img").count(), 0);
    const sharedLocalEdit = page.getByRole("region", { name: "局部修改只读预览" });
    await sharedLocalEdit.waitFor();
    assert.equal(await sharedLocalEdit.locator("input,textarea,select,button,img,[contenteditable=true]").count(), 0);
    assert.doesNotMatch(await sharedLocalEdit.innerText(), /裤子换深蓝色|编辑选区|保存草稿/);
    const sharedAction = page.getByRole("region", { name: "动作裂变只读预览" });
    await sharedAction.waitFor();
    assert.equal(await sharedAction.locator("input,textarea,select,button,img,[contenteditable=true]").count(), 0);
    assert.ok(publicReads > 0);
    console.log("PASS Chrome: anonymous share shows 3 public screen labels and the headline; no private editors, generation, export or private resource requests.");

    // Start with only the saved SKU in a fresh project. All sizes and backgrounds
    // below are selected via the real rail and node; no preconfigured export state.
    await context.close();
    context = await browser.newContext(contextOptions);
    const skuProject = { ...structuredClone(project), id: "sku-check", revision: 1, nodes: [structuredClone(project.nodes.find((n) => n.id === "source"))], connections: [] };
    await context.route(/^https?:/, fixture(skuProject));
    page = await context.newPage();
    observe(page);
    await page.goto(`${origin}/canvas/${skuProject.id}`, { waitUntil: "domcontentloaded" });
    await page.locator('[data-node-id="source"]').click({ position: { x: 18, y: 24 } });
    await addFunctionNode(page, "SKU 多规格交付");
    const sku = page.getByRole("region", { name: "SKU 多规格交付工作区" });
    const settings = () => skuProject.nodes.find((n) => n.type === "sku-delivery")?.metadata.skuDelivery;
    const checkboxes = sku.getByRole("checkbox"),
        exportButton = sku.getByRole("button", { name: "下载规格 ZIP" });
    await sku.getByRole("checkbox", { name: /竖版展示/ }).check();
    await sku.getByRole("checkbox", { name: /横版展示/ }).check();
    await sku.getByRole("radio", { name: "透明底" }).check();
    await waitForSave(() => settings()?.background === "transparent" && settings().sizes.length === 3, "SKU settings must be saved before reopening");
    assert.ok(skuProject.connections.some((c) => c.fromNodeId === "source" && c.toNodeId === skuProject.nodes.find((n) => n.type === "sku-delivery").id));
    await page.reload({ waitUntil: "domcontentloaded" });
    await sku.getByText("已选 3 个规格").waitFor();
    assert.equal(await sku.getByRole("radio", { name: "透明底" }).isChecked(), true);
    const beforeUploads = uploadKeys.length;
    for (const background of ["transparent", "white"]) {
        if (background === "white") await sku.getByRole("radio", { name: "白底" }).check();
        const [file] = await Promise.all([page.waitForEvent("download"), exportButton.click()]);
        assert.match(file.suggestedFilename(), /多规格\.zip$/);
        const entries = unzipSync(await readFile(await file.path()));
        const expected = [
            ["方形主图-800x800.png", 800, 800, 175, 450],
            ["竖版展示-1200x1600.png", 1200, 1600, 462, 675],
            ["横版展示-1600x900.png", 1600, 900, 0, 900],
        ];
        assert.deepEqual(Object.keys(entries).sort(), expected.map(([name]) => name).sort());
        const fill = background === "white" ? [255, 255, 255, 255] : [0, 0, 0, 0];
        for (const [name, w, h, top, contentH] of expected) {
            const bytes = Buffer.from(entries[name]);
            assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
            const decoded = await page.evaluate(
                async ({ base64, w, top, contentH }) => {
                    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
                    const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext("2d", { willReadFrequently: true });
                    ctx.drawImage(bmp, 0, 0);
                    const pixel = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data);
                    const end = top + contentH - 1;
                    const result = {
                        size: [bmp.width, bmp.height],
                        corners: [
                            [0, top],
                            [w - 1, top],
                            [0, end],
                            [w - 1, end],
                        ].map(([x, y]) => pixel(x, y)),
                        hole: pixel(Math.floor((26 * w) / 640), top + Math.floor((26 * contentH) / 360)),
                        edges: top ? [pixel(0, top - 1), pixel(w - 1, end + 1)] : [],
                    };
                    bmp.close();
                    return result;
                },
                { base64: bytes.toString("base64"), w, top, contentH },
            );
            assert.deepEqual(
                decoded,
                {
                    size: [w, h],
                    corners: [
                        [255, 0, 0, 255],
                        [0, 255, 0, 255],
                        [0, 0, 255, 255],
                        [255, 0, 255, 255],
                    ],
                    hole: fill,
                    edges: top ? [fill, fill] : [],
                },
                `${background} ${name}: full frame, alpha and padding`,
            );
        }
    }
    for (const box of await checkboxes.all()) await box.uncheck();
    await sku.getByText("请至少选择一个规格").waitFor();
    assert.equal(await exportButton.isDisabled(), true);
    assert.deepEqual(files.get(sourceId), Buffer.from(image, "base64"));
    assert.equal(uploadKeys.length, beforeUploads, "SKU exports must not upload or replace the original");
    console.log("PASS Chrome: saved/reopened SKU settings; decoded 3 PNG sizes on both white and transparent backgrounds. All corner markers, inner alpha and padding preserved; empty selection blocked and original unchanged.");

    const cutout = await page.evaluate(() => {
        const sheet = document.createElement("canvas");
        sheet.width = 73;
        sheet.height = 49;
        const ctx = sheet.getContext("2d");
        ctx.fillStyle = "#405a87";
        ctx.fillRect(15, 8, 43, 31);
        ctx.fillStyle = "#e2c51c";
        ctx.fillRect(20, 11, 3, 21);
        ctx.fillStyle = "#112233";
        ctx.fillRect(21, 23, 29, 2);
        ctx.clearRect(33, 19, 6, 7);
        ctx.fillStyle = "rgba(64,96,192,0.5)";
        ctx.fillRect(12, 8, 3, 31);
        return sheet.toDataURL("image/png").split(",")[1];
    });
    const sceneKey = "cutout-73x49";
    files.set(sceneKey, Buffer.from(cutout, "base64"));
    const sceneURL = `${mediaOrigin}/${sceneKey}`;
    const sceneAsset = { ...structuredClone(asset), id: "verified-cutout", title: "透明底商品", coverUrl: sceneURL, data: { ...asset.data, dataUrl: sceneURL, storageKey: `resource:${sceneKey}`, width: 73, height: 49, bytes: files.get(sceneKey).length } };
    const sceneSource = {
        ...structuredClone(skuProject.nodes.find((n) => n.id === "source")),
        title: sceneAsset.title,
        metadata: { assetId: sceneAsset.id, storageKey: sceneAsset.data.storageKey, content: sceneURL, naturalWidth: 73, naturalHeight: 49, manualSize: true },
    };
    const sceneProject = { ...structuredClone(skuProject), id: "scene-check", revision: 1, connections: [], nodes: [sceneSource] };
    await context.close();
    context = await browser.newContext(contextOptions);
    await context.route(/^https?:/, fixture(sceneProject, sceneAsset));
    page = await context.newPage();
    observe(page);
    await page.goto(`${origin}/canvas/${sceneProject.id}`, { waitUntil: "domcontentloaded" });
    await page.locator('[data-node-id="source"]').click({ position: { x: 18, y: 24 } });
    await addFunctionNode(page, "商品裂变");
    const sceneCard = () => page.getByRole("region", { name: "商品裂变工作区" });
    const sceneMode = sceneCard().getByRole("combobox", { name: "处理方式" });
    assert.equal(await sceneMode.inputValue(), "model");
    await sceneMode.selectOption("local");
    for (const label of ["棚拍白", "暖砂", "雾蓝"]) await sceneCard().getByRole("checkbox", { name: label }).check();
    await waitForSave(() => sceneProject.nodes.find((n) => n.type === "product-variation")?.metadata.productScenes.length === 3, "background selections must reach actual save");
    await page.reload({ waitUntil: "domcontentloaded" });
    await sceneCard().getByText("已选 3 个背景 · PNG").waitFor();
    assert.equal(await sceneMode.inputValue(), "local");
    const [scenesZip] = await Promise.all([page.waitForEvent("download"), sceneCard().getByRole("button", { name: "下载换景 ZIP" }).click()]);
    assert.match(scenesZip.suggestedFilename(), /保真换景\.zip$/);
    const sceneFiles = unzipSync(await readFile(await scenesZip.path()));
    assert.deepEqual(Object.keys(sceneFiles).sort(), ["棚拍白.png", "雾蓝.png", "暖砂.png"].sort());
    const totals = await page.evaluate(
        async ({ cutout, result }) => {
            async function decode(base64) {
                const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
                const { width, height } = image,
                    c = document.createElement("canvas");
                c.width = width;
                c.height = height;
                const ctx = c.getContext("2d");
                ctx.drawImage(image, 0, 0);
                image.close();
                return { width, height, data: ctx.getImageData(0, 0, width, height).data };
            }
            const source = await decode(cutout);
            const stats = { opaque: 0, translucent: 0, background: 0, wrong: 0 };
            for (const [name, top, bottom] of [
                ["棚拍白", [255, 255, 255], [255, 255, 255]],
                ["雾蓝", [240, 247, 252], [164, 191, 210]],
                ["暖砂", [255, 245, 227], [215, 181, 151]],
            ]) {
                const pic = await decode(result[`${name}.png`]);
                if (pic.width !== 73 || pic.height !== 49) throw new Error("换景改变了原件尺寸");
                for (let y = 0; y < 49; y++)
                    for (let x = 0; x < 73; x++) {
                        const i = (y * 73 + x) * 4,
                            alpha = source.data[i + 3] / 255;
                        const expected = top.map((a, ch) => Math.round(source.data[i + ch] * alpha + Math.round(a + ((bottom[ch] - a) * y) / 48) * (1 - alpha)));
                        stats[alpha === 1 ? "opaque" : alpha === 0 ? "background" : "translucent"]++;
                        if (expected.some((v, ch) => v !== pic.data[i + ch]) || pic.data[i + 3] !== 255) stats.wrong++;
                    }
            }
            return stats;
        },
        { cutout, result: Object.fromEntries(Object.entries(sceneFiles).map(([name, data]) => [name, Buffer.from(data).toString("base64")])) },
    );
    assert.equal(totals.wrong, 0);
    assert.ok(totals.opaque > 0 && totals.translucent > 0 && totals.background > 0);
    assert.ok(accesses.some((a) => a.resourceId === sceneKey && a.purpose === "browser-process" && a.variant === "original"));
    for (const box of await sceneCard().getByRole("checkbox").all()) await box.uncheck();
    assert.equal(await sceneCard().getByRole("button", { name: "下载换景 ZIP" }).isDisabled(), true);
    assert.deepEqual(files.get(sceneKey), Buffer.from(cutout, "base64"));
    // Now connect a saved ordinary photo with opaque edges and an internal transparent hole. The tool must refuse it, not repaint the product.
    const flat = {
        ...structuredClone(sceneProject),
        id: "scene-opaque",
        nodes: [structuredClone(project.nodes.find((n) => n.id === "source")), { ...structuredClone(sceneProject.nodes.find((n) => n.type === "product-variation")), metadata: { productScenes: ["white"] } }],
    };
    await context.close();
    context = await browser.newContext(contextOptions);
    await context.route(/^https?:/, fixture(flat));
    page = await context.newPage();
    observe(page);
    await page.goto(`${origin}/canvas/${flat.id}`, { waitUntil: "domcontentloaded" });
    const refused = [];
    page.on("download", (d) => refused.push(d.suggestedFilename()));
    await sceneCard().getByRole("button", { name: "下载换景 ZIP" }).click();
    await sceneCard().getByRole("alert").filter({ hasText: "未检测到透明外缘" }).waitFor();
    assert.deepEqual(refused, []);
    assert.equal(uploadKeys.length, beforeUploads);
    console.log(
        `PASS Chrome: reopened scene selection, decoded 3 x 73x49 original-size PNGs; ${totals.opaque} opaque, ${totals.translucent} partial and ${totals.background} transparent pixel checks, ${totals.wrong} differing. Refused opaque photo and empty selection, no upload.`,
    );
    assert.deepEqual(unexpected, [], "unexpected API write (generation or billing must never run)");
    assert.deepEqual(pageErrors, [], "uncaught errors in the real editor");
}
try {
    await runChecks();
} finally {
    await browser.close();
    if (media.listening) await new Promise((done) => media.close(done));
}

import assert from "node:assert/strict";
import { functionLibrary, seedLegacyFunctionNode } from "./canvas-function-library.mjs";
import { readFile } from "node:fs/promises";
import { unzipSync } from "fflate";

// Starting state is the actual project save and uploaded PNG from the extraction check, not a fabricated result.
export async function checkPrintHandoff({ browser, contextOptions, origin, project, fixture, savedId, bytes, uploadKeys, waitForSave, unexpected }) {
    const data = structuredClone(project);
    data.id = "print-handoff";
    data.nodes = data.nodes.filter((n) => n.id === "source" || n.type === "print-extraction");
    const tool = data.nodes.find((n) => n.type === "print-extraction");
    data.connections = data.connections.filter((e) => e.toNodeId === tool.id && e.fromNodeId === "source");
    // Pin a reproducible camera and leave space to the right for the manual drops.
    tool.position = { x: 50, y: 80 };
    data.nodes.find((n) => n.id === "source").position = { x: -650, y: 80 };
    data.viewport = { x: 160, y: 90, k: 0.9 };
    const originalUploads = uploadKeys.slice();
    const errors = [];
    const traffic = [];
    const results = () => data.nodes.filter((n) => n.type === "image" && n.metadata?.copiedFromNodeId === tool.id);
    async function reopen() {
        const context = await browser.newContext(contextOptions);
        await context.route(/^https?:/, fixture(data));
        const page = await context.newPage();
        page.setDefaultTimeout(20000);
        page.on("pageerror", (e) => errors.push(e.message));
        page.on("console", (msg) => traffic.push(`console ${msg.type()} ${msg.text()}`));
        page.on("request", (req) => {
            const url = new URL(req.url());
            if (!url.pathname.startsWith("/api/")) return;
            const body = url.pathname.endsWith("/operations")
                ? req
                      .postDataJSON()
                      ?.operations?.map((op) => op.type)
                      .join(",") || ""
                : "";
            traffic.push(`request ${req.method()} ${url.pathname} ${body}`);
        });
        page.on("requestfailed", (req) => {
            const url = new URL(req.url());
            if (url.pathname.startsWith("/api/")) traffic.push(`failed ${req.method()} ${url.pathname} ${req.failure()?.errorText}`);
        });
        page.on("response", (r) => {
            const url = new URL(r.url());
            if (!url.pathname.startsWith("/api/")) return;
            const body = url.pathname.endsWith("/operations")
                ? ` ${
                      r
                          .request()
                          .postDataJSON()
                          ?.operations?.map((op) => op.type)
                          .join(",") || ""
                  }`
                : "";
            traffic.push(`${r.status()} ${r.request().method()} ${url.pathname}${body}`);
        });
        await page.goto(`${origin}/canvas/${data.id}`, { waitUntil: "domcontentloaded" });
        const print = page.getByRole("region", { name: "印花提取工作区" });
        const place = print.getByRole("button", { name: "使用结果图" });
        await place.waitFor();
        const modelGuide = page.getByRole("button", { name: "关闭模型配置引导" });
        if (await modelGuide.isVisible()) await modelGuide.click();
        return { context, page, print, place };
    }
    let screen = await reopen();
    try {
        const slider = screen.print.getByRole("slider", { name: "底色容差" });
        await slider.press("ArrowRight");
        await screen.print.getByRole("button", { name: "下载上次 PNG" }).waitFor();
        assert.equal(await screen.place.count(), 0, "old saved bytes cannot be presented as the current result");
        await slider.press("ArrowLeft");
        await screen.place.click();
        const afterPlace = await screen.page.evaluate(async () => ({
            localStorage: Object.keys(localStorage),
            indexedDB: (await indexedDB.databases()).map(({ name, version }) => ({ name, version })),
            nodes: [...document.querySelectorAll("[data-node-id]")].map((el) => el.getAttribute("data-node-id")),
        }));
        traffic.push(`after-place ${JSON.stringify(afterPlace)}`);
        await waitForSave(() => results().length === 1, "a saved PNG should become one ordinary image node");
        const image = results()[0];
        assert.deepEqual([image.metadata.storageKey, image.metadata.naturalWidth, image.metadata.naturalHeight, image.metadata.mimeType], [`resource:${savedId}`, 360, 360, "image/png"]);
        assert.equal(image.metadata.printExtraction, undefined);
        await screen.page.getByRole("button", { name: "撤销", exact: true }).click();
        await waitForSave(() => results().length === 0, "undo should remove the result image but not its source");
        assert.equal(tool.metadata.storageKey, `resource:${savedId}`);
        await screen.page.getByRole("button", { name: "重做", exact: true }).click();
        await waitForSave(() => results()[0]?.id === image.id, "redo should restore the same image");
        await screen.context.close();
        seedLegacyFunctionNode(data, "print-vector", "印花矢量描摹", image.id);
        screen = await reopen();
        const { page, place } = screen;
        await place.click();
        const focus = page.locator(`[data-node-id="${image.id}"]`);
        await focus.waitFor();
        const { trigger: create, panel: palette } = functionLibrary(page);
        async function drop(query, name, x, y) {
            await create.click();
            await palette.getByRole("searchbox").fill(query);
            const button = palette.getByRole("button", { name });
            const box = await button.boundingBox();
            assert.ok(box);
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
            await page.mouse.down();
            await page.mouse.move(x, y, { steps: 10 });
            await page.mouse.up();
            await create.click();
        }
        const vector = page.getByRole("region", { name: "印花矢量描摹工作区" });
        await vector.getByText(image.title, { exact: true }).waitFor();
        const [svgDownload] = await Promise.all([page.waitForEvent("download"), vector.getByRole("button", { name: "下载 SVG" }).click()]);
        const svg = await readFile(await svgDownload.path(), "utf8");
        assert.match(svg, /<path\b/);
        assert.doesNotMatch(svg, /<image\b/);
        await focus.click({ position: { x: 18, y: 24 } });
        await drop("SKU", "添加SKU 多规格交付节点", 1100, 650);
        const sku = page.getByRole("region", { name: "SKU 多规格交付工作区" });
        await page.getByRole("textbox", { name: "图片提示词" }).waitFor({ state: "hidden" });
        await sku.getByRole("radio", { name: "透明底" }).check();
        const [zipDownload] = await Promise.all([page.waitForEvent("download"), sku.getByRole("button", { name: "下载规格 ZIP" }).click()]);
        const entries = Object.entries(unzipSync(await readFile(await zipDownload.path())));
        assert.equal(entries.length, 1);
        assert.match(entries[0][0], /800x800\.png$/);
        const checks = await page.evaluate(
            async ({ source, svg, sku }) => {
                async function pixels(src, size, expectedNaturalSize) {
                    const img = new Image();
                    img.src = src;
                    await img.decode();
                    if (img.naturalWidth !== expectedNaturalSize || img.naturalHeight !== expectedNaturalSize) throw new Error("wrong original size");
                    const ctx = new OffscreenCanvas(size, size).getContext("2d");
                    ctx.drawImage(img, 0, 0, size, size);
                    return ctx.getImageData(0, 0, size, size).data;
                }
                const counts = [];
                for (const [size, url] of [
                    [360, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`],
                    [800, `data:image/png;base64,${sku}`],
                ]) {
                    const [expected, actual] = await Promise.all([pixels(`data:image/png;base64,${source}`, size, 360), pixels(url, size, size)]);
                    let wrong = 0;
                    for (let i = 0; i < actual.length; i += 4) if (expected[i] !== actual[i] || expected[i + 1] !== actual[i + 1] || expected[i + 2] !== actual[i + 2] || expected[i + 3] !== actual[i + 3]) wrong++;
                    counts.push(wrong);
                }
                return counts;
            },
            { source: bytes.toString("base64"), svg, sku: Buffer.from(entries[0][1]).toString("base64") },
        );
        assert.deepEqual(checks, [0, 0]);
        await waitForSave(
            () => ["print-vector", "sku-delivery"].every((type) => data.connections.some((e) => e.fromNodeId === image.id && data.nodes.some((n) => n.id === e.toNodeId && n.type === type))),
            "both downstream nodes reference the saved result, not the raw shirt",
        );
        assert.equal(results().length, 1, "using the same result twice should only focus the first image");
        assert.deepEqual(uploadKeys, originalUploads, "placing, restoring, vectorizing and delivering the result must not reupload the PNG");
        assert.deepEqual(errors, []);
        console.log(
            "PASS Chrome: saved print -> reusable image (undo, redo, reopen, no duplicate or reupload) -> editable 360x360 SVG / transparent 800x800 SKU PNG. All 769,600 output pixels matched the extracted print; obsolete settings cannot place it.",
        );
    } catch (cause) {
        const nodes = await screen.page.locator("[data-node-id]").evaluateAll((els) => els.map((el) => el.dataset.nodeId));
        const notices = await screen.page.locator('[role="alert"], .ant-message-notice-content').allTextContents();
        throw new Error(
            `${cause.message}; DOM=${nodes}; saved=${data.nodes.map((n) => `${n.type}:${n.id}:${n.metadata?.copiedFromNodeId || "-"}`)}; revision=${data.revision}; alerts=${notices}; debug=${traffic.filter((entry) => entry.includes("[canvas-debug]") || entry.includes("/operations"))}; traffic=${traffic.slice(-12)}; unexpected=${unexpected}; errors=${errors}`,
            { cause },
        );
    } finally {
        await screen.context.close();
    }
}

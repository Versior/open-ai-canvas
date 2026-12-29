import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { decode, encode } from "fast-png";
import { unzipSync } from "fflate";
import { seedLegacyFunctionNode } from "./canvas-function-library.mjs";

export async function checkPngUtilities({ page, context, browser, contextOptions, observe, origin, mediaOrigin, files, project, asset, fixture, accesses, uploadKeys, waitForSave }) {
    const key = "utility-original";
    const data = new Uint8Array(8 * 6 * 4);
    // Transparent RGB (including inside the crop) must not influence the palette.
    for (let i = 0; i < data.length; i += 4) data.set([143, 78, 19, 0], i);
    for (const [x, y, r, g, b, a] of [
        [2, 1, 40, 60, 80, 1],
        [5, 2, 220, 48, 32, 255],
        [3, 3, 220, 48, 32, 100],
    ])
        data.set([r, g, b, a], (y * 8 + x) * 4);
    files.set(key, Buffer.from(encode({ width: 8, height: 6, data, channels: 4 })));
    const url = `${mediaOrigin}/${key}`,
        storageKey = `resource:${key}`;
    const src = { ...structuredClone(asset), id: "utility-asset", coverUrl: url, data: { ...asset.data, storageKey, dataUrl: url, width: 8, height: 6, bytes: files.get(key).length } };
    const draft = { ...structuredClone(project), id: "png-utility-check" };
    Object.assign(draft.nodes[0].metadata, { content: url, storageKey, assetId: src.id, naturalWidth: 8, naturalHeight: 6 });
    // Navigating away can flush pending operations from the previous project. Route by the project in the URL, not the newest fixture.
    const projects = new Map();
    function register(doc, original) {
        const handler = fixture(doc, original);
        projects.set(doc.id, handler);
        return handler;
    }
    let current = register(draft, src);
    await context.route(/^https?:/, (route) => {
        const id = /^\/api\/canvas-projects\/([^/]+)(?:\/|$)/.exec(new URL(route.request().url()).pathname)?.[1];
        return (projects.get(id) ?? current)(route);
    });
    const types = [
        ["透明边裁切", "trim-transparent", "下载裁边 PNG"],
        ["商品主色卡", "product-palette", "下载色卡 SVG"],
        ["商品白底检查", "product-white-check", "检查四边"],
        ["商品铺白底", "product-white-matte", "下载白底 PNG"],
        ["商品主图方版", "product-square", "下载方版 PNG"],
        ["印花平铺打样", "print-tile-proof", "下载平铺 PNG"],
        ["热转印镜像", "print-mirror", "下载镜像 PNG"],
        ["印花透明度版", "print-alpha-plate", "下载灰度 PNG"],
        ["印花实色分版", "print-color-plates", "下载分版 ZIP"],
        ["印花印刷尺寸", "print-density-300", "下载 300 PPI PNG"],
        ["详情长图切片", "detail-slices", "下载切片 ZIP"],
    ];
    for (const [name, type] of types) seedLegacyFunctionNode(draft, type, name);
    const mode = page.getByRole.bind(page);
    for (const [name, type, action] of types) {
        const saved = structuredClone(draft);
        saved.id = `legacy-project-${type}`;
        saved.nodes = saved.nodes.filter((n) => n.id === "source" || n.type === type);
        saved.connections = saved.connections.filter((c) => c.toNodeId === saved.nodes[1].id);
        current = register(saved, src);
        await page.goto(`${origin}/canvas/${saved.id}`, { waitUntil: "domcontentloaded" });
        const card = mode("region", { name: `${name}工作区` });
        const button = card.getByRole("button", { name: action });
        await card.getByText(saved.nodes[0].title, { exact: true }).waitFor();
        if (type === "detail-slices") {
            // Replace the 8×6 fixture with a distinct version and reopen the real, persisted tool.
            const height = 3001,
                width = 8,
                id = "long-detail-original";
            const pixels = Uint8Array.from({ length: width * height * 4 }, (_, i) => (Math.floor(i / 17) + 13 * i) & 255);
            const original = Buffer.from(encode({ width, height, channels: 4, data: pixels }));
            files.set(id, Buffer.from(original));
            const tall = structuredClone(saved),
                input = structuredClone(src);
            tall.id = "detail-slices-check";
            const slice = tall.nodes.find((n) => n.type === type);
            input.id = "detail-long";
            input.coverUrl = `${mediaOrigin}/${id}`;
            Object.assign(input.data, { storageKey: `resource:${id}`, height, bytes: original.length, dataUrl: input.coverUrl });
            Object.assign(tall.nodes[0].metadata, { storageKey: input.data.storageKey, content: input.coverUrl, assetId: input.id, naturalHeight: height });
            current = register(tall, input);
            await page.goto(`${origin}/canvas/${tall.id}`, { waitUntil: "domcontentloaded" });
            await card.getByText("3 张 PNG · 原宽 8 px").waitFor();
            let select = card.getByRole("combobox", { name: "切片规格" });
            await select.selectOption("douyin");
            await waitForSave(() => tall.nodes.find((n) => n.id === slice.id)?.metadata?.detailSlicePlatform === "douyin", "切片规格未保存");
            await page.reload({ waitUntil: "domcontentloaded" });
            await card.getByText("2 张 PNG · 原宽 8 px").waitFor();
            assert.equal(await select.inputValue(), "douyin");
            const [zip] = await Promise.all([page.waitForEvent("download"), button.click()]);
            assert.match(zip.suggestedFilename(), /切片\.zip$/);
            const entries = unzipSync(await readFile(await zip.path()));
            assert.deepEqual(Object.keys(entries), ["商品_详情_01of02_v1.png", "商品_详情_02of02_v1.png"]);
            let row = 0;
            for (const bytes of Object.values(entries)) {
                const png = decode(bytes, { checkCrc: true });
                assert.deepEqual([png.channels, png.depth, png.width], [4, 8, width]);
                assert.deepEqual(Buffer.from(png.data), Buffer.from(pixels.subarray(row * width * 4, (row + png.height) * width * 4)));
                row += png.height;
            }
            assert.equal(row, height);
            assert.deepEqual(files.get(id), original);
            continue;
        }
        if (type === "product-white-check") {
            await button.click();
            const report = card.getByRole("group", { name: "商品白底检查内容" }).getByRole("status");
            await report.getByText("四边并非全纯白").waitFor();
            assert.match(await report.innerText(), /共 24 个边缘像素/);
            assert.deepEqual(await report.locator("dd").allTextContents(), ["0", "0", "0", "24"]);
            continue;
        }
        const [file] = await Promise.all([page.waitForEvent("download"), button.click()]);
        const bytes = await readFile(await file.path());
        if (type === "trim-transparent") {
            assert.match(file.suggestedFilename(), /裁边\.png$/);
            const png = decode(bytes, { checkCrc: true });
            assert.deepEqual([png.width, png.height, png.channels, png.depth], [4, 3, 4, 8]);
            for (let y = 0; y < 3; y++) assert.deepEqual([...png.data.subarray(y * 16, y * 16 + 16)], [...data.subarray(((y + 1) * 8 + 2) * 4, ((y + 1) * 8 + 6) * 4)]);
        } else if (type === "product-square") {
            assert.match(file.suggestedFilename(), /方版\.png$/);
            await card.getByText("8 × 6 → 8 × 8", { exact: true }).waitFor();
            const png = decode(bytes, { checkCrc: true });
            assert.deepEqual([png.width, png.height, png.channels, png.depth], [8, 8, 3, 8]);
            for (let y = 0; y < 8; y++)
                for (let x = 0; x < 8; x++) {
                    const i = ((y - 1) * 8 + x) * 4,
                        out = (y * 8 + x) * 3;
                    const color = y === 0 || y === 7 ? [255, 255, 255] : [...data.slice(i, i + 3)].map((c) => Math.round(255 + ((c - 255) * data[i + 3]) / 255));
                    assert.deepEqual([...png.data.subarray(out, out + 3)], color);
                }
        } else if (type === "print-density-300") {
            assert.match(file.suggestedFilename(), /300ppi\.png$/);
            assert.match(await card.getByRole("group", { name: "印花印刷尺寸内容" }).getByRole("status").innerText(), /0\.7 × 0\.5 mm/);
            const png = decode(bytes, { checkCrc: true });
            assert.deepEqual([png.width, png.height, png.channels, png.resolution], [8, 6, 4, { x: 11811, y: 11811, unit: 1 }]);
            assert.deepEqual(Array.from(png.data), Array.from(data));
            assert.deepEqual(Buffer.concat([bytes.subarray(0, 33), bytes.subarray(54)]), files.get(key));
        } else if (type === "print-color-plates") {
            assert.match(file.suggestedFilename(), /实色分版\.zip$/);
            const entries = unzipSync(bytes);
            assert.deepEqual(Object.keys(entries), ["283C50.png", "DC3020.png"]);
            for (const [name, raw] of Object.entries(entries)) {
                const png = decode(raw, { checkCrc: true });
                assert.deepEqual([png.width, png.height, png.depth, png.channels], [8, 6, 8, 1]);
                for (let p = 0; p < 48; p++) {
                    const i = 4 * p,
                        rgb = data[i] * 65536 + data[i + 1] * 256 + data[i + 2];
                    assert.equal(png.data[p], rgb === parseInt(name.slice(0, 6), 16) ? data[i + 3] : 0);
                }
            }
        } else if (type === "print-alpha-plate") {
            assert.match(file.suggestedFilename(), /透明度版\.png$/);
            const png = decode(bytes, { checkCrc: true });
            assert.deepEqual([png.width, png.height, png.channels, png.depth], [8, 6, 1, 8]);
            assert.deepEqual(
                [...png.data],
                [...data].filter((_, i) => i % 4 === 3),
            );
        } else if (type === "product-white-matte" || type === "print-tile-proof" || type === "print-mirror") {
            const tile = type === "print-tile-proof",
                mirror = type === "print-mirror";
            assert.ok(file.suggestedFilename().endsWith(tile ? "平铺.png" : mirror ? "镜像.png" : "白底.png"));
            const png = decode(bytes, { checkCrc: true });
            assert.deepEqual([png.width, png.height, png.channels, png.depth], [tile ? 16 : 8, tile ? 12 : 6, tile || mirror ? 4 : 3, 8]);
            for (let y = 0; y < png.height; y++)
                for (let x = 0; x < png.width; x++) {
                    const i = ((y % 6) * 8 + (mirror ? 7 - x : x % 8)) * 4,
                        out = (y * png.width + x) * png.channels;
                    const rgba = [...data.subarray(i, i + 4)];
                    const expected = tile || mirror ? rgba : rgba.slice(0, 3).map((c) => Math.round(255 + ((c - 255) * rgba[3]) / 255));
                    assert.deepEqual([...png.data.subarray(out, out + png.channels)], expected);
                }
        } else {
            assert.match(file.suggestedFilename(), /色卡\.svg$/);
            const swatches = await page.evaluate((xml) => {
                const doc = new DOMParser().parseFromString(xml, "image/svg+xml");
                if (doc.querySelector("parsererror") || doc.documentElement.namespaceURI !== "http://www.w3.org/2000/svg") throw Error("invalid SVG");
                return [...doc.querySelectorAll("g")].map((g) => [g.querySelector("rect").getAttribute("fill"), g.querySelector("text").textContent]);
            }, bytes.toString("utf8"));
            assert.deepEqual(swatches, [
                ["#dc3020", "#DC3020"],
                ["#283c50", "#283C50"],
            ]);
        }
    }
    assert.ok(accesses.some((a) => a.resourceId === key && a.variant === "original" && a.purpose === "browser-process"));
    const jpeg = Buffer.from(
        await page.evaluate(() => {
            const canvas = document.createElement("canvas");
            canvas.width = 8;
            canvas.height = 6;
            const ctx = canvas.getContext("2d");
            ctx.fillStyle = "white";
            ctx.fillRect(0, 0, 8, 6);
            return canvas.toDataURL("image/jpeg").split(",")[1];
        }),
        "base64",
    );
    for (const [id, bytes] of [
        ["white-jpeg", jpeg],
        ["invalid-original", Buffer.from("not an image")],
    ]) {
        files.set(id, bytes);
        const sample = { ...structuredClone(src), id: `asset-${id}`, coverUrl: `${mediaOrigin}/${id}` };
        Object.assign(sample.data, { storageKey: `resource:${id}`, dataUrl: sample.coverUrl, bytes: bytes.length, mimeType: "image/jpeg" });
        const isolated = { ...structuredClone(draft), id: `white-edge-${id}` };
        isolated.nodes = isolated.nodes.filter((n) => n.id === "source" || n.type === "product-white-check");
        isolated.connections = isolated.connections.filter((c) => c.toNodeId === isolated.nodes[1].id);
        Object.assign(isolated.nodes[0].metadata, { storageKey: sample.data.storageKey, content: sample.coverUrl, assetId: sample.id });
        current = register(isolated, sample);
        await page.goto(`${origin}/canvas/${isolated.id}`, { waitUntil: "domcontentloaded" });
        const card = mode("region", { name: "商品白底检查工作区" });
        const report = card.getByRole("group", { name: "商品白底检查内容" }).getByRole("status");
        await card.waitFor();
        assert.equal(await report.count(), 0);
        await card.getByRole("button", { name: "检查四边" }).click();
        if (id === "white-jpeg") {
            await report.getByText("四边均为纯白").waitFor();
            assert.deepEqual(await card.locator("dd").allTextContents(), ["24", "0", "0", "0"]);
        } else {
            await card.getByRole("alert").waitFor();
            assert.equal(await report.count(), 0);
            assert.ok(await card.getByRole("button", { name: "检查四边" }).isEnabled());
        }
    }
    assert.equal(uploadKeys.length, 0);
    const sharePath = "/api/public/canvas-shares/utility-only",
        privateRequests = [];
    const guest = await browser.newContext(contextOptions);
    try {
        await guest.route(/^https?:/, (route) => {
            const url = new URL(route.request().url()),
                { pathname } = url;
            if (url.origin === mediaOrigin) {
                privateRequests.push("original media");
                return route.abort();
            }
            if (url.origin !== origin) return route.abort();
            if (!pathname.startsWith("/api/")) return route.continue();
            if (pathname === sharePath)
                return route.fulfill({
                    json: { code: 0, data: { project: { ...draft, nodes: draft.nodes.filter((n) => n.id !== "source").map((n, i) => ({ ...n, position: { x: 50 + i * 365, y: 80 }, metadata: {} })), connections: [], viewport: { x: 40, y: 40, k: 1 } } } },
                });
            if (/^\/api\/(resources|tasks|assets|ai|canvas-projects)(\/|$)/.test(pathname) || route.request().method() !== "GET") privateRequests.push(`${route.request().method()} ${pathname}`);
            return route.fulfill({ json: { code: 0, data: {} } });
        });
        const shared = await guest.newPage();
        observe(shared);
        await shared.goto(`${origin}/share/canvas/utility-only`, { waitUntil: "domcontentloaded" });
        for (const [name] of types) {
            const card = shared.getByRole("region", { name: `${name}只读预览` });
            await card.waitFor();
            assert.equal(await card.locator("img,button,input,select,a[download]").count(), 0);
        }
    } finally {
        await guest.close();
    }
    assert.deepEqual(privateRequests, []);
    console.log(
        `PASS Chrome: decoded crop, white matte, centered 1:1 square, 2×2 tile, mirror, alpha plate, both RGB coverage plates, 300 PPI, SVG and a two-PNG ZIP reassembled to 8×3001 RGBA. Saved slice preset, edge reports, invalid input and ${types.length} read-only share cards verified; no uploads or model tasks.`,
    );
}

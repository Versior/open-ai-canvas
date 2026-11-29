import assert from "node:assert/strict";
import { seedLegacyFunctionNode } from "./canvas-function-library.mjs";
import { readFile } from "node:fs/promises";

export async function checkPrintVector({ page, context, origin, mediaOrigin, files, project, asset, fixture, accesses, uploadKeys, waitForSave }) {
    const samples = await page.evaluate(() => {
        const c = document.createElement("canvas");
        c.width = 73;
        c.height = 49;
        const ctx = c.getContext("2d");
        ctx.fillStyle = "#b42c1e";
        ctx.fillRect(1, 3, 71, 41);
        ctx.clearRect(9, 7, 5, 8);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(25, 8, 16, 13);
        ctx.fillRect(0, 0, 2, 2);
        const flat = c.toDataURL().split(",")[1];
        ctx.fillStyle = "rgba(0,0,0,0.5)";
        ctx.fillRect(0, 48, 1, 1);
        return [flat, c.toDataURL().split(",")[1]];
    });
    const originalUploads = uploadKeys.length;
    const open = async (id, sample, initial) => {
        const key = `vector-${id}`;
        const dataUrl = `${mediaOrigin}/${key}`;
        files.set(key, Buffer.from(sample, "base64"));
        const sourceAsset = { ...asset, id: key, title: "双色印花", coverUrl: dataUrl, data: { ...asset.data, width: 73, height: 49, dataUrl, storageKey: `resource:${key}`, bytes: files.get(key).length } };
        const draft = { ...structuredClone(initial), id: `${key}-project`, revision: 1 };
        const source = draft.nodes.find((n) => n.id === "source");
        Object.assign(source, { title: sourceAsset.title, metadata: { assetId: key, storageKey: `resource:${key}`, content: dataUrl, naturalWidth: 73, naturalHeight: 49, manualSize: true } });
        await context.route(/^https?:/, fixture(draft, sourceAsset));
        await page.goto(`${origin}/canvas/${draft.id}`, { waitUntil: "domcontentloaded" });
        return draft;
    };
    const archived = structuredClone(project);
    seedLegacyFunctionNode(archived, "print-vector", "印花矢量描摹");
    const flat = await open("flat", samples[0], archived);
    const card = page.getByRole("region", { name: "印花矢量描摹工作区" });
    const drop = card.getByRole("checkbox", { name: "移除所有纯白色" });
    const button = card.getByRole("button", { name: "下载 SVG" });
    const root = () => flat.nodes.find((n) => n.type === "print-vector");
    await card.getByText("双色印花", { exact: true }).waitFor();
    assert.equal(await drop.isChecked(), false);
    const counts = [];
    for (const removeWhite of [false, true]) {
        if (removeWhite) {
            await drop.check();
            await waitForSave(() => root()?.metadata.printVectorDropWhite === true && flat.connections.some((c) => c.fromNodeId === "source" && c.toNodeId === root().id), "vector connection and white ink option must persist");
            await page.reload({ waitUntil: "domcontentloaded" });
            await card.getByText("双色印花", { exact: true }).waitFor();
            assert.equal(await drop.isChecked(), true);
        }
        const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
        assert.match(download.suggestedFilename(), /\.svg$/i);
        const svg = await readFile(await download.path(), "utf8");
        const stats = await page.evaluate(
            async ({ svg, png, removeWhite }) => {
                const root = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
                const raster = async (url) => {
                    const im = new Image();
                    im.src = url;
                    await im.decode();
                    if (im.naturalWidth !== 73 || im.naturalHeight !== 49) throw new Error("export changed original dimensions");
                    const c = document.createElement("canvas");
                    c.width = 73;
                    c.height = 49;
                    const ctx = c.getContext("2d");
                    ctx.drawImage(im, 0, 0);
                    return ctx.getImageData(0, 0, 73, 49).data;
                };
                const [actual, original] = await Promise.all([raster(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`), raster(`data:image/png;base64,${png}`)]);
                let white = 0,
                    wrong = 0,
                    transparent = 0;
                for (let i = 0; i < actual.length; i += 4) {
                    const isWhite = original.slice(i, i + 4).every((v) => v === 255);
                    if (isWhite) white++;
                    if (!actual[i + 3]) transparent++;
                    if (actual.slice(i, i + 4).some((v, j) => v !== (removeWhite && isWhite ? 0 : original[i + j]))) wrong++;
                }
                return { tags: [root.localName, ...Array.from(root.querySelectorAll("*"), (e) => e.localName)], fills: Array.from(root.querySelectorAll("path[d]"), (p) => p.getAttribute("fill")).sort(), wrong, white, transparent };
            },
            { svg, png: samples[0], removeWhite },
        );
        assert.deepEqual(stats.tags, removeWhite ? ["svg", "path"] : ["svg", "path", "path"]);
        assert.deepEqual(stats.fills, removeWhite ? ["#b42c1e"] : ["#b42c1e", "#ffffff"]);
        assert.equal(stats.wrong, 0);
        assert.equal(stats.white, 212);
        counts.push(stats.transparent);
    }
    assert.equal(counts[1] - counts[0], 212);
    assert.ok(accesses.some((a) => a.resourceId === "vector-flat" && a.purpose === "browser-process" && a.variant === "original"));
    assert.deepEqual(files.get("vector-flat"), Buffer.from(samples[0], "base64"));
    await open("partial", samples[1], flat);
    const downloads = [];
    page.on("download", (e) => downloads.push(e.suggestedFilename()));
    await button.click();
    await card.getByRole("alert").filter({ hasText: "含半透明边缘" }).waitFor();
    assert.deepEqual(downloads, []);
    assert.equal(uploadKeys.length, originalUploads);
    console.log(`PASS Chrome: editable SVG with 2/1 actual paths, two 73x49 full RGBA comparisons, 0 differing pixels; 212 white pixels kept/removed, ${counts.join("/")} transparent. Reopened draft, refused partial alpha; no upload.`);
}

import assert from "node:assert/strict";
import { addFunctionNode } from "./canvas-function-library.mjs";

export async function checkPrintEdges({ browser, contextOptions, origin, mediaOrigin, project, asset, fixture, files, downloadPNG, waitForSave }) {
    const context = await browser.newContext(contextOptions);
    try {
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        const key = "edge-ink",
            dataUrl = `${mediaOrigin}/${key}`;
        const original = Buffer.from(
            await page.evaluate(() => {
                const c = Object.assign(document.createElement("canvas"), { width: 40, height: 32 });
                const ctx = c.getContext("2d");
                ctx.fillStyle = "white";
                ctx.fillRect(0, 0, 40, 32);
                ctx.fillStyle = "#224466";
                ctx.fillRect(4, 4, 32, 24);
                ctx.fillStyle = "white";
                ctx.fillRect(12, 10, 16, 12);
                ctx.clearRect(1, 15, 2, 3);
                ctx.fillStyle = "rgba(255,255,255,0.5)";
                ctx.fillRect(1, 15, 2, 3);
                return c.toDataURL().split(",")[1];
            }),
            "base64",
        );
        files.set(key, original);
        const data = { ...structuredClone(project), id: "edge-ink-check" };
        Object.assign(data.nodes[0].metadata, { assetId: key, storageKey: `resource:${key}`, content: dataUrl, naturalWidth: 40, naturalHeight: 32 });
        const sample = { ...asset, id: key, coverUrl: dataUrl, data: { ...asset.data, storageKey: `resource:${key}`, dataUrl, width: 40, height: 32, bytes: original.length } };
        await context.route(/^https?:/, fixture(data, sample));
        await page.goto(`${origin}/canvas/${data.id}`, { waitUntil: "domcontentloaded" });
        await page.locator('[data-node-id="source"]').click({ position: { x: 18, y: 24 }, timeout: 120000 });
        await addFunctionNode(page, "印花提取");
        const card = page.getByRole("region", { name: "印花提取工作区" });
        const toggle = card.getByRole("checkbox", { name: "仅移除连通布底" });
        for (const protectedInk of [true, false]) {
            if (!protectedInk) {
                await toggle.uncheck();
                await card.getByText(/将移除所有匹配/).waitFor();
                assert.equal(await card.getByRole("button", { name: "下载 PNG" }).count(), 0, "changing extraction invalidates the old preview");
                await waitForSave(() => data.nodes.some((n) => n.metadata?.printExtraction?.edgesOnly === false), "explicit all-colors selection saved");
                await page.reload({ waitUntil: "domcontentloaded" });
            }
            assert.equal(await toggle.isChecked(), protectedInk);
            await card.getByRole("button", { name: "提取预览" }).click();
            const bytes = await downloadPNG(page, card.getByRole("button", { name: "下载 PNG" }));
            const metrics = await page.evaluate(
                async ({ bytes, protectedInk }) => {
                    const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], { type: "image/png" }));
                    const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext("2d");
                    ctx.drawImage(bmp, 0, 0);
                    const data = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
                    let wrong = 0,
                        ink = 0,
                        partial = 0;
                    for (let i = 0; i < data.length; i += 4) {
                        const x = (i / 4) % 40,
                            y = Math.floor(i / 160);
                        let rgba = [0, 0, 0, 0];
                        if (x >= 1 && x < 3 && y >= 15 && y < 18) rgba = [255, 255, 255, 128];
                        else if (x >= 12 && x < 28 && y >= 10 && y < 22) {
                            if (protectedInk) rgba = [255, 255, 255, 255];
                        } else if (x >= 4 && x < 36 && y >= 4 && y < 28) rgba = [34, 68, 102, 255];
                        if (data[i] === 255 && data[i + 3] === 255) ink++;
                        if (data[i + 3] === 128) partial++;
                        if (rgba.some((v, j) => data[i + j] !== v)) wrong++;
                    }
                    const result = [bmp.width, bmp.height, wrong, ink, partial];
                    bmp.close();
                    return result;
                },
                { bytes: bytes.toString("base64"), protectedInk },
            );
            assert.deepEqual(metrics, [40, 32, 0, protectedInk ? 192 : 0, 6]);
        }
        assert.deepEqual(files.get(key), original);
        assert.deepEqual(errors, []);
        console.log("PASS Chrome: two actual 40x32 transparent print PNG downloads, 0 differing RGBA pixels; 192 enclosed white marks protected by default / 0 in explicit global removal; all 6 semi-transparent pixels preserved. Option survives reload.");
    } finally {
        await context.close();
    }
}

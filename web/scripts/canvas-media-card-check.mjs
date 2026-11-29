import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { decode } from "fast-png";

export async function checkMediaCards({ page, context, browser, origin, project, fixture, files, waitForSave }) {
    const tool = (id, type, title, x, width, height) => ({ id, type, title, position: { x, y: -230 }, width, height, metadata: {} });
    const draft = { ...structuredClone(project), id: "media-card-check", viewport: { x: 0, y: 0, k: 1 } };
    draft.nodes[0].position = { x: -640, y: -270 };
    draft.nodes.push(tool("grade", "colorgrade", "调色", -330, 345, 270), tool("convert", "media-conversion", "转换", 60, 400, 365));
    draft.connections = ["grade", "convert"].map((toNodeId) => ({ id: `wire-${toNodeId}`, fromNodeId: "source", toNodeId }));
    await context.route(/^https?:/, fixture(draft));
    const outputId = "grayscale-original";
    await context.route(`${origin}/api/resources`, async (route) => {
        const req = route.request();
        if (req.method() !== "POST") return route.fallback();
        const form = await new Response(req.postDataBuffer(), { headers: { "Content-Type": req.headers()["content-type"] } }).formData();
        const file = form.get("file"),
            bytes = Buffer.from(await file.arrayBuffer());
        assert.deepEqual([form.get("kind"), form.get("width"), form.get("height"), file.type], ["image", "640", "360", "image/png"]);
        assert.match(req.headers()["x-idempotency-key"] || "", /media-conversion:convert:/);
        files.set(outputId, bytes);
        return route.fulfill({ json: { code: 0, msg: "", data: { resource: { id: outputId, kind: "image", mimeType: "image/png", width: 640, height: 360, size: bytes.length, status: "ready" } } } });
    });
    await page.goto(`${origin}/canvas/${draft.id}`, { waitUntil: "domcontentloaded" });
    const grade = page.getByRole("region", { name: "调色工作区" }),
        conversion = page.getByRole("region", { name: "转换工作区" });
    const slider = grade.getByRole("slider", { name: "亮度", exact: true });
    await slider.focus({ timeout: 20000 });
    await slider.press("ArrowRight");
    await waitForSave(() => draft.nodes.find((n) => n.id === "grade")?.metadata?.colorGrade?.brightness === 101, "调色滑杆应写回");
    await grade.getByRole("button", { name: "复位" }).click();
    await waitForSave(() => draft.nodes.find((n) => n.id === "grade")?.metadata?.colorGrade?.brightness === 100, "复位应写回");
    await conversion.getByRole("combobox", { name: "转换方式" }).selectOption("grayscale");
    await conversion.getByRole("button", { name: "开始转换" }).click();
    await conversion.getByRole("img", { name: "灰度图结果" }).waitFor();
    await conversion.getByRole("button", { name: "原素材", exact: true }).click();
    await conversion.getByRole("img", { name: "转换输入" }).waitFor();
    await conversion.getByRole("button", { name: "结果", exact: true }).click();
    const [file] = await Promise.all([page.waitForEvent("download"), conversion.getByRole("button", { name: "下载转换结果" }).click()]);
    const downloaded = await readFile(await file.path()),
        png = decode(downloaded, { checkCrc: true });
    assert.deepEqual([png.width, png.height], [640, 360]);
    for (let i = 0; i < png.data.length; i += png.channels) if (png.data[i] !== png.data[i + 1] || png.data[i] !== png.data[i + 2]) throw Error("非灰度像素");
    await waitForSave(() => draft.nodes.find((n) => n.id === "convert")?.metadata?.storageKey === `resource:${outputId}`, "成品应同步为项目资源");
    assert.equal(draft.nodes.find((n) => n.id === "convert").metadata.mediaConversion.resultStorageKey, `resource:${outputId}`, "新浏览器不能引用旧浏览器的 IndexedDB");
    assert.deepEqual(files.get(outputId), downloaded);
    const fresh = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN", serviceWorkers: "block" });
    try {
        await fresh.route(/^https?:/, fixture(draft));
        const reopened = await fresh.newPage();
        await reopened.goto(`${origin}/canvas/${draft.id}`, { waitUntil: "domcontentloaded" });
        const preview = reopened.getByRole("img", { name: "调色预览" });
        assert.deepEqual(
            await preview.evaluate(async (img) => {
                await img.decode();
                return [img.naturalWidth, img.naturalHeight];
            }),
            [640, 360],
            "重开后调色卡应展示可解码的授权原图",
        );
        const remote = reopened.getByRole("region", { name: "转换工作区" });
        await remote.getByRole("img", { name: "灰度图结果" }).evaluate((img) => img.decode());
        const [restored] = await Promise.all([reopened.waitForEvent("download"), remote.getByRole("button", { name: "下载转换结果" }).click()]);
        assert.deepEqual(await readFile(await restored.path()), downloaded);
    } finally {
        await fresh.close();
    }
    for (const card of [grade, conversion]) {
        const geometry = await card.evaluate((el) => ({ w: el.scrollWidth - el.clientWidth, h: el.scrollHeight - el.clientHeight }));
        assert.ok(geometry.w <= 1, `卡片横向溢出 ${geometry.w}`);
        if (geometry.h > 1) {
            await card.evaluate((el) => (el.scrollTop = el.scrollHeight));
            assert.ok(await card.evaluate((el) => el.scrollTop > 0));
        }
    }
    await page.evaluate(() => localStorage.setItem("yingce:theme_store", JSON.stringify({ state: { theme: "dark" }, version: 0 })));
    await page.reload({ waitUntil: "domcontentloaded" });
    await slider.waitFor();
    assert.ok(await page.locator("html").evaluate((el) => el.classList.contains("dark")));
    if (process.env.CANVAS_MEDIA_PREVIEW) await page.screenshot({ path: process.env.CANVAS_MEDIA_PREVIEW });
    const locked = { ...structuredClone(draft), id: "media-card-locked" };
    for (const n of locked.nodes.slice(1)) n.metadata.locked = true;
    await context.route(/^https?:/, fixture(locked));
    await page.goto(`${origin}/canvas/${locked.id}`, { waitUntil: "domcontentloaded" });
    for (const name of ["调色", "转换"]) {
        const readonly = page.getByRole("region", { name: `${name}只读预览` });
        await readonly.waitFor();
        assert.equal(await readonly.locator("button:not([disabled]),input:not([disabled]),select:not([disabled])").count(), 0);
    }
    console.log("PASS Chrome: sliders, reset, real grayscale PNG, preview switch, narrow card scroll, dark theme, locked tools.");
}

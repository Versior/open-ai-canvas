import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { crc32 } from "node:zlib";
import { addFunctionNode } from "./canvas-function-library.mjs";
import { decode, encode } from "fast-png";

function withDisplayP3Chromaticities(bytes) {
    const chunks = Object.entries({ gAMA: [45455], cHRM: [31270, 32900, 68000, 32000, 26500, 69000, 15000, 6000] }).map(([tag, values]) => {
        const chunk = Buffer.alloc(12 + values.length * 4);
        chunk.writeUInt32BE(values.length * 4);
        chunk.write(tag, 4, "ascii");
        values.forEach((value, index) => chunk.writeUInt32BE(value, 8 + index * 4));
        chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
        return chunk;
    });
    return Buffer.concat([bytes.subarray(0, 33), ...chunks, bytes.subarray(33)]);
}

// Real editor and codecs; the fixture serves original bytes and never forwards a write to a real project or provider.
export async function checkTransparentTransfer({ page, context, origin, mediaOrigin, files, project, asset, fixture, fashionAssets, accesses, waitForSave, opaque, cutout, wideGamutTarget, originals: originalFiles }) {
    const draft = { ...structuredClone(project), id: "transfer-paste-check" };
    const originals = new Map();
    const makeInput = (id, label, bytes, x) => {
        const { width, height } = decode(bytes);
        files.set(id, bytes);
        const url = `${mediaOrigin}/${id}`,
            storageKey = `resource:${id}`;
        const saved = { ...structuredClone(asset), id: `${id}-asset`, title: label, coverUrl: url, data: { dataUrl: url, mimeType: "image/png", width, height, bytes: bytes.length, storageKey } };
        originals.set(saved.id, saved);
        return { ...project.nodes[0], id, title: label, position: { x, y: 140 }, metadata: { assetId: saved.id, content: url, storageKey, naturalWidth: width, naturalHeight: height, manualSize: true } };
    };
    const w = 160,
        h = 96,
        target = new Uint8Array(w * h * 4),
        source = new Uint8Array(32 * 32 * 4);
    for (let i = 0; i < target.length; i += 4) target.set(wideGamutTarget ? [173, 80, 99, 1] : [19, 173, 81, [0, 7, 255][(i / 4) % 3]], i);
    if (opaque) source.fill(255);
    else for (let y = 1; y < 31; y++) for (let x = 1; x < 31; x++) source.set([220, 40, 80, 255], (y * 32 + x) * 4);
    const base = Buffer.from(encode({ width: w, height: h, channels: 4, data: target }));
    const [targetBytes, sourceBytes] = originalFiles || [
        wideGamutTarget ? withDisplayP3Chromaticities(base) : base,
        cutout ? await readFile(new URL("../public/commerce/examples/diffuser-white-v1.png", import.meta.url)) : Buffer.from(encode({ width: 32, height: 32, channels: 4, data: source })),
    ];
    draft.nodes = [makeInput("paste-target", "半透明底图", targetBytes, 180), makeInput("paste-source", opaque ? "带背景的商品照" : "透明商品", sourceBytes, 2200)];
    const { naturalWidth: width, naturalHeight: height } = draft.nodes[0].metadata;
    draft.nodes.push({ id: "paste-tool", type: "object-transfer", title: "万物迁移", position: { x: 570, y: 140 }, width: 350, height: 575, metadata: { transferTargetId: "paste-target" } });
    draft.connections = draft.nodes.slice(0, 2).map(({ id }) => ({ id: `${id}-input`, fromNodeId: id, toNodeId: "paste-tool" }));
    fashionAssets.set(draft.id, originals);
    await context.route(/^https?:/, fixture(draft, originals.values().next().value));
    const uploads = [],
        keys = [],
        modelWrites = [];
    page.on("request", (r) => {
        if (r.method() !== "GET" && /\/api\/(?:tasks|ai|wallet|billing|.*quote)(?:\/|\?|$)/.test(r.url())) modelWrites.push(r.url());
    });
    await context.route(`${origin}/api/resources`, async (route) => {
        const req = route.request();
        if (req.method() !== "POST") return route.fallback();
        const form = await new Response(req.postDataBuffer(), { headers: { "Content-Type": req.headers()["content-type"] } }).formData();
        const file = form.get("file");
        assert.deepEqual([form.get("kind"), form.get("width"), form.get("height"), file.type], ["image", String(width), String(height), "image/png"]);
        const bytes = Buffer.from(await file.arrayBuffer());
        uploads.push(bytes);
        keys.push(req.headers()["x-idempotency-key"]);
        if (!cutout && uploads.length === 1) return route.fulfill({ status: 503, json: { code: 503, msg: "成品存储暂不可用" } });
        if (!cutout && uploads.length === 2) return route.fulfill({ json: { code: 0, data: { resource: { id: "transfer-png", kind: "image", mimeType: "image/png", status: "pending", width, height, size: bytes.length } } } });
        files.set("transfer-png", bytes);
        return route.fulfill({ json: { code: 0, data: { resource: { id: "transfer-png", kind: "image", mimeType: "image/png", status: "ready", width, height, size: bytes.length } } } });
    });
    const edit = originalFiles && cutout ? [200, 345, 545, 680] : [16, 16, 32, 32];
    const protection = originalFiles && cutout ? [360, 570, 90, 90] : [24, 24, 12, 12];
    const { card, dialog, paste } = await prepareTransparentPaste(page, `${origin}/canvas/${draft.id}`, { opaque, connected: true, edit, protection });
    const result = () => draft.nodes.find((n) => n.metadata?.storageKey === "resource:transfer-png");
    if (opaque) {
        const boxes = (scope) => scope.locator(".rgn-box").evaluateAll((items) => items.map((item) => ({ css: item.getAttribute("style"), protect: item.classList.contains("is-protect") })));
        const selected = await boxes(dialog);
        assert.equal(selected.length, 2);
        if (cutout) {
            const actions = dialog.getByRole("group", { name: "编辑器操作" });
            const removeBackground = actions.getByRole("button", { name: "去背并预览", exact: true });
            assert.ok(await removeBackground.isVisible(), "图 2 为不透明 PNG 时，右下角应提供去背入口");
            assert.equal(await paste.count(), 0);
            await removeBackground.click();
            const preview = dialog.getByRole("img", { name: "来源图去背预览" });
            const operationError = dialog.locator(".rgn-error");
            await preview.or(operationError).waitFor({ timeout: 25000 });
            assert.equal((await operationError.count()) ? await operationError.textContent() : "", "", "本地去背应生成可见预览");
            const alpha = await preview.evaluate(async (img) => {
                await img.decode();
                const ctx = new OffscreenCanvas(img.naturalWidth, img.naturalHeight).getContext("2d");
                ctx.drawImage(img, 0, 0);
                const data = ctx.getImageData(0, 0, img.naturalWidth, img.naturalHeight).data;
                let clear = 0;
                let solid = 0;
                for (let i = 3; i < data.length; i += 4) {
                    if (!data[i]) clear++;
                    else if (data[i] === 255) solid++;
                }
                return { clear, solid };
            });
            assert.ok(alpha.clear > 0 && alpha.solid > 0);
            assert.deepEqual(await boxes(dialog), selected);
            assert.deepEqual(uploads, []);
            assert.deepEqual(modelWrites, []);
            assert.ok(await actions.getByRole("button", { name: "贴入", exact: true }).isEnabled());
            await paste.click();
            await waitForSave(() => result()?.metadata.assetId && draft.connections.some((c) => c.fromNodeId === "paste-tool" && c.toNodeId === result().id), "去背贴入的成品和连线必须写入项目");
            assert.equal(uploads.length, 1);
            assert.equal(draft.nodes.find((n) => n.id === "paste-source").metadata.storageKey, "resource:paste-source");
            assert.deepEqual(files.get("paste-source"), sourceBytes);
            assert.deepEqual(modelWrites, []);
            const before = decode(targetBytes);
            const out = decode(uploads[0], { checkCrc: true });
            assert.deepEqual([out.width, out.height, out.channels], [width, height, 4]);
            const inRegion = ([left, top, w, h], x, y) => x >= left && x < left + w && y >= top && y < top + h;
            let changed = 0;
            for (let y = 0; y < height; y++) {
                for (let x = 0; x < width; x++) {
                    const i = 4 * (y * width + x);
                    if (out.data[i] === before.data[i] && out.data[i + 1] === before.data[i + 1] && out.data[i + 2] === before.data[i + 2] && out.data[i + 3] === before.data[i + 3]) continue;
                    assert.ok(inRegion(edit, x, y) && !inRegion(protection, x, y), `未允许修改的像素 ${x},${y}`);
                    changed++;
                }
            }
            assert.ok(changed > 0, "成品必须实际贴入来源主体");
            console.log(
                `PASS Chrome: local cutout and paste from ${originalFiles ? "reported originals" : "sample product photo"}; ${alpha.clear} clear preview pixels, ${changed} changed output pixels, zero changes outside the region or in protection, one final PNG upload.`,
            );
            return;
        }
        const switchMode = dialog.getByRole("button", { name: "切换到 AI 迁移", exact: true });
        assert.equal(await switchMode.isDisabled(), true);
        await dialog.getByRole("textbox", { name: "迁移对象" }).fill("米色上衣");
        await switchMode.click();
        const ai = page.getByRole("dialog", { name: "万物迁移选区" });
        await ai.waitFor();
        assert.deepEqual(await boxes(ai), selected);
        const prompt = ai.getByRole("textbox", { name: "区域修改要求，可输入 @ 引用区域" });
        assert.match(await prompt.evaluate((el) => el.value ?? el.textContent), /米色上衣/);
        await ai.getByRole("button", { name: "关闭", exact: true }).click();
        assert.equal(await card.getByRole("textbox", { name: "迁移对象" }).inputValue(), "");
        assert.deepEqual(uploads, []);
        assert.deepEqual(modelWrites, []);
        console.log(`PASS Chrome: ${originalFiles ? "original" : "fixture"} PNG with opaque source warned before drawing; switches to AI transfer with both regions intact and no upload, quote or task.`);
        return;
    }
    await paste.click();
    const alert = dialog.getByRole("alert");
    await alert.waitFor();
    if (wideGamutTarget) {
        assert.match(await alert.innerText(), /目标底图.*色彩配置与 sRGB 不等价/);
        assert.deepEqual(uploads, []);
        assert.deepEqual(modelWrites, []);
        assert.equal(result(), undefined);
        console.log("PASS Chrome: low-alpha non-equivalent target PNG is rejected before upload.");
        return;
    }
    assert.match(await alert.innerText(), /成品存储暂不可用/, `贴入失败应显示存储原因；已开始上传 ${uploads.length} 次`);
    assert.equal(draft.nodes.filter((n) => n.metadata?.transferNodeId).length, 0);
    await paste.click();
    await dialog
        .getByRole("alert")
        .filter({ hasText: /未取得就绪/ })
        .waitFor();
    assert.equal(draft.nodes.filter((n) => n.metadata?.transferNodeId).length, 0);
    await paste.click();
    await waitForSave(() => result()?.metadata.assetId && draft.connections.some((c) => c.toNodeId === result().id && c.fromNodeId === result().metadata.transferNodeId), "迁移成品、素材和连线必须写入项目");
    assert.equal(draft.nodes.length, 4);
    assert.equal(draft.connections.length, 3);
    assert.equal(result().title, "贴入 · 透明商品");
    assert.deepEqual(
        draft.nodes
            .filter((n) => ["paste-target", "paste-source"].includes(n.id))
            .map((n) => n.metadata.storageKey)
            .sort(),
        ["resource:paste-source", "resource:paste-target"],
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await card.waitFor();
    assert.equal(await card.getByRole("checkbox").isChecked(), false);
    assert.ok(originals.has(result().metadata.assetId));
    assert.deepEqual(modelWrites, []);
    assert.equal(uploads.length, 3);
    assert.ok(uploads.every((bytes) => bytes.equals(uploads[0])));
    assert.ok(
        keys.every((key) => key === `transfer:${result().id}`),
        "同一选区的重试必须复用幂等键",
    );
    for (const id of ["paste-target", "paste-source"]) assert.ok(accesses.some((a) => a.resourceId === id && a.purpose === "browser-process" && a.variant === "original"));
    const bytes = files.get("transfer-png");
    assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    const out = decode(bytes, { checkCrc: true });
    assert.deepEqual([out.width, out.height, out.channels, out.depth], [w, h, 4, 8]);
    let changed = 0;
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
            const i = 4 * (y * w + x),
                inObject = x > 16 && x < 47 && y > 16 && y < 47,
                protectedPixel = x >= 24 && x < 36 && y >= 24 && y < 36;
            const edit = inObject && !protectedPixel;
            assert.deepEqual([...out.data.subarray(i, i + 4)], edit ? [220, 40, 80, 255] : [...target.subarray(i, i + 4)], `RGBA ${x},${y}`);
            if (edit) changed++;
        }
    console.log(
        `PASS Chrome: transparent paste, no configured model; failed and pending uploads create nothing, same-key retry saves one linked PNG. ${changed} placed, ${w * h - changed} untouched RGBA pixels (including hidden RGB and protection), zero model/quote/task writes.`,
    );
}

export async function prepareTransparentPaste(page, projectUrl, { opaque = false, connected = false, edit = [16, 16, 32, 32], protection = [24, 24, 12, 12] } = {}) {
    await page.goto(projectUrl, { waitUntil: "domcontentloaded" });
    const card = page.getByRole("region", { name: "万物迁移工作区" });
    if (!connected) {
        await page.locator('[data-node-id="paste-target"]').click({ position: { x: 18, y: 24 }, timeout: 120000 });
        await addFunctionNode(page, "万物迁移");
        await card.getByRole("combobox", { name: "从画布连接迁移原图" }).selectOption("paste-source");
    }
    assert.equal(await card.getByRole("textbox", { name: "迁移对象" }).inputValue(), "");
    await card.getByRole("checkbox").check();
    assert.equal(await card.getByRole("button", { name: "AI 迁移", exact: true }).isDisabled(), true);
    await card.getByRole("button", { name: "透明素材贴入", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "透明素材贴入选区" });
    await dialog.getByRole("img", { name: "待标注图片" }).evaluate((img) => img.decode());
    assert.equal(await dialog.locator('button[aria-haspopup="listbox"], .canvas-generation-settings-trigger').count(), 0);
    if (opaque)
        await dialog
            .getByRole("alert")
            .filter({ hasText: /图 2 完全不透明/ })
            .waitFor();
    await dialog.getByText("按像素添加区域", { exact: true }).click();
    const coords = dialog.getByRole("group", { name: "原图像素坐标" });
    const add = async (rect, label) => {
        for (const [i, field] of ["左", "上", "宽", "高"].entries()) await coords.getByRole("spinbutton", { name: field, exact: true }).fill(String(rect[i]));
        await coords.getByRole("button", { name: label }).click();
    };
    await add(edit, "添加修改区");
    await dialog.getByRole("button", { name: "保护区", exact: true }).click();
    await add(protection, "添加保护区");
    return { card, dialog, paste: dialog.getByRole("button", { name: "贴入", exact: true }) };
}

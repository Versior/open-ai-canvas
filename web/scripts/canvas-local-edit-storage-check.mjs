import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { decode, encode } from "fast-png";
import { addFunctionNode } from "./canvas-function-library.mjs";

// Only called by the isolated Go/SQLite harness, never against an existing project.
export async function createEditProject({ api, origin, read, w, h, bytes }) {
    const sourceId = "local-original";
    const { resource } = await read(api.post("/api/resources", { multipart: { kind: "image", width: String(w), height: String(h), file: { name: "original.png", mimeType: "image/png", buffer: bytes } } }), "large original upload");
    const url = `/api/resources/${resource.id}/file`,
        storageKey = `resource:${resource.id}`,
        assetId = randomUUID(),
        date = new Date().toISOString();
    await read(
        api.put(`/api/assets/${assetId}`, {
            data: {
                asset: {
                    id: assetId,
                    title: "大图",
                    kind: "image",
                    category: "material",
                    status: "confirmed",
                    coverUrl: url,
                    tags: [],
                    createdAt: date,
                    updatedAt: date,
                    data: { storageKey, dataUrl: url, mimeType: "image/png", width: w, height: h, bytes: bytes.length },
                },
            },
        }),
        "large original asset",
    );
    const node = { id: sourceId, type: "image", title: "大图", position: { x: 180, y: 140 }, width: 320, height: 240, metadata: { assetId, storageKey, content: url, naturalWidth: w, naturalHeight: h, manualSize: true } };
    const id = randomUUID(),
        project = `/api/canvas-projects/${id}`,
        visit = (page) => page.goto(`${origin}/canvas/${id}`, { waitUntil: "domcontentloaded" });
    await read(
        api.patch(`${project}/operations`, {
            data: {
                mutationId: randomUUID(),
                operations: [
                    { type: "create_canvas", patch: { title: "局改草稿验收" } },
                    { type: "create_node", node },
                ],
            },
        }),
        "new local edit project",
    );
    return { sourceId, storageKey, url, id, project, visit };
}

export async function enterEditRegions(dialog, rect, hand) {
    await dialog.getByText("按像素添加区域", { exact: true }).click();
    const fields = dialog.getByRole("group", { name: "原图像素坐标" });
    for (const [label, coords] of [
        ["修改区", rect],
        ["保护区", hand],
    ]) {
        await dialog.getByRole("button", { name: label, exact: true }).click();
        for (const [i, name] of ["左", "上", "宽", "高"].entries()) await fields.getByRole("spinbutton", { name, exact: true }).fill(String(coords[i]));
        await fields.getByRole("button", { name: `添加${label}` }).click();
    }
}

export async function checkStoredLocalEdit({ browser, ctx, origin, read, localOnly }) {
    const api = ctx.request,
        w = 4000,
        h = 3000;
    const bytes = Buffer.from(encode({ width: w, height: h, channels: 1, data: new Uint8Array(w * h).fill(160) }));
    const { sourceId, storageKey, url, project, visit } = await createEditProject({ api, origin, read, w, h, bytes });
    const authenticatedContext = async () => {
        const fresh = await browser.newContext({ baseURL: origin, locale: "zh-CN", viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
        await fresh.route(/^https?:/, localOnly);
        await fresh.addCookies(await ctx.cookies());
        return fresh;
    };
    const editor = async (page) => {
        await page
            .getByRole("region", { name: "局部修改工作区" })
            .getByRole("button", { name: /编辑选区/ })
            .click({ timeout: 90000 });
        const dialog = page.getByRole("dialog", { name: "局部修改选区" });
        assert.deepEqual(
            await dialog.getByRole("img", { name: "待标注图片" }).evaluate(async (img) => {
                await img.decode();
                return [img.naturalWidth, img.naturalHeight];
            }),
            [w, h],
        );
        return dialog;
    };
    const rect = [1300, 1100, 1608, 1673],
        hand = [1320, 1150, 121, 139],
        color = "#2450a0",
        prompt = "裤子换深蓝色";
    const page = await ctx.newPage();
    await visit(page);
    await page.locator(`[data-node-id="${sourceId}"]`).click({ position: { x: 18, y: 24 }, timeout: 120000 });
    await addFunctionNode(page, "局部修改");
    const original = await editor(page);
    await enterEditRegions(original, rect, hand);
    await original.locator('[contenteditable="true"],textarea').first().press("Control+End");
    await page.keyboard.insertText(prompt);
    await original.getByText("本地换色", { exact: true }).click();
    await original.getByLabel("目标颜色").fill(color);
    await original.getByRole("button", { name: "保存草稿" }).click();
    await original.waitFor({ state: "hidden", timeout: 45000 });
    const { project: stored } = await read(api.get(project), "read draft after save acknowledgement");
    const tool = stored.nodes.find((n) => n.type === "local-edit"),
        draft = tool.metadata.localEditDraft;
    assert.deepEqual([draft.storageKey, draft.sourceId, draft.size, draft.recolor.color], [storageKey, sourceId, { width: w, height: h }, color]);
    assert.ok(draft.prompt.includes(prompt));
    assert.deepEqual(
        draft.regions.map((r) => [r.x, r.y, r.width, r.height, !!r.protect]),
        [
            [...rect, false],
            [...hand, true],
        ],
    );
    await page.close();
    const fresh = await authenticatedContext(),
        next = await fresh.newPage();
    await visit(next);
    const restored = await editor(next);
    assert.equal(await restored.getByLabel("目标颜色").inputValue(), color);
    assert.equal(await restored.locator(".rgn-box.is-protect").count(), 1);
    await restored.getByRole("button", { name: "生成到画布", exact: true }).click();
    await restored.waitFor({ state: "hidden", timeout: 60000 });
    await fresh.close();
    const last = await authenticatedContext(),
        finalPage = await last.newPage();
    const { project: result } = await read(last.request.get(project), "read result and connection after cloud acknowledgement");
    assert.equal(result.nodes.length, 3);
    assert.equal(result.connections.length, 2);
    const child = result.nodes.find((n) => n.id !== sourceId && n.type === "image");
    assert.ok(result.connections.some((c) => c.fromNodeId === tool.id && c.toNodeId === child.id));
    const { asset } = await read(last.request.get(`/api/assets/${child.metadata.assetId}`), "read result asset");
    assert.equal(asset.data.storageKey, child.metadata.storageKey);
    const file = `/api/resources/${child.metadata.storageKey.replace(/^resource:/, "")}/file`;
    const response = await last.request.get(file);
    assert.equal(response.status(), 200);
    const anon = await browser.newContext({ baseURL: origin });
    assert.ok([401, 403, 404].includes((await anon.request.get(file)).status()));
    await anon.close();
    const png = decode(await response.body(), { checkCrc: true });
    assert.deepEqual([png.width, png.height, png.channels, png.depth], [w, h, 4, 8]);
    const inside = ([x, y, width, height], px, py) => px >= x && px < x + width && py >= y && py < y + height;
    let changed = 0;
    for (let y = 0, i = 0; y < h; y++)
        for (let x = 0; x < w; x++, i += 4) {
            const edited = inside(rect, x, y) && !inside(hand, x, y);
            if (png.data[i] !== (edited ? 91 : 160) || png.data[i + 1] !== (edited ? 124 : 160) || png.data[i + 2] !== (edited ? 184 : 160) || png.data[i + 3] !== 255) throw Error(`错误的成品像素 ${x},${y}`);
            if (edited) changed++;
        }
    assert.ok((await (await last.request.get(url)).body()).equals(bytes), "original bytes were overwritten");
    await visit(finalPage);
    await finalPage.locator(`[data-node-id="${child.id}"]`).waitFor({ state: "attached", timeout: 90000 });
    await last.close();
    console.log(`PASS Chrome production build + real Go/SQLite/files: draft and result in fresh contexts, original bytes unchanged; ${changed} recolored and ${w * h - changed} protected/outside RGBA pixels verified.`);
}

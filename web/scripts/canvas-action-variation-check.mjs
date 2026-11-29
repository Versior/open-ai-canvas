import assert from "node:assert/strict";
import { addFunctionNode } from "./canvas-function-library.mjs";
import { interceptStrictRequests } from "./canvas-try-on-check.mjs";

export async function checkActionVariation({ page, context, browser, contextOptions, origin, mediaOrigin, files, project, asset, sourceId, fixture, fashionAssets, waitForSave }) {
    const seq = { ...structuredClone(project), id: "action-check" };
    const person = structuredClone(asset);
    person.data.storageKey = `resource:${sourceId}`;
    const images = new Map([[person.id, person]]);
    for (const [i, [id, title]] of [
        ["turn", "转身"],
        ["walk", "迈步"],
    ].entries()) {
        // Different poses for the same synthetic figure; no external portrait or stock photo.
        const pixels = await page.evaluate((i) => {
            const c = document.createElement("canvas");
            c.width = 64;
            c.height = 96;
            const ctx = c.getContext("2d");
            ctx.fillStyle = "#d4e5ef";
            ctx.fillRect(0, 0, 64, 96);
            ctx.strokeStyle = "#234560";
            ctx.lineWidth = 6;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.arc(32, 18, 7, 0, 2 * Math.PI);
            ctx.moveTo(32, 25);
            ctx.lineTo(36, 56);
            for (const [x, y, a, b] of [
                [32, 32, i ? 51 : 19, 41],
                [32, 32, i ? 13 : 47, 46],
                [36, 56, i ? 52 : 41, 80],
                [36, 56, i ? 15 : 31, 80],
            ]) {
                ctx.moveTo(x, y);
                ctx.lineTo(a, b);
            }
            ctx.stroke();
            return c.toDataURL().split(",")[1];
        }, i);
        files.set(id, Buffer.from(pixels, "base64"));
        const url = `${mediaOrigin}/${id}`,
            key = `resource:${id}`;
        const step = { ...structuredClone(person), id: `asset-${id}`, title, coverUrl: url, data: { ...person.data, storageKey: key, dataUrl: url, bytes: files.get(id).length, width: 64, height: 96 } };
        images.set(step.id, step);
        seq.nodes.push({ id, type: "image", title, position: { x: 2000, y: i * 200 }, width: 96, height: 144, metadata: { assetId: step.id, storageKey: key, content: url, naturalWidth: 64, naturalHeight: 96, manualSize: true } });
    }
    fashionAssets.set(seq.id, images);
    await context.route(/^https?:/, fixture(seq, person));
    const { tasks, uploads } = await interceptStrictRequests(context, origin, 2);
    await page.goto(`${origin}/canvas/${seq.id}`, { waitUntil: "domcontentloaded" });
    await page.locator('[data-node-id="source"]').click({ position: { x: 18, y: 24 }, timeout: 120000 });
    await addFunctionNode(page, "动作裂变");
    const card = page.getByRole("region", { name: "动作裂变工作区" });
    assert.equal(await card.getByRole("combobox", { name: "目标模特原图" }).inputValue(), "source");
    const pick = card.getByRole("combobox", { name: "从画布连接原图" });
    const plan = card.getByRole("button", { name: "编排动作关键帧" });
    await pick.selectOption("turn");
    assert.equal(await plan.isDisabled(), true);
    await pick.selectOption("walk");
    const root = () => seq.nodes.find((n) => n.type === "action-variation");
    await card.getByRole("button", { name: "上移第 2 帧" }).click();
    await waitForSave(() => root()?.metadata?.batchTable?.actionStepIds?.join(",") === "walk,turn", "编排前顺序应保存在动作节点");
    await page.reload({ waitUntil: "domcontentloaded" });
    await card.getByText("1. 迈步", { exact: true }).waitFor();
    await plan.click();
    const checks = card.getByRole("list").getByRole("checkbox");
    await checks.first().uncheck();
    await waitForSave(() => root()?.metadata?.batchTable.rows[0]?.enabled === false, "勾选结果应保存");
    assert.deepEqual(
        root().metadata.batchTable.rows.map((r) => r.inputNodeIds),
        [
            ["source", "walk"],
            ["source", "turn"],
        ],
    );
    const stale = { ...structuredClone(seq), id: "action-disconnected" };
    stale.connections = stale.connections.filter((c) => c.fromNodeId !== "turn");
    await page.reload({ waitUntil: "domcontentloaded" });
    await checks.nth(1).waitFor();
    assert.equal(await checks.first().isChecked(), false);
    assert.equal(await checks.nth(1).isChecked(), true);
    const configure = card.getByRole("button", { name: "配置生成 1 张" });
    await configure.click();
    const dialog = page.getByRole("dialog", { name: "批量生成设置" });
    await dialog.getByText(/共 1 个任务/).waitFor();
    await dialog.getByRole("button", { name: "取消" }).click();
    assert.deepEqual([uploads.size, tasks.length], [0, 0]);
    await configure.click();
    await dialog.locator('button[aria-haspopup="listbox"]').click();
    const menu = page.getByRole("listbox");
    await menu.getByRole("button", { name: /回环试穿/ }).click();
    await menu.getByRole("option", { name: /已验双图/ }).click();
    await dialog.getByRole("button", { name: "高", exact: true }).click();
    await dialog.getByRole("button", { name: "开始生成 1 个任务" }).click();
    try {
        await waitForSave(() => tasks.length === 1, "只应截获第 2 帧的单张请求");
    } catch (err) {
        throw new Error(
            `${err.message}; nodes=${seq.nodes.map((n) => `${n.type}:${n.metadata?.status || ""}:${n.metadata?.errorDetails || ""}`)}; batchItems=${JSON.stringify(root()?.metadata.generationBatches?.flatMap((b) => b.items.map((i) => [i.status, i.errorDetails])))}; notices=${await page.locator(".ant-message-notice-content").allTextContents()}`,
        );
    }
    const task = tasks[0];
    assert.equal(task.projectId, seq.id);
    assert.equal(task.type, "canvas_image");
    const { config, prompt, referenceImages: refs } = task.input;
    assert.deepEqual([config.channelId, config.model, config.quality, String(config.count)], ["local-try-on", "try-on-true", "high", "1"]);
    assert.match(prompt, /第 2\/2 帧/);
    assert.deepEqual(
        refs.map((r) => [r.id, r.storageKey]),
        [
            ["source", `resource:${sourceId}`],
            ["turn", "resource:turn"],
        ],
    );
    assert.ok(refs.every((r) => !r.url && !r.dataUrl));
    assert.equal(uploads.size, 0);
    fashionAssets.set(stale.id, images);
    // The first project can still be saving its intercepted task when the disconnected copy opens.
    const staleContext = await browser.newContext(contextOptions);
    try {
        await staleContext.route(/^https?:/, fixture(stale, person));
        const stalePage = await staleContext.newPage();
        await stalePage.goto(`${origin}/canvas/${stale.id}`, { waitUntil: "domcontentloaded" });
        const staleCard = stalePage.getByRole("region", { name: "动作裂变工作区" });
        await staleCard
            .getByRole("status")
            .filter({ hasText: /断开或换版/ })
            .waitFor();
        assert.equal(await staleCard.getByRole("button", { name: "配置生成 1 张" }).isDisabled(), true);
    } finally {
        await staleContext.close();
    }
    console.log(
        "PASS Chrome: action keyframes reordered from turn/walk to walk/turn before drafting, order and selection survived two reloads; confirmation submitted only frame 2 with the correct two originals and high quality, zero uploads, no provider or bill. Disconnection blocks generation.",
    );
}

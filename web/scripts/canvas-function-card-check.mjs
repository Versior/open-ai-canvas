import assert from "node:assert/strict";
import { addFunctionNode, functionGroups, functionLibrary } from "./canvas-function-library.mjs";

export async function checkFunctionCard({ page, context, browser, contextOptions, observe, origin, project, fixture, waitForSave, layoutOnly }) {
    await withProject(
        { ...structuredClone(project), id: "empty-local-card-check", nodes: [], connections: [] },
        async (p) => {
            await addFunctionNode(p, "局部修改");
            const card = p.getByRole("region", { name: "局部修改工作区" });
            assert.ok(await card.getByRole("button", { name: "编辑选区" }).isDisabled());
            assert.equal(await card.getByRole("figure", { name: "连接原图提示" }).count(), 1, "没有原图时应展示接线示意，不用空白草稿占位");
            assert.equal(await card.locator("img, [data-region-kind]").count(), 0, "示意不能冒充用户素材或真实选区");
            assert.equal(await card.getByRole("group", { name: "局部修改操作", exact: true }).count(), 1, "素材和草稿之外应有独立操作区");
            const layout = await card.getByRole("group", { name: "局部修改内容" }).evaluate((el) => ({
                rail: getComputedStyle(el).scrollbarWidth,
                excess: el.scrollHeight - el.clientHeight,
                height: el.clientHeight,
                children: [...el.children].map((c) => [c.tagName, c.offsetHeight]),
            }));
            assert.ok(layout.excess <= 1 && layout.rail === "none", `空的局改节点应完整放下且不画原生轨道：${JSON.stringify(layout)}`);
            if (process.env.CANVAS_ATLAS_PREVIEW) {
                const { trigger, panel } = functionLibrary(p);
                await trigger.click();
                await panel.getByRole("searchbox").fill("");
                const lib = await p.locator(".canvas-library-popout").boundingBox(),
                    tile = await card.boundingBox();
                const x = Math.floor(Math.min(lib.x, tile.x)),
                    y = Math.floor(Math.min(lib.y, tile.y));
                await p.screenshot({
                    path: process.env.CANVAS_ATLAS_PREVIEW,
                    animations: "disabled",
                    clip: { x, y, width: Math.ceil(Math.max(lib.x + lib.width, tile.x + tile.width)) - x + 3, height: Math.ceil(Math.max(lib.y + lib.height, tile.y + tile.height)) - y + 3 },
                });
            }
        },
        "light",
    );
    const data = {
        ...structuredClone(project),
        id: "function-layout-check",
        viewport: { x: 0, y: 0, k: 1 },
        nodes: [{ id: "multi", type: "multi-model", title: "一图多模", width: 388, height: 440, position: { x: -240, y: -290 }, metadata: { status: "idle", batchTable: { operation: "try_on", concurrency: 1, rows: [] } } }],
    };
    await context.route(/^https?:/, fixture(data));
    await page.goto(`${origin}/canvas/${data.id}`, { waitUntil: "domcontentloaded" });
    const node = page.locator('[data-node-id="multi"]');
    const card = node.getByRole("region", { name: "一图多模工作区" });
    const title = card.locator("header").getByText("一图多模", { exact: true });
    await title.click({ timeout: 90000 });
    const metrics = () =>
        card.evaluate((el) => {
            const range = document.createRange();
            const title = el.querySelector("header strong,header h2");
            range.selectNodeContents(title);
            return { text: range.getBoundingClientRect().height, control: el.querySelector("select").getBoundingClientRect().height, overflow: el.scrollWidth - el.clientWidth };
        });
    const before = await metrics();
    const resize = node.locator('[data-resize-corner="bottom-right"]');
    const handle = await resize.boundingBox();
    assert.ok(handle);
    const x = handle.x + handle.width * 0.32,
        y = handle.y + handle.height * 0.32;
    const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.outerHTML.slice(0, 220), [x, y]);
    assert.match(hit || "", /data-resize-corner="bottom-right"/, `拖角未命中：${JSON.stringify({ handle, hit })}`);
    const screen = await node.boundingBox(),
        k = screen.width / data.nodes[0].width;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 198 * k, y + 192 * k, { steps: 12 });
    const during = await metrics();
    await page.mouse.up();
    await waitForSave(() => data.nodes[0].width > 550 && data.nodes[0].height > 600, `真实拖角没有保存新的几何尺寸：${JSON.stringify({ handle, screen, dom: await node.boundingBox(), stored: data.nodes[0].width })}`);
    const after = await metrics();
    for (const m of [during, after]) assert.ok(m.text > before.text * 1.28 && m.control > before.control * 1.28, `拖角中及释放后文字和控件都应增长：${JSON.stringify({ before, during, after })}`);
    assert.ok(after.overflow <= 1);
    const oldZoom = await page
        .locator("[data-canvas-viewport]")
        .first()
        .evaluate((el) => +getComputedStyle(el).getPropertyValue("--canvas-committed-scale"));
    await page.mouse.move(1150, 675);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, 140);
    await page.keyboard.up("Control");
    await page.waitForFunction((k) => +getComputedStyle(document.querySelector("[data-canvas-viewport]")).getPropertyValue("--canvas-committed-scale") < k, oldZoom);
    const zoomed = await metrics();
    assert.ok(zoomed.text < after.text && zoomed.control < after.control);
    assert.ok(Math.abs(zoomed.text / after.text - zoomed.control / after.control) < 0.06);
    if (process.env.CANVAS_CARD_PREVIEW) await page.screenshot({ path: process.env.CANVAS_CARD_PREVIEW });
    console.log("PASS Chrome: functional card resize & viewport zoom, rendered text/control heights:", before, after, zoomed);
    await context.close();
    async function withProject(draft, inspect, theme = "dark") {
        const ctx = await browser.newContext({ ...contextOptions, viewport: { width: 1680, height: 1100 } });
        try {
            await ctx.addInitScript((theme) => localStorage.setItem("yingce:theme_store", JSON.stringify({ state: { theme }, version: 0 })), theme);
            await ctx.route(/^https?:/, fixture(draft));
            const p = await ctx.newPage();
            observe(p);
            await p.goto(`${origin}/canvas/${draft.id}`, { waitUntil: "domcontentloaded" });
            await inspect(p);
        } finally {
            await ctx.close();
        }
    }
    if (!layoutOnly) await checkLibraryCards({ project, withProject, waitForSave });
}

async function checkLibraryCards({ project, withProject, waitForSave }) {
    const seed = { ...structuredClone(project), id: "card-library-specs" };
    const specimens = [];
    await withProject(seed, async (page) => {
        const { trigger, panel } = functionLibrary(page);
        await trigger.click();
        const names = await panel
            .getByRole("group", { name: "可创建节点" })
            .getByRole("button")
            .evaluateAll((items) => items.map((el) => el.getAttribute("aria-label").slice(2, -2)));
        assert.deepEqual([...names].sort(), Object.values(functionGroups).flat().sort(), "独立功能库应只含当前上架节点，且不重复");
        for (const name of names) {
            const existing = new Set(seed.nodes.map((n) => n.id));
            await addFunctionNode(page, name);
            await waitForSave(() => seed.nodes.some((n) => !existing.has(n.id)), `${name} 未通过实际入口创建`);
            specimens.push([name, structuredClone(seed.nodes.find((n) => !existing.has(n.id)))]);
        }
    });
    const summary = [];
    for (const [name, node] of specimens) {
        // Isolate the real library-created node with one connected original; don't measure overlapping cards.
        const draft = { ...structuredClone(project), id: `card-layout-${node.type}`, viewport: { x: 0, y: 0, k: 1 } };
        draft.nodes[0].position = { x: -660, y: -270 };
        Object.assign(node, { position: { x: -240, y: -290 } });
        const initialWidth = node.width,
            initialHeight = node.height;
        draft.nodes.push(node);
        draft.connections = [{ id: "wire", fromNodeId: "source", toNodeId: node.id }];
        await withProject(
            draft,
            async (page) => {
                const el = page.locator(`[data-node-id="${node.id}"]`),
                    card = el.getByRole("region", { name: `${name}工作区`, exact: true });
                await card.getByRole("heading", { name, exact: true }).click();
                assert.equal(await card.locator("header svg[data-function-art]").getAttribute("data-function-art"), node.type, "节点应沿用功能库中该工具的图形");
                if (["局部修改", "印花提取"].includes(name)) assert.equal(await card.locator("header svg.fabric-plate").count(), 1, `${name}卡头应保留功能库的布面图案`);
                const metrics = () =>
                    card.evaluate((el) => {
                        const title = document.createRange();
                        title.selectNodeContents(el.querySelector("h2"));
                        const action = [...el.querySelectorAll("button")].findLast((b) => b.getBoundingClientRect().height > 0 && (b.textContent.trim() || b.getAttribute("aria-label")));
                        if (!action) throw Error(`没有可识别操作：${el.getAttribute("aria-label")}`);
                        const bodyScroll = el.querySelector(".canvas-function-body");
                        const footer = el.querySelector("footer[role=group]");
                        if (!bodyScroll || !footer || !footer.contains(action)) throw Error("主操作不在独立的底栏");
                        const topBefore = action.getBoundingClientRect().top;
                        const overflowY = bodyScroll.scrollHeight - bodyScroll.clientHeight;
                        bodyScroll.scrollTop = bodyScroll.scrollHeight;
                        const reachable = (overflowY < 2 || bodyScroll.scrollTop >= overflowY - 1) && getComputedStyle(bodyScroll).scrollbarWidth === "none" && Math.abs(action.getBoundingClientRect().top - topBefore) < 1;
                        const visible = action.getBoundingClientRect(),
                            body = el.getBoundingClientRect();
                        action.scrollIntoView({ block: "nearest", inline: "nearest", container: "nearest" });
                        const b = action.getBoundingClientRect();
                        const actionReachable = b.top >= body.top - 1 && b.bottom <= body.bottom + 1 && b.left >= body.left - 1 && b.right <= body.right + 1;
                        bodyScroll.scrollTop = 0;
                        return { title: title.getBoundingClientRect().height, control: visible.height, action: action.textContent.trim() || action.getAttribute("aria-label"), horizontal: el.scrollWidth - el.clientWidth, reachable, actionReachable };
                    });
                const before = await metrics();
                if (name === "印花提取") {
                    const range = card.getByRole("slider", { name: "底色容差" });
                    await range.focus();
                    await range.press("ArrowRight");
                    await waitForSave(() => draft.nodes.find((n) => n.id === node.id)?.metadata?.printExtraction?.tolerance === 25, "修改容差未保存");
                    assert.ok(await range.evaluate((el) => document.activeElement === el), "调节印花参数时不能卸载活动控件、丢失键盘焦点");
                }
                if (name === "局部修改") {
                    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), false);
                    await card
                        .getByRole("figure", { name: "原图与选区预览" })
                        .getByRole("img", { name: "局改原件预览" })
                        .evaluate((img) => img.decode());
                    assert.equal(await card.locator("[data-region-kind]").count(), 0, "未框选时不画示例框");
                    if (process.env.CANVAS_SOURCE_PREVIEW) await card.screenshot({ path: process.env.CANVAS_SOURCE_PREVIEW });
                }
                const box = await el.boundingBox(),
                    handle = await el.locator('[data-resize-corner="bottom-right"]').boundingBox();
                assert.ok(box && handle, `${name} 缺少拖角`);
                const x = handle.x + handle.width * 0.32,
                    y = handle.y + handle.height * 0.32;
                await page.mouse.move(x, y);
                await page.mouse.down();
                await page.mouse.move(x + box.width * 0.4, y + box.height * 0.4, { steps: 9 });
                const moving = await metrics();
                await page.mouse.up();
                await waitForSave(() => draft.nodes.some((n) => n.id === node.id && n.width > initialWidth * 1.32 && n.height > initialHeight * 1.32), `${name} 拖角后未保存`);
                const after = await metrics();
                for (const m of [before, moving, after]) assert.ok(m.horizontal <= 1 && m.reachable && m.actionReachable, `${name} 排版或操作溢出：${JSON.stringify(m)}`);
                for (const m of [moving, after]) assert.ok(m.title > before.title * 1.28 && m.control > before.control * 1.28, `${name} 文字或按钮未随节点放大：${JSON.stringify({ before, m })}`);
                summary.push(`${name} ${before.title.toFixed(1)}→${after.title.toFixed(1)}`);
            },
            name === "局部修改" ? "light" : "dark",
        );
    }
    console.log(`PASS Chrome: ${summary.length} actual library cards; reachable actions, scroll & 1.4× drag resize. Heading heights (px): ${summary.join("; ")}`);
}

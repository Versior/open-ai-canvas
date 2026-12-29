import assert from "node:assert/strict";
import { addFunctionNode, functionGroups, functionLibrary } from "./canvas-function-library.mjs";

export async function checkImageSettingsMatrix({ browser, contextOptions, origin, project, fixture, observe }) {
    let scrolled = false;
    let swiped = false;
    const placements = new Set();
    for (const [zoom, width, height, theme, y, touch = false] of [
        [0.3, 1440, 900, "light", 90],
        [1, 1440, 900, "dark", 145],
        [0.3, 350, 440, "dark", 88],
        [1, 350, 550, "light", -236],
        [0.3, 350, 440, "dark", 88, true],
    ]) {
        const ctx = await browser.newContext({ ...contextOptions, viewport: { width, height }, hasTouch: touch, isMobile: touch, reducedMotion: "reduce" });
        try {
            await ctx.addInitScript((theme) => localStorage.setItem("yingce:theme_store", JSON.stringify({ state: { theme }, version: 0 })), theme);
            const data = {
                ...structuredClone(project),
                id: `settings-${zoom}-${width}${touch ? "-touch" : ""}`,
                viewport: { x: 14, y: 90, k: zoom },
                connections: [],
                nodes: [{ id: "studio", type: "studio-detail", title: "服装工艺细节", position: { x: width < 400 ? 4 : 210, y }, width: 380, height: 530, metadata: {} }],
            };
            await ctx.route(/^https?:/, fixture(data));
            const page = await ctx.newPage();
            observe(page);
            await page.goto(`${origin}/canvas/${data.id}`, { waitUntil: "domcontentloaded" });
            const settings = page.getByRole("region", { name: "服装工艺细节工作区" }).locator(".canvas-generation-settings-trigger");
            const popup = page.getByRole("region", { name: "图像设置", exact: true });
            await settings.waitFor();
            const guide = page.getByRole("button", { name: "关闭模型配置引导", exact: true });
            if (await guide.isVisible()) await guide.click();
            assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), theme === "dark");
            const view = page.locator("[data-canvas-viewport]");
            const cdp = touch ? await ctx.newCDPSession(page) : undefined;
            const open = () => (touch ? settings.tap() : settings.click());
            const committedZoom = () => view.evaluate((el) => Number(el.style.getPropertyValue("--canvas-committed-scale")));
            assert.equal(await committedZoom(), zoom);
            await open();
            await popup.waitFor();
            const p = await popup.evaluate(async (el) => {
                await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                const panel = el.closest(".ant-popover");
                await Promise.allSettled(panel.getAnimations().map((animation) => animation.finished));
                const box = panel.getBoundingClientRect();
                const anchor = document.querySelector(`[aria-controls="${el.id}"]`).getBoundingClientRect();
                const toolbarBottom = document.querySelector(".canvas-topbar")?.getBoundingClientRect().bottom ?? 0;
                return {
                    x: box.left,
                    y: box.top,
                    right: box.right,
                    bottom: box.bottom,
                    width: box.width,
                    toolbarBottom,
                    anchor: [anchor.top, anchor.bottom],
                    placement: box.bottom <= anchor.top + 1 ? "above" : box.top >= anchor.bottom - 1 ? "below" : "overlap",
                    overflow: el.scrollHeight - el.clientHeight,
                };
            });
            assert.ok(p.width <= Math.min(360, width - 24) + 1 && p.x >= -1 && p.right <= width + 1 && p.y >= p.toolbarBottom - 1 && p.bottom <= height + 1 && p.placement !== "overlap", JSON.stringify({ zoom, width, height, theme, ...p }));
            placements.add(p.placement);
            if (p.overflow > 2) {
                const originalAnchor = await settings.boundingBox();
                if (touch) {
                    const box = await popup.boundingBox();
                    const x = box.x + box.width / 2,
                        y = box.y + box.height * 0.8;
                    await cdp.send("Input.synthesizeScrollGesture", { x, y, yDistance: -Math.floor(box.height * 0.6), gestureSourceType: "touch", preventFling: true });
                    swiped = true;
                } else {
                    await popup.hover();
                    await page.mouse.wheel(0, 150);
                    scrolled = true;
                }
                await page.waitForFunction((id) => document.getElementById(id)?.scrollTop > 0, await popup.getAttribute("id"), { timeout: 3000 });
                assert.equal(await committedZoom(), zoom);
                assert.deepEqual(await settings.boundingBox(), originalAnchor);
            }
            await page.keyboard.press("Escape");
            await popup.waitFor({ state: "hidden" });
            assert.ok(await settings.evaluate((element) => element === document.activeElement));
            await open();
            await popup.waitFor();
            const blank = await view.evaluate((el) => {
                const rect = el.getBoundingClientRect();
                for (const vertical of [0.8, 0.35, 0.55, 0.16, 0.94]) {
                    for (const horizontal of [0.75, 0.45, 0.92, 0.1, 0.98, 0.02]) {
                        const point = { x: rect.left + rect.width * horizontal, y: rect.top + rect.height * vertical };
                        const hit = document.elementFromPoint(point.x, point.y);
                        if (hit && el.contains(hit) && !hit.closest("[data-node-id], [data-canvas-no-zoom], button, .ant-popover")) return point;
                    }
                }
                return null;
            });
            assert.ok(blank, `no accessible blank canvas at ${width}×${height}, ${zoom}`);
            if (touch) await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [blank] });
            else {
                await page.mouse.move(blank.x, blank.y);
                await page.mouse.down();
            }
            try {
                await popup.waitFor({ state: "hidden", timeout: 2500 });
            } finally {
                if (touch) await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
                else await page.mouse.up();
            }
            console.log(`PASS Chrome: ${zoom * 100}% ${theme} ${width}×${height} ${touch ? "touch" : "mouse"}, ${Math.round(p.width)} px popup opens ${p.placement}, scroll overflow ${p.overflow}, Escape and pointerdown dismiss.`);
            if (touch) {
                await open();
                await popup.waitFor();
                await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1.25 });
                await page.waitForFunction(() => window.visualViewport?.scale > 1);
                const viewportFit = await popup.evaluate(async (el) => {
                    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                    const bounds = el.closest(".ant-popover").getBoundingClientRect();
                    const { offsetLeft, offsetTop, width, height } = window.visualViewport;
                    return { left: bounds.left - offsetLeft, top: bounds.top - offsetTop, right: offsetLeft + width - bounds.right, bottom: offsetTop + height - bounds.bottom };
                });
                assert.ok(
                    Object.values(viewportFit).every((gap) => gap >= -1),
                    `页面放大后弹层超出可视视口 ${JSON.stringify(viewportFit)}`,
                );
                assert.equal(await committedZoom(), zoom);
                console.log(`PASS Chrome touch: page scale 125% keeps the open settings inside the visual viewport ${JSON.stringify(viewportFit)}; canvas zoom ${zoom * 100}%.`);
            }
        } finally {
            await ctx.close();
        }
    }
    assert.deepEqual([...placements].sort(), ["above", "below"]);
    assert.ok(scrolled && swiped, "the matrix must scroll parameters with both a wheel and a touch swipe");
}

// A real saved viewport: no pointer enters a node before its resting appearance is checked.
export async function checkFunctionOverview({ browser, contextOptions, origin, project, fixture }) {
    for (const touch of [false, true]) {
        const ctx = await browser.newContext({ ...contextOptions, hasTouch: touch, reducedMotion: "reduce", ...(touch && { viewport: { width: 390, height: 844 }, isMobile: true }) });
        try {
            await ctx.addInitScript((theme) => localStorage.setItem("yingce:theme_store", JSON.stringify({ state: { theme }, version: 0 })), touch ? "dark" : "light");
            const data = {
                ...structuredClone(project),
                id: `overview-${touch ? "touch" : "mouse"}`,
                viewport: { x: 18, y: 190, k: 0.2 },
                connections: [],
                nodes: [
                    { id: "detail", type: "studio-detail", title: "袖口细节", position: { x: 750, y: 70 }, width: 600, height: 650, metadata: {} },
                    { id: "try-on", type: "studio-try-on", title: "虚拟试穿", position: { x: 750, y: 870 }, width: 600, height: 750, metadata: { status: "error" } },
                    { id: "local", type: "local-edit", title: "局部修改", position: { x: 750, y: 1730 }, width: 600, height: 610, metadata: {} },
                    { id: "text", type: "text", title: "普通文本", position: { x: 1420, y: 1020 }, width: 260, height: 140, metadata: {} },
                ],
            };
            await ctx.route(/^https?:/, fixture(data));
            const p = await ctx.newPage();
            p.setDefaultTimeout(12000);
            const errors = [],
                writes = [];
            p.on("pageerror", (e) => errors.push(e.message));
            p.on("request", (r) => {
                const { pathname } = new URL(r.url());
                if (r.method() !== "GET" && /^\/api\/(tasks|ai|resources|billing)(\/|$)/.test(pathname)) writes.push(pathname);
            });
            await p.goto(`${origin}/canvas/${data.id}`, { waitUntil: "domcontentloaded" });
            const first = p.locator('[data-node-id="detail"]');
            const tools = p.locator('[data-node-id="detail"], [data-node-id="try-on"], [data-node-id="local"]');
            try {
                await first.waitFor({ timeout: 45000 });
            } catch (error) {
                console.error("Fixture did not open", await p.evaluate(() => ({ path: location.pathname, nodes: [...document.querySelectorAll("[data-node-id]")].map((n) => n.dataset.nodeId), page: document.body.innerText.slice(0, 160) })), errors);
                throw error;
            }
            const view = p.locator("[data-canvas-viewport]");
            await p.waitForFunction(() => document.querySelector("[data-canvas-viewport]")?.style.getPropertyValue("--canvas-committed-scale") === "0.2");
            assert.equal(await p.locator('[data-node-id="text"]').getAttribute("data-node-lod"), "preview");
            const panels = async () => {
                assert.deepEqual(
                    await tools.evaluateAll((nodes) => nodes.map((n) => [n.dataset.nodeId, n.dataset.nodeLod]).sort()),
                    [
                        ["detail", "full"],
                        ["local", "full"],
                        ["try-on", "full"],
                    ],
                    "20% 时屏内功能面板不依赖悬停或选中",
                );
                for (const [title, action] of [
                    ["服装工艺细节", "开始生成"],
                    ["虚拟试穿", "开始生成"],
                    ["局部修改", "编辑选区"],
                ]) {
                    const card = p.getByRole("region", { name: `${title}工作区`, exact: true });
                    await card.getByRole("group", { name: `${title}内容` }).waitFor();
                    const button = card.getByRole("group", { name: `${title}操作` }).getByRole("button", { name: action });
                    await button.waitFor();
                    assert.ok(await button.isDisabled(), "没有原图时显示操作，但不能绕过输入校验");
                    if (title !== "局部修改") await card.locator(".canvas-generation-settings-trigger").waitFor();
                }
                await first.getByText("服装原图", { exact: true }).waitFor();
                await first.getByRole("textbox", { name: "特写部位" }).waitFor();
            };
            await panels(); // Before the first pointer event, including on a touch-only screen.
            const guide = p.getByRole("button", { name: "关闭模型配置引导", exact: true });
            if (await guide.isVisible()) await guide.click();
            const heading = first.getByRole("heading", { name: "服装工艺细节", exact: true });
            if (touch) await heading.tap();
            else {
                await heading.click();
                await p.mouse.move(2, 2);
            }
            await first.locator('.canvas-node-shell:is([data-node-state="selected"], [data-node-state="focus"])').waitFor();
            await panels();
            const settings = first.locator(".canvas-generation-settings-trigger");
            const popup = p.locator(".canvas-image-settings-popover");
            await settings.click();
            await popup.waitFor();
            const placement = await popup.evaluate((el) => {
                const box = el.closest(".ant-popover").getBoundingClientRect();
                const top = document.querySelector(".canvas-topbar")?.getBoundingClientRect().bottom || 0;
                return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, topbar: top, viewportWidth: innerWidth, viewportHeight: innerHeight };
            });
            assert.ok(
                placement.width <= 361 && placement.left >= -1 && placement.right <= placement.viewportWidth + 1 && placement.top >= placement.topbar - 1 && placement.bottom <= placement.viewportHeight + 1,
                `图像设置超出可用区域 ${JSON.stringify(placement)}`,
            );
            await p.keyboard.press("Escape");
            await popup.waitFor({ state: "hidden" });
            assert.ok(await settings.evaluate((el) => el === document.activeElement), "Escape 应将焦点还给图像设置按钮");
            await settings.click();
            await popup.waitFor();
            await popup.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
            const empty = await view.evaluate((el) => {
                const box = el.getBoundingClientRect();
                for (const y of [0.8, 0.28, 0.58, 0.94, 0.12])
                    for (const x of [0.59, 0.78, 0.9]) {
                        const point = { x: box.left + box.width * x, y: box.top + box.height * y };
                        const hit = document.elementFromPoint(point.x, point.y);
                        if (hit && el.contains(hit) && !hit.closest("[data-node-id], [data-canvas-no-zoom], button, .ant-popover")) return point;
                    }
                return null;
            });
            assert.ok(empty, "设置弹层外应留有可点击的画布空白");
            if (touch) await p.touchscreen.tap(empty.x, empty.y);
            else await p.mouse.click(empty.x, empty.y);
            await popup.waitFor({ state: "hidden" });
            const clear = { position: { x: 310, y: 335 } };
            if (touch) await view.tap(clear);
            else await view.click(clear);
            await first.locator('.canvas-node-shell[data-node-state="idle"]').waitFor();
            await panels();
            assert.deepEqual(errors, []);
            assert.deepEqual(writes, []);
            console.log(`PASS 20% ${touch ? "touch/dark" : "mouse/light"}: full function panels and compact image settings; Escape restores focus and canvas clicks dismiss; no task or media writes.`);
        } finally {
            await ctx.close();
        }
    }
}

// Read rendered pixels, not just the saved world coordinates. Each scale starts with the same empty canvas.
export async function checkCreationZoom({ browser, contextOptions, origin, fixture, project, waitForSave }) {
    let normalTitleHeight;
    for (const k of [1, 0.54, 1.6]) {
        const ctx = await browser.newContext({ ...contextOptions, reducedMotion: "reduce" });
        try {
            const data = { ...structuredClone(project), id: `creation-${k * 100}`, nodes: [], connections: [], viewport: { x: 0, y: 0, k: 1 } };
            await ctx.route(/^https?:/, fixture(data));
            const p = await ctx.newPage();
            const renderErrors = [];
            p.on("pageerror", (error) => renderErrors.push(error.message));
            p.on("console", (message) => {
                if (message.type() === "error" && /Encountered two children with the same key|Maximum update depth exceeded/.test(message.text())) renderErrors.push(message.text());
            });
            p.setDefaultTimeout(10000);
            await p.goto(`${origin}/canvas/${data.id}`, { waitUntil: "domcontentloaded" });
            const rail = p.getByRole("navigation", { name: "画布工作区菜单" });
            await rail.waitFor();
            if (k !== 1) {
                await p.getByRole("button", { name: "精确缩放", exact: true }).click();
                const range = p.getByRole("textbox", { name: "缩放百分比" });
                await range.fill(String(Math.round(k * 100)));
                await range.press("Enter");
                await range.press("Escape");
            }
            const scaleOnScreen = () => p.waitForFunction((z) => Math.abs(Number(getComputedStyle(document.querySelector("[data-canvas-viewport]")).getPropertyValue("--canvas-committed-scale")) - z) < 0.0001, k);
            await scaleOnScreen();
            const nodeOf = (type) => p.locator(`[data-node-id^="${type}-"]`);
            const rect = async (el) => {
                await el.waitFor({ state: "attached" });
                return el.boundingBox();
            };
            const closeEnough = (val, want, label) => assert.ok(Math.abs(val - want) < 2, `${k}: ${label} ${val} != ${want}`);
            // Direct shortcut, then the connector menu; both must read the *current* zoom, not the initial one.
            const create = rail.getByRole("button", { name: "添加节点", exact: true });
            const palette = p.getByRole("region", { name: "创建节点" });
            await create.click();
            await palette.getByRole("button", { name: "添加文本节点" }).press("Enter");
            await create.click();
            const text = nodeOf("text").first();
            closeEnough((await rect(text)).width, 340, "text screen width");
            await text.hover();
            await text.getByRole("button", { name: /^输出连接点/ }).click();
            await p.getByRole("dialog", { name: "创建下一步" }).getByRole("button", { name: "图片生成", exact: true }).click();
            await waitForSave(() => data.connections.length === 1, "connector must create one saved wire");
            const image = data.nodes.find((n) => n.id === data.connections[0].toNodeId);
            assert.equal(image.type, "image");
            closeEnough(image.width * k, 720, "connected image width");
            await create.click();
            const video = palette.getByRole("button", { name: "添加视频节点" });
            await video.scrollIntoViewIfNeeded();
            const b = await rect(video);
            const point = await p.locator("[data-canvas-viewport]").evaluate((el) => {
                const box = el.getBoundingClientRect();
                for (const v of [0.22, 0.75, 0.12, 0.88, 0.46])
                    for (const u of [0.33, 0.75, 0.48, 0.85, 0.24]) {
                        const x = box.x + box.width * u,
                            y = box.y + box.height * v,
                            hit = document.elementFromPoint(x, y);
                        if (hit && el.contains(hit) && !hit.closest("[data-node-id],[data-canvas-no-zoom],button,[role=dialog]")) return { x, y };
                    }
            });
            assert.ok(point, "available drop position");
            await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
            await p.mouse.down();
            await p.mouse.move(point.x, point.y, { steps: 6 });
            await p.mouse.up();
            const placed = await rect(nodeOf("video").first());
            closeEnough(placed.width, 720, "video screen width");
            closeEnough(placed.x + placed.width / 2, point.x, "drop center x");
            closeEnough(placed.y + placed.height / 2, point.y, "drop center y");
            await addFunctionNode(p, "姿势裂变");
            const heading = p.getByRole("heading", { name: "姿势裂变", exact: true }),
                card = p.getByRole("region", { name: "姿势裂变工作区" });
            const height = (await rect(heading)).height,
                width = (await rect(card)).width;
            if (k === 1) normalTitleHeight = height;
            else closeEnough(height, normalTitleHeight, "inside heading height");
            await waitForSave(() => data.nodes.length === 4, "4 saved nodes");
            await p.reload({ waitUntil: "domcontentloaded" });
            await card.waitFor();
            await scaleOnScreen();
            closeEnough((await rect(card)).width, width, "reopened card");
            closeEnough((await rect(heading)).height, height, "reopened heading");
            if (k === 1.6) {
                await heading.click();
                const node = nodeOf("pose-variation").first(),
                    box = await rect(node);
                const corner = await rect(node.locator('[data-resize-corner="bottom-right"]'));
                const x = corner.x + corner.width * 0.32,
                    y = corner.y + corner.height * 0.32;
                await p.mouse.move(x, y);
                await p.mouse.down();
                await p.mouse.move(x + 12, y + 12, { steps: 3 });
                await p.waitForFunction((w) => document.querySelector('[data-node-id^="pose-variation-"]').getBoundingClientRect().width > w + 1, box.width);
                const during = await rect(node),
                    duringTitle = (await rect(heading)).height;
                closeEnough(during.width, box.width + 12, "drag width follows pointer");
                closeEnough(during.height, box.height + 12, "drag height follows pointer");
                closeEnough(duringTitle, height * (during.width / box.width), "drag title scale");
                await p.mouse.up();
                await waitForSave(() => data.nodes.some((n) => n.type === "pose-variation" && n.metadata?.manualSize && Math.abs(n.width * k - during.width) < 2), "manual drag saved");
                closeEnough((await rect(heading)).height, duringTitle, "title after release");
                await p.reload({ waitUntil: "domcontentloaded" });
                await card.waitFor();
                await scaleOnScreen();
                closeEnough((await rect(node)).width, during.width, "saved drag width");
                closeEnough((await rect(heading)).height, duringTitle, "saved drag title");
            }
            assert.deepEqual(renderErrors, []);
            console.log(`PASS Chrome ${Math.round(k * 100)}%: left shortcut, connector, centered drag, saved/reopened function card ${Math.round(width)}px, heading ${height.toFixed(1)}px`);
        } finally {
            await ctx.close();
        }
    }
}

// No model credentials or live project: pointer/touch input goes to the actual editor.
export async function checkPalette({ browser, contextOptions, origin, fixture, project, waitForSave }) {
    for (const touch of [false, true]) {
        const ctx = await browser.newContext({ ...contextOptions, ...(touch ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" } : { reducedMotion: "no-preference" }) });
        try {
            const data = { ...structuredClone(project), id: touch ? "palette-touch" : "palette-desktop" };
            const writes = [];
            await ctx.addInitScript((theme) => localStorage.setItem("yingce:theme_store", JSON.stringify({ state: { theme }, version: 0 })), touch ? "dark" : "light");
            await ctx.route(/^https?:/, fixture(data));
            const p = await ctx.newPage();
            const errors = [];
            p.on("pageerror", (error) => errors.push(error.message));
            p.on("request", (req) => {
                const u = new URL(req.url());
                if (req.method() === "POST" && /^\/api\/(tasks|ai|resources|billing)(\/|$)/.test(u.pathname) && u.pathname !== "/api/resources/access") writes.push(u.pathname);
            });
            p.setDefaultTimeout(10000);
            await p.goto(`${origin}/canvas/${data.id}`, { waitUntil: "domcontentloaded" });
            if (touch) await p.getByRole("button", { name: "退出专注模式", exact: true }).tap({ timeout: 45000 });
            const rail = p.getByRole("navigation", { name: "画布工作区菜单" });
            await rail.waitFor({ timeout: 45000 });
            assert.equal(await p.getByRole("complementary", { name: "画布工作区" }).count(), 0);
            const create = rail.getByRole("button", { name: "添加节点", exact: true });
            await create.click();
            const basics = p.getByRole("region", { name: "创建节点" });
            await basics.waitFor();
            for (const label of ["文本", "视频", "音频"]) assert.equal(await basics.getByRole("button", { name: `添加${label}节点` }).count(), 1);
            for (const label of Object.values(functionGroups).flat()) assert.equal(await basics.getByRole("button", { name: `添加${label}节点` }).count(), 0, "电商功能只在独立库");
            for (const label of ["文件夹", "世界引擎", "工作流", "角色卡"]) assert.equal(await basics.getByRole("button", { name: label, exact: true }).count(), 1, label);
            const { trigger } = functionLibrary(p);
            await trigger.click();
            const library = p.getByRole("complementary", { name: "画布工作区", exact: true });
            await library.waitFor();
            const [shell, panel, corner] = await Promise.all([rail.boundingBox(), library.boundingBox(), p.locator(".canvas-workspace-corner").boundingBox()]);
            const gap = touch ? Math.max(shell.y - (panel.y + panel.height), panel.y - (shell.y + shell.height)) : panel.x - (shell.x + shell.width);
            const right = panel.x + panel.width;
            if (process.env.CANVAS_PALETTE_LAYOUT_PREVIEW) {
                const guide = p.getByRole("button", { name: "关闭模型配置引导", exact: true });
                if (await guide.isVisible()) await guide.click();
                await p.screenshot({ path: `${process.env.CANVAS_PALETTE_LAYOUT_PREVIEW}-${touch ? "touch" : "desktop"}.png`, animations: "disabled" });
            }
            assert.ok(gap >= -1 && right <= corner.x + corner.width + 1 && right <= p.viewportSize().width, `功能面板不应盖住导航或越过画布：间距 ${gap}，面板右侧 ${right}`);
            const catalog = library.getByRole("group", { name: "可创建节点", exact: true });
            const headingLines = await library.getByRole("heading", { name: "功能节点", exact: true }).evaluate((el) => {
                const range = document.createRange();
                range.selectNodeContents(el);
                return range.getClientRects().length;
            });
            assert.equal(headingLines, 1, "功能库标题不能断字");
            const firstTile = await catalog.getByRole("button").first().boundingBox();
            const nextTile = await catalog.getByRole("button").nth(1).boundingBox();
            assert.ok(nextTile.x > firstTile.x || nextTile.y >= firstTile.y + firstTile.height, "自适应列不能重叠");
            const rows = await catalog.getByRole("button").evaluateAll((buttons) =>
                buttons.map((button) => {
                    const art = button.querySelector(".canvas-library-art").getBoundingClientRect();
                    const name = button.querySelector(".canvas-library-name");
                    const label = name.getBoundingClientRect();
                    return { height: button.getBoundingClientRect().height, inline: art.right <= label.left && art.top < label.bottom && label.top < art.bottom, fits: name.scrollWidth <= name.clientWidth };
                }),
            );
            assert.deepEqual(
                (await catalog.getByRole("button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")))).sort(),
                Object.values(functionGroups)
                    .flat()
                    .map((name) => `添加${name}节点`)
                    .sort(),
            );
            console.log(`${p.viewportSize().width}px: panel ${panel.width} × ${panel.height}px; tallest tool row ${Math.max(...rows.map((r) => r.height))}px`);
            assert.ok(panel.width <= (touch ? p.viewportSize().width - 16 : 380) && panel.y + panel.height <= p.viewportSize().height + 1, "面板不能超出视口");
            assert.ok(
                rows.every((r) => r.height >= (touch ? 44 : 40) && r.inline && r.fits),
                "图文行应可点击且不截断名称",
            );
            assert.deepEqual(await catalog.locator("h3 > span").allTextContents(), Object.keys(functionGroups), "默认列表应按实际用途分区");
            assert.deepEqual(
                await catalog.locator("h3 > small").allTextContents(),
                Object.values(functionGroups).map((group) => String(group.length)),
            );
            assert.equal(await catalog.locator('button .canvas-library-art[aria-hidden="true"] svg').count(), Object.values(functionGroups).flat().length, "每个工具都有对应图标");
            assert.equal(await catalog.evaluate((el) => getComputedStyle(el).scrollbarWidth), "none");
            if (!touch && process.env.CANVAS_PALETTE_PREVIEW) await library.screenshot({ path: process.env.CANVAS_PALETTE_PREVIEW });
            for (const label of ["一键详情页", "印花提取", "局部修改", "万物迁移", "模特换装", "动作裂变"]) {
                assert.equal(await library.getByRole("button", { name: `添加${label}节点`, exact: true }).count(), 1, `独立节点库缺少${label}`);
            }
            await library.getByRole("searchbox").fill("万物迁移");
            const quick = library.getByRole("button", { name: "添加万物迁移节点", exact: true });
            const cards = p.getByRole("region", { name: "万物迁移工作区" });
            if (touch) await quick.tap();
            else {
                await quick.press("Enter");
                await cards.first().waitFor();
                const drag = async (cancel) => {
                    await quick.scrollIntoViewIfNeeded();
                    const b = await quick.boundingBox();
                    // A centered draft occupies a different rectangle at each zoom level. Drop on uncovered canvas, not one of its form fields.
                    const empty = await p.locator("[data-canvas-viewport]").evaluate((view) => {
                        const box = view.getBoundingClientRect();
                        for (const y of [0.48, 0.62, 0.32, 0.77])
                            for (const x of [0.78, 0.57, 0.68, 0.42]) {
                                const point = { x: box.x + box.width * x, y: box.y + box.height * y };
                                const hit = document.elementFromPoint(point.x, point.y);
                                if (hit && view.contains(hit) && !hit.closest("[data-node-id], [data-canvas-no-zoom], button, [role=dialog]")) return point;
                            }
                        return null;
                    });
                    assert.ok(empty, "测试项目应有未被节点或面板挡住的空白画布");
                    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
                    await p.mouse.down();
                    await p.mouse.move(empty.x, empty.y, { steps: 6 });
                    await p.locator('.canvas-palette-ghost[data-valid="true"]:not([hidden])').waitFor();
                    if (cancel) await p.keyboard.press("Escape");
                    await p.mouse.up();
                };
                await drag(true);
                assert.equal(await cards.count(), 1);
                await drag(false);
            }
            const expectedTools = touch ? 1 : 2;
            await waitForSave(() => data.nodes.filter((n) => n.type === "object-transfer").length === expectedTools, "左栏点击或合法放置须只新建一个草稿");
            assert.equal(await library.count(), touch ? 0 : 1);
            const open = async () => {
                try {
                    if (touch) await create.tap({ timeout: 45000 });
                    else await create.click({ timeout: 45000 });
                } catch (cause) {
                    console.error(
                        "Fixture editor state:",
                        await p.evaluate(() => ({
                            path: location.pathname,
                            viewport: [innerWidth, innerHeight],
                            nav: [...document.querySelectorAll("nav")].map((el) => el.getAttribute("aria-label")),
                            headings: [...document.querySelectorAll("h1,h2,[role=alert]")].map((el) => el.textContent?.slice(0, 120)),
                            text: document.body.innerText.slice(0, 240),
                        })),
                        errors,
                    );
                    throw cause;
                }
            };
            let palette = library.getByRole("region", { name: "选择功能节点" });
            if ((await trigger.getAttribute("aria-expanded")) !== "true") await trigger.click();
            await palette.getByRole("searchbox").fill("");
            const select = async (name) => {
                const filters = palette.getByRole("group", { name: "节点分类" });
                const button = filters.getByRole("button", { name, exact: true });
                if (touch) await button.tap();
                else await button.click();
                await filters.getByRole("button", { name, exact: true, pressed: true }).waitFor();
            };
            const items = () => palette.getByRole("button", { name: /^添加.+节点$/ });
            const labels = () => items().evaluateAll((elements) => elements.map((el) => el.getAttribute("aria-label")));
            const sourceCount = data.nodes.length;
            await select("最近");
            assert.deepEqual(await labels(), ["添加万物迁移节点"]);
            if (touch) {
                await select("全部");
                const list = palette.getByRole("group", { name: "可创建节点" });
                const before = await list.evaluate((el) => ({ top: el.scrollTop, total: el.scrollHeight, visible: el.clientHeight }));
                assert.ok(before.total > before.visible);
                const b = await list.boundingBox();
                const x = b.x + b.width / 2,
                    y = b.y + b.height * 0.75;
                const cdp = await ctx.newCDPSession(p);
                // A still scrollTop at the boundary need not mean the fling ended. Chrome consumes a tap until scrollend.
                await list.evaluate((el) =>
                    el.addEventListener(
                        "scrollend",
                        () => {
                            el.dataset.swipeEnded = "true";
                        },
                        { once: true },
                    ),
                );
                await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
                for (let i = 1; i <= 8; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - (b.height * 0.48 * i) / 8 }] });
                await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
                await palette.locator('[data-swipe-ended="true"]').waitFor();
                assert.ok((await list.evaluate((el) => el.scrollTop)) > before.top, "竖滑应移动列表");
                assert.equal(await p.locator(".canvas-palette-ghost:not([hidden])").count(), 0);
                assert.equal(await p.locator('[data-node-id^="text-"]').count(), 0);
            }
            for (const [group, names] of Object.entries(functionGroups)) {
                await select(group);
                assert.deepEqual((await labels()).sort(), names.map((name) => `添加${name}节点`).sort());
            }
            for (const [label, old, type] of [
                ["去除背景", "AI 抠图", "studio-cutout"],
                ["AI 图层拆分", "PSD 拆分", "studio-psd"],
            ]) {
                for (const term of [old, label]) {
                    await palette.getByRole("searchbox").fill(term);
                    assert.deepEqual(await labels(), [`添加${label}节点`]);
                }
                await items().first().press("Enter");
                await waitForSave(() => data.nodes.filter((n) => n.type === type).length === 1, `${label}只保存一个草稿`);
                if ((await trigger.getAttribute("aria-expanded")) !== "true") await trigger.click();
            }
            await palette.getByRole("searchbox").fill("印花");
            assert.deepEqual(await labels(), ["添加印花提取节点"]);
            await palette.getByRole("searchbox").fill("转换");
            assert.deepEqual(await labels(), []);
            await palette.getByRole("searchbox").fill("换装");
            assert.deepEqual(await labels(), ["添加模特换装节点"]);
            await palette.getByRole("searchbox").press("Escape");
            assert.equal(await trigger.evaluate((el) => document.activeElement === el), true);
            await open();
            palette = p.getByRole("region", { name: "创建节点" });
            await select("最近");
            assert.deepEqual(await labels(), [], "基础创建不展示最近使用的功能节点");
            await palette.getByRole("searchbox").fill("text");
            assert.equal(await palette.getByRole("button", { name: "全部", exact: true }).getAttribute("aria-pressed"), "true");
            assert.deepEqual(await labels(), ["添加文本节点"]);
            const text = items().first();
            if (touch) await text.tap();
            else await text.press("Enter");
            const node = p.locator('[data-node-id^="text-"]').first();
            await node.waitFor();
            const animation = await node.evaluate((el) => getComputedStyle(el).animationName);
            if (touch) {
                assert.equal(animation, "none");
                await palette.waitFor({ state: "hidden" });
            } else assert.equal(animation, "canvas-agent-node-enter");
            await waitForSave(() => data.nodes.length === sourceCount + 3, "仅两个功能草稿和一个文本节点应写入项目");
            await p.evaluate(() => {
                const key = Object.keys(localStorage).find((k) => k.startsWith("canvas-palette-recent-v1:user:") && JSON.parse(localStorage.getItem(k)).includes("object-transfer"));
                if (!key) throw Error("未找到当前测试账号的最近使用记录");
                localStorage.setItem(key, JSON.stringify(["print-vector", "media-conversion", ...JSON.parse(localStorage.getItem(key))]));
            });
            await p.reload({ waitUntil: "domcontentloaded" });
            await open();
            await select("最近");
            assert.deepEqual(await labels(), ["添加文本节点"]);
            await trigger.click();
            palette = library.getByRole("region", { name: "选择功能节点" });
            await select("最近");
            assert.deepEqual(await labels(), ["添加AI 图层拆分节点", "添加去除背景节点", "添加万物迁移节点"]);
            for (const label of [create, basics.getByRole("button", { name: "添加分镜脚本节点" })]) {
                await label.scrollIntoViewIfNeeded();
                const box = await label.boundingBox();
                const position = { x: box.width - 8, y: box.height / 2 };
                if (touch) await label.tap({ position });
                else await label.click({ position });
            }
            await waitForSave(() => data.nodes.filter((n) => n.type === "script").length === 1, "点击末字应只创建一个分镜脚本");
            if (!touch) await create.click();
            await library.waitFor({ state: "hidden" });
            console.log(`PASS ${p.viewportSize().width}px: rail gap ${gap}px, popout right ${right}px, both rail labels actionable at their right edge`);
            assert.deepEqual(writes, []);
            assert.deepEqual(errors, []);
            console.log(
                `PASS Chrome: ${touch ? "390x844 touch emulation, vertical pan without insertion, tap and reduced motion" : "desktop categories, cross-category search, keyboard create and entrance motion"}; recent tools survive reload, drafts saved, no generation, billing or upload.`,
            );
        } finally {
            await ctx.close();
        }
    }
}

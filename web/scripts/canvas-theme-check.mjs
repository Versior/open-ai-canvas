import assert from "node:assert/strict";

export async function checkCanvasTheme({ browser, contextOptions, origin, fixture, project }) {
    const context = await browser.newContext({ ...contextOptions, reducedMotion: "reduce" });
    try {
        const data = { ...structuredClone(project), id: "theme-check", title: "主题验收画布", appearance: { mode: "light" } };
        const handle = fixture(data);
        await context.addInitScript(() => localStorage.setItem("yingce:canvas-theme", JSON.stringify({ state: { theme: "light" }, version: 0 })));
        await context.route(/^https?:/, async (route) => {
            const url = new URL(route.request().url());
            if (url.origin === origin && url.pathname === "/api/public/canvas-shares/theme-check") {
                return route.fulfill({ json: { code: 0, data: { project: data } } });
            }
            if (url.origin === origin && url.pathname === "/api/canvas-projects" && route.request().method() === "GET") {
                return route.fulfill({ json: { code: 0, data: { projects: [{ ...data, nodeCount: data.nodes.length, previewNodes: [] }], page: 1, total: 1, hasMore: false } } });
            }
            return handle(route);
        });
        const p = await context.newPage();
        const errors = [];
        p.on("pageerror", (error) => errors.push(error.message));
        const theme = () => p.locator("html").evaluate((el) => (el.classList.contains("dark") ? "dark" : "light"));
        const open = async () => {
            await p.getByRole("radiogroup", { name: "开始创作" }).getByRole("radio", { name: "画布", exact: true }).click();
            await p.locator(`.creation-recent-canvases a[href="/canvas/${data.id}"]`).click();
        };
        const checkEditor = async (action, expected) => {
            const [response] = await Promise.all([p.waitForResponse((r) => r.url() === `${origin}/api/canvas-projects/${data.id}` && r.request().method() === "GET"), action()]);
            assert.ok(response.ok(), "需要实际收到项目回填");
            const main = p.locator("#canvas-main");
            await main.getByText(data.title, { exact: true }).first().waitFor();
            const viewport = main.locator("[data-canvas-viewport]").first();
            assert.equal(await theme(), expected, "项目回填不能改变主页明暗");
            const dark = expected === "dark";
            const frame = dark ? "rgb(19, 20, 22)" : "rgb(255, 255, 255)";
            const paper = dark ? "rgb(26, 26, 26)" : "rgb(255, 255, 255)";
            const toolbar = main.locator(".canvas-editor-shell > .canvas-topbar");
            assert.equal(await main.getAttribute("data-canvas-theme"), expected);
            assert.equal(await viewport.evaluate((el) => getComputedStyle(el).backgroundColor), paper, "画纸应使用当前主题的底色");
            assert.equal(await main.evaluate((el) => getComputedStyle(el).backgroundColor), frame);
            assert.equal(await toolbar.evaluate((el) => getComputedStyle(el).backgroundColor), frame, "顶栏应与外框保持一致");
            assert.equal(await toolbar.evaluate((el) => getComputedStyle(el).color), dark ? "rgb(245, 245, 245)" : "rgb(36, 36, 36)");
        };
        await p.goto(`${origin}/`);
        const toggle = p.getByRole("button", { name: "切换主题", exact: true }).first();
        await toggle.waitFor();
        assert.equal(await theme(), "dark", "首次访问默认深色");
        await toggle.click();
        await p.waitForFunction(() => !document.documentElement.classList.contains("dark"));
        await toggle.click();
        await p.waitForFunction(() => document.documentElement.classList.contains("dark"));
        await checkEditor(open, "dark");
        await checkEditor(() => p.reload(), "dark");
        await p.goBack();
        await toggle.waitFor();
        assert.equal(await theme(), "dark");
        assert.deepEqual(data.appearance, { mode: "light" }, "打开和刷新不能改写项目外观");
        await p.goto(`${origin}/share/canvas/theme-check`);
        await p.getByText("只读分享", { exact: true }).waitFor();
        assert.equal(await theme(), "light", "分享页展示作者保存的外观");
        assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem("yingce:theme_store")).state.theme), "dark");
        await p.goBack();
        await toggle.waitFor();
        assert.equal(await theme(), "dark", "离开分享后恢复主页偏好");
        await toggle.click();
        await p.waitForFunction(() => !document.documentElement.classList.contains("dark"));
        data.appearance = { mode: "dark" };
        data.title = "云端深色旧画布";
        data.revision++;
        await checkEditor(open, "light");
        await checkEditor(() => p.reload(), "light");
        assert.deepEqual(data.appearance, { mode: "dark" }, "浅色查看也不能改写项目外观");
        assert.deepEqual(errors, []);
        console.log("PASS workspace theme toggle, opposite saved tones, refresh, return, share isolation and fresh default");
    } finally {
        await context.close();
    }
}

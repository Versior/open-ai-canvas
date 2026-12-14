import { afterAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";

const dom = new Window({ url: "http://localhost/welcome" });
for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    HTMLElement: dom.HTMLElement,
    Element: dom.Element,
    Node: dom.Node,
    Event: dom.Event,
    IS_REACT_ACT_ENVIRONMENT: true,
}))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });

mock.module("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
const { act, StrictMode } = await import("react");
const { createRoot } = await import("react-dom/client");
const { default: WelcomePage } = await import("@/pages/welcome");
const { DEFAULT_PUBLIC_APPEARANCE, useAppearanceStore } = await import("@/stores/use-appearance-store");
const { useDocumentTitleStore } = await import("@/stores/use-document-title-store");
afterAll(() => dom.happyDOM.abort());

test("品牌影片可手动播放，工作台入口不需滚动解锁，已配置的 SEO 标题不被覆盖", async () => {
    document.title = "Custom SEO Title";
    useAppearanceStore.setState({ appearance: { ...DEFAULT_PUBLIC_APPEARANCE, authVideoAutoplay: false, footerCopyright: "Custom copyright" } });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
        await act(async () =>
            root.render(
                <StrictMode>
                    <WelcomePage />
                </StrictMode>,
            ),
        );
        expect(document.title).toBe("Custom SEO Title");
        expect(host.querySelector("footer")?.textContent).toContain("Custom copyright");
        expect(host.querySelector('footer a[href="https://beian.miit.gov.cn/"]')).toBeNull();
        expect(host.querySelector(".welcome-stage-cue")?.textContent).toContain("STAGE · VISUAL THEATER");
        expect(host.querySelector("h1")?.textContent).toBe("account.welcome.hero.headline");
        expect(host.querySelectorAll("a[href='/create']")).toHaveLength(1);
        expect(host.querySelector(".welcome-hero-copy a[href='/create']")).not.toBeNull();
        expect(host.querySelector(".welcome-hero figcaption")).toBeNull();
        expect(host.querySelector(".welcome-header a[href='/login?next=%2Fcreate']")).not.toBeNull();
        const skip = host.querySelector(".welcome-skip")?.getAttribute("href");
        expect(skip).toBe("#workbench");
        expect(host.querySelector(skip!)?.getAttribute("tabindex")).toBe("-1");
        expect(host.querySelector(".welcome-header a[href='#workbench']")).not.toBeNull();
        expect([...host.querySelectorAll(".welcome-card")].map((link) => link.getAttribute("href"))).toEqual(["/video-replication", "/studio", "/interior"]);
        expect([...host.querySelectorAll(".welcome-card img")].every((img) => img.getAttribute("loading") === "lazy")).toBe(true);
        const film = host.querySelector(".welcome-home-film video")!;
        expect(film.getAttribute("src")).toBe(DEFAULT_PUBLIC_APPEARANCE.authVideoUrl);
        expect(film.getAttribute("poster")).toBe(DEFAULT_PUBLIC_APPEARANCE.authVideoPosterUrl);
        expect(film.controls).toBe(false);
        expect(host.querySelector(".welcome-home-film .brand-film-toggle")?.getAttribute("aria-label")).toBe("auth.playVideo");
        expect(film.autoplay).toBe(false);
        expect(film.preload).toBe("none");
        expect(host.querySelector("canvas")).toBeNull();
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
});

test("欢迎页根据外观配置动态渲染品牌标语、备案链接并清空残留页面标题", async () => {
    useDocumentTitleStore.setState({ pageTitle: "登录", attentionCount: 0, attentionLabel: "" });
    useAppearanceStore.setState({
        resolved: true,
        appearance: {
            ...DEFAULT_PUBLIC_APPEARANCE,
            brandName: "HIMA Studio",
            brandSlug: "hima-studio",
            seoTitle: "HIMA Studio | 创意片场",
            footerCopyright: "© 2026 HIMA Studio.",
            icpFilingEnabled: true,
            icpFilingNumber: "京ICP备2026000001号",
        },
    });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
        await act(async () =>
            root.render(
                <StrictMode>
                    <WelcomePage />
                </StrictMode>,
            ),
        );
        expect(useDocumentTitleStore.getState().pageTitle).toBe("");
        expect(document.title).toBe("HIMA Studio | 创意片场");
        expect(host.querySelector(".welcome-stage-cue")?.textContent).toContain("HIMA STUDIO · VISUAL THEATER");
        expect(host.querySelector(".welcome-stage-cue")?.textContent).not.toContain("STAGE · VISUAL THEATER");
        expect(host.querySelector("footer")?.textContent).toContain("© 2026 HIMA Studio.");
        const icpLink = host.querySelector<HTMLAnchorElement>('footer a[href="https://beian.miit.gov.cn/"]');
        expect(icpLink).not.toBeNull();
        expect(icpLink?.textContent).toContain("京ICP备2026000001号");
        expect(icpLink?.getAttribute("target")).toBe("_blank");
        expect(icpLink?.getAttribute("rel")).toBe("noopener noreferrer");
        expect(icpLink?.getAttribute("aria-label")).toBe("account.layout.footer.icpLink");
    } finally {
        await act(async () => root.unmount());
        host.remove();
        useAppearanceStore.setState({ appearance: DEFAULT_PUBLIC_APPEARANCE, resolved: false });
        useDocumentTitleStore.setState({ pageTitle: "", attentionCount: 0, attentionLabel: "" });
    }
});

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { Window } from "happy-dom";

import "@/i18n";
import { usePageTitle } from "@/hooks/use-page-title";
import { useWorkspaceDocumentTitle } from "@/hooks/use-workspace-document-title";
import { DEFAULT_CANVAS_BACKGROUND_MODE } from "@/lib/canvas/canvas-appearance";
import { workspacePageTitleKey } from "@/lib/workspace-page-title";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { DEFAULT_PUBLIC_APPEARANCE, useAppearanceStore } from "@/stores/use-appearance-store";
import { useDocumentTitleStore } from "@/stores/use-document-title-store";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

type SavedGlobals = Map<string, PropertyDescriptor | undefined>;

function installDom(url = "https://studio.example.com/") {
    const dom = new Window({ url });
    const saved: SavedGlobals = new Map();
    for (const [key, value] of Object.entries({
        window: dom,
        document: dom.document,
        navigator: dom.navigator,
        HTMLElement: dom.HTMLElement,
        Element: dom.Element,
        Node: dom.Node,
        Event: dom.Event,
        IS_REACT_ACT_ENVIRONMENT: true,
    })) {
        saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
        Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
    return {
        dom,
        cleanup() {
            dom.happyDOM.abort();
            for (const [key, descriptor] of saved) {
                if (descriptor) Object.defineProperty(globalThis, key, descriptor);
                else Reflect.deleteProperty(globalThis, key);
            }
        },
    };
}

afterEach(() => {
    useDocumentTitleStore.setState({ pageTitle: "", attentionCount: 0, attentionLabel: "" });
    useAppearanceStore.setState({ appearance: DEFAULT_PUBLIC_APPEARANCE, resolved: false });
    useCanvasStore.setState({ projects: [] });
});

describe("workspacePageTitleKey", () => {
    test("maps top-level, toolbox, admin, wallet, and team-prefixed workspace routes", () => {
        expect(workspacePageTitleKey("/")).toBe("nav.pageTitles.home");
        expect(workspacePageTitleKey("/create")).toBe("nav.pageTitles.home");
        expect(workspacePageTitleKey("/packaging")).toBe("nav.pageTitles.packaging");
        expect(workspacePageTitleKey("/interior")).toBe("nav.pageTitles.interior");
        expect(workspacePageTitleKey("/video-replication")).toBe("nav.pageTitles.videoReplication");
        expect(workspacePageTitleKey("/plugins")).toBe("nav.pageTitles.plugins");
        expect(workspacePageTitleKey("/skills")).toBe("nav.pageTitles.skills");
        expect(workspacePageTitleKey("/toolbox/image")).toBe("nav.pageTitles.toolboxImage");
        expect(workspacePageTitleKey("/toolbox/video")).toBe("nav.pageTitles.toolboxVideo");
        expect(workspacePageTitleKey("/wallet")).toBe("nav.tools.wallet");
        expect(workspacePageTitleKey("/admin")).toBe("shell.account.adminConsole");
        expect(workspacePageTitleKey("/admin/settings/appearance")).toBe("shell.account.adminConsole");
        expect(workspacePageTitleKey("/teams/team-1/canvas")).toBe("nav.pageTitles.canvas");
        expect(workspacePageTitleKey("/teams/team-1/canvas/proj-9")).toBe("nav.pageTitles.canvas");
        expect(workspacePageTitleKey("/teams/team-1/assets")).toBe("nav.pageTitles.assets");
        expect(workspacePageTitleKey("/teams/team-1/create")).toBe("nav.pageTitles.home");
        expect(workspacePageTitleKey("/teams/team-1/wallet")).toBe("nav.tools.wallet");
        expect(workspacePageTitleKey("/unknown-page")).toBeUndefined();
    });
});

describe("usePageTitle", () => {
    test("sets page title on mount, updates on change, and clears on unmount", async () => {
        const env = installDom();
        const host = env.dom.document.createElement("div");
        env.dom.document.body.append(host);
        const root = createRoot(host);

        function Probe({ title }: { title: string }) {
            usePageTitle(title);
            return null;
        }

        try {
            useAppearanceStore.setState({
                resolved: true,
                appearance: { ...DEFAULT_PUBLIC_APPEARANCE, brandName: "Nebula", seoTitle: "Nebula Studio" },
            });
            await act(async () => root.render(createElement(Probe, { title: "登录" })));
            expect(useDocumentTitleStore.getState().pageTitle).toBe("登录");
            expect(env.dom.document.title).toBe("登录 - Nebula Studio");

            await act(async () => root.render(createElement(Probe, { title: "分享画布" })));
            expect(useDocumentTitleStore.getState().pageTitle).toBe("分享画布");
            expect(env.dom.document.title).toBe("分享画布 - Nebula Studio");

            await act(async () => root.unmount());
            expect(useDocumentTitleStore.getState().pageTitle).toBe("");
            expect(env.dom.document.title).toBe("Nebula Studio");
        } finally {
            host.remove();
            env.cleanup();
        }
    });
});

describe("useWorkspaceDocumentTitle", () => {
    test("resolves team workspace, team canvas title, and admin console document titles", async () => {
        const env = installDom();
        const host = env.dom.document.createElement("div");
        env.dom.document.body.append(host);
        const root = createRoot(host);
        const queryClient = new QueryClient();

        function WorkspaceProbe() {
            useWorkspaceDocumentTitle();
            return null;
        }

        async function renderPath(entry: string) {
            await act(async () => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(MemoryRouter, { key: entry, initialEntries: [entry] }, createElement(WorkspaceProbe)))));
        }

        try {
            useAppearanceStore.setState({
                resolved: true,
                appearance: { ...DEFAULT_PUBLIC_APPEARANCE, brandName: "STAGE", seoTitle: "STAGE" },
            });
            useCanvasStore.setState({
                projects: [
                    {
                        id: "canvas-team-1",
                        title: "团队分镜板",
                        createdAt: "2026-01-01T00:00:00.000Z",
                        updatedAt: "2026-01-01T00:00:00.000Z",
                        nodes: [],
                        connections: [],
                        chatSessions: [],
                        activeChatId: null,
                        backgroundMode: DEFAULT_CANVAS_BACKGROUND_MODE,
                        showImageInfo: false,
                        viewport: { x: 0, y: 0, zoom: 1 },
                        previsScenes: [],
                    },
                ],
            });

            await renderPath("/teams/team-alpha/canvas/canvas-team-1");
            expect(env.dom.document.title).toBe("团队分镜板 - STAGE");

            await renderPath("/teams/team-alpha/assets");
            expect(env.dom.document.title).toBe("资产库 - STAGE");

            await renderPath("/teams/team-alpha/members");
            expect(env.dom.document.title).toBe("成员与邀请 - STAGE");

            await renderPath("/teams/team-alpha/wallet");
            expect(env.dom.document.title).toBe("积分中心 - STAGE");

            await renderPath("/teams");
            expect(env.dom.document.title).toBe("公司与团队 - STAGE");

            await renderPath("/admin/settings/appearance");
            expect(env.dom.document.title).toBe("管理员后台 - STAGE");

            await act(async () => root.unmount());
            expect(useDocumentTitleStore.getState().pageTitle).toBe("");
        } finally {
            host.remove();
            queryClient.clear();
            env.cleanup();
        }
    });
});

describe("standalone route title and welcome appearance wiring", () => {
    test("auth scene, shared canvas, and welcome entry wire usePageTitle and appearance synchronization", () => {
        const authScene = source("pages/auth/auth-scene.tsx");
        expect(authScene).toContain("usePageTitle(");
        expect(authScene).toContain('login: "auth.login.submit"');
        expect(authScene).toContain('register: "auth.register.submit"');
        expect(authScene).toContain('recovery: "auth.panel.recoveryTitle"');

        const sharedCanvas = source("pages/canvas/shared.tsx");
        expect(sharedCanvas).toContain('usePageTitle(project?.title?.trim() || "分享画布")');

        const welcomePage = source("pages/welcome/index.tsx");
        expect(welcomePage).toContain('usePageTitle("")');
        expect(welcomePage).toContain("brandStudioLabel(appearance)");
        expect(welcomePage).not.toContain("STAGE · VISUAL THEATER");
        expect(welcomePage).toContain("https://beian.miit.gov.cn/");

        const welcomeApp = source("welcome-application.tsx");
        expect(welcomeApp).toContain("applyAppearanceMetadata(appearance)");
        expect(welcomeApp).toContain("applySkinTheme(appearance.activeSkin, theme)");
        expect(welcomeApp).toContain("refreshPublicAppearance()");
        expect(welcomeApp).toContain("I18nextProvider");
    });
});

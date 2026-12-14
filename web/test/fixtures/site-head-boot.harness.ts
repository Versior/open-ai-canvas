import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { Window } from "happy-dom";

import { DEFAULT_CANVAS_APPEARANCE } from "@/lib/canvas/agent-appearance";
import { DEFAULT_CLASSIC_SKIN, duplicateSkinDefinition } from "@/lib/skin-themes";
import { agentAvatarBundleFileURL, live2DModelURL } from "@/services/api/appearance";
import { bootstrapAppearance, resolvePublicAppearance } from "@/services/appearance-bootstrap";
import { remindHiddenTab } from "@/services/tab-attention";
import { resolveEffectiveSkin, useAppearancePreferencesStore } from "@/stores/use-appearance-preferences-store";
import {
    applyAppearanceMetadata,
    commitPublicAppearance,
    DEFAULT_PUBLIC_APPEARANCE,
    DEFAULT_RASTER_FAVICON_URL,
    hasStaleCacheAgainstSSR,
    readCachedPublicAppearance,
    resolvedFaviconURL,
    SITE_HEAD_CACHE_KEY,
    useAppearanceStore,
} from "@/stores/use-appearance-store";
import { useDocumentTitleStore } from "@/stores/use-document-title-store";
import { useUserStore, type LocalUser } from "@/stores/use-user-store";
import { registerThemePack } from "@/themes/registry";

const indexHtml = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
const headBootScript = [...indexHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].find(([, source]) => source.includes(SITE_HEAD_CACHE_KEY))?.[1];

type SavedGlobals = Map<string, PropertyDescriptor | undefined>;

function installGlobals(overrides: Record<string, unknown>): SavedGlobals {
    const saved: SavedGlobals = new Map();
    for (const [key, value] of Object.entries(overrides)) {
        saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
        Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
    return saved;
}

function restoreGlobals(saved: SavedGlobals) {
    for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
    }
}

function readPngSize(relativePath: string) {
    const data = readFileSync(new URL(relativePath, import.meta.url));
    expect(data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
    return { width: data.readUInt32BE(16), height: data.readUInt32BE(20), bytes: data.length };
}

function readIcoSizes(relativePath: string) {
    const data = readFileSync(new URL(relativePath, import.meta.url));
    expect(data.readUInt16LE(0)).toBe(0);
    expect(data.readUInt16LE(2)).toBe(1);
    const count = data.readUInt16LE(4);
    const sizes: number[] = [];
    for (let index = 0; index < count; index += 1) {
        const offset = 6 + index * 16;
        const width = data[offset] || 256;
        sizes.push(width);
    }
    return sizes.sort((a, b) => a - b);
}

afterEach(() => {
    useAppearanceStore.setState({ appearance: DEFAULT_PUBLIC_APPEARANCE, resolved: false });
    useDocumentTitleStore.setState({ pageTitle: "", attentionCount: 0, attentionLabel: "" });
    useUserStore.getState().clearSession();
    useAppearancePreferencesStore.setState({ byUser: {} });
});

describe("STAGE static favicon assets", () => {
    test("ships crisp STAGE PNG icons and multi-resolution favicon.ico (16/32/48)", () => {
        expect(readPngSize("../../public/favicon-16x16.png")).toMatchObject({ width: 16, height: 16 });
        expect(readPngSize("../../public/favicon-32x32.png")).toMatchObject({ width: 32, height: 32 });
        expect(readPngSize("../../public/apple-touch-icon.png")).toMatchObject({ width: 180, height: 180 });
        expect(readIcoSizes("../../public/favicon.ico")).toEqual([16, 32, 48]);
    });
});

describe("site head boot anti-flash cache and SSR contract", () => {
    test("inline head script synchronously restores cached custom title, dark icon, and custom skin canvas background on static fallback HTML", () => {
        expect(headBootScript).toBeTruthy();
        const dom = new Window({ url: "https://studio.example.com/canvas" });
        dom.document.documentElement.classList.add("dark");
        dom.document.head.innerHTML = [
            '<link rel="icon" href="/favicon.ico" sizes="32x32" />',
            '<link rel="icon" href="/favicon-16x16.png" type="image/png" sizes="16x16" />',
            '<link rel="icon" href="/favicon-32x32.png" type="image/png" sizes="32x32" />',
            '<link rel="apple-touch-icon" href="/apple-touch-icon.png" />',
            "<title>STAGE</title>",
        ].join("\n");
        dom.localStorage.setItem(
            SITE_HEAD_CACHE_KEY,
            JSON.stringify({
                title: "星河影棚 - AI 创作平台",
                lightIcon: "/api/public/appearance/logo?v=r9",
                darkIcon: "/api/public/appearance/dark-logo?v=r9",
                lightCanvasBg: "#f9f5ee",
                darkCanvasBg: "#1a1412",
            }),
        );

        runInNewContext(headBootScript!, { document: dom.document, localStorage: dom.localStorage });

        expect(dom.document.title).toBe("星河影棚 - AI 创作平台");
        const icons = [...dom.document.querySelectorAll('link[rel~="icon"]')];
        expect(icons).toHaveLength(1);
        expect(icons[0]!.getAttribute("href")).toBe("/api/public/appearance/dark-logo?v=r9");
        expect(icons[0]!.getAttribute("type")).toBeNull();
        expect(icons[0]!.getAttribute("sizes")).toBeNull();
        expect(dom.document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute("href")).toBe("/api/public/appearance/dark-logo?v=r9");
        expect(dom.document.documentElement.style.backgroundColor).toBe("#1a1412");
        expect(dom.document.documentElement.style.getPropertyValue("--background")).toBe("#1a1412");
        expect(dom.document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content).toBe("#1a1412");
        dom.happyDOM.abort();
    });

    test("inline head script switches SSR dark icon on first frame and never reverts SSR title/icon to stale localStorage cache", () => {
        const dom = new Window({ url: "https://studio.example.com/" });
        dom.document.documentElement.classList.add("dark");
        dom.document.head.innerHTML = [
            '<meta name="canvas-site-revision" content="rev-new" />',
            '<meta name="canvas-site-dark-icon" content="/brand-icon?theme=dark&amp;v=rev-new" />',
            '<link rel="icon" href="/brand-icon?v=rev-new" />',
            '<link rel="apple-touch-icon" href="/brand-icon?v=rev-new" />',
            "<title>最新服务端品牌</title>",
        ].join("\n");
        dom.localStorage.setItem(
            SITE_HEAD_CACHE_KEY,
            JSON.stringify({
                revision: "rev-old",
                title: "旧缓存标题",
                lightIcon: "/brand-icon?v=rev-old",
                darkIcon: "/brand-icon?theme=dark&v=rev-old",
                darkCanvasBg: "#330000",
            }),
        );

        runInNewContext(headBootScript!, { document: dom.document, localStorage: dom.localStorage });

        expect(dom.document.title).toBe("最新服务端品牌");
        expect(dom.document.querySelector('link[rel~="icon"]')?.getAttribute("href")).toBe("/brand-icon?theme=dark&v=rev-new");
        expect(dom.document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute("href")).toBe("/brand-icon?theme=dark&v=rev-new");
        // 缓存版本已过期时，不套用旧缓存的皮肤底色。
        expect(dom.document.documentElement.style.backgroundColor).toBe("");
        dom.happyDOM.abort();
    });

    test("inline head script does not revert reset-to-default SSR page back to stale custom cache", () => {
        const dom = new Window({ url: "https://studio.example.com/" });
        dom.document.head.innerHTML = ['<meta name="canvas-site-revision" content="builtin" />', '<link rel="icon" href="/favicon.ico" sizes="32x32" />', '<link rel="apple-touch-icon" href="/apple-touch-icon.png" />', "<title>STAGE</title>"].join("\n");
        dom.localStorage.setItem(
            SITE_HEAD_CACHE_KEY,
            JSON.stringify({
                revision: "rev-custom-5",
                title: "曾经的自定义品牌",
                lightIcon: "/brand-icon?v=rev-custom-5",
                darkIcon: "/brand-icon?theme=dark&v=rev-custom-5",
                lightCanvasBg: "#fff0f0",
            }),
        );

        runInNewContext(headBootScript!, { document: dom.document, localStorage: dom.localStorage });

        expect(dom.document.title).toBe("STAGE");
        expect(dom.document.querySelector('link[rel~="icon"]')?.getAttribute("href")).toBe("/favicon.ico");
        expect(dom.document.documentElement.style.backgroundColor).toBe("");
        dom.happyDOM.abort();
    });

    test("inline head script preserves server-injected title and brand icon even without revision meta", () => {
        const dom = new Window({ url: "https://studio.example.com/" });
        dom.document.head.innerHTML = ['<link rel="icon" href="/brand-icon?v=new-rev" />', '<link rel="apple-touch-icon" href="/brand-icon?v=new-rev" />', "<title>最新服务端品牌</title>"].join("\n");
        dom.localStorage.setItem(
            SITE_HEAD_CACHE_KEY,
            JSON.stringify({
                title: "旧缓存标题",
                lightIcon: "/brand-icon?v=old-rev",
                darkIcon: "/brand-icon?v=old-rev",
            }),
        );

        runInNewContext(headBootScript!, { document: dom.document, localStorage: dom.localStorage });

        expect(dom.document.title).toBe("最新服务端品牌");
        expect(dom.document.querySelector('link[rel~="icon"]')?.getAttribute("href")).toBe("/brand-icon?v=new-rev");
        dom.happyDOM.abort();
    });

    test("hasStaleCacheAgainstSSR gates AppProviders until bootstrap resolves", () => {
        const dom = new Window({ url: "https://studio.example.com/" });
        dom.document.head.innerHTML = '<meta name="canvas-site-revision" content="rev-2" />';
        useAppearanceStore.setState({ appearance: { ...DEFAULT_PUBLIC_APPEARANCE, revision: "rev-1" }, resolved: false });
        expect(hasStaleCacheAgainstSSR(dom.document as unknown as Document)).toBe(true);

        useAppearanceStore.setState({ appearance: { ...DEFAULT_PUBLIC_APPEARANCE, revision: "rev-2" }, resolved: false });
        expect(hasStaleCacheAgainstSSR(dom.document as unknown as Document)).toBe(false);

        useAppearanceStore.setState({ appearance: { ...DEFAULT_PUBLIC_APPEARANCE, revision: "rev-1" }, resolved: true });
        expect(hasStaleCacheAgainstSSR(dom.document as unknown as Document)).toBe(false);

        const providersSource = readFileSync(new URL("../../src/components/layout/app-providers.tsx", import.meta.url), "utf8");
        expect(providersSource).toContain("if (!resolved && hasStaleCacheAgainstSSR(document)) return;");
        dom.happyDOM.abort();
    });

    test("expanded site head cache persists and restores skin, canvas, auth media, and compliance footer", () => {
        const dom = new Window({ url: "https://studio.example.com/" });
        const saved = installGlobals({ document: dom.document, localStorage: dom.localStorage });
        try {
            const warmSkin = duplicateSkinDefinition(DEFAULT_CLASSIC_SKIN, ["classic"], "暖调影棚");
            warmSkin.tokens.light.canvas = "#fbf6ee";
            warmSkin.tokens.dark.canvas = "#181310";

            commitPublicAppearance({
                brandName: "星河影棚",
                brandSlug: "galaxy-stage",
                skinId: warmSkin.id,
                activeSkin: warmSkin,
                canvas: {
                    ...DEFAULT_CANVAS_APPEARANCE,
                    agentName: "小星",
                    launcherLabel: "助手",
                    panelTitle: "星河助手",
                    welcomeTitle: "欢迎来到星河",
                    welcomeDescription: "一起完成分镜与短片",
                    avatarType: "live2d",
                    avatarBundleResourceId: "bundle-1",
                    live2dResourceId: "live2d-1",
                    live2dEntry: "model/star.model3.json",
                },
                authHeroTitle: "让想法\\n立刻开机。",
                authHeroDescription: "一站式导演与画布创作台",
                authVideoConfigured: true,
                authVideoUrl: "/api/public/appearance/assets/video?v=r5",
                authVideoPosterConfigured: true,
                authVideoPosterUrl: "/api/public/appearance/assets/poster?v=r5",
                authVideoAutoplay: false,
                footerCopyright: "© 2026 星河影棚",
                icpFilingEnabled: true,
                icpFilingNumber: "沪ICP备2026000001号",
                revision: "r5",
            });

            const raw = JSON.parse(dom.localStorage.getItem(SITE_HEAD_CACHE_KEY) || "{}") as Record<string, unknown>;
            expect(raw.lightCanvasBg).toBe("#fbf6ee");
            expect(raw.darkCanvasBg).toBe("#181310");
            expect(raw.skinId).toBe(warmSkin.id);

            const restored = readCachedPublicAppearance();
            expect(restored.skinId).toBe(warmSkin.id);
            expect(restored.activeSkin.tokens.light.canvas).toBe("#fbf6ee");
            expect(restored.canvas?.agentName).toBe("小星");
            expect(restored.canvas?.welcomeTitle).toBe("欢迎来到星河");
            expect(restored.canvas?.avatarType).toBe("live2d");
            expect(restored.canvas?.live2dResourceId).toBe("live2d-1");
            expect(restored.canvas?.avatarBundleResourceId).toBe("bundle-1");
            expect(restored.authHeroTitle).toBe("让想法\\n立刻开机。");
            expect(restored.authHeroDescription).toBe("一站式导演与画布创作台");
            expect(restored.authVideoConfigured).toBe(true);
            expect(restored.authVideoUrl).toBe("/api/public/appearance/assets/video?v=r5");
            expect(restored.authVideoPosterConfigured).toBe(true);
            expect(restored.authVideoPosterUrl).toBe("/api/public/appearance/assets/poster?v=r5");
            expect(restored.authVideoAutoplay).toBe(false);
            expect(restored.footerCopyright).toBe("© 2026 星河影棚");
            expect(restored.icpFilingEnabled).toBe(true);
            expect(restored.icpFilingNumber).toBe("沪ICP备2026000001号");
        } finally {
            restoreGlobals(saved);
            dom.happyDOM.abort();
        }
    });
});

describe("document title immediate updates and bootstrap resilience", () => {
    test("setPageTitle updates document.title immediately before appearance resolves and preserves SSR baseline when stale", () => {
        const dom = new Window({ url: "https://studio.example.com/canvas/1" });
        const saved = installGlobals({ document: dom.document });
        try {
            useAppearanceStore.setState({
                appearance: { ...DEFAULT_PUBLIC_APPEARANCE, brandName: "星河影棚", seoTitle: "星河影棚", revision: "rev-1" },
                resolved: false,
            });
            useDocumentTitleStore.getState().setPageTitle("短剧画布");
            expect(dom.document.title).toBe("短剧画布 - 星河影棚");

            // 当存在 SSR 新 revision 且缓存过期时，使用服务端站点名作为基线，不回退旧品牌名，也不叠加页面标题。
            dom.document.head.innerHTML = ['<meta name="canvas-site-revision" content="rev-2" />', '<meta property="og:title" content="最新服务端品牌" />', "<title>最新服务端品牌</title>"].join("\n");
            dom.document.title = "最新服务端品牌";
            useDocumentTitleStore.getState().setPageTitle("分镜编辑");
            expect(dom.document.title).toBe("分镜编辑 - 最新服务端品牌");
            useDocumentTitleStore.getState().setPageTitle("素材库");
            expect(dom.document.title).toBe("素材库 - 最新服务端品牌");
        } finally {
            restoreGlobals(saved);
            dom.happyDOM.abort();
        }
    });

    test("failed or timed-out bootstrap preserves cached custom branding without polluting SITE_HEAD_CACHE_KEY", async () => {
        const dom = new Window({ url: "https://studio.example.com/" });
        const saved = installGlobals({ document: dom.document, localStorage: dom.localStorage });
        try {
            const cachedBrand = commitPublicAppearance({
                brandName: "自定义工坊",
                seoTitle: "自定义工坊",
                logoConfigured: true,
                logoUrl: "/brand-icon?v=r8",
                revision: "r8",
            });
            const snapshotBefore = dom.localStorage.getItem(SITE_HEAD_CACHE_KEY);
            useAppearanceStore.setState({ appearance: cachedBrand, resolved: false });

            const resolvedFallback = await resolvePublicAppearance(async () => {
                throw new Error("timeout");
            });
            expect(resolvedFallback.brandName).toBe("自定义工坊");
            expect(resolvedFallback.revision).toBe("r8");

            const booted = await bootstrapAppearance(async () => {
                throw new Error("network down");
            });
            expect(booted.brandName).toBe("自定义工坊");
            expect(useAppearanceStore.getState().resolved).toBe(true);
            expect(useAppearanceStore.getState().appearance.brandName).toBe("自定义工坊");
            expect(dom.localStorage.getItem(SITE_HEAD_CACHE_KEY)).toBe(snapshotBefore);
        } finally {
            restoreGlobals(saved);
            dom.happyDOM.abort();
        }
    });
});

describe("effective personal skin anti-flash and tab attention", () => {
    test("commitPublicAppearance applies user's personal skin instead of flashing site skin", () => {
        const dom = new Window({ url: "https://studio.example.com/" });
        const saved = installGlobals({ document: dom.document, localStorage: dom.localStorage });
        try {
            const personalPackSkin = duplicateSkinDefinition(DEFAULT_CLASSIC_SKIN, ["classic"], "个人墨韵");
            personalPackSkin.id = "personal-test-ink";
            personalPackSkin.tokens.light.canvas = "#f4efe6";
            personalPackSkin.tokens.dark.canvas = "#151210";
            registerThemePack({ id: personalPackSkin.id, name: personalPackSkin.name, skin: personalPackSkin });

            const siteSkin = duplicateSkinDefinition(DEFAULT_CLASSIC_SKIN, ["classic"], "站点青蓝");
            siteSkin.tokens.light.canvas = "#eef7ff";
            siteSkin.tokens.dark.canvas = "#0d1a26";

            const user: LocalUser = { id: "u-1", username: "director", displayName: "导演", role: "user", status: "active" };
            useUserStore.getState().setUser(user);
            useAppearancePreferencesStore.getState().update(user.id, { skinId: personalPackSkin.id });

            const siteAppearance = { ...DEFAULT_PUBLIC_APPEARANCE, skinId: siteSkin.id, activeSkin: siteSkin };
            expect(resolveEffectiveSkin(siteAppearance).id).toBe(personalPackSkin.id);

            dom.document.documentElement.classList.add("dark");
            commitPublicAppearance(siteAppearance);
            expect(dom.document.documentElement.dataset.skin).toBe(personalPackSkin.id);
            expect(dom.document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content).toBe("#151210");
        } finally {
            restoreGlobals(saved);
            dom.happyDOM.abort();
        }
    });

    test("tab attention uses square raster fallback, preserves aspect ratio, follows .dark, survives metadata refresh, and restores personal skin", async () => {
        const dom = new Window({ url: "https://studio.example.com/" });
        dom.document.documentElement.classList.add("dark");
        dom.document.head.innerHTML = ['<link rel="icon" href="/favicon-32x32.png" />', '<link rel="apple-touch-icon" href="/apple-touch-icon.png" />', "<title>STAGE</title>"].join("\n");

        let hidden = true;
        Object.defineProperty(dom.document, "hidden", { configurable: true, get: () => hidden });

        const drawCalls: { dx: number; dy: number; dw: number; dh: number; src: string }[] = [];
        const originalCreateElement = dom.document.createElement.bind(dom.document);
        dom.document.createElement = ((tagName: string) => {
            if (tagName.toLowerCase() === "canvas") {
                return {
                    width: 64,
                    height: 64,
                    getContext: () => ({
                        drawImage: (img: { src: string }, dx: number, dy: number, dw: number, dh: number) => {
                            drawCalls.push({ dx, dy, dw, dh, src: img.src });
                        },
                        beginPath: () => undefined,
                        arc: () => undefined,
                        fill: () => undefined,
                        fillStyle: "",
                    }),
                    toDataURL: () => "data:image/png;base64,BADGE_OK",
                } as unknown as HTMLCanvasElement;
            }
            return originalCreateElement(tagName);
        }) as typeof dom.document.createElement;

        class FakeImage {
            crossOrigin = "";
            naturalWidth = 305;
            naturalHeight = 76;
            onload: (() => void) | null = null;
            onerror: (() => void) | null = null;
            private _src = "";
            get src() {
                return this._src;
            }
            set src(value: string) {
                this._src = value;
                queueMicrotask(() => this.onload?.());
            }
        }

        const saved = installGlobals({
            window: dom,
            document: dom.document,
            Image: FakeImage,
            getComputedStyle: () => ({ getPropertyValue: () => "#16a34a" }),
        });

        try {
            // 默认无自定义 Logo 时，角标源为正方形 /favicon-32x32.png，避免拉扁 305x76 横向字标。
            expect(resolvedFaviconURL(DEFAULT_PUBLIC_APPEARANCE, "dark")).toBe(DEFAULT_RASTER_FAVICON_URL);
            expect(resolvedFaviconURL(DEFAULT_PUBLIC_APPEARANCE, "light")).toBe(DEFAULT_RASTER_FAVICON_URL);

            const personalPackSkin = duplicateSkinDefinition(DEFAULT_CLASSIC_SKIN, ["classic"], "个人皮肤");
            personalPackSkin.id = "personal-tab-attention-skin";
            personalPackSkin.tokens.dark.canvas = "#1d1815";
            registerThemePack({ id: personalPackSkin.id, name: personalPackSkin.name, skin: personalPackSkin });

            const siteSkin = duplicateSkinDefinition(DEFAULT_CLASSIC_SKIN, ["classic"], "站点皮肤");
            siteSkin.tokens.dark.canvas = "#091522";

            const user: LocalUser = { id: "u-badge", username: "editor", displayName: "剪辑", role: "user", status: "active" };
            useUserStore.getState().setUser(user);
            useAppearancePreferencesStore.getState().update(user.id, { skinId: personalPackSkin.id });

            const customAppearance = {
                ...DEFAULT_PUBLIC_APPEARANCE,
                skinId: siteSkin.id,
                activeSkin: siteSkin,
                logoConfigured: true,
                darkLogoConfigured: true,
                logoUrl: "/brand-icon?v=r1",
                darkLogoUrl: "/brand-icon?theme=dark&v=r1",
            };
            useAppearanceStore.setState({ appearance: customAppearance, resolved: true });

            expect(remindHiddenTab(2)).toBe(true);
            await Promise.resolve();
            await Promise.resolve();

            // 遵循页面 .dark 类选中 darkLogoUrl，且按原比例居中绘制不拉扁。
            expect(drawCalls.length).toBeGreaterThanOrEqual(1);
            const firstDraw = drawCalls[0]!;
            expect(firstDraw.src).toBe("/brand-icon?theme=dark&v=r1");
            expect(firstDraw.dw).toBe(64);
            expect(firstDraw.dh).toBeLessThan(20);
            expect(firstDraw.dy).toBeGreaterThan(20);
            expect(dom.document.querySelector('link[rel~="icon"]')?.getAttribute("href")).toBe("data:image/png;base64,BADGE_OK");

            // 后台存在 attentionCount > 0 时，applyAppearanceMetadata 保留角标且 apple-touch-icon 指向真实 Logo。
            applyAppearanceMetadata({ ...customAppearance, activeSkin: personalPackSkin }, dom.document as unknown as Document);
            expect(dom.document.querySelector('link[rel~="icon"]')?.getAttribute("href")).toBe("data:image/png;base64,BADGE_OK");
            expect(dom.document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute("href")).toBe("/brand-icon?theme=dark&v=r1");

            // 回到前台清除角标时恢复真实 Logo 并使用有效个人皮肤的 theme-color。
            hidden = false;
            dom.document.dispatchEvent(new dom.Event("visibilitychange"));
            expect(dom.document.querySelector('link[rel~="icon"]')?.getAttribute("href")).toBe("/brand-icon?theme=dark&v=r1");
            expect(dom.document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content).toBe("#1d1815");
        } finally {
            restoreGlobals(saved);
            dom.happyDOM.abort();
        }
    });

    test("applyAppearanceMetadata removes extra legacy icon links so browsers cannot keep selecting favicon-32x32.png", () => {
        const dom = new Window({ url: "https://studio.example.com/create" });
        dom.document.head.innerHTML = [
            '<link rel="icon" href="/favicon.ico" sizes="32x32" />',
            '<link rel="icon" href="/favicon-16x16.png" type="image/png" sizes="16x16" />',
            '<link rel="icon" href="/favicon-32x32.png" type="image/png" sizes="32x32" />',
            '<link rel="apple-touch-icon" href="/apple-touch-icon.png" />',
            "<title>STAGE</title>",
        ].join("\n");

        applyAppearanceMetadata(
            {
                ...DEFAULT_PUBLIC_APPEARANCE,
                brandName: "星河影棚",
                seoTitle: "星河影棚工作台",
                logoConfigured: true,
                logoUrl: "/api/public/appearance/logo?v=12",
            },
            dom.document as unknown as Document,
        );

        const icons = [...dom.document.querySelectorAll('link[rel~="icon"]')];
        expect(icons).toHaveLength(1);
        expect(icons[0]!.getAttribute("href")).toBe("/api/public/appearance/logo?v=12");
        expect(dom.document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute("href")).toBe("/api/public/appearance/logo?v=12");
        dom.happyDOM.abort();
    });
});

describe("appearance asset cache-busting and admin refresh sync", () => {
    test("agentAvatarBundleFileURL and live2DModelURL append ?v=<revision> across all scopes", () => {
        for (const scope of ["public", "admin", "personal"] as const) {
            expect(agentAvatarBundleFileURL("res-1", "avatar.json", scope, "rev 9")).toContain("?v=rev%209");
            expect(live2DModelURL("res-2", "dir/hero.model3.json", scope, "rev-9")).toContain("?v=rev-9");
            expect(agentAvatarBundleFileURL("res-1", "avatar.json", scope)).not.toContain("?v=");
            expect(live2DModelURL("res-2", "dir/hero.model3.json", scope)).not.toContain("?v=");
        }
    });

    test("admin appearance settings refresh synchronizes public appearance store", () => {
        const pageSource = readFileSync(new URL("../../src/pages/admin/settings/appearance-settings-page.tsx", import.meta.url), "utf8");
        expect(pageSource).toMatch(/if\s*\(requestVersion === requestVersionRef\.current\)\s*\{\s*applySetting\(value\);\s*commitPublicAppearance\(value\.public\);\s*\}/);
    });
});

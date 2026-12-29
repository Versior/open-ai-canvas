import { expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, createElement } from "react";
import { MemoryRouter } from "react-router";

import { CreationCreativeHub } from "@/pages/create/creation-creative-hub";

test("创作主页「创意制作」保留 8 种过程舞台、有效路由与适配尺寸的配图，不显示旧品牌名或多余分类标签", () => {
    const source = readFileSync(resolve(import.meta.dir, "../src/pages/create/creation-creative-hub.tsx"), "utf8");
    const css = readFileSync(resolve(import.meta.dir, "../src/pages/create/creation-creative-hub.css"), "utf8");
    const createPage = readFileSync(resolve(import.meta.dir, "../src/pages/create/index.tsx"), "utf8");

    expect(createPage).toContain("<CreationCreativeHub");
    expect(createPage).toContain('const showLandingInspirations = landingHome && (effectiveHomeHallMode === "inspirations" || effectiveHomeHallMode === "both")');
    expect(createPage).toContain("<InspirationHall landing onUse=");
    expect(source).not.toContain("影策");
    expect(css).not.toContain("影策");
    expect(source).not.toContain("cch-filters");

    for (const route of ["/studio", "/video-replication", "/studio?tool=fashion", "/projects", "/canvas", "/packaging", "/interior"]) {
        expect(source).toContain(`to: "${route}"`);
    }
    for (const kind of ["detail-flow", "video-remake", "fashion-tryon", "drama-script", "canvas-nodes", "packaging-craft", "interior-split", "prompt-cinema"]) {
        expect(source).toContain(`kind: "${kind}"`);
    }

    const imagePaths = [...new Set([...source.matchAll(/"(\/images\/create-showcase\/[^"]+\.webp)"/g)].map((m) => m[1]))];
    expect(imagePaths).toHaveLength(18);
    let totalBytes = 0;
    for (const rel of imagePaths) {
        expect(rel).toStartWith("/images/create-showcase/cards-v1/");
        const image = readFileSync(resolve(import.meta.dir, "../public", rel.slice(1)));
        expect(image.toString("ascii", 0, 4)).toBe("RIFF");
        expect(image.toString("ascii", 8, 12)).toBe("WEBP");
        totalBytes += image.length;
    }
    expect(totalBytes).toBeLessThanOrEqual(160 * 1024);
});

test("在创作页滚动容器内按卡片加载配图，图片失败不影响使用案例", async () => {
    const dom = new Window({ url: "https://example.test/create", settings: { enableImageFileLoading: false } });
    const observedCards = new Set<Element>();
    let observerOptions: IntersectionObserverInit | undefined;
    let notify: (entries: Pick<IntersectionObserverEntry, "isIntersecting" | "target">[]) => void;
    class ControlledObserver {
        constructor(callback: typeof notify, options: IntersectionObserverInit) {
            notify = callback;
            observerOptions = options;
        }
        observe(target: Element) {
            observedCards.add(target);
        }
        unobserve(target: Element) {
            observedCards.delete(target);
        }
        disconnect() {
            observedCards.clear();
        }
    }
    const globals = Object.entries({ window: dom, document: dom.document, Event: dom.Event, IntersectionObserver: ControlledObserver, IS_REACT_ACT_ENVIRONMENT: true }).map(([key, value]) => {
        const previous = Object.getOwnPropertyDescriptor(globalThis, key);
        Object.defineProperty(globalThis, key, { configurable: true, value });
        return [key, previous] as const;
    });
    const scroll = document.createElement("main");
    scroll.className = "creation-home-scroll";
    document.body.append(scroll);
    const { createRoot } = await import("react-dom/client");
    const root = createRoot(scroll);
    const startPrompt = mock(() => {});

    try {
        await act(() => root.render(createElement(MemoryRouter, null, createElement(CreationCreativeHub, { onStartPrompt: startPrompt }))));
        const cards = [...scroll.querySelectorAll("button")];
        const first = cards[0];
        const prompt = cards[7];
        expect(cards).toHaveLength(8);
        expect(observerOptions?.root).toBe(scroll);
        expect(observedCards).toEqual(new Set(cards));
        expect(scroll.querySelectorAll("img")).toHaveLength(0);

        await act(() =>
            notify([
                { target: first, isIntersecting: true },
                { target: prompt, isIntersecting: false },
            ]),
        );
        expect(first.querySelectorAll('img[decoding="async"][fetchpriority="low"]')).toHaveLength(4);
        expect(prompt.querySelector("img")).toBeNull();
        expect(observedCards.has(first)).toBe(false);

        await act(() => notify([{ target: prompt, isIntersecting: true }]));
        expect(prompt.querySelectorAll("img")).toHaveLength(2);
        await act(() => {
            prompt.querySelector("img")?.dispatchEvent(new Event("error"));
            prompt.click();
        });
        expect(startPrompt).toHaveBeenCalledWith("video", expect.any(String), expect.any(String));
        expect(scroll.querySelectorAll("img")).toHaveLength(6);
    } finally {
        await act(() => root.unmount());
        for (const [key, previous] of globals) {
            if (previous) Object.defineProperty(globalThis, key, previous);
            else Reflect.deleteProperty(globalThis, key);
        }
        await dom.happyDOM.close();
    }
});

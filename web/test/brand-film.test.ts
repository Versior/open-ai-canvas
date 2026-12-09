import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";

const dom = new Window({ url: "https://stage.example.com/" });
const globals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({ window: dom, document: dom.document, navigator: dom.navigator, HTMLElement: dom.HTMLElement, Element: dom.Element, Node: dom.Node, Event: dom.Event, IS_REACT_ACT_ENVIRONMENT: true })) {
    globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createInstance } = await import("i18next");
const { I18nextProvider } = await import("react-i18next");
const language = createInstance();
await language.init({
    lng: "en",
    resources: { en: { translation: { auth: { videoLoadFailed: "Video failed to load", playVideo: "Play video", brandFilm: "Brand film" }, account: { welcome: { pause: "Pause brand film" } }, common: { retry: "Retry" } } } },
});
const { BrandFilm } = await import("@/components/brand/brand-film");
const { DEFAULT_PUBLIC_APPEARANCE, useAppearanceStore } = await import("@/stores/use-appearance-store");
let root: ReturnType<typeof createRoot> | undefined;
let host: HTMLDivElement | undefined;

afterEach(async () => {
    await act(async () => root?.unmount());
    host?.remove();
    root = undefined;
    useAppearanceStore.setState({ appearance: DEFAULT_PUBLIC_APPEARANCE });
});
afterAll(() => {
    dom.happyDOM.abort();
    for (const [key, value] of globals) {
        if (value) Object.defineProperty(globalThis, key, value);
        else Reflect.deleteProperty(globalThis, key);
    }
});

test("brand film autoplays muted in a loop without progress or pause controls", async () => {
    const prototype = dom.HTMLMediaElement.prototype;
    const original = Object.getOwnPropertyDescriptor(prototype, "play");
    let starts = 0;
    Object.defineProperty(prototype, "play", {
        configurable: true,
        value() {
            starts++;
            return Promise.resolve();
        },
    });
    try {
        useAppearanceStore.setState({ appearance: { ...DEFAULT_PUBLIC_APPEARANCE, authVideoUrl: "/brand-video.mp4" } });
        host = document.createElement("div");
        document.body.append(host);
        root = createRoot(host);
        await act(async () => root!.render(createElement(I18nextProvider, { i18n: language }, createElement(BrandFilm))));
        const video = host.querySelector("video")!;
        expect(video.autoplay).toBe(true);
        expect(video.muted).toBe(true);
        expect(video.loop).toBe(true);
        expect(video.controls).toBe(false);
        expect(host.querySelector("button")).toBeNull();
        expect(starts).toBeGreaterThan(0);
    } finally {
        if (original) Object.defineProperty(prototype, "play", original);
        else Reflect.deleteProperty(prototype, "play");
    }
});

test("an early media error survives mount effects and retry reloads the same source", async () => {
    // A fast 404 can set video.error before React's mount effect, without another error event.
    const prototype = dom.HTMLMediaElement.prototype;
    const originals = new Map(["error", "play", "pause", "load"].map((name) => [name, Object.getOwnPropertyDescriptor(prototype, name)]));
    let mediaFailed = true;
    let reloads = 0;
    Object.defineProperties(prototype, {
        error: { configurable: true, get: () => (mediaFailed ? { code: 4 } : null) },
        play: {
            configurable: true,
            value() {
                this.dispatchEvent(new dom.Event("play"));
                return Promise.resolve();
            },
        },
        pause: { configurable: true, value() {} },
        load: {
            configurable: true,
            value() {
                reloads++;
                mediaFailed = false;
            },
        },
    });
    try {
        useAppearanceStore.setState({ appearance: { ...DEFAULT_PUBLIC_APPEARANCE, authVideoUrl: "/brand-video.mp4", authVideoAutoplay: false } });
        host = document.createElement("div");
        document.body.append(host);
        root = createRoot(host);
        await act(async () => root!.render(createElement(I18nextProvider, { i18n: language }, createElement(BrandFilm))));
        expect(host.querySelector('[role="alert"]')).not.toBeNull();
        expect(host.querySelector("video")?.getAttribute("src")).toBe("/brand-video.mp4");
        await act(async () => host!.querySelector<HTMLButtonElement>("button")!.click());
        expect(reloads).toBe(1);
        expect(host.querySelector('[role="alert"]')).toBeNull();
        expect(host.querySelector("video")?.getAttribute("src")).toBe("/brand-video.mp4");
    } finally {
        for (const [name, descriptor] of originals) {
            if (descriptor) Object.defineProperty(prototype, name, descriptor);
            else Reflect.deleteProperty(prototype, name);
        }
    }
});

test("compact film controls play and pause without a native playback bar", async () => {
    const prototype = dom.HTMLMediaElement.prototype;
    const originals = new Map(["play", "pause"].map((name) => [name, Object.getOwnPropertyDescriptor(prototype, name)]));
    let playing = false;
    Object.defineProperties(prototype, {
        play: {
            configurable: true,
            value() {
                playing = true;
                this.dispatchEvent(new dom.Event("playing"));
                return Promise.resolve();
            },
        },
        pause: {
            configurable: true,
            value() {
                playing = false;
                this.dispatchEvent(new dom.Event("pause"));
            },
        },
    });
    try {
        useAppearanceStore.setState({ appearance: { ...DEFAULT_PUBLIC_APPEARANCE, authVideoAutoplay: false } });
        host = document.createElement("div");
        document.body.append(host);
        root = createRoot(host);
        await act(async () => root!.render(createElement(I18nextProvider, { i18n: language }, createElement(BrandFilm, { controls: "compact" }))));
        const button = host.querySelector<HTMLButtonElement>(".brand-film-toggle")!;
        expect(host.querySelector("video")!.controls).toBe(false);
        expect(button.getAttribute("aria-label")).toBe("Play video");
        await act(async () => button.click());
        expect(playing).toBe(true);
        expect(button.getAttribute("aria-label")).toBe("Pause brand film");
        await act(async () => button.click());
        expect(playing).toBe(false);
        expect(button.getAttribute("aria-label")).toBe("Play video");
    } finally {
        for (const [name, descriptor] of originals) {
            if (descriptor) Object.defineProperty(prototype, name, descriptor);
            else Reflect.deleteProperty(prototype, name);
        }
    }
});

test("autoplay rejection offers a gesture to play a custom film without a poster", async () => {
    const prototype = dom.HTMLMediaElement.prototype;
    const originals = new Map(["play", "error"].map((name) => [name, Object.getOwnPropertyDescriptor(prototype, name)]));
    let blocked = true;
    Object.defineProperties(prototype, {
        error: { configurable: true, get: () => null },
        play: {
            configurable: true,
            value() {
                if (blocked) return Promise.reject(new dom.DOMException("A user gesture is required", "NotAllowedError"));
                this.dispatchEvent(new dom.Event("playing"));
                return Promise.resolve();
            },
        },
    });
    try {
        useAppearanceStore.setState({ appearance: { ...DEFAULT_PUBLIC_APPEARANCE, authVideoUrl: "/custom-film.mp4?v=1", authVideoPosterUrl: "", authVideoConfigured: true } });
        host = document.createElement("div");
        document.body.append(host);
        root = createRoot(host);
        await act(async () => root!.render(createElement(I18nextProvider, { i18n: language }, createElement(BrandFilm))));
        expect(host.querySelector("video")!.hasAttribute("playsinline")).toBe(true);
        expect(host.querySelector("button")?.textContent).toBe("Play video");
        expect(host.querySelector('[role="alert"]')).toBeNull();
        await act(async () => host!.querySelector("video")!.dispatchEvent(new dom.Event("loadedmetadata")));
        expect(host.querySelector("video")!.currentTime).toBe(0.001);
        blocked = false;
        await act(async () => host!.querySelector<HTMLButtonElement>("button")!.click());
        expect(host.querySelector("button")).toBeNull();
        expect(host.querySelector("video")!.controls).toBe(false);
        await act(async () => host!.querySelector("video")!.dispatchEvent(new dom.Event("pause")));
        expect(host.querySelector("button")?.textContent).toBe("Play video");
        await act(async () => host!.querySelector<HTMLButtonElement>("button")!.click());
        expect(host.querySelector("button")).toBeNull();
    } finally {
        for (const [name, descriptor] of originals) {
            if (descriptor) Object.defineProperty(prototype, name, descriptor);
            else Reflect.deleteProperty(prototype, name);
        }
    }
});

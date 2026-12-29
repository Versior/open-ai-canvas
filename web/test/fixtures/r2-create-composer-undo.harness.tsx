import { afterAll, afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import "fake-indexeddb/auto";

const dom = new Window({ url: "http://localhost:3000/create", settings: { disableCSSFileLoading: true, disableJavaScriptFileLoading: true } });
for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    localStorage: dom.localStorage,
    sessionStorage: dom.sessionStorage,
    HTMLElement: dom.HTMLElement,
    HTMLAnchorElement: dom.HTMLAnchorElement,
    HTMLTextAreaElement: dom.HTMLTextAreaElement,
    HTMLInputElement: dom.HTMLInputElement,
    HTMLBodyElement: dom.HTMLBodyElement,
    HTMLHtmlElement: dom.HTMLHtmlElement,
    Element: dom.Element,
    Node: dom.Node,
    SVGElement: dom.SVGElement,
    ShadowRoot: dom.ShadowRoot,
    Event: dom.Event,
    InputEvent: dom.InputEvent,
    MouseEvent: dom.MouseEvent,
    KeyboardEvent: dom.KeyboardEvent,
    MutationObserver: dom.MutationObserver,
    ResizeObserver: dom.ResizeObserver,
    matchMedia: () => ({ matches: false, media: "", onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
    getComputedStyle: dom.getComputedStyle.bind(dom),
    requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
    cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
})) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
Object.defineProperty(dom, "indexedDB", { configurable: true, value: globalThis.indexedDB });
Object.defineProperty(dom, "IDBKeyRange", { configurable: true, value: globalThis.IDBKeyRange });
Object.defineProperty(dom.navigator, "locks", { configurable: true, value: { request: async (_name: string, callback: () => unknown) => callback() } });

await import("@/i18n");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MemoryRouter } = await import("react-router");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { App, ConfigProvider } = await import("antd");
const { MotionConfig } = await import("motion/react");
const { setActiveUserScope } = await import("@/lib/user-scope");
const { apiClient } = await import("@/services/api/request");
const { useUserStore } = await import("@/stores/use-user-store");
const { createModelChannel, defaultConfig, useConfigStore } = await import("@/stores/use-config-store");
const { useCreationPreferencesStore } = await import("@/stores/use-creation-preferences-store");
const { useAssetStore } = await import("@/stores/use-asset-store");
const undoableToast = await import("@/lib/undoable-toast");
const { default: CreatePage } = await import("@/pages/create");

const SCOPE_KEY = "yingce:active-user-scope";
const originalRequest = apiClient.request;
const imageModel = "fixture::gpt-image-1";
const textModel = "fixture::gpt-text-1";
const channel = createModelChannel({
    id: "fixture",
    scope: "system",
    models: ["gpt-image-1", "gpt-text-1"],
    modelCosts: [
        { model: "gpt-image-1", capability: "image", protocol: "openai-image", billingMode: "fixed_request", unitPriceMicrocredits: 0 },
        { model: "gpt-text-1", capability: "text", protocol: "newapi-chat", billingMode: "fixed_request", unitPriceMicrocredits: 0 },
    ],
});
const testConfig = { ...defaultConfig, channels: [channel], model: imageModel, imageModel, imageModels: [imageModel], textModel, textModels: [textModel] };

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let queryClient: InstanceType<typeof QueryClient>;
let capturedUndos: Array<{ onUndo: () => void | Promise<void>; closed: boolean }>;

function setLoggedInUser(id: string) {
    setActiveUserScope(id);
    useUserStore.setState({
        hydrated: true,
        user: { id, username: id, displayName: id, role: "user", status: "active" },
        features: { ...useUserStore.getState().features, homeHallMode: "inspirations", creditsEnabled: false },
    });
}

async function waitForTextarea() {
    for (let attempt = 0; attempt < 50; attempt += 1) {
        const textarea = host.querySelector<HTMLTextAreaElement>("textarea");
        if (textarea) return textarea;
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 20));
        });
    }
    throw new Error(`CreatePage did not render textarea. HTML: ${host.innerHTML.slice(0, 400)}`);
}

async function mountCreatePage(state?: Record<string, string>) {
    await act(async () => {
        root.render(
            <MemoryRouter initialEntries={[{ pathname: "/create", state }]}>
                <QueryClientProvider client={queryClient}>
                    <ConfigProvider theme={{ token: { motion: false } }}>
                        <App>
                            <MotionConfig skipAnimations>
                                <CreatePage />
                            </MotionConfig>
                        </App>
                    </ConfigProvider>
                </QueryClientProvider>
            </MemoryRouter>,
        );
    });
    await waitForTextarea();
}

function getPromptTextarea() {
    const textarea = host.querySelector<HTMLTextAreaElement>("textarea");
    expect(textarea).not.toBeNull();
    return textarea!;
}

async function typePrompt(value: string) {
    const textarea = getPromptTextarea();
    const setter = Object.getOwnPropertyDescriptor(dom.HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
        setter.call(textarea, value);
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

async function clearComposerViaUi() {
    const clearTrigger = host.querySelector<HTMLButtonElement>('button[aria-label="清空提示词和参考内容"]');
    expect(clearTrigger).not.toBeNull();
    await act(async () => {
        clearTrigger!.click();
    });
    const popconfirm = [...document.querySelectorAll(".ant-popconfirm")].find((node) => !node.closest(".ant-popover-hidden"));
    expect(popconfirm).toBeDefined();
    const confirmButton = [...popconfirm!.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.replace(/\s/g, "") === "清空");
    expect(confirmButton).toBeDefined();
    await act(async () => {
        confirmButton!.click();
    });
}

beforeEach(() => {
    capturedUndos = [];
    dom.localStorage.clear();
    apiClient.request = (async (config) => {
        const url = config.url || "";
        if (url.includes("/creation-history")) return { data: { code: 0, data: { conversations: [], revision: 1 }, msg: "ok" }, status: 200, headers: {} };
        return { data: { code: 0, data: {}, msg: "ok" }, status: 200, headers: {} };
    }) as typeof apiClient.request;

    const originalShow = undoableToast.showUndoableToast;
    spyOn(undoableToast, "showUndoableToast").mockImplementation((options) => {
        const record = { onUndo: options.onUndo, closed: false };
        capturedUndos.push(record);
        const handle = originalShow(options);
        return {
            key: handle.key,
            close: () => {
                record.closed = true;
                handle.close();
            },
        };
    });

    setLoggedInUser("user-a");
    useConfigStore.setState({ config: testConfig });
    useCreationPreferencesStore.setState({ hydrated: true, preferences: { mode: "image" } });
    useAssetStore.setState({ assets: [] });

    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(async () => {
    await act(async () => root.unmount());
    queryClient.clear();
    host.remove();
    apiClient.request = originalRequest;
    mock.restore();
});

afterAll(() => dom.happyDOM.abort());

test("returning from the inspiration library asks before replacing a landing draft", async () => {
    await mountCreatePage();
    await typePrompt("原草稿");
    await act(async () => root.render(null));
    await mountCreatePage();
    expect(getPromptTextarea().value).toBe("原草稿");
    await act(async () => root.render(null));
    await mountCreatePage({ inspirationTitle: "微距", inspirationMode: "image", inspirationPrompt: "花朵特写" });
    expect(getPromptTextarea().value).toBe("原草稿");
    const append = [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.includes("追加到末尾"));
    expect(append).toBeDefined();
    await act(async () => append!.click());
    expect(getPromptTextarea().value).toBe("原草稿\n\n花朵特写");
});

test("allows undo immediately after clearing in the same account and draft", async () => {
    await mountCreatePage();
    await typePrompt("原始创作提示词");
    expect(getPromptTextarea().value).toBe("原始创作提示词");

    await clearComposerViaUi();
    expect(getPromptTextarea().value).toBe("");
    expect(capturedUndos).toHaveLength(1);
    expect(capturedUndos[0].closed).toBe(false);

    await act(async () => {
        await capturedUndos[0].onUndo();
    });
    expect(getPromptTextarea().value).toBe("原始创作提示词");
});

test("invalidates undo toast on new prompt input so stale undo never overwrites the new draft", async () => {
    await mountCreatePage();
    await typePrompt("旧草稿内容");
    await clearComposerViaUi();
    expect(capturedUndos).toHaveLength(1);

    await typePrompt("新写的提示词");
    expect(capturedUndos[0].closed).toBe(true);

    // 即使旧撤销回调在关闭竞态下被调用，也绝不能覆写新稿。
    await act(async () => {
        await capturedUndos[0].onUndo();
    });
    expect(getPromptTextarea().value).toBe("新写的提示词");
});

test("invalidates undo toast on mode switch and blocks stale restore", async () => {
    await mountCreatePage();
    await typePrompt("图片模式旧提示词");
    await clearComposerViaUi();
    expect(capturedUndos).toHaveLength(1);

    const modePicker = host.querySelector<HTMLButtonElement>("button.studio-mode-picker");
    expect(modePicker).not.toBeNull();
    await act(async () => {
        modePicker!.click();
    });
    const textOption = [...document.querySelectorAll<HTMLElement>('.creation-mode-dropdown [role="menuitem"]')].find((item) => item.textContent?.trim() === "文本");
    expect(textOption).toBeDefined();
    await act(async () => {
        textOption!.click();
    });
    expect(modePicker!.getAttribute("aria-label")).toBe("创作模式：文本");
    expect(capturedUndos[0].closed).toBe(true);

    await act(async () => {
        await capturedUndos[0].onUndo();
    });
    expect(getPromptTextarea().value).toBe("");
});

test("invalidates undo toast on account switch and cross-tab session invalidation without cross-account leakage", async () => {
    await mountCreatePage();
    await typePrompt("账号A的私有草稿");
    await clearComposerViaUi();
    expect(capturedUndos).toHaveLength(1);

    // 场景 1：同标签切换账号
    await act(async () => {
        setLoggedInUser("user-b");
        await new Promise((resolve) => setTimeout(resolve, 40));
    });
    expect(capturedUndos[0].closed).toBe(true);
    await act(async () => {
        await capturedUndos[0].onUndo();
    });
    expect(getPromptTextarea().value).toBe("");

    // 场景 2：跨标签页会话失效事件
    await typePrompt("账号B的私有草稿");
    await clearComposerViaUi();
    expect(capturedUndos).toHaveLength(2);
    expect(capturedUndos[1].closed).toBe(false);

    await act(async () => {
        dom.localStorage.setItem(SCOPE_KEY, "user-c");
        dom.dispatchEvent(Object.assign(new Event("storage"), { key: SCOPE_KEY, newValue: "user-c" }));
    });
    expect(capturedUndos[1].closed).toBe(true);
    await act(async () => {
        await capturedUndos[1].onUndo();
    });
    expect(getPromptTextarea().value).toBe("");
});

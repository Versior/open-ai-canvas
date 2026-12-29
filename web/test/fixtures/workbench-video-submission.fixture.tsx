import assert from "node:assert/strict";
import { mock } from "bun:test";
import { Window } from "happy-dom";
import type { AiConfig } from "../../src/stores/use-config-store";
import type { ModelQuoteRequest } from "../../src/services/api/logical-models";
import type { GenerationTask } from "../../src/services/api/task-center";
const dom = new Window({ url: "http://localhost/" });
for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    HTMLElement: dom.HTMLElement,
    Element: dom.Element,
    Node: dom.Node,
    SVGElement: dom.SVGElement,
    ShadowRoot: dom.ShadowRoot,
    ResizeObserver: dom.ResizeObserver,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
}))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
const storage = { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} };
mock.module("@/lib/localforage-storage", () => ({ localForageStorage: storage, localForageStorageForScope: () => storage }));
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MemoryRouter } = await import("react-router");
const antd = await import("antd");
const errors: string[] = [];
const successes: string[] = [];
let confirmCancel: (() => Promise<void>) | undefined;
const app = {
    message: { error: (v: string) => errors.push(v), warning: (v: string) => errors.push(v), success: (v: string) => successes.push(v) },
    modal: {
        confirm: ({ onOk }: { onOk: () => Promise<void> }) => {
            confirmCancel = onOk;
        },
    },
};
mock.module("antd", () => ({
    ...antd,
    App: { useApp: () => app },
    Dropdown: ({ menu }: { menu: { items: { key: string }[]; onClick: (item: { key: string }) => void } }) => menu.items.map((item) => <button key={item.key} data-menu={item.key} onClick={() => menu.onClick(item)} />),
}));
const taskApi = await import("@/services/api/task-center");
const tasks: GenerationTask[] = [];
const actions: string[] = [];
const reads = new Map<string, number>();
const imageUrls = ["/preview/first.png", "/preview/second.png", "/preview/third.png"];
mock.module("@/services/api/task-center", () => ({
    ...taskApi,
    queryGenerationTask: async (id: string) => {
        const count = (reads.get(id) || 0) + 1;
        reads.set(id, count);
        const task = tasks.find((item) => item.id === id);
        if ((id === "offline" || id === "images") && count === 1) throw new Error("读取失败");
        if (id === "images") return { ...task, resultJson: JSON.stringify({ images: imageUrls }) };
        if (task?.status === "succeeded" && count > 1) return { ...task, resultJson: JSON.stringify({ video: { url: "https://example.invalid/video.mp4" } }) };
        return task;
    },
    cancelGenerationTask: async (id: string) => {
        actions.push("cancel:" + id);
        throw new Error("第三方请求已提交，任务不可取消");
    },
    recoverGenerationTaskMedia: async (id: string) => {
        actions.push("save:" + id);
        if (id === "refunded") throw new Error("原任务已退款，请联系管理员处理作品");
        return { id, status: "queued" };
    },
    retryGenerationTask: async (id: string) => {
        actions.push("retry:" + id);
        throw new Error("作品已生成，请使用重试保存");
    },
}));
const stores = await import("../../src/stores/use-config-store");
let config: AiConfig;
mock.module("@/stores/use-config-store", () => ({ ...stores, useEffectiveConfig: () => config }));
const api = await import("../../src/services/api/workbench");
const requests: Parameters<typeof api.createWorkbenchTask>[0][] = [];
mock.module("@/services/api/workbench", () => ({
    ...api,
    listWorkbenchTools: async () => ({ tools: [] }),
    listWorkbenchTasks: async () => tasks,
    createWorkbenchTask: async (input: Parameters<typeof api.createWorkbenchTask>[0]) => {
        requests.push(input);
        throw new Error("transport boundary reached");
    },
}));
const quoteApi = await import("../../src/services/api/logical-models");
const quotes: ModelQuoteRequest[] = [];
mock.module("@/services/api/logical-models", () => ({
    ...quoteApi,
    quoteModel: async (input: ModelQuoteRequest) => {
        quotes.push(input);
        return { quote: { amountMicrocredits: 0 } };
    },
}));
const composer = await import("../../src/pages/workbench/workbench-composer");
let submit: undefined | (() => void);
let setPrompt: undefined | ((value: string) => void);
mock.module("../../src/pages/workbench/workbench-composer", () => ({
    ...composer,
    ComposerFooter: (props: { onSubmit(): void }) => {
        submit = props.onSubmit;
        return null;
    },
}));
mock.module("@/components/canvas/canvas-resource-mention-textarea", () => ({
    CanvasResourceMentionTextarea: (props: { onChange(value: string): void }) => {
        setPrompt = props.onChange;
        return null;
    },
}));
const { useCreationPreferencesStore } = await import("../../src/stores/use-creation-preferences-store");
const { useUserStore } = await import("../../src/stores/use-user-store");
const { defaultModelCapabilityConfig } = await import("../../src/lib/model-capabilities");
const { WorkbenchPage } = await import("../../src/pages/workbench/image-workbench-page");
useUserStore.setState({ user: { id: "workbench-fixture", username: "test", displayName: "测试", role: "user", status: "active" }, features: { ...useUserStore.getState().features, creditsEnabled: true } });
try {
    for (const supportedAudio of [false, true]) {
        const protocol = "newapi-channel-2";
        const capability = defaultModelCapabilityConfig(protocol);
        capability.video!.duration = { selection: "enum", values: [5, 10], default: 5 };
        capability.video!.ratios = ["16:9"];
        capability.video!.defaultRatio = "16:9";
        capability.video!.resolutions = ["720p"];
        capability.video!.defaultResolution = "720p";
        capability.video!.generateAudio = { supported: supportedAudio, default: false };
        capability.video!.watermark = { supported: false, default: false };
        config = {
            ...stores.defaultConfig,
            videoGenerateAudio: "true",
            videoWatermark: "true",
            model: "test::model",
            videoModel: "test::model",
            channels: [
                stores.createModelChannel({
                    id: "test",
                    scope: "system",
                    baseUrl: "/api",
                    apiKey: "fixture-only",
                    models: ["model"],
                    modelCosts: [{ model: "model", capability: "video", protocol, capabilityConfig: capability, billingMode: "fixed_request", unitPriceMicrocredits: 0 }],
                }),
            ],
        };
        useCreationPreferencesStore.setState({ hydrated: true, preferences: { video: { seconds: "30", ratio: "21:9", videoQuality: "2K" } } });
        const host = document.createElement("div");
        document.body.append(host);
        const root = createRoot(host);
        try {
            await act(async () =>
                root.render(
                    <MemoryRouter>
                        <WorkbenchPage kind="video" />
                    </MemoryRouter>,
                ),
            );
            assert.ok(setPrompt);
            assert.ok(submit);
            await act(async () => setPrompt!("测试提示词"));
            await act(async () => submit!());
            const request = requests.pop();
            assert.ok(request, errors.join(";"));
            const expected = { seconds: 5, ratio: "16:9", resolution: "720p" };
            assert.equal(request.parameters.seconds, expected.seconds);
            assert.equal(request.parameters.ratio, expected.ratio);
            assert.equal(request.parameters.resolution, expected.resolution);
            assert.equal(request.parameters.generateAudio, supportedAudio ? true : undefined);
            assert.equal(request.parameters.watermark, undefined);
            const quote = quotes.at(-1)!;
            assert.ok(quote);
            assert.equal(quote.intent.options.videoSeconds, expected.seconds);
            assert.equal(quote.intent.options.size, expected.ratio);
            assert.equal(quote.intent.options.vquality, expected.resolution);
            assert.equal(quote.intent.options.videoGenerateAudio, supportedAudio ? true : undefined);
        } finally {
            await act(async () => root.unmount());
            host.remove();
        }
    }
    const common = { type: "canvas_video", prompt: "测试视频", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), attempts: 1, clientContext: { batchId: "mixed", batchCount: 3 } };
    tasks.push({ ...common, id: "pending", status: "queued" }, { ...common, id: "submitted", status: "running", providerRequestId: "upstream" }, { ...common, id: "generated", status: "failed", mediaStage: "download", canRecoverMedia: true });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
        await act(async () =>
            root.render(
                <MemoryRouter>
                    <WorkbenchPage kind="video" />
                </MemoryRouter>,
            ),
        );
        await act(async () => host.querySelector<HTMLButtonElement>('[data-menu="cancel"]')!.click());
        assert.ok(confirmCancel);
        await act(async () => confirmCancel!());
        assert.ok(errors.includes("第三方请求已提交，任务不可取消"));
        assert.ok(host.querySelector(".wb-tile.is-failed button")?.textContent?.includes("重试保存"));
        await act(async () => host.querySelector<HTMLButtonElement>(".wb-tile.is-failed button")!.click());
        assert.deepEqual({ actions, successes, cancelButtons: host.querySelectorAll(".wb-tile-cancel").length }, { actions: ["cancel:pending", "save:generated"], successes: ["正在恢复作品保存"], cancelButtons: 1 });
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
    tasks.length = 0;
    actions.length = 0;
    successes.length = 0;
    errors.length = 0;
    tasks.push(
        { ...common, id: "offline", status: "succeeded" },
        { ...common, id: "empty", status: "succeeded", resultJson: "{}" },
        { ...common, id: "missing", status: "succeeded" },
        { ...common, id: "ready", status: "failed", canRecoverMedia: true },
        { ...common, id: "refunded", status: "failed", canRecoverMedia: true },
        { ...common, id: "unsubmitted", status: "failed" },
    );
    const gallery = createRoot(host);
    document.body.append(host);
    try {
        await act(async () =>
            gallery.render(
                <MemoryRouter>
                    <WorkbenchPage kind="video" />
                </MemoryRouter>,
            ),
        );
        const reload = [...host.querySelectorAll<HTMLButtonElement>(".wb-tile button")].filter((button) => button.textContent?.includes("重新载入"));
        assert.equal(reload.length, 3);
        for (const button of reload) await act(async () => button.click());
        assert.equal(host.querySelectorAll('[aria-label="预览视频"]').length, 3);
        for (const id of ["offline", "empty", "missing"]) assert.equal(reads.get(id), 2);
        assert.equal(actions.length, 0);
        assert.equal(requests.length, 0);
        await act(async () => host.querySelector<HTMLButtonElement>('[data-menu="retry"]')!.click());
        assert.deepEqual(actions, ["save:ready", "save:refunded"]);
        assert.deepEqual(successes, []);
        assert.equal(errors.length, 1);
        assert.match(errors[0], /已重试 1 个.*1 个未执行.*原任务已退款/);
    } finally {
        await act(async () => gallery.unmount());
        host.remove();
    }
    tasks.length = 0;
    actions.length = 0;
    const image = { ...common, type: "canvas_image", status: "succeeded" as const, clientContext: undefined };
    tasks.push({ ...image, id: "images", prompt: "多图任务", previewUrl: imageUrls[0] }, { ...image, id: "other-image", prompt: "另一个批次", previewUrl: "/preview/other.png" });
    const images = createRoot(host);
    document.body.append(host);
    try {
        await act(async () =>
            images.render(
                <MemoryRouter>
                    <WorkbenchPage kind="image" />
                </MemoryRouter>,
            ),
        );
        const batch = host.querySelector<HTMLElement>('article[aria-label="多图任务"]')!;
        const previews = () => [...batch.querySelectorAll('div[aria-label="预览图片"] img')].map((element) => element.getAttribute("src"));
        assert.deepEqual(previews(), imageUrls.slice(0, 1));
        const reload = [...host.querySelectorAll<HTMLButtonElement>(".wb-tile button")].filter((button) => button.textContent?.includes("重新载入"));
        assert.equal(reload.length, 1);
        assert.ok(batch.contains(reload[0]));
        await act(async () => reload[0].click());
        assert.deepEqual(previews(), imageUrls);
        assert.equal(host.querySelectorAll(".wb-tile.is-failed").length, 0);
        assert.equal(reads.get("images"), 2);
        assert.equal(reads.get("other-image"), 1);
        assert.equal(actions.length, 0);
        assert.equal(requests.length, 0);
    } finally {
        await act(async () => images.unmount());
        host.remove();
    }
    console.log("workbench video submission: passed");
} finally {
    dom.happyDOM.abort();
}

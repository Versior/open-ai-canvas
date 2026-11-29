import { afterAll, afterEach, expect, spyOn, test } from "bun:test";
import { decode, encode } from "fast-png";
import "fake-indexeddb/auto";
import { Window } from "happy-dom";
import type { AxiosAdapter } from "axios";
import type { CanvasConnection, CanvasNodeData } from "@/types/canvas";
import type { GenerationTask } from "@/services/api/task-center";

const dom = new Window({ url: "http://localhost/canvas/layer-flow" });
Object.defineProperty(dom.navigator, "locks", { configurable: true, value: { request: (_: string, run: () => Promise<unknown>) => run() } });
Object.defineProperty(dom, "indexedDB", { configurable: true, value: indexedDB });
for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    localStorage: dom.localStorage,
    HTMLElement: dom.HTMLElement,
    SVGElement: dom.SVGElement,
    Element: dom.Element,
    ShadowRoot: dom.ShadowRoot,
    Event: dom.Event,
    CustomEvent: dom.CustomEvent,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
})) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
}
const { act, useMemo, useRef, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { App } = await import("antd");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { createCanvasStateWriter } = await import("@/lib/canvas/canvas-editor-state");
const { ImageLayerRecoveryButtons } = await import("@/components/canvas/canvas-node-status-content");
const { useCanvasMediaTools } = await import("@/pages/canvas/use-canvas-media-tools");
const { useCanvasGeneration } = await import("@/pages/canvas/use-canvas-generation");
const { useCanvasGenerationRetry } = await import("@/pages/canvas/use-canvas-generation-retry");
const { createModelChannel, defaultConfig, useConfigStore } = await import("@/stores/use-config-store");
const { defaultModelCapabilityConfig } = await import("@/lib/model-capabilities");
const { defaultImageParamsForModel } = await import("@/lib/model-selection");
const { imageLayerOrderSettings, supportsExperimentalLayerExtraction } = await import("@/lib/canvas/canvas-image-layers");
const { imageLayerOutput, imageLayerPlannerError, imageLayerTierSelection } = await import("@/lib/canvas/canvas-image-layer-plan");
const { useAssetStore } = await import("@/stores/use-asset-store");
const { useUserStore } = await import("@/stores/use-user-store");
const { setActiveUserScope } = await import("@/lib/user-scope");
const { createProviderNeutralGenerationTaskEffectStore } = await import("@/services/provider-neutral-generation-effects");
const { materializeEffectKey, attachNodeEffectKey } = await import("@/services/generation-task-materializer");
const { apiClient } = await import("@/services/api/request");
const { CanvasNodeType } = await import("@/types/canvas");

const projectId = "layer-flow";
const model = "A::editor";
const planner = "A::vision";
const vision = defaultModelCapabilityConfig();
vision.text!.references.maxImages = 1;
const channels = ["A", "B"].map((id) =>
    createModelChannel({
        id,
        scope: "system",
        baseUrl: "https://provider.invalid",
        apiKey: "TEST_ONLY",
        models: ["editor", "vision"],
        modelCosts: [
            { model: "editor", protocol: "gemini-image", capability: "image", capabilityConfig: defaultModelCapabilityConfig("gemini-image"), billingMode: "fixed_request", unitPriceMicrocredits: 1 },
            { model: "vision", capability: "text", capabilityConfig: vision, billingMode: "token", inputTokenPriceMicrocredits: 1, outputTokenPriceMicrocredits: 1, cachedTokenPriceMicrocredits: 0 },
        ],
    }),
);
const config = { ...defaultConfig, ...defaultImageParamsForModel({ ...defaultConfig, channels }, model), channels, model, imageModel: model, textModel: planner, size: "1:1" };
const originalAdapter = apiClient.defaults.adapter;
setActiveUserScope("layer-flow-test");
useUserStore.setState((state) => ({ features: { ...state.features, customChannelsEnabled: true } }));
afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
});
afterAll(() => dom.happyDOM.abort());

function image(id: string, metadata: CanvasNodeData["metadata"]): CanvasNodeData {
    return { id, type: CanvasNodeType.Image, position: { x: 0, y: 0 }, width: 240, height: 240, metadata };
}

function intercept(reply: (request: Parameters<AxiosAdapter>[0]) => Promise<unknown>) {
    const requests: string[] = [];
    apiClient.defaults.adapter = async (request) => {
        requests.push(`${request.method} ${request.url}`);
        return { config: request, status: 200, statusText: "OK", headers: {}, data: { code: 0, data: await reply(request) } };
    };
    return requests;
}

async function mount(initial: CanvasNodeData[], edges: CanvasConnection[] = []) {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const client = new QueryClient();
    const nodesRef = { current: initial };
    const connectionsRef = { current: edges };
    let tools!: ReturnType<typeof useCanvasMediaTools>;
    let clickResult: Promise<void> | undefined;
    function Harness() {
        const [nodes, publish] = useState(initial);
        const setNodes = useMemo(() => createCanvasStateWriter(nodesRef, publish), []);
        const setConnections = useMemo(() => createCanvasStateWriter(connectionsRef, () => {}), []);
        const graph = { projectId, nodesRef, connectionsRef, setNodes };
        // Manual commands only; opening a project must not inject unrelated background recovery requests.
        const generation = useCanvasGeneration({ ...graph, nodes, projectLoaded: false });
        const retry = useCanvasGenerationRetry({
            ...graph,
            ...generation,
            assets: [],
            addedSkills: [],
            retryFailedBatchItems: () => {
                throw Error("unexpected batch retry");
            },
        });
        tools = useCanvasMediaTools({
            ...graph,
            ...generation,
            setConnections,
            selectedNodeIdsRef: useRef(new Set<string>()),
            setSelectedNodeIds() {},
            setSelectedConnectionId() {},
            setDialogNodeId() {},
            setContextMenu() {},
            setHoveredNodeId() {},
            setToolbarNodeId() {},
            startUploadStatus: () => () => {},
            saveCanvasToServer: async () => {
                throw Error("unexpected canvas save");
            },
        });
        const child = nodes.find((item) => item.id === "child");
        return child ? (
            <ImageLayerRecoveryButtons
                node={child}
                layerRecoveryBusy={generation.isLayerRequestBusy(child)}
                onRetry={(item, action) => {
                    clickResult = retry(item, action);
                }}
            />
        ) : null;
    }
    useConfigStore.setState({ config });
    await act(async () =>
        root.render(
            <QueryClientProvider client={client}>
                <App>
                    <Harness />
                </App>
            </QueryClientProvider>,
        ),
    );
    return {
        host,
        nodesRef,
        connectionsRef,
        tools,
        waitClick: () => clickResult,
        close: async () => {
            await act(async () => root.unmount());
            host.remove();
            client.clear();
        },
    };
}

const corners = [
    [241, 38, 62, 255],
    [23, 147, 61, 255],
    [26, 72, 204, 255],
    [239, 188, 31, 255],
];
function quadrantPng(width: number, height: number) {
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(corners[Number(x * 2 >= width) + 2 * Number(y * 2 >= height)]!, (y * width + x) * 4);
    return encode({ width, height, channels: 4, depth: 8, data });
}

test("规划预览上传期间仅下架 A 的拆层型号，不产生规划单或图片单", async () => {
    const sourceSize = { width: 1200, height: 1200 };
    const content = `data:image/png;base64,${Buffer.from(quadrantPng(sourceSize.width, sourceSize.height)).toString("base64")}`;
    const photo = image("photo", { content, status: "success", mimeType: "image/png" });
    const tier = imageLayerTierSelection(config, sourceSize);
    const generationConfig = { ...config, [tier.field]: tier.value ?? config[tier.field] };
    const output = imageLayerOutput(generationConfig, model, sourceSize);
    const canvas = dom.HTMLCanvasElement.prototype;
    const bitmap = Object.getOwnPropertyDescriptor(globalThis, "createImageBitmap");
    Object.defineProperty(globalThis, "createImageBitmap", { configurable: true, value: async (blob: Blob) => ({ ...decode(new Uint8Array(await blob.arrayBuffer())), close() {} }) });
    // happy-dom 没有光栅引擎。每张 canvas 独立持有本次 drawImage 实际采样到的像素。
    const rasters = new WeakMap<HTMLCanvasElement, Uint8Array>();
    const context = spyOn(canvas, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
        const surface = this;
        return {
            drawImage(img: ReturnType<typeof decode>, x: number, y: number, w = img.width, h = img.height) {
                expect([img.width, img.height, x, y, w, h]).toEqual([1200, 1200, 0, 0, surface.width, surface.height]);
                const data = new Uint8Array(w * h * 4);
                for (let dy = 0; dy < h; dy++)
                    for (let dx = 0; dx < w; dx++) {
                        const i = (Math.floor((dy * img.height) / h) * img.width + Math.floor((dx * img.width) / w)) * 4;
                        data.set(img.data.subarray(i, i + 4), (dy * w + dx) * 4);
                    }
                rasters.set(surface, data);
            },
            getImageData: () => ({ data: rasters.get(surface) }),
        } as unknown as CanvasRenderingContext2D;
    });
    const encodeCanvas = spyOn(canvas, "toDataURL").mockImplementation(function (this: HTMLCanvasElement) {
        const data = rasters.get(this);
        if (!data) throw Error("preview was not drawn on this canvas");
        return `data:image/png;base64,${Buffer.from(encode({ width: this.width, height: this.height, channels: 4, depth: 8, data })).toString("base64")}`;
    });
    const uploads: number[][] = [];
    const requests = intercept(async (req) => {
        if (req.method !== "post" || req.url !== "/resources") throw Error("unexpected HTTP request");
        const file = (req.data as FormData).get("file") as File;
        expect(file.name).toBe("layer-plan-photo.png");
        const png = decode(new Uint8Array(await file.arrayBuffer()));
        uploads.push([png.width, png.height]);
        expect(png.channels).toBe(4);
        expect(
            [
                [250, 250],
                [750, 250],
                [250, 750],
                [750, 750],
            ].map(([x, y]) => {
                const i = (y * png.width + x) * 4;
                return Array.from(png.data.subarray(i, i + 4));
            }),
        ).toEqual(corners);
        useConfigStore.setState({ config: { ...config, channels: channels.map((c) => (c.id !== "A" ? c : { ...c, modelCosts: c.modelCosts!.map((cost) => (cost.model === "editor" ? { ...cost, available: false } : cost)) })) } });
        return { resource: { id: "preview", mimeType: file.type, width: png.width, height: png.height } };
    });
    const flow = await mount([photo]);
    try {
        await act(async () => {
            await flow.tools.decomposeImageLayers(photo, {
                plannerModel: planner,
                prompt: "分离底图和商品",
                confirmedWire: output.wire ?? null,
                generationConfig: { model, size: output.size, quality: generationConfig.quality, imageResolution: generationConfig.imageResolution, imageParameters: generationConfig.imageParameters },
            });
        });
        expect(uploads, flow.nodesRef.current.at(-1)?.metadata?.errorDetails).toEqual([[1000, 1000]]);
        expect(requests).toEqual(["post /resources"]);
        const live = useConfigStore.getState().config;
        expect(imageLayerPlannerError(live, planner)).toBe("");
        expect(supportsExperimentalLayerExtraction(live, "B::editor")).toBe(true);
        expect(flow.nodesRef.current).toHaveLength(2);
        const group = flow.nodesRef.current[1]!;
        expect(group.metadata).toMatchObject({ status: "error", imageLayerWorkflow: { stage: "planning", sourceNodeId: photo.id } });
        expect(group.metadata?.errorDetails).toContain("拆分型号已不可用");
        expect(group.metadata?.taskId).toBeUndefined();
        expect(flow.connectionsRef.current).toMatchObject([{ fromNodeId: photo.id, toNodeId: group.id }]);
    } finally {
        await flow.close();
        context.mockRestore();
        encodeCanvas.mockRestore();
        if (bitmap) Object.defineProperty(globalThis, "createImageBitmap", bitmap);
        else Reflect.deleteProperty(globalThis, "createImageBitmap");
    }
});

test("已保存的前景两种操作均可用；点重新获取只读提取原单，仍停在等待去背景", async () => {
    const id = "paid-extraction";
    const original = { storageKey: "resource:photo", dataUrl: "", mimeType: "image/png" };
    const foreground = { storageKey: "resource:foreground", dataUrl: "/foreground.png", mimeType: "image/png", width: 1024, height: 1024, bytes: 240 };
    const settings = imageLayerOrderSettings(config);
    const source = image("photo", { ...original, content: "/photo.png" });
    const group = image("group", {
        imageLayerWorkflow: { sourceNodeId: source.id, stage: "extract", startedAt: "", stageOrders: true, total: 2, plannerModel: planner, order: { reference: original, settings, prompt: "拆出商品" } },
        experimentalLayerPlan: {
            sourceNodeId: source.id,
            requests: [
                { nodeId: "base", target: "底图", generation: { prompt: "底图", background: "opaque" } },
                { nodeId: "child", target: "商品", generation: { prompt: "商品", background: "transparent" } },
            ],
        },
    });
    const child = image("child", {
        status: "idle",
        content: foreground.dataUrl,
        storageKey: foreground.storageKey,
        assetId: "asset-foreground",
        taskId: id,
        taskStatus: "succeeded",
        layerExtraction: {
            groupId: group.id,
            sourceNodeId: source.id,
            index: 1,
            canvas: { width: 1024, height: 1024 },
            source: original,
            phase: "background-removal-required",
            extractionTaskId: id,
            removalSource: foreground,
            allowBackgroundRemoval: true,
            backgroundRemovalModel: model,
            removalSettings: settings,
        },
    });
    const asset = { kind: "image" as const, id: child.metadata!.assetId!, title: "前景", coverUrl: foreground.dataUrl, tags: [], data: foreground, createdAt: "", updatedAt: "" };
    useAssetStore.setState({ assets: [asset] });
    const effects = createProviderNeutralGenerationTaskEffectStore({ requireCrossRealmLock: true });
    for (const [key, result] of [
        [materializeEffectKey(id, 0), { materializedAssetId: asset.id }],
        [attachNodeEffectKey(id, child.id, 0), {}],
    ] as const) {
        const claim = await effects.claim(key, id);
        if (claim.status !== "claimed") throw Error("fixture effect not claimed");
        await effects.complete(key, id, result, claim.binding);
    }
    const task: GenerationTask = {
        id,
        projectId,
        type: "canvas_image",
        status: "succeeded",
        prompt: "商品",
        attempts: 1,
        createdAt: "",
        updatedAt: "",
        clientContext: { nodeId: child.id },
        resultJson: JSON.stringify({ mode: "image", images: [foreground] }),
    };
    const requests = intercept(async (req) => {
        if (req.method === "get" && req.url === `/tasks/${id}`) return task;
        throw Error("unexpected HTTP request");
    });
    const flow = await mount(
        [source, group, child],
        [
            { id: "root", fromNodeId: source.id, toNodeId: group.id },
            { id: "leaf", fromNodeId: group.id, toNodeId: child.id },
        ],
    );
    try {
        const buttons = [...flow.host.querySelectorAll("button")];
        expect(buttons.map((b) => [b.textContent, b.disabled])).toEqual([
            ["重新获取原结果", false],
            ["继续去背景（另计费）", false],
        ]);
        await act(async () => {
            buttons[0]!.click();
            await flow.waitClick();
        });
        expect(requests).toEqual([`get /tasks/${id}`]);
        const result = flow.nodesRef.current.find((n) => n.id === child.id)!.metadata;
        expect(result).toMatchObject({ status: "idle", taskId: id, taskStatus: "succeeded", assetId: asset.id, storageKey: foreground.storageKey, content: foreground.dataUrl, layerExtraction: child.metadata!.layerExtraction! });
        expect(result?.errorDetails).toBeUndefined();
        expect(useAssetStore.getState().assets).toEqual([asset]);
    } finally {
        await flow.close();
    }
});

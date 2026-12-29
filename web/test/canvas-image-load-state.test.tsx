import { afterAll, beforeEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import type { CanvasNodeData } from "../src/types/canvas";

// 图片加载失败不再留下透明空白：先强制重签一次原图地址自动重试，仍失败才显示「重新加载」。
const dom = new Window({ url: "http://localhost/" });
const failingUrls = new Set<string>();
const delayedImages = new Map<string, FakeImage[]>();
const cancelledUrls: string[] = [];
const imageDimensions = new Map<string, { width: number; height: number }>();
class FakeImage {
    onload: ((event: Event) => void) | null = null;
    onerror: (() => void) | null = null;
    decoding = "async";
    complete = false;
    naturalWidth = 0;
    naturalHeight = 0;
    private current = "";
    get src() {
        return this.current;
    }
    set src(value: string) {
        this.current = value;
        if (delayedImages.has(value)) delayedImages.get(value)!.push(this);
        else queueMicrotask(() => this.finish());
    }
    finish() {
        if (failingUrls.has(this.current)) return this.onerror?.();
        this.complete = true;
        const size = imageDimensions.get(this.current);
        this.naturalWidth = size?.width ?? 1824;
        this.naturalHeight = size?.height ?? 1024;
        this.onload?.(new Event("load"));
    }
    removeAttribute(attribute: string) {
        if (attribute === "src") cancelledUrls.push(this.current);
    }
    decode() {
        return Promise.resolve();
    }
}
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    HTMLElement: dom.HTMLElement,
    Element: dom.Element,
    Node: dom.Node,
    SVGElement: dom.SVGElement,
    MouseEvent: dom.MouseEvent,
    Image: FakeImage,
    localStorage: dom.localStorage,
    sessionStorage: dom.sessionStorage,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
})) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { apiClient } = await import("../src/services/api/request");
const { BatchPreviewImage, ImageContent, RetainedCanvasImage } = await import("../src/components/canvas/canvas-node-media-content");
const { CanvasNodeType } = await import("../src/types/canvas");
const { canvasThemes } = await import("../src/lib/canvas-theme");

const accessRequests: unknown[] = [];
let nextAccessUrl = "https://cdn.example.com/fresh.png";
let nextAccessVariant: "original" | "thumbnail" = "original";
let nextAccessDimensions: { originalWidth?: number; originalHeight?: number } = {};
const previousAdapter = apiClient.defaults.adapter;
apiClient.defaults.adapter = async (config) => {
    const payload = JSON.parse(String(config.data || "[]")) as Array<{ resourceId: string; variant?: "original" | "thumbnail" }>;
    accessRequests.push(...payload);
    const items = payload.map((item) => ({
        access: {
            resourceId: item.resourceId,
            url: nextAccessUrl,
            delivery: "cdn",
            actualVariant: nextAccessVariant,
            requestedVariant: item.variant || "original",
            issuedAt: new Date().toISOString(),
            ...nextAccessDimensions,
        },
    }));
    return { config, status: 200, statusText: "OK", headers: {}, data: { code: 0, data: { items } } };
};

afterAll(() => {
    apiClient.defaults.adapter = previousAdapter;
    dom.happyDOM.abort();
    for (const [key, value] of originals) {
        if (value) Object.defineProperty(globalThis, key, value);
        else Reflect.deleteProperty(globalThis, key);
    }
});

beforeEach(() => {
    failingUrls.clear();
    delayedImages.clear();
    cancelledUrls.length = 0;
    imageDimensions.clear();
    accessRequests.length = 0;
    nextAccessUrl = "https://cdn.example.com/fresh.png";
    nextAccessVariant = "original";
    nextAccessDimensions = {};
});

test("远景无图时保留任务详情；重生失败时旧图不能盖住错误或重试入口", async () => {
    const { CanvasNodeContent } = await import("../src/components/canvas/canvas-node-content");
    const host = document.createElement("div");
    const root = createRoot(host);
    let opened = "";
    const node: CanvasNodeData = { id: "again", type: CanvasNodeType.Image, title: "服装特写", position: { x: 0, y: 0 }, width: 320, height: 240 };
    const render = (status: "loading" | "error", renderLOD: "shell" | "preview" | "full", content?: string) =>
        root.render(
            <CanvasNodeContent
                node={{ ...node, metadata: { status, content, taskId: "order-B", errorDetails: status === "error" ? "生成未完成" : undefined } }}
                renderLOD={renderLOD}
                theme={canvasThemes.light}
                isEditingContent={false}
                textareaRef={{ current: null }}
                isBatchRoot={false}
                batchCount={0}
                batchExpanded={false}
                batchOpening={false}
                batchRecovering={false}
                onContentChange={() => {}}
                onStopEditing={() => {}}
                mentionReferences={[]}
                onOpenTaskDetails={(n) => {
                    opened = n.metadata!.taskId!;
                }}
            />,
        );
    try {
        await act(async () => render("loading", "shell"));
        expect(host.textContent).toContain("查看详情");
        for (const lod of ["preview", "full"] as const) {
            await act(async () => render("error", lod, "blob:old-result"));
            expect(host.querySelector(".is-failure")).not.toBeNull();
            expect(host.querySelector('img[src="blob:old-result"]')).toBeNull();
            host.querySelector<HTMLButtonElement>(".canvas-gen-detail")!.click();
            expect(opened).toBe("order-B");
        }
    } finally {
        await act(async () => root.unmount());
    }
});

test("图片初始化抛错只拒绝对应任务，不阻塞同批次的后续图片", async () => {
    const { prepareCanvasImage, canvasImagePreparationStats, isCanvasImageActive } = await import("@/services/canvas-image-loader");
    const original = Object.getOwnPropertyDescriptor(globalThis, "Image")!;
    const error = new Error("image initialization failed");
    let first = true;
    class ImageWithOneFailure extends FakeImage {
        constructor() {
            super();
            if (first) {
                first = false;
                throw error;
            }
        }
    }
    Object.defineProperty(globalThis, "Image", { ...original, value: ImageWithOneFailure });
    try {
        const { signal } = new AbortController();
        const failed = "blob:init-failure";
        const [bad, good] = await Promise.allSettled([prepareCanvasImage(failed, signal, 300), prepareCanvasImage("blob:after-init-failure", signal, 300)]);
        expect(bad).toEqual({ status: "rejected", reason: error });
        expect(good.status).toBe("fulfilled");
        expect(isCanvasImageActive(failed)).toBe(false);
        expect(canvasImagePreparationStats()).toMatchObject({ active: 0, queued: 0 });
    } finally {
        Object.defineProperty(globalThis, "Image", original);
    }
});

const settle = async () => {
    for (let index = 0; index < 8; index += 1) await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
};

async function mount(props: { src: string; storageKey?: string; accessFailed?: boolean; identity: string }) {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
        root.render(<RetainedCanvasImage {...props} originalSize={{}} fitToImage={() => {}} className="" loading={false} theme={canvasThemes.dark} />);
    });
    await settle();
    return { host, unmount: () => act(() => root.unmount()) };
}

test("首次地址失败时强制重签原图地址并自动重试一次", async () => {
    failingUrls.add("https://cdn.example.com/stale.png");
    const view = await mount({ identity: "a", src: "https://cdn.example.com/stale.png", storageKey: "resource:r1" });
    expect(view.host.querySelector("img")?.getAttribute("src")).toBe("https://cdn.example.com/fresh.png");
    expect(view.host.querySelector(".canvas-image-state")).toBeNull();
    expect(accessRequests).toHaveLength(1);
    await view.unmount();
});

test("重签后仍失败显示可重试的失败态，点击重新加载后恢复显示", async () => {
    // 加载器会缓存已解码图片，每个用例使用独立地址。
    nextAccessUrl = "https://cdn.example.com/fresh-b.png";
    failingUrls.add("https://cdn.example.com/stale-b.png");
    failingUrls.add(nextAccessUrl);
    const view = await mount({ identity: "b", src: "https://cdn.example.com/stale-b.png", storageKey: "resource:r2" });
    const error = view.host.querySelector('.canvas-image-state[data-state="error"]');
    expect(error?.textContent).toContain("图片暂时无法显示");
    expect(view.host.querySelector("img")?.getAttribute("src")).toBeNull();

    failingUrls.delete(nextAccessUrl);
    await act(async () => (view.host.querySelector(".canvas-image-state-retry") as HTMLButtonElement).click());
    await settle();
    expect(view.host.querySelector("img")?.getAttribute("src")).toBe(nextAccessUrl);
    expect(view.host.querySelector(".canvas-image-state")).toBeNull();
    expect(accessRequests).toHaveLength(2);
    await view.unmount();
});

test("访问地址换取失败且无回退时直接显示失败态，重试会重新换取地址", async () => {
    nextAccessUrl = "https://cdn.example.com/fresh-c.png";
    const view = await mount({ identity: "c", src: "", storageKey: "resource:r3", accessFailed: true });
    expect(view.host.querySelector('.canvas-image-state[data-state="error"]')).not.toBeNull();
    await act(async () => (view.host.querySelector(".canvas-image-state-retry") as HTMLButtonElement).click());
    await settle();
    expect(accessRequests).toHaveLength(1);
    expect(view.host.querySelector("img")?.getAttribute("src")).toBe(nextAccessUrl);
    await view.unmount();
});

test("尚无地址时用静态底板占位，而不是露出画布", async () => {
    const view = await mount({ identity: "d", src: "", storageKey: "resource:r4" });
    expect(view.host.querySelector('.canvas-image-state[data-state="idle"]')).not.toBeNull();
    expect(view.host.querySelector(".canvas-image-state-retry")).toBeNull();
    expect(accessRequests).toHaveLength(0);
    await view.unmount();
});

test("骨架微光只给占用下载并发位的图片，排队中的保持静止", async () => {
    // 让图片一直处于加载中，占满 4 个并发位后第 5 个只能排队。
    const hang = "https://cdn.example.com/hang-";
    const originalSetter = Object.getOwnPropertyDescriptor(FakeImage.prototype, "src")!;
    Object.defineProperty(FakeImage.prototype, "src", {
        configurable: true,
        get: originalSetter.get,
        set(value: string) {
            if (value.startsWith(hang)) return;
            originalSetter.set!.call(this, value);
        },
    });
    try {
        const views = [];
        for (let index = 0; index < 5; index += 1) views.push(await mount({ identity: `q${index}`, src: `${hang}${index}.png` }));
        const active = views.map((view) => view.host.querySelector(".canvas-image-skeleton")?.getAttribute("data-active"));
        expect(active.filter((value) => value === "true")).toHaveLength(4);
        expect(active[4]).toBeNull();
        for (const view of views) await view.unmount();
    } finally {
        Object.defineProperty(FakeImage.prototype, "src", originalSetter);
    }
});

test("非资源图片失败时不请求访问地址，直接显示失败态", async () => {
    failingUrls.add("https://provider.example.com/a.png");
    const view = await mount({ identity: "e", src: "https://provider.example.com/a.png" });
    expect(view.host.querySelector('.canvas-image-state[data-state="error"]')).not.toBeNull();
    expect(accessRequests).toHaveLength(0);
    await view.unmount();
});

function imageNode(id: string): CanvasNodeData {
    return { id, title: id, type: CanvasNodeType.Image, position: { x: 0, y: 0 }, width: 340, height: 240, metadata: { content: `https://cdn.example.com/${id}.jpg` } };
}

function testImage(node: CanvasNodeData, renderLOD: "full" | "shell" = "full") {
    return <ImageContent node={node} theme={canvasThemes.light} renderLOD={renderLOD} isBatchRoot={false} batchCount={0} batchExpanded={false} batchOpening={false} batchRecovering={false} />;
}

test("慢图移出视口时让出下载位，仍可见的共享消费者和已显示图片不受影响", async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "IntersectionObserver");
    const observed = new Map<Element, (visible: boolean) => void>();
    class ViewportObserver {
        constructor(private readonly update: (entries: unknown[]) => void) {}
        observe(target: Element) {
            observed.set(target, (visible) => this.update([{ target, isIntersecting: visible }]));
        }
        unobserve(target: Element) {
            observed.delete(target);
        }
    }
    Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, value: ViewportObserver });
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const nodes = ["slow-a", "slow-b", "slow-c", "slow-d", "slow-queued", "slow-new"].map(imageNode);
    const same = { ...nodes[0], id: "same", title: "slow-shared" };
    const views = [...nodes, same];
    const urls = nodes.map((node) => node.metadata!.content!);
    urls.forEach((src) => delayedImages.set(src, []));
    const visible = (index: number, value: boolean) => observed.get(host.querySelector(`[alt="${views[index].title}"][data-image-pack-result]`)!.parentElement!)?.(value);
    const render = (shell = false) => root.render(views.map((node) => <div key={node.id}>{testImage(node, shell ? "shell" : "full")}</div>));
    try {
        await act(async () => render());
        await act(async () => [0, 1, 2, 3, 4, 6].forEach((index) => visible(index, true)));
        expect(urls.map((url) => delayedImages.get(url)!.length)).toEqual([1, 1, 1, 1, 0, 0]);
        await act(async () => {
            visible(0, false);
            visible(4, false);
            visible(5, true);
            visible(1, false);
        });
        expect(cancelledUrls).toEqual([urls[1]]);
        expect(delayedImages.get(urls[4])).toHaveLength(0);
        expect(delayedImages.get(urls[5])).toHaveLength(1);
        await act(async () => {
            delayedImages.get(urls[5])![0].finish();
            visible(6, false);
        });
        expect(cancelledUrls).toContain(urls[0]);
        const shown = host.querySelector<HTMLImageElement>('[alt="slow-new"]')!;
        await act(async () => {
            visible(5, false);
            visible(0, true);
        });
        expect(shown.getAttribute("src")).toBe(urls[5]);
        expect(delayedImages.get(urls[0])).toHaveLength(2);
        await act(async () => delayedImages.get(urls[0])![0].finish());
        expect(host.querySelector('[alt="slow-a"]')?.getAttribute("src")).toBeNull();
        await act(async () => delayedImages.get(urls[0])![1].finish());
        expect(host.querySelector('[alt="slow-a"]')?.getAttribute("src")).toBe(urls[0]);
        await act(async () => render(true));
        expect(cancelledUrls).toContain(urls[2]);
        expect(cancelledUrls).toContain(urls[3]);
        expect(shown.getAttribute("src")).toBe(urls[5]);
        views[0] = { ...nodes[0], metadata: { content: urls[4] } };
        await act(async () => render());
        expect(delayedImages.get(urls[4])).toHaveLength(0);
        expect(host.querySelector('[alt="slow-a"]')?.getAttribute("src")).toBeNull();
    } finally {
        await act(async () => root.unmount());
        host.remove();
        if (original) Object.defineProperty(globalThis, "IntersectionObserver", original);
        else Reflect.deleteProperty(globalThis, "IntersectionObserver");
    }
});

test("批次叠图只请求缩略图，下载排在主图后并与主图合并同址请求", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const covers = [0, 1, 2, 3].map((index) => imageNode(`slow-cover-${index}`));
    const back = imageNode("slow-card");
    back.metadata = { storageKey: "resource:slow-card" };
    const shared = imageNode("slow-shared-card");
    const newCover = imageNode("slow-promoted");
    const backUrl = (nextAccessUrl = "https://cdn.example.com/slow-card-thumb.jpg");
    [...covers, shared, newCover].forEach((node) => delayedImages.set(node.metadata!.content!, []));
    delayedImages.set(backUrl, []);
    const render = (extra: boolean) =>
        root.render(
            <>
                {covers.map((node) => (
                    <div key={node.id}>{testImage(node)}</div>
                ))}
                <BatchPreviewImage node={back} theme={canvasThemes.light} />
                <BatchPreviewImage node={shared} theme={canvasThemes.light} />
                {extra && (
                    <>
                        {testImage(shared)}
                        {testImage(newCover)}
                    </>
                )}
            </>,
        );
    try {
        await act(async () => render(false));
        await settle();
        expect(accessRequests).toEqual([expect.objectContaining({ resourceId: "slow-card", variant: "thumbnail" })]);
        expect(host.querySelector('[alt="子图预览：slow-card"]')?.getAttribute("src") ?? null).toBeNull();
        await act(async () => render(true));
        await act(async () => {
            delayedImages.get(covers[0].metadata!.content!)![0].finish();
            delayedImages.get(covers[1].metadata!.content!)![0].finish();
        });
        expect(delayedImages.get(shared.metadata!.content!)).toHaveLength(1);
        expect(delayedImages.get(newCover.metadata!.content!)).toHaveLength(1);
        expect(delayedImages.get(backUrl)).toHaveLength(0);
        await act(async () => delayedImages.get(shared.metadata!.content!)![0].finish());
        expect(host.querySelector('[alt="子图预览：slow-shared-card"]')?.getAttribute("src")).toBe(shared.metadata!.content!);
        expect(host.querySelector('[alt="slow-shared-card"]')?.getAttribute("src")).toBe(shared.metadata!.content!);
        expect(delayedImages.get(backUrl)).toHaveLength(1);
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
});

test("GIF 节点在完整和概览模式均请求原图，静态图片继续使用缩略图", async () => {
    for (const renderLOD of ["full", "preview"] as const) {
        for (const mimeType of ["image/gif", "image/png"]) {
            accessRequests.length = 0;
            const id = `animation-${renderLOD}-${mimeType.slice(6)}`;
            nextAccessUrl = `https://cdn.example.com/${id}`;
            const host = document.createElement("div");
            document.body.append(host);
            const root = createRoot(host);
            await act(async () =>
                root.render(
                    <ImageContent
                        node={{ id, title: "图片", type: CanvasNodeType.Image, position: { x: 0, y: 0 }, width: 340, height: 240, metadata: { storageKey: `resource:${id}`, mimeType } }}
                        theme={canvasThemes.light}
                        renderLOD={renderLOD}
                        isBatchRoot={false}
                        batchCount={0}
                        batchExpanded={false}
                        batchOpening={false}
                        batchRecovering={false}
                    />,
                ),
            );
            await settle();
            expect(accessRequests).toEqual([expect.objectContaining({ resourceId: id, variant: mimeType === "image/gif" ? "original" : "thumbnail" })]);
            expect(host.querySelector("img")?.getAttribute("src")).toBe(nextAccessUrl);
            await act(() => root.unmount());
            host.remove();
        }
    }
});

test("开包期间解码图片不提前改变原图尺寸，结束后回写原图信息并保留节点尺寸", async () => {
    const { CanvasNodeActionContext } = await import("../src/components/canvas/canvas-node-action-context");
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const node: CanvasNodeData = { id: "deferred-fit", title: "图片", type: CanvasNodeType.Image, position: { x: 0, y: 0 }, width: 320, height: 240, metadata: { content: "https://provider.example.com/deferred.png" } };
    const updates: CanvasNodeData[] = [];
    const actions = { updateMediaNode: (_id: string, update: (current: CanvasNodeData) => CanvasNodeData) => updates.push(update(node)) };
    const render = (deferFit: boolean) =>
        root.render(
            <CanvasNodeActionContext.Provider value={actions}>
                <ImageContent node={node} theme={canvasThemes.light} deferFit={deferFit} renderLOD="full" isBatchRoot={false} batchCount={0} batchExpanded={false} batchOpening={false} batchRecovering={false} />
            </CanvasNodeActionContext.Provider>,
        );
    await act(async () => render(true));
    await settle();
    expect(updates).toHaveLength(0);
    const src = host.querySelector("img")?.getAttribute("src");
    await act(async () => render(false));
    expect(updates).toHaveLength(1);
    expect(updates[0].metadata?.naturalWidth).toBe(1824);
    expect(updates[0].metadata?.naturalHeight).toBe(1024);
    expect(updates[0]).toMatchObject({ width: node.width, height: node.height, position: node.position });
    expect(host.querySelector("img")?.getAttribute("src")).toBe(src);
    await act(async () => root.unmount());
    host.remove();
});

async function mountImageNode(initialNode: CanvasNodeData) {
    const { CanvasNodeActionContext } = await import("../src/components/canvas/canvas-node-action-context");
    let node = initialNode;
    const updates: CanvasNodeData[] = [];
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const actions = {
        updateMediaNode: (_id: string, updater: (current: CanvasNodeData) => CanvasNodeData) => {
            const next = updater(node);
            if (next !== node) {
                node = next;
                updates.push(next);
            }
        },
    };
    await act(async () => {
        root.render(
            <CanvasNodeActionContext.Provider value={actions}>
                <ImageContent renderLOD="full" node={node} theme={canvasThemes.dark} isBatchRoot={false} batchCount={0} batchExpanded={false} />
            </CanvasNodeActionContext.Provider>,
        );
    });
    await settle();
    return {
        host,
        getNode: () => node,
        updates,
        unmount: () => act(() => root.unmount()),
    };
}

test("thumbnail 返回可信原图尺寸 1024x1024 时，512 缩略图不覆写且保留节点布局", async () => {
    nextAccessUrl = "https://cdn.example.com/thumb-1024.png";
    nextAccessVariant = "thumbnail";
    nextAccessDimensions = { originalWidth: 1024, originalHeight: 1024 };
    imageDimensions.set(nextAccessUrl, { width: 512, height: 512 });

    const view = await mountImageNode({
        id: "img-1024",
        type: CanvasNodeType.Image,
        title: "方图",
        position: { x: 120, y: 80 },
        width: 300,
        height: 300,
        metadata: { storageKey: "resource:r1024", content: "", naturalWidth: 1024, naturalHeight: 1024 },
    });

    expect(accessRequests).toEqual([expect.objectContaining({ resourceId: "r1024", variant: "thumbnail" })]);
    expect(view.host.querySelector("img")?.getAttribute("src")).toBe(nextAccessUrl);
    expect(view.getNode().metadata?.naturalWidth).toBe(1024);
    expect(view.getNode().metadata?.naturalHeight).toBe(1024);
    expect(view.getNode().width).toBe(300);
    expect(view.getNode().height).toBe(300);
    expect(view.getNode().position.x).toBe(120);
    expect(view.getNode().position.y).toBe(80);
    expect(view.updates).toHaveLength(0);
    await view.unmount();
});

test("thumbnail 返回可信原图尺寸 2160x3840 时纠正 metadata 且不改变已有布局", async () => {
    nextAccessUrl = "https://cdn.example.com/thumb-2160x3840.png";
    nextAccessVariant = "thumbnail";
    nextAccessDimensions = { originalWidth: 2160, originalHeight: 3840 };
    imageDimensions.set(nextAccessUrl, { width: 288, height: 512 });

    const view = await mountImageNode({
        id: "img-2160",
        type: CanvasNodeType.Image,
        title: "竖图",
        position: { x: 20, y: 40 },
        width: 240,
        height: 426,
        metadata: { storageKey: "resource:r2160", content: "", naturalWidth: 288, naturalHeight: 512 },
    });

    expect(view.getNode().metadata?.naturalWidth).toBe(2160);
    expect(view.getNode().metadata?.naturalHeight).toBe(3840);
    expect(view.getNode().width).toBe(240);
    expect(view.getNode().height).toBe(426);
    expect(view.getNode().position.x).toBe(20);
    expect(view.getNode().position.y).toBe(40);
    await view.unmount();
});

test("thumbnail 缺失可信原图尺寸时不把 512 写入 metadata，保持未知", async () => {
    nextAccessUrl = "https://cdn.example.com/thumb-unknown.png";
    nextAccessVariant = "thumbnail";
    nextAccessDimensions = {};
    imageDimensions.set(nextAccessUrl, { width: 512, height: 512 });

    const view = await mountImageNode({
        id: "img-unknown",
        type: CanvasNodeType.Image,
        title: "未知原图尺寸",
        position: { x: 0, y: 0 },
        width: 320,
        height: 320,
        metadata: { storageKey: "resource:r-unknown", content: "" },
    });

    expect(view.host.querySelector("img")?.getAttribute("src")).toBe(nextAccessUrl);
    expect(view.getNode().metadata?.naturalWidth).toBeUndefined();
    expect(view.getNode().metadata?.naturalHeight).toBeUndefined();
    expect(view.updates).toHaveLength(0);
    await view.unmount();
});

test("actualVariant 为 original 且无可信尺寸时，允许按原图解码尺寸更新", async () => {
    nextAccessUrl = "https://cdn.example.com/orig-2160x3840.png";
    nextAccessVariant = "original";
    nextAccessDimensions = {};
    imageDimensions.set(nextAccessUrl, { width: 2160, height: 3840 });

    const view = await mountImageNode({
        id: "img-orig",
        type: CanvasNodeType.Image,
        title: "原图回退",
        position: { x: 10, y: 10 },
        width: 240,
        height: 426,
        metadata: { storageKey: "resource:r-orig", content: "" },
    });

    expect(view.getNode().metadata?.naturalWidth).toBe(2160);
    expect(view.getNode().metadata?.naturalHeight).toBe(3840);
    expect(view.getNode().width).toBe(240);
    expect(view.getNode().height).toBe(426);
    await view.unmount();
});

test("LibTV 导入节点跳过 fitToImage，不覆盖自带尺寸", async () => {
    nextAccessUrl = "https://cdn.example.com/libtv-thumb.png";
    nextAccessVariant = "thumbnail";
    nextAccessDimensions = { originalWidth: 1024, originalHeight: 1024 };
    imageDimensions.set(nextAccessUrl, { width: 512, height: 512 });

    const view = await mountImageNode({
        id: "img-libtv",
        type: CanvasNodeType.Image,
        title: "LibTV",
        position: { x: 0, y: 0 },
        width: 300,
        height: 200,
        metadata: {
            storageKey: "resource:r-libtv",
            content: "",
            naturalWidth: 1920,
            naturalHeight: 1080,
            importSource: { provider: "libtv" },
        },
    });

    expect(view.getNode().metadata?.naturalWidth).toBe(1920);
    expect(view.getNode().metadata?.naturalHeight).toBe(1080);
    expect(view.updates).toHaveLength(0);
    await view.unmount();
});

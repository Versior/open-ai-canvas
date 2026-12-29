import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import type { CanvasNodeData, CanvasConnection } from "../../src/types/canvas";

const dom = new Window({ url: "http://localhost/" });
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    HTMLElement: dom.HTMLElement,
    Element: dom.Element,
    Node: dom.Node,
    SVGElement: dom.SVGElement,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
})) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { act, useRef, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { App } = await import("antd");
const { useCanvasConnectionController } = await import("../../src/pages/canvas/use-canvas-connection-controller");
const { useCanvasNodeOperations } = await import("../../src/pages/canvas/use-canvas-node-operations");
const { useCanvasNodeEditor } = await import("../../src/pages/canvas/use-canvas-node-editor");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { ensureMediaNodeMinimumSize } = await import("../../src/lib/canvas/canvas-node-size");
const { CanvasConnectionDrafts } = await import("../../src/components/canvas/canvas-connection-drafts");
const { defaultConfig } = await import("../../src/stores/use-config-store");
const { canvasThemes } = await import("../../src/lib/canvas-theme");
const { CanvasNodeType } = await import("../../src/types/canvas");
const { CANVAS_GRAPHICS_VIEWPORT_PREVIEW_EVENT } = await import("../../src/lib/canvas/canvas-live-viewport");

afterAll(() => {
    dom.happyDOM.abort();
    for (const [key, value] of originals) {
        if (value) Object.defineProperty(globalThis, key, value);
        else Reflect.deleteProperty(globalThis, key);
    }
});

const noop = () => {};
const nodes: CanvasNodeData[] = [
    { id: "source", title: "来源", type: CanvasNodeType.Text, position: { x: 0, y: 0 }, width: 100, height: 100 },
    { id: "front", title: "前景", type: CanvasNodeType.Text, position: { x: 300, y: 0 }, width: 200, height: 200 },
    { id: "back", title: "后景", type: CanvasNodeType.Text, position: { x: 300, y: 0 }, width: 200, height: 200 },
];

async function mount(initialNodes = nodes) {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    let controller!: ReturnType<typeof useCanvasConnectionController>;
    let operations!: ReturnType<typeof useCanvasNodeOperations>;
    let editor!: ReturnType<typeof useCanvasNodeEditor>;
    let currentNodes = initialNodes;
    let edges: CanvasConnection[] = [];
    let hit: Element | null = null;
    const originalHit = document.elementFromPoint;
    document.elementFromPoint = () => hit;
    function Harness() {
        const [items, setNodes] = useState(initialNodes);
        const [connections, setConnections] = useState<CanvasConnection[]>([]);
        const nodesRef = useRef(items);
        nodesRef.current = items;
        const connectionsRef = useRef(connections);
        connectionsRef.current = connections;
        const viewportRef = useRef({ x: 0, y: 0, k: 1 });
        const containerRef = useRef<HTMLDivElement>(null);
        const selectedNodeIdsRef = useRef(new Set<string>());
        currentNodes = items;
        operations = useCanvasNodeOperations({
            viewportRef,
            projectId: "test",
            defaultDrawingEngine: "excalidraw",
            nodesRef,
            connectionsRef,
            selectedNodeIdsRef,
            getCanvasCenter: () => ({ x: 500, y: 500 }),
            setNodes,
            setConnections,
            setSelectedNodeIds: noop,
            setSelectedConnectionId: noop,
            setContextMenu: noop,
            setDialogNodeId: noop,
            onNodesDeleted: noop,
        });
        editor = useCanvasNodeEditor({
            config: defaultConfig,
            canvasId: "test",
            canvasTitle: "test",
            nodesRef,
            setNodes,
            setSelectedNodeIds: noop,
            setSelectedConnectionId: noop,
            setDialogNodeId: noop,
            setToolbarNodeId: noop,
            setHoveredNodeId: noop,
        });
        edges = connections;
        controller = useCanvasConnectionController({
            projectId: "test",
            config: defaultConfig,
            defaultDrawingEngine: "excalidraw",
            nodesRef,
            connectionsRef,
            containerRef,
            viewportRef,
            scriptScrollTopById: {},
            screenToCanvas: (x, y) => ({ x, y }),
            setNodes,
            setConnections,
            setSelectedNodeIds: noop,
            setSelectedConnectionId: noop,
            setContextMenu: noop,
            setDialogNodeId: noop,
            setDrawingNodeId: noop,
        });
        return (
            <div ref={containerRef} data-connection-container data-canvas-viewport>
                <button onPointerDown={(event) => controller.handleConnectStart(event, "source", "source")}>start</button>
                <button onPointerDown={(event) => controller.startBatchConnection(event, ["source"])}>batch</button>
                {items.map((node) => (
                    <div key={node.id} className="node-element" data-node-id={node.id}>
                        <span>{node.title}</span>
                    </div>
                ))}
                <CanvasConnectionDrafts
                    containerRef={containerRef}
                    viewport={viewportRef.current}
                    theme={canvasThemes.dark}
                    connectingParams={controller.connectingParams}
                    batchConnectionPreview={controller.batchConnectionPreview}
                    mouseWorld={controller.mouseWorld}
                    nodeById={new Map(items.map((node) => [node.id, node]))}
                    scriptScrollTopById={{}}
                />
            </div>
        );
    }
    await act(async () =>
        root.render(
            <QueryClientProvider client={new QueryClient()}>
                <App>
                    <Harness />
                </App>
            </QueryClientProvider>,
        ),
    );
    const event = (type: string, x: number, y: number, extra: Record<string, unknown> = {}) =>
        new dom.PointerEvent(type, { bubbles: true, pointerId: 1, clientX: x, clientY: y, button: 0, buttons: type === "pointerdown" || type === "pointermove" ? 1 : 0, ...extra });
    return {
        host,
        controller: () => controller,
        nodes: () => currentNodes,
        create: async (type: CanvasNodeData["type"]) => act(async () => operations.createNode(type)),
        resize: async (id: string, width: number, height: number) => act(async () => editor.handleNodeResize(id, width, height)),
        promote: async (child: CanvasNodeData) => {
            let changed = false;
            await act(async () => {
                changed = editor.setBatchPrimary(child);
            });
            return changed;
        },
        edges: () => edges,
        hit: (id: string | null) => {
            hit = id ? host.querySelector(`[data-node-id="${id}"] span`) : null;
        },
        hitBackground: () => {
            hit = host.querySelector("[data-canvas-viewport]");
        },
        hitPopup: () => {
            hit = host.querySelector('[data-node-id="front"] span');
            hit!.setAttribute("role", "menu");
        },
        start: async (batch = false) => {
            await act(async () => host.querySelectorAll("button")[batch ? 1 : 0].dispatchEvent(event("pointerdown", 100, 50)));
        },
        pointer: async (type: string, x = 400, y = 100, extra: Record<string, unknown> = {}) => {
            await act(async () => {
                window.dispatchEvent(event(type, x, y, extra));
                if (type === "pointermove") await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
            });
        },
        pinch: async () => {
            await act(async () => host.querySelector("[data-connection-container]")!.dispatchEvent(new dom.CustomEvent("canvas:pinch-start")));
        },
        lostCapture: async (x: number, y: number) => {
            await act(async () => host.querySelector("[data-connection-container]")!.dispatchEvent(event("lostpointercapture", x, y, { buttons: 0 })));
        },
        dispose: async () => {
            await act(async () => root.unmount());
            document.elementFromPoint = originalHit;
            host.remove();
        },
    };
}

test("已保存图片没有预览地址仍可设为主图；使用当前素材，保留批次原单和错误", async () => {
    const root = {
        ...nodes[0],
        id: "stack",
        type: CanvasNodeType.Image,
        metadata: {
            isBatchRoot: true,
            taskId: "paid",
            taskStatus: "failed" as const,
            status: "error" as const,
            errorDetails: "保存尚未完成",
            primaryImageId: "stack:task:paid:image:0",
            batchChildIds: ["stack:task:paid:image:0", "stack:task:paid:image:1"],
            generationOutputCount: 2,
            content: "/old",
            previewContent: "/old-preview",
            producedModel: "old",
        },
    };
    const child = { ...root, id: root.metadata.batchChildIds[1], metadata: { status: "success" as const, batchRootId: root.id, storageKey: "resource:new", taskId: "paid", producedModel: "editor", naturalWidth: 1920, naturalHeight: 1080 } };
    const orphan = { ...child, id: "not-in-index" };
    const h = await mount([root, child, orphan]);
    try {
        expect(await h.promote({ ...child, metadata: { ...child.metadata, storageKey: "resource:outdated" } })).toBe(true);
        const meta = h.nodes()[0].metadata;
        expect(meta).toMatchObject({ primaryImageId: child.id, storageKey: "resource:new", taskId: "paid", taskStatus: "failed", status: "error", errorDetails: "保存尚未完成", producedModel: "editor", naturalWidth: 1920, naturalHeight: 1080 });
        expect(meta?.content).toBeUndefined();
        expect(meta?.previewContent).toBeUndefined();
        expect(await h.promote({ ...child, id: "deleted", metadata: { ...child.metadata, content: "/detached" } })).toBe(false);
        expect(await h.promote(orphan)).toBe(false);
        expect(await h.promote({ ...child, metadata: { ...child.metadata, batchRootId: "old-group" } })).toBe(false);
        expect(h.nodes()[0].metadata).toBe(meta);
    } finally {
        await h.dispose();
    }
});

for (const batch of [false, true]) {
    test(`${batch ? "批量" : "普通"}拖线松在节点内的菜单上不穿透，也不打开新增菜单`, async () => {
        const h = await mount();
        try {
            await h.start(batch);
            h.hitPopup();
            await h.pointer("pointermove", 305, 100);
            expect(h.controller().connectionTargetNodeId).toBeNull();
            await h.pointer("pointerup", 305, 100);
            expect(h.edges()).toHaveLength(0);
            expect(h.controller().pendingConnectionCreate).toBeNull();
            expect(h.host.querySelector("[data-canvas-connection-drafts]")).toBeNull();
        } finally {
            await h.dispose();
        }
    });

    test(`${batch ? "批量" : "普通"}连接只在释放时提交到可见前景节点`, async () => {
        const h = await mount();
        try {
            await h.start(batch);
            h.hit("front");
            await h.pointer("pointermove");
            expect(h.edges()).toHaveLength(0);
            expect(batch ? h.controller().batchConnectionPreview?.targetNodeId : h.controller().connectionTargetNodeId).toBe("front");
            const draft = h.host.querySelector("[data-canvas-connection-drafts]")!;
            const base = draft.querySelector("path")!;
            const beam = draft.querySelector("[data-connection-beam]")!;
            expect(base.parentElement === beam.parentElement).toBe(true);
            expect(base.nextElementSibling === beam).toBe(true);
            expect(base.getAttribute("d")).toEndWith("400 100");
            draft.parentElement!.dispatchEvent(new dom.CustomEvent(CANVAS_GRAPHICS_VIEWPORT_PREVIEW_EVENT, { detail: { x: 80, y: 40, k: 0.5 } }));
            expect((draft.firstElementChild as HTMLElement).style.transform).toBe("translate3d(80px, 40px, 0) scale(0.5)");
            await h.pointer("pointerup");
            expect(h.edges()).toHaveLength(1);
            expect(h.edges()[0].toNodeId).toBe("front");
            expect(h.host.querySelector("[data-canvas-connection-drafts]") === null).toBe(true);
        } finally {
            await h.dispose();
        }
    });
}

test("放大后新建同类节点沿用工作尺寸，其他类型保持独立", async () => {
    const h = await mount([]);
    try {
        await h.create(CanvasNodeType.Image);
        const first = h.nodes()[0];
        await h.resize(first.id, 2160, 1215);
        await h.create(CanvasNodeType.Image);
        const next = h.nodes()[1];
        expect([next.width, next.height]).toEqual([2160, 1215]);
        expect(next.position).toEqual({ x: 500 - 1080, y: 500 - 607.5 });
        expect(ensureMediaNodeMinimumSize(next)).toEqual(next);
        await h.create(CanvasNodeType.Text);
        expect(h.nodes()[2].width).toBe(340);
        await h.resize(first.id, 1440, 810);
        await h.create(CanvasNodeType.Image);
        expect(h.nodes()[3].width).toBe(1440);
    } finally {
        await h.dispose();
    }
});

test("重载后连线新建跟随手动尺寸，保持来源边缘间距", async () => {
    const source: CanvasNodeData = { id: "source", type: CanvasNodeType.Image, title: "大参考图", position: { x: 0, y: 0 }, width: 1600, height: 1200, metadata: { manualSize: true, naturalWidth: 800, naturalHeight: 600 } };
    const h = await mount([source]);
    try {
        await act(async () => h.controller().createConnectedNode(CanvasNodeType.Image, { connection: { nodeId: source.id, handleType: "source" }, position: { x: 1700, y: 600 }, quick: true }));
        const next = h.nodes()[1];
        expect([next.width, next.height]).toEqual([1600, 1200]);
        expect(next.position).toEqual({ x: 1696, y: 0 });
        expect(ensureMediaNodeMinimumSize(next)).toEqual(next);
    } finally {
        await h.dispose();
    }
});

test("无效可见主体不穿透也不打开新增菜单", async () => {
    const h = await mount();
    try {
        await h.start();
        h.hit("source");
        await h.pointer("pointermove");
        await h.pointer("pointerup");
        expect(h.edges()).toHaveLength(0);
        expect(h.controller().pendingConnectionCreate).toBeNull();
        expect(h.controller().connectingParams).toBeNull();
    } finally {
        await h.dispose();
    }
});

test("取消不提交连线，空白处释放仍可新增", async () => {
    const h = await mount();
    try {
        await h.start();
        h.hit("front");
        await h.pointer("pointermove");
        await h.pointer("pointercancel");
        expect(h.edges()).toHaveLength(0);
        expect(h.host.querySelector("[data-canvas-connection-drafts]") === null).toBe(true);
        await h.start();
        h.hit(null);
        await h.pointer("pointerup", 900, 900);
        expect(h.edges()).toHaveLength(0);
        expect(h.controller().pendingConnectionCreate).not.toBeNull();
    } finally {
        await h.dispose();
    }
});

test("G06 连线独立阈值为严格大于 1：恰好 1px 不更新候选，越界才更新", async () => {
    const h = await mount();
    try {
        await h.start();
        h.hit("front");
        await h.pointer("pointermove", 101, 50);
        expect(h.controller().connectionTargetNodeId).toBeNull();
        await h.pointer("pointermove", 101.01, 50);
        expect(h.controller().connectionTargetNodeId).toBe("front");
        await h.pointer("pointerup", 101.01, 50);
        expect(h.edges()).toHaveLength(1);
    } finally {
        await h.dispose();
    }
});

test("G11 普通拖线在背景上吸附 80 世界单位内的端口，浮层不穿透", async () => {
    const h = await mount();
    try {
        await h.start();
        h.hit(null);
        await h.pointer("pointermove", 221, 100);
        expect(h.controller().connectionTargetNodeId).toBeNull();
        h.hitBackground();
        await h.pointer("pointermove", 219.99, 100);
        expect(h.controller().connectionTargetNodeId).toBeNull();
        await h.pointer("pointermove", 220, 100);
        expect(h.controller().connectionTargetNodeId).toBe("back");
        expect(h.controller().mouseWorld).toEqual({ x: 300, y: 100 });
        expect(h.edges()).toHaveLength(0);
        await h.pointer("pointerup", 220, 100);
        expect(h.edges().map((edge) => edge.toNodeId)).toEqual(["back"]);
    } finally {
        await h.dispose();
    }
});

test("G12 端口已吸附但抬起瞬间超过半径，不沿用预览", async () => {
    const h = await mount();
    try {
        await h.start();
        h.hitBackground();
        await h.pointer("pointermove", 250, 100);
        expect(h.controller().connectionTargetNodeId).toBe("back");
        await h.pointer("pointerup", 219, 100);
        expect(h.edges()).toHaveLength(0);
        expect(h.controller().pendingConnectionCreate?.position).toEqual({ x: 219, y: 100 });
    } finally {
        await h.dispose();
    }
});

test("G12 释放时按最终位置重新判定：移过有效端口再移走不提交", async () => {
    const h = await mount();
    try {
        await h.start();
        h.hit("front");
        await h.pointer("pointermove");
        expect(h.controller().connectionTargetNodeId).toBe("front");
        h.hit("source");
        await h.pointer("pointermove");
        expect(h.controller().connectionTargetNodeId).toBeNull();
        await h.pointer("pointerup");
        expect(h.edges()).toHaveLength(0);
        expect(h.controller().connectingParams).toBeNull();
        expect(h.host.querySelector("[data-canvas-connection-drafts]")).toBeNull();
    } finally {
        await h.dispose();
    }
});

test("G14 取消事件清理草稿与悬停；blur 不提交", async () => {
    for (const cancellation of ["pinch", "blur", "cancel"] as const) {
        const h = await mount();
        try {
            await h.start();
            h.hit("front");
            await h.pointer("pointermove");
            expect(h.controller().connectionTargetNodeId).toBe("front");
            expect(h.host.querySelector("[data-canvas-connection-drafts]")).not.toBeNull();
            if (cancellation === "pinch") await h.pinch();
            else if (cancellation === "blur") await act(async () => window.dispatchEvent(new dom.Event("blur")));
            else await h.pointer("pointercancel");
            expect(h.controller().connectingParams).toBeNull();
            expect(h.controller().connectionTargetNodeId).toBeNull();
            expect(h.host.querySelector("[data-canvas-connection-drafts]")).toBeNull();
            await h.pointer("pointerup");
            expect(h.edges()).toHaveLength(0);
        } finally {
            await h.dispose();
        }
    }
});

test("G14 根元素丢捕获且 buttons=0 时按最后一次有效位置提交一次", async () => {
    const h = await mount();
    try {
        await h.start();
        h.hit("front");
        await h.pointer("pointermove");
        await h.lostCapture(900, 900);
        expect(h.edges()).toHaveLength(1);
        expect(h.edges()[0].toNodeId).toBe("front");
        expect(h.controller().connectingParams).toBeNull();
        await h.pointer("pointerup", 900, 900);
        expect(h.edges()).toHaveLength(1);
    } finally {
        await h.dispose();
    }
});

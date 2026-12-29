import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Window } from "happy-dom";
import { compilePackaging } from "@/lib/packaging/geometry";
import { newPackagingDocument, type PackagingArtwork } from "@/lib/packaging/types";

const baseDoc = newPackagingDocument(
    {
        id: "tuck",
        name: "双插盒",
        category: "折叠纸盒",
        structure: "tuck",
        description: "",
        enabled: true,
        defaults: { length: 120, width: 60, height: 80, thickness: 0.45, bleed: 3, glue: 12, tab: 15, gap: 1, frontHeight: 30, windowWidth: 0, windowHeight: 0, inflation: 0.6, spoutRadius: 8 },
    },
    { id: "card", name: "白卡", color: "#ffffff", insideColor: "#eeeeee", thickness: 0.45, roughness: 0.65, metalness: 0, enabled: true },
);

const imageArtwork: PackagingArtwork = {
    id: "art-1",
    resourceId: "res-1",
    name: "主视觉",
    role: "artwork",
    panelId: "box-front",
    x: 10,
    y: 10,
    width: 80,
    height: 40,
    rotation: 0,
    opacity: 1,
};

async function withDom<T>(run: (dom: Window, triggerResize: (width: number, height: number) => void) => Promise<T>): Promise<T> {
    const dom = new Window({ url: "http://localhost/" });
    const resizeCallbacks: Array<(entries: Array<{ contentRect: { width: number; height: number } }>) => void> = [];
    class MockResizeObserver {
        private callback: (entries: Array<{ contentRect: { width: number; height: number } }>) => void;
        constructor(callback: (entries: Array<{ contentRect: { width: number; height: number } }>) => void) {
            this.callback = callback;
            resizeCallbacks.push(callback);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
    }

    const keys = ["window", "document", "navigator", "HTMLElement", "SVGElement", "Element", "Node", "DOMPoint", "PointerEvent", "MouseEvent", "Event", "ResizeObserver", "getComputedStyle", "IS_REACT_ACT_ENVIRONMENT"] as const;
    const previous = new Map<string, PropertyDescriptor | undefined>();
    for (const key of keys) previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));

    class SimpleDOMPoint {
        x: number;
        y: number;
        constructor(x = 0, y = 0) {
            this.x = x;
            this.y = y;
        }
        matrixTransform(matrix: DOMMatrixInit) {
            const a = matrix.a ?? 1;
            const b = matrix.b ?? 0;
            const c = matrix.c ?? 0;
            const d = matrix.d ?? 1;
            const e = matrix.e ?? 0;
            const f = matrix.f ?? 0;
            return new SimpleDOMPoint(a * this.x + c * this.y + e, b * this.x + d * this.y + f);
        }
    }

    const overrides: Record<(typeof keys)[number], unknown> = {
        window: dom,
        document: dom.document,
        navigator: dom.navigator,
        HTMLElement: dom.HTMLElement,
        SVGElement: dom.SVGElement,
        Element: dom.Element,
        Node: dom.Node,
        DOMPoint: SimpleDOMPoint,
        PointerEvent: dom.MouseEvent,
        MouseEvent: dom.MouseEvent,
        Event: dom.Event,
        ResizeObserver: MockResizeObserver,
        getComputedStyle: dom.getComputedStyle.bind(dom),
        IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const key of keys) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: overrides[key] });

    try {
        return await run(dom, (width, height) => {
            for (const callback of resizeCallbacks) callback([{ contentRect: { width, height } }]);
        });
    } finally {
        for (const key of keys) {
            const descriptor = previous.get(key);
            if (descriptor) Object.defineProperty(globalThis, key, descriptor);
            else Reflect.deleteProperty(globalThis, key);
        }
        await dom.happyDOM.close();
    }
}

describe("packaging UI R2 regressions", () => {
    test("saved projection changes participate in dirty state and undo, transient viewport controls do not", async () => {
        await withDom(async (dom) => {
            const { act } = await import("react");
            const { createRoot } = await import("react-dom/client");
            const { MemoryRouter } = await import("react-router");
            const { usePackagingProject } = await import("@/pages/packaging/use-packaging-project");
            const { apiClient } = await import("@/services/api/request");
            const adapter = apiClient.defaults.adapter;
            apiClient.defaults.adapter = async (config) => ({ status: 200, statusText: "OK", headers: {}, config, data: { code: 0, data: { templates: [baseDoc.template], materials: [baseDoc.material] } } });
            let state!: ReturnType<typeof usePackagingProject>;
            function Probe() {
                state = usePackagingProject();
                return null;
            }
            const root = createRoot(dom.document.createElement("div"));
            try {
                await act(async () =>
                    root.render(
                        <MemoryRouter>
                            <Probe />
                        </MemoryRouter>,
                    ),
                );
                expect(state.status).toBe("ready");
                await act(async () => state.applyPreset("包装", baseDoc));
                await act(async () => state.updateView({ fold: 0.5, dimensions: true, layout: "model" }));
                expect(state.dirty).toBe(false);
                expect(state.canUndo).toBe(false);
                await act(async () => state.updateView({ projection: "orthographic" }));
                expect(state.dirty).toBe(true);
                await act(async () => state.undo());
                expect(state.project?.document.view).toMatchObject({ projection: "perspective", fold: 0.5 });
                expect(state.dirty).toBe(false);
                await act(async () => state.updateView({ background: "light", shadows: false }));
                expect(state.dirty).toBe(true);
                await act(async () => state.updateView({ background: "dark", shadows: true }));
                expect(state.dirty).toBe(false);
            } finally {
                await act(async () => root.unmount());
                apiClient.defaults.adapter = adapter;
            }
        });
    });

    test("PackagingDelivery unlocks export buttons when imageRevision advances on mutated images Map and degrades safely on preflight error", async () => {
        await withDom(async (dom) => {
            const { act } = await import("react");
            const { createRoot } = await import("react-dom/client");
            const { PackagingDelivery } = await import("@/pages/packaging/packaging-delivery");

            const doc = { ...baseDoc, artworks: [imageArtwork] };
            const layout = compilePackaging(doc);
            const images = new Map<string, HTMLImageElement>();
            const container = dom.document.createElement("div");
            dom.document.body.appendChild(container);
            const root = createRoot(container);

            try {
                await act(async () => {
                    root.render(<PackagingDelivery document={doc} layout={layout} images={images} imageRevision={0} name="测试盒" onError={() => {}} onSelect={() => {}} onPackage={() => {}} onProof={() => {}} />);
                });

                const getButton = (text: string) => Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.includes(text)) as HTMLButtonElement | undefined;

                expect(getButton("下载彩稿 PDF")?.disabled).toBe(true);
                expect(getButton("下载可重导入方案包")?.disabled).toBe(true);

                // 模拟 usePackagingProject 异步解码完成：原地写入同一 Map 引用并递增 imageRevision。
                images.set("res-1", { width: 1200, height: 1200 } as unknown as HTMLImageElement);

                await act(async () => {
                    root.render(<PackagingDelivery document={doc} layout={layout} images={images} imageRevision={1} name="测试盒" onError={() => {}} onSelect={() => {}} onPackage={() => {}} onProof={() => {}} />);
                });

                expect(getButton("下载彩稿 PDF")?.disabled).toBe(false);
                expect(getButton("下载可重导入方案包")?.disabled).toBe(false);

                // 构造会令 packagingPreflight 抛错的非法图稿尺寸，确认安全降级展示提示且保持禁用。
                const invalidDoc = { ...baseDoc, artworks: [{ ...imageArtwork, width: -10 }] };
                await act(async () => {
                    root.render(<PackagingDelivery document={invalidDoc} layout={layout} images={images} imageRevision={2} name="测试盒" onError={() => {}} onSelect={() => {}} onPackage={() => {}} onProof={() => {}} />);
                });

                const alert = container.querySelector('[role="alert"]');
                expect(alert?.textContent).toContain("交付检查暂不可用");
                expect(getButton("下载彩稿 PDF")?.disabled).toBe(true);
                expect(getButton("下载可重导入方案包")?.disabled).toBe(true);
            } finally {
                await act(async () => {
                    root.unmount();
                });
            }
        });
    });

    test("PackagingDieline guards 0x0 ResizeObserver, null/singular CTM, and provides fit button aria-label", async () => {
        await withDom(async (dom, triggerResize) => {
            const { act } = await import("react");
            const { createRoot } = await import("react-dom/client");
            const { PackagingDieline } = await import("@/pages/packaging/packaging-dieline");

            const doc = { ...baseDoc, artworks: [imageArtwork] };
            const layout = compilePackaging(doc);
            const container = dom.document.createElement("div");
            dom.document.body.appendChild(container);
            const root = createRoot(container);
            let started = 0;

            try {
                await act(async () => {
                    root.render(
                        <PackagingDieline
                            document={doc}
                            layout={layout}
                            selected="box-front"
                            selectedArtwork={imageArtwork.id}
                            onSelect={() => {}}
                            onSelectArtwork={() => {}}
                            onArtwork={() => {}}
                            onInteractionStart={() => {
                                started++;
                            }}
                            onUpload={() => {}}
                            name="测试盒"
                            resources={new Map()}
                            onError={() => {}}
                        />,
                    );
                });

                expect(container.querySelector('button[aria-label="适配完整图稿"]')).not.toBeNull();

                // 容器折叠为 0×0 时，handleSize 不得因除零变成 Infinity 或 NaN。
                await act(async () => {
                    triggerResize(0, 0);
                });
                const handleRect = container.querySelector(".pkg-art-transform rect[aria-label]");
                expect(handleRect).not.toBeNull();
                expect(Number.isFinite(Number(handleRect?.getAttribute("width")))).toBe(true);
                expect(Number.isFinite(Number(handleRect?.getAttribute("height")))).toBe(true);

                const svg = container.querySelector("svg.pkg-paper") as SVGSVGElement;
                const artGroup = container.querySelector(".pkg-art-image") as SVGGElement;
                expect(svg).not.toBeNull();
                expect(artGroup).not.toBeNull();

                // getScreenCTM() 返回 null 时不能抛错也不应进入拖拽态。
                Object.defineProperty(svg, "getScreenCTM", { configurable: true, value: () => null });
                await act(async () => {
                    artGroup.dispatchEvent(new dom.MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 20, clientY: 20 }));
                });
                expect(started).toBe(0);

                // getScreenCTM() 返回奇异矩阵（det = 0）时不能调用 inverse() 也不应进入拖拽态。
                let inverseCalled = false;
                Object.defineProperty(svg, "getScreenCTM", {
                    configurable: true,
                    value: () => ({
                        a: 2,
                        b: 4,
                        c: 1,
                        d: 2,
                        e: 0,
                        f: 0,
                        inverse() {
                            inverseCalled = true;
                            throw new Error("singular matrix must not be inverted");
                        },
                    }),
                });
                await act(async () => {
                    artGroup.dispatchEvent(new dom.MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 20, clientY: 20 }));
                });
                expect(inverseCalled).toBe(false);
                expect(started).toBe(0);
            } finally {
                await act(async () => {
                    root.unmount();
                });
            }
        });
    });

    test("packaging dark mode CSS, modal scroll constraints, viewport primitive dispose, and dirty switch error handling remain intact", () => {
        const pageDir = resolve(import.meta.dir, "../src/pages/packaging");
        const css = readFileSync(resolve(pageDir, "packaging.css"), "utf8");
        expect(css).toContain(".dark .pkg-paper-scroll");
        expect(css).toContain(".dark .pkg-save-pill.is-dirty");
        expect(css).toContain(".dark .pkg-save-pill.is-saved");

        const viewport = readFileSync(resolve(pageDir, "packaging-viewport.tsx"), "utf8");
        expect(viewport).toContain("<primitive object={built.root} dispose={null} />");
        expect(viewport).toContain('aria-label="全屏预览"');

        const showcase = readFileSync(resolve(pageDir, "packaging-showcase.tsx"), "utf8");
        expect(showcase).toContain('maxHeight: "calc(100dvh - 128px)"');
        expect(showcase).toContain('overflowY: "auto"');

        const page = readFileSync(resolve(pageDir, "index.tsx"), "utf8");
        expect(page).toContain("onOk: () => execute(operation)");
        expect(page).toContain("imageRevision={state.imageRevision}");
    });

    test("PackagingDieline disables upload while busy and PackagingPreflightPanel refreshes on imageRevision", async () => {
        await withDom(async (dom) => {
            const { act } = await import("react");
            const { createRoot } = await import("react-dom/client");
            const { PackagingDieline } = await import("@/pages/packaging/packaging-dieline");
            const { PackagingPreflightPanel } = await import("@/pages/packaging/packaging-preflight");

            const doc = { ...baseDoc, artworks: [imageArtwork] };
            const layout = compilePackaging(doc);
            const images = new Map<string, HTMLImageElement>();
            const container = dom.document.createElement("div");
            dom.document.body.appendChild(container);
            const root = createRoot(container);

            try {
                await act(async () => {
                    root.render(
                        <>
                            <PackagingDieline document={doc} layout={layout} selected="box-front" busy onSelect={() => {}} onArtwork={() => {}} onUpload={() => {}} name="测试盒" resources={new Map()} onError={() => {}} />
                            <PackagingPreflightPanel document={doc} layout={layout} images={images} imageRevision={0} name="测试盒" />
                        </>,
                    );
                });

                const uploadBtn = Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.includes("给当前面贴图")) as HTMLButtonElement | undefined;
                const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement | null;
                expect(uploadBtn?.disabled).toBe(true);
                expect(fileInput?.disabled).toBe(true);
                expect(container.textContent).toContain("未加载");

                images.set("res-1", { width: 1200, height: 1200 } as unknown as HTMLImageElement);
                await act(async () => {
                    root.render(
                        <>
                            <PackagingDieline document={doc} layout={layout} selected="box-front" busy={false} onSelect={() => {}} onArtwork={() => {}} onUpload={() => {}} name="测试盒" resources={new Map()} onError={() => {}} />
                            <PackagingPreflightPanel document={doc} layout={layout} images={images} imageRevision={1} name="测试盒" />
                        </>,
                    );
                });

                const enabledUploadBtn = Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.includes("给当前面贴图")) as HTMLButtonElement | undefined;
                expect(enabledUploadBtn?.disabled).toBe(false);
                expect(container.textContent).not.toContain("未加载");
            } finally {
                await act(async () => {
                    root.unmount();
                });
            }
        });
    });
});

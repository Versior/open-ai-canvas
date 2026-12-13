import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Window } from "happy-dom";

type Deferred<T> = {
    promise: Promise<T>;
    resolve: (value: T) => void;
    reject: (reason?: unknown) => void;
};

function deferred<T>(): Deferred<T> {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

const dom = new Window({ url: "https://skills.example.com/skills" });
Object.defineProperty(dom, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
        matches: query.includes("prefers-reduced-motion"),
        media: query,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
    }),
});
Object.defineProperty(dom.HTMLElement.prototype, "animate", { configurable: true, writable: true, value: undefined });
const globals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    localStorage: dom.localStorage,
    HTMLElement: dom.HTMLElement,
    HTMLBodyElement: dom.HTMLBodyElement,
    HTMLHtmlElement: dom.HTMLHtmlElement,
    HTMLAnchorElement: dom.HTMLAnchorElement,
    HTMLButtonElement: dom.HTMLButtonElement,
    HTMLInputElement: dom.HTMLInputElement,
    Element: dom.Element,
    Node: dom.Node,
    SVGElement: dom.SVGElement,
    ShadowRoot: dom.ShadowRoot,
    Event: dom.Event,
    MouseEvent: dom.MouseEvent,
    KeyboardEvent: dom.KeyboardEvent,
    MutationObserver: dom.MutationObserver,
    ResizeObserver: dom.ResizeObserver,
    CSS: { escape: (value: string) => value.replace(/([^\w-])/g, "\\$1") },
    getComputedStyle: dom.getComputedStyle.bind(dom),
    requestAnimationFrame: (cb: FrameRequestCallback) => dom.setTimeout(() => cb(Date.now()), 0),
    cancelAnimationFrame: (id: number) => dom.clearTimeout(id),
    IS_REACT_ACT_ENVIRONMENT: true,
})) {
    globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes } = await import("react-router");
const { App } = await import("antd");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { apiClient } = await import("@/services/api/request");
const { useUserStore } = await import("@/stores/use-user-store");
const { default: SkillsPage } = await import("@/pages/skills");
const { default: SkillWorkbenchRoute } = await import("@/pages/skills/skill-workbench-route");
const { SkillWorkbench } = await import("@/pages/skills/workbench");
type Skill = import("@/services/api/skills").Skill;
type SkillPackageFile = import("@/services/api/skills").SkillPackageFile;
type SaveSkillFilesResult = import("@/services/api/skills").SaveSkillFilesResult;

function makeSkill(patch: Partial<Skill> = {}): Skill {
    return {
        skillId: "skill-1",
        skillName: "镜头脚本技能",
        description: "测试简介",
        instruction: "# 初始正文",
        versionId: "v1",
        version: "1",
        contentHash: "hash-1",
        fileCount: 1,
        totalBytes: 30,
        sourceType: "markdown",
        sourceUrl: "",
        sourceRef: "main",
        sourceSubdir: "",
        sourceCommit: "",
        syncStatus: "synced",
        autoUpdate: false,
        status: 1,
        markdownUrl: "",
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
        source: 0,
        tag: "drama",
        sortWeight: 0,
        isPrivate: false,
        likeCount: 0,
        isLike: false,
        ownerUid: "author-1",
        effectiveUser: { name: "作者", avatarUrl: "", uid: "author-1" },
        originalSkillId: null,
        showcaseMedia: [],
        addedCount: 1,
        isTest: false,
        extraInfo: "",
        isAdded: true,
        isOwner: true,
        ...patch,
    };
}

function envelope<T>(data: T) {
    return { data: { code: 0, data, msg: "ok" }, status: 200, headers: {} };
}

async function flushMicrotasks(rounds = 6) {
    for (let index = 0; index < rounds; index += 1) {
        await Promise.resolve();
    }
}

let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
let requestSpy: ReturnType<typeof spyOn<typeof apiClient, "request">> | null = null;

beforeEach(() => {
    dom.localStorage.clear();
    useUserStore.setState({
        hydrated: true,
        user: { id: "author-1", username: "author", displayName: "Author", role: "user", status: "active" },
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
});

afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    requestSpy?.mockRestore();
    requestSpy = null;
    useUserStore.setState({ hydrated: false, user: null });
});

afterAll(() => {
    dom.happyDOM.abort();
    for (const [key, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
    }
});

describe("SkillWorkbenchRoute 未登录守卫", () => {
    test("未登录直访工作台时直接展示明确未登录引导而非永久加载态，且不发请求", async () => {
        useUserStore.setState({ hydrated: true, user: null });
        let requestCount = 0;
        requestSpy = spyOn(apiClient, "request").mockImplementation((async () => {
            requestCount += 1;
            throw new Error("should not fetch skill when logged out");
        }) as typeof apiClient.request);

        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        try {
            await act(async () => {
                root.render(
                    <QueryClientProvider client={client}>
                        <MemoryRouter initialEntries={["/skills/skill-1/edit"]}>
                            <Routes>
                                <Route path="/skills/:skillId/edit" element={<SkillWorkbenchRoute />} />
                                <Route path="/skills" element={<div>技能库落地页</div>} />
                            </Routes>
                        </MemoryRouter>
                    </QueryClientProvider>,
                );
                await flushMicrotasks();
            });

            expect(requestCount).toBe(0);
            expect(host.querySelector(".workspace-loading-state")).toBeNull();
            expect(host.textContent).toContain("需要登录");
            expect(host.textContent).toContain("返回技能库");

            const backBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.includes("返回技能库"))!;
            await act(async () => {
                backBtn.click();
                await flushMicrotasks();
            });
            expect(host.textContent).toContain("技能库落地页");
        } finally {
            client.clear();
        }
    });
});

describe("SkillsPage 详情竞态与建分类防重入", () => {
    test("openSkill 递增请求序号守卫阻止过期响应覆盖当前技能或重弹已关闭弹窗", async () => {
        const skillA = makeSkill({ skillId: "skill-a", skillName: "技能A", instruction: "" });
        const skillB = makeSkill({ skillId: "skill-b", skillName: "技能B", instruction: "" });
        const detailADeferred = deferred<ReturnType<typeof envelope<{ skill: Skill }>>>();
        const detailBDeferred = deferred<ReturnType<typeof envelope<{ skill: Skill }>>>();
        const file: SkillPackageFile = { path: "SKILL.md", kind: "markdown", mimeType: "text/markdown", size: 20, sha256: "h" };

        requestSpy = spyOn(apiClient, "request").mockImplementation((async (config) => {
            if (config.url?.startsWith("/skills?")) return envelope({ skills: [skillA, skillB], totalCount: 2, hasMore: false, nextOffset: 0, page: 1, pageSize: 20, categories: [] });
            if (config.url === "/skills/curation") return envelope({ enabled: false, revision: 0, categories: [], assignments: [] });
            if (config.url === "/skills/library-categories") return envelope({ categories: [], totalCount: 2, uncategorizedCount: 2 });
            if (config.url === "/skills/skill-a") return detailADeferred.promise;
            if (config.url === "/skills/skill-b") return detailBDeferred.promise;
            if (config.url?.endsWith("/files")) return envelope({ files: [file] });
            if (config.url?.endsWith("/file")) return envelope({ file: { file, content: "# 正文", binary: false } });
            throw new Error(`Unexpected request: ${config.method} ${config.url}`);
        }) as typeof apiClient.request);

        await act(async () => {
            root.render(
                <MemoryRouter initialEntries={["/skills"]}>
                    <App>
                        <SkillsPage />
                    </App>
                </MemoryRouter>,
            );
            await flushMicrotasks();
        });

        const btnA = host.querySelector<HTMLButtonElement>('button[title="技能A"]')!;
        const btnB = host.querySelector<HTMLButtonElement>('button[title="技能B"]')!;

        await act(async () => {
            btnA.click();
            btnB.click();
            await flushMicrotasks();
        });
        await act(async () => {
            detailBDeferred.resolve(envelope({ skill: { ...skillB, description: "技能B最新说明", instruction: "# B正文" } }));
            await flushMicrotasks();
        });
        expect(document.body.textContent).toContain("技能B最新说明");

        // A 晚返回且失败，也不得覆盖或关掉 B
        await act(async () => {
            detailADeferred.reject(new Error("late failure"));
            await flushMicrotasks();
        });
        expect(document.body.textContent).toContain("技能B最新说明");
        expect(document.querySelector(".skill-package-shell")).not.toBeNull();

        // 关闭弹窗后，再次点 A 并在返回前关闭，晚到的响应不得重弹弹窗
        const closeBtn = document.querySelector<HTMLButtonElement>(".ant-modal-close")!;
        await act(async () => {
            closeBtn.click();
            await flushMicrotasks();
        });
        const lateA = deferred<ReturnType<typeof envelope<{ skill: Skill }>>>();
        requestSpy.mockImplementation((async (config) => {
            if (config.url === "/skills/skill-a") return lateA.promise;
            if (config.url?.endsWith("/files")) return envelope({ files: [file] });
            if (config.url?.endsWith("/file")) return envelope({ file: { file, content: "# 正文", binary: false } });
            return envelope({ skills: [skillA, skillB], totalCount: 2, hasMore: false, nextOffset: 0, page: 1, pageSize: 20, categories: [] });
        }) as typeof apiClient.request);
        await act(async () => {
            btnA.click();
            await flushMicrotasks();
        });
        const closeBtn2 = document.querySelector<HTMLButtonElement>(".ant-modal-close")!;
        await act(async () => {
            closeBtn2.click();
            await flushMicrotasks();
        });
        await act(async () => {
            lateA.resolve(envelope({ skill: { ...skillA, description: "不应重弹的技能A详情", instruction: "# A正文" } }));
            await flushMicrotasks();
        });
        const skillModal = document.querySelector(".ant-modal");
        expect(skillModal === null || skillModal.className.includes("ant-zoom-leave")).toBe(true);
        expect(document.body.textContent).not.toContain("不应重弹的技能A详情");
    });

    test("saveLibraryCategory 连按回车不重复发起创建请求", async () => {
        const createDeferred = deferred<ReturnType<typeof envelope<{ category: { id: string; name: string; scope: "personal"; count: number } }>>>();
        let createCalls = 0;

        requestSpy = spyOn(apiClient, "request").mockImplementation((async (config) => {
            if (config.url?.startsWith("/skills?")) return envelope({ skills: [], totalCount: 0, hasMore: false, nextOffset: 0, page: 1, pageSize: 20, categories: [] });
            if (config.url === "/skills/curation") return envelope({ enabled: false, revision: 0, categories: [], assignments: [] });
            if (config.url === "/skills/library-categories" && config.method?.toLowerCase() === "get") return envelope({ categories: [], totalCount: 0, uncategorizedCount: 0 });
            if (config.url === "/skills/library-categories" && config.method?.toLowerCase() === "post") {
                createCalls += 1;
                return createDeferred.promise;
            }
            throw new Error(`Unexpected request: ${config.method} ${config.url}`);
        }) as typeof apiClient.request);

        await act(async () => {
            root.render(
                <MemoryRouter initialEntries={["/skills"]}>
                    <App>
                        <SkillsPage />
                    </App>
                </MemoryRouter>,
            );
            await flushMicrotasks();
        });

        // 切到「我的技能」以显示「新建技能库分类」按钮
        const mineBtn = Array.from(host.querySelectorAll<HTMLButtonElement>(".skills-rail-item")).find((button) => button.textContent?.includes("我的技能"))!;
        await act(async () => {
            mineBtn.click();
            await flushMicrotasks();
        });

        const addCatBtn = host.querySelector<HTMLButtonElement>('button[aria-label="新建技能库分类"]')!;
        await act(async () => {
            addCatBtn.click();
            await flushMicrotasks();
        });

        const input = document.querySelector<HTMLInputElement>("#skills-library-category-name")!;
        expect(input).not.toBeNull();
        const nativeSetter = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")?.set;
        await act(async () => {
            nativeSetter?.call(input, "镜头分镜");
            input.dispatchEvent(new dom.Event("input", { bubbles: true }));
            await flushMicrotasks();
        });

        // 连续两次回车：第二次必须被 categorySavingRef 拦截
        await act(async () => {
            input.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Enter", keyCode: 13, bubbles: true }));
            input.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Enter", keyCode: 13, bubbles: true }));
            await flushMicrotasks();
        });

        expect(createCalls).toBe(1);
        expect(input.disabled).toBe(true);

        await act(async () => {
            createDeferred.resolve(envelope({ category: { id: "cat-1", name: "镜头分镜", scope: "personal", count: 0 } }));
            await flushMicrotasks();
        });
    });
});

describe("SkillWorkbench 连续 Cmd+S 防重入与保存期编辑锁定", () => {
    test("连续触发 Cmd+S 只发一次保存请求，且保存期间锁定返回按钮、资源管理器变更与编辑器只读", async () => {
        const baseSkill = makeSkill({ skillId: "wb-1", versionId: "v1", version: "1", sourceType: "markdown", isOwner: true });
        const baseFile: SkillPackageFile = { path: "SKILL.md", kind: "markdown", mimeType: "text/markdown", size: 12, sha256: "h1" };
        const saveDeferred = deferred<SaveSkillFilesResult>();
        let saveCalls = 0;

        const api = {
            getSkill: async () => ({ skill: baseSkill }),
            listFiles: async () => ({ files: [baseFile] }),
            getFile: async () => ({ file: { file: baseFile, content: "# 初始内容", binary: false } }),
            saveFiles: async () => {
                saveCalls += 1;
                return saveDeferred.promise;
            },
            rawURL: () => "/raw/SKILL.md",
        };

        const router = createMemoryRouter(
            [
                { path: "/skills/:skillId/edit", element: <SkillWorkbench skillId="wb-1" api={api} back={{ to: "/skills", label: "技能库" }} /> },
                { path: "/skills", element: <div>技能库主页</div> },
            ],
            { initialEntries: ["/skills/wb-1/edit"] },
        );

        await act(async () => {
            root.render(
                <App>
                    <RouterProvider router={router} />
                </App>,
            );
            await flushMicrotasks(8);
        });

        // 新建一个文件制造未保存修改（不依赖 CodeMirror 键盘模拟即可稳定制造 dirty）
        const newFileBtn = host.querySelector<HTMLButtonElement>('button[aria-label="新建文件"]')!;
        expect(newFileBtn).not.toBeNull();
        await act(async () => {
            newFileBtn.click();
            await flushMicrotasks();
        });

        const inlineInput = host.querySelector<HTMLInputElement>('input[aria-label="新文件名称"]')!;
        expect(inlineInput).not.toBeNull();
        const nativeSetter = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")?.set;
        await act(async () => {
            nativeSetter?.call(inlineInput, "notes.md");
            inlineInput.dispatchEvent(new dom.Event("input", { bubbles: true }));
            inlineInput.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
            await flushMicrotasks();
        });

        // 触发两次连续 Cmd+S / Ctrl+S
        const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
        await act(async () => {
            dom.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "s", metaKey: isMac, ctrlKey: !isMac, bubbles: true, cancelable: true }));
            dom.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "s", metaKey: isMac, ctrlKey: !isMac, bubbles: true, cancelable: true }));
            await flushMicrotasks();
        });

        expect(saveCalls).toBe(1);

        // 保存飞行期：返回按钮 disabled、资源管理器的新建按钮隐藏、编辑器 contenteditable=false
        const backBtn = host.querySelector<HTMLButtonElement>(".skill-wb-back")!;
        expect(backBtn.disabled).toBe(true);
        expect(host.querySelector('button[aria-label="新建文件"]')).toBeNull();
        const cmContent = host.querySelector<HTMLElement>(".cm-content");
        if (cmContent) {
            expect(cmContent.getAttribute("contenteditable")).toBe("false");
        }

        // 保存完成后恢复
        const savedSkill = { ...baseSkill, versionId: "v2", version: "2" };
        const savedFiles: SkillPackageFile[] = [baseFile, { path: "notes.md", kind: "markdown", mimeType: "text/markdown", size: 0, sha256: "h2" }];
        await act(async () => {
            saveDeferred.resolve({ skill: savedSkill, files: savedFiles, changed: true });
            await flushMicrotasks(8);
        });

        expect(host.querySelector<HTMLButtonElement>(".skill-wb-back")!.disabled).toBe(false);
        expect(host.querySelector('button[aria-label="新建文件"]')).not.toBeNull();
    });
});

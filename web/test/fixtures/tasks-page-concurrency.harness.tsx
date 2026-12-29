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

const dom = new Window({ url: "https://tasks.example.com/tasks" });
if (!dom.navigator.locks) {
    Object.defineProperty(dom.navigator, "locks", {
        configurable: true,
        value: { request: async (_name: string, fn: () => unknown) => fn() },
    });
}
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
    HTMLTextAreaElement: dom.HTMLTextAreaElement,
    Element: dom.Element,
    Node: dom.Node,
    SVGElement: dom.SVGElement,
    ShadowRoot: dom.ShadowRoot,
    Event: dom.Event,
    CustomEvent: dom.CustomEvent,
    MouseEvent: dom.MouseEvent,
    KeyboardEvent: dom.KeyboardEvent,
    MutationObserver: dom.MutationObserver,
    ResizeObserver: dom.ResizeObserver,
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
const { MemoryRouter } = await import("react-router");
const { App } = await import("antd");
const { apiClient } = await import("@/services/api/request");
const { CONTENT_MODERATION_ERROR_CODE } = await import("@/lib/generation-error");
const { useUserStore } = await import("@/stores/use-user-store");
const { default: TasksPage, reconcileTaskSummaries } = await import("@/pages/tasks");
type GenerationTask = import("@/services/api/task-center").GenerationTask;

function makeTask(patch: Partial<GenerationTask> = {}): GenerationTask {
    return {
        id: "task-1",
        type: "video_text_to_video",
        status: "failed",
        prompt: "测试任务",
        attempts: 1,
        createdAt: "2026-12-01T08:00:00.000Z",
        updatedAt: "2026-12-01T08:01:00.000Z",
        ...patch,
    };
}

function envelope<T>(data: T) {
    return { data: { code: 0, data, msg: "ok" }, status: 200, headers: {} };
}

async function flushMicrotasks(rounds = 4) {
    for (let index = 0; index < rounds; index += 1) {
        await Promise.resolve();
    }
}

let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
let requestSpy: ReturnType<typeof spyOn<typeof apiClient, "request">> | null = null;

async function renderTasksPage() {
    await act(async () => {
        root.render(
            <MemoryRouter initialEntries={["/tasks"]}>
                <App>
                    <TasksPage />
                </App>
            </MemoryRouter>,
        );
        await flushMicrotasks();
    });
}

beforeEach(() => {
    dom.localStorage.clear();
    useUserStore.setState({
        hydrated: true,
        user: { id: "u-1", username: "tester", displayName: "Tester", role: "user", status: "active" },
        features: { ...useUserStore.getState().features, shortDramaEnabled: false },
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

describe("reconcileTaskSummaries", () => {
    test("后端删空或删减任务后立即返回新列表，不再滞留旧条目", () => {
        const a = makeTask({ id: "a", updatedAt: "2026-12-01T08:01:00.000Z" });
        const b = makeTask({ id: "b", updatedAt: "2026-12-01T08:02:00.000Z" });
        const current = [a, b];

        expect(reconcileTaskSummaries(current, [])).toEqual([]);
        expect(reconcileTaskSummaries(current, [{ ...a }])).toEqual([a]);
        expect(reconcileTaskSummaries(current, [{ ...a }, { ...b }])).toBe(current);
    });
});

describe("TasksPage R3 并发与重试修复", () => {
    test("不同画布同名时，整组重试只提交所选画布的任务", async () => {
        dom.localStorage.setItem("task-center-group.u-1", "1");
        const tasks = [makeTask({ id: "first", projectId: "removed-a", updatedAt: "2026-12-01T08:02:00.000Z" }), makeTask({ id: "second", projectId: "removed-b" })];
        const submissions: string[] = [];
        requestSpy = spyOn(apiClient, "request").mockImplementation((async (config) => {
            if (config.url === "/tasks") return envelope(tasks);
            const task = tasks.find((item) => config.url === `/tasks/${item.id}` || config.url === `/tasks/${item.id}/retry`)!;
            if (config.url?.endsWith("/retry")) {
                submissions.push(task.id);
                return envelope({ ...task, status: "queued" });
            }
            return envelope(task);
        }) as typeof apiClient.request);
        await renderTasksPage();
        const retryButtons = host.querySelectorAll<HTMLButtonElement>(".task-center-group-retry");
        await act(async () => {
            retryButtons[0].click();
            await flushMicrotasks();
        });
        expect(submissions).toEqual(["first"]);
        expect(retryButtons).toHaveLength(2);
    });

    test("点击重试保存后即使检查点已失效也不能提交重新生成", async () => {
        const task = makeTask({ id: "media", canRecoverMedia: true, mediaStage: "download" });
        const submissions: string[] = [];
        requestSpy = spyOn(apiClient, "request").mockImplementation((async (config) => {
            if (config.url === "/tasks") return envelope([task]);
            if (config.url === "/tasks/media") return envelope({ ...task, canRecoverMedia: false });
            submissions.push(config.url!);
            throw new Error("该任务没有可恢复的作品，请先核对上游结果");
        }) as typeof apiClient.request);
        await renderTasksPage();
        await act(async () => {
            host.querySelector<HTMLButtonElement>('button[aria-label="重试保存"]')!.click();
            await flushMicrotasks();
        });
        expect(submissions).toEqual(["/tasks/media/recover-media"]);
    });

    test("失效检查点（mediaStage 有值但 canRecoverMedia 为 false）走 retry 而非 recover-media，且快速连点防重入", async () => {
        const staleCheckpointTask = makeTask({ id: "stale-1", status: "failed", mediaStage: "local_save", canRecoverMedia: false, prompt: "失效检查点任务" });
        const recoverableTask = makeTask({ id: "recover-1", status: "failed", mediaStage: "local_save", canRecoverMedia: true, prompt: "可恢复任务" });
        const queryDeferred = deferred<ReturnType<typeof envelope<GenerationTask>>>();
        const calls: string[] = [];

        requestSpy = spyOn(apiClient, "request").mockImplementation((async (config) => {
            const key = `${(config.method || "get").toUpperCase()} ${config.url}`;
            calls.push(key);
            if (config.url === "/tasks" && config.method?.toLowerCase() === "get") return envelope([staleCheckpointTask, recoverableTask]);
            if (config.url === "/tasks/stale-1" && config.method?.toLowerCase() === "get") return queryDeferred.promise;
            if (config.url === "/tasks/stale-1/retry") return envelope({ ...staleCheckpointTask, status: "queued" });
            if (config.url === "/tasks/recover-1" && config.method?.toLowerCase() === "get") return envelope(recoverableTask);
            if (config.url === "/tasks/recover-1/recover-media") return envelope({ ...recoverableTask, status: "queued" });
            throw new Error(`Unexpected request: ${key}`);
        }) as typeof apiClient.request);

        await renderTasksPage();

        const retryBtn = host.querySelector<HTMLButtonElement>('button[aria-label="重试任务"]')!;
        expect(retryBtn).not.toBeNull();

        // 同步连点两次：第二次应被 actingIdRef 拦截，不会发起第二次 GET /tasks/stale-1
        await act(async () => {
            retryBtn.click();
            retryBtn.click();
            await flushMicrotasks();
        });
        expect(calls.filter((item) => item === "GET /tasks/stale-1")).toHaveLength(1);

        await act(async () => {
            queryDeferred.resolve(envelope(staleCheckpointTask));
            await flushMicrotasks();
        });

        expect(calls).toContain("POST /tasks/stale-1/retry");
        expect(calls).not.toContain("POST /tasks/stale-1/recover-media");

        // 切回全部再测 canRecoverMedia=true 走 recover-media
        const allTab = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.includes("全部"));
        await act(async () => {
            allTab?.click();
            await flushMicrotasks();
        });
        const recoverBtn = host.querySelector<HTMLButtonElement>('button[aria-label="重试保存"]')!;
        expect(recoverBtn).not.toBeNull();
        await act(async () => {
            recoverBtn.click();
            await flushMicrotasks();
        });
        expect(calls).toContain("POST /tasks/recover-1/recover-media");
    });

    test("整组重试跳过内容审核失败任务并防连点重入", async () => {
        dom.localStorage.setItem("task-center-group.u-1", "1");
        const okRetry = makeTask({ id: "g-ok", status: "failed", prompt: "普通失败", error: "网络超时" });
        const blocked = makeTask({ id: "g-mod", status: "failed", prompt: "审核失败", errorCode: CONTENT_MODERATION_ERROR_CODE });
        const queryDeferred = deferred<ReturnType<typeof envelope<GenerationTask>>>();
        const calls: string[] = [];

        requestSpy = spyOn(apiClient, "request").mockImplementation((async (config) => {
            const key = `${(config.method || "get").toUpperCase()} ${config.url}`;
            calls.push(key);
            if (config.url === "/tasks" && config.method?.toLowerCase() === "get") return envelope([okRetry, blocked]);
            if (config.url === "/tasks/g-ok" && config.method?.toLowerCase() === "get") return queryDeferred.promise;
            if (config.url === "/tasks/g-ok/retry") return envelope({ ...okRetry, status: "queued" });
            throw new Error(`Unexpected request: ${key}`);
        }) as typeof apiClient.request);

        await renderTasksPage();

        const groupRetryBtn = host.querySelector<HTMLButtonElement>(".task-center-group-retry")!;
        expect(groupRetryBtn).not.toBeNull();

        await act(async () => {
            groupRetryBtn.click();
            groupRetryBtn.click();
            await flushMicrotasks();
        });
        expect(calls.filter((item) => item === "GET /tasks/g-ok")).toHaveLength(1);
        expect(calls.some((item) => item.includes("g-mod"))).toBe(false);

        await act(async () => {
            queryDeferred.resolve(envelope(okRetry));
            await flushMicrotasks();
        });
        expect(calls).toContain("POST /tasks/g-ok/retry");
        expect(calls.some((item) => item.includes("g-mod"))).toBe(false);
    });

    test("详情弹窗快速切换与关闭后，晚到的旧响应不覆盖新任务也不重弹已关闭弹窗", async () => {
        const taskA = makeTask({ id: "detail-a", status: "succeeded", prompt: "任务A摘要" });
        const taskB = makeTask({ id: "detail-b", status: "succeeded", prompt: "任务B摘要" });
        const detailADeferred = deferred<ReturnType<typeof envelope<GenerationTask>>>();
        const detailBDeferred = deferred<ReturnType<typeof envelope<GenerationTask>>>();

        requestSpy = spyOn(apiClient, "request").mockImplementation((async (config) => {
            if (config.url === "/tasks" && config.method?.toLowerCase() === "get") return envelope([taskA, taskB]);
            if (config.url === "/tasks/detail-a") return detailADeferred.promise;
            if (config.url === "/tasks/detail-b") return detailBDeferred.promise;
            if (config.url === "/tasks/detail-a/logs" || config.url === "/tasks/detail-b/logs") return envelope([]);
            throw new Error(`Unexpected request: ${config.method} ${config.url}`);
        }) as typeof apiClient.request);

        await renderTasksPage();

        const titleButtons = Array.from(host.querySelectorAll<HTMLButtonElement>(".task-center-row-title"));
        const btnA = titleButtons.find((button) => button.textContent?.includes("任务A摘要"))!;
        const btnB = titleButtons.find((button) => button.textContent?.includes("任务B摘要"))!;

        // 先点 A（慢），再点 B（快），然后让 B 先返回、A 晚返回
        await act(async () => {
            btnA.click();
            btnB.click();
            await flushMicrotasks();
        });
        await act(async () => {
            detailBDeferred.resolve(envelope({ ...taskB, prompt: "任务B完整详情" }));
            await flushMicrotasks();
        });
        expect(document.body.textContent).toContain("任务B完整详情");

        await act(async () => {
            detailADeferred.resolve(envelope({ ...taskA, prompt: "任务A过期详情" }));
            await flushMicrotasks();
        });
        expect(document.body.textContent).toContain("任务B完整详情");
        expect(document.body.textContent).not.toContain("任务A过期详情");

        // 关闭弹窗后，再次点 A 并在返回前立即关闭，A 返回后不得重弹弹窗
        const closeBtn = document.querySelector<HTMLButtonElement>(".task-detail-close")!;
        await act(async () => {
            closeBtn.click();
            await flushMicrotasks();
        });
        const lateDetailA = deferred<ReturnType<typeof envelope<GenerationTask>>>();
        requestSpy.mockImplementation((async (config) => {
            if (config.url === "/tasks/detail-a") return lateDetailA.promise;
            if (config.url === "/tasks/detail-a/logs") return envelope([]);
            return envelope([taskA, taskB]);
        }) as typeof apiClient.request);

        await act(async () => {
            btnA.click();
            await flushMicrotasks();
        });
        const closeBtn2 = document.querySelector<HTMLButtonElement>(".task-detail-close")!;
        await act(async () => {
            closeBtn2.click();
            await flushMicrotasks();
        });
        await act(async () => {
            lateDetailA.resolve(envelope({ ...taskA, prompt: "不应重弹的详情A" }));
            await flushMicrotasks();
        });
        const modalAfterLate = document.querySelector(".task-detail-modal-root .ant-modal");
        expect(modalAfterLate === null || modalAfterLate.className.includes("ant-zoom-leave")).toBe(true);
        expect(document.body.textContent).not.toContain("不应重弹的详情A");
    });

    test("新建任务提交防双击，且创建中阻止关闭弹窗", async () => {
        const createDeferred = deferred<ReturnType<typeof envelope<GenerationTask>>>();
        let createCalls = 0;

        requestSpy = spyOn(apiClient, "request").mockImplementation((async (config) => {
            if (config.url === "/tasks" && config.method?.toLowerCase() === "get") return envelope([]);
            if (config.url === "/tasks" && config.method?.toLowerCase() === "post") {
                createCalls += 1;
                return createDeferred.promise;
            }
            throw new Error(`Unexpected request: ${config.method} ${config.url}`);
        }) as typeof apiClient.request);

        await renderTasksPage();

        // 打开新建任务弹窗（operation 改成 compare_versions 避免校验外部 AI 配置）
        const newTaskBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.includes("新建任务"))!;
        await act(async () => {
            newTaskBtn.click();
            await flushMicrotasks();
        });

        // 填入 prompt；给 effectiveConfig 配最小可用 video 模型
        const { useConfigStore } = await import("@/stores/use-config-store");
        const prevConfig = useConfigStore.getState();
        useConfigStore.setState({ isAiConfigReady: () => true });
        try {
            const textarea = document.querySelector<HTMLTextAreaElement>("textarea")!;
            expect(textarea).not.toBeNull();
            const nativeSetter = Object.getOwnPropertyDescriptor(dom.HTMLTextAreaElement.prototype, "value")?.set;
            await act(async () => {
                nativeSetter?.call(textarea, "生成一个镜头推进的视频");
                textarea.dispatchEvent(new dom.Event("input", { bubbles: true }));
                await flushMicrotasks();
            });

            const modalButtons = Array.from(document.querySelectorAll<HTMLButtonElement>(".ant-modal-footer button"));
            const okBtn = modalButtons.find((button) => button.textContent?.includes("创建任务"))!;
            const cancelBtn = modalButtons.find((button) => button.textContent?.includes("取") || button.textContent?.includes("Cancel"))!;

            // 在 validateFields 完成前连续双击确定按钮
            await act(async () => {
                okBtn.click();
                okBtn.click();
                await flushMicrotasks(8);
            });

            expect(createCalls).toBe(1);
            expect(cancelBtn.disabled).toBe(true);

            // 创建中尝试点取消不能关闭弹窗
            await act(async () => {
                cancelBtn.click();
                await flushMicrotasks();
            });
            expect(document.querySelector(".ant-modal")).not.toBeNull();

            await act(async () => {
                createDeferred.resolve(envelope(makeTask({ id: "created-1", status: "queued", prompt: "生成一个镜头推进的视频" })));
                await flushMicrotasks(8);
            });
        } finally {
            useConfigStore.setState(prevConfig);
        }
    });

    test("页面可见性切回前递增 pollEpochRef 并取消旧 timer，杜绝并行轮询链泄漏", async () => {
        const listDeferreds: Array<Deferred<ReturnType<typeof envelope<GenerationTask[]>>>> = [];
        const activePollTimers = new Set<number>();
        const origSetTimeout = dom.setTimeout.bind(dom);
        const origClearTimeout = dom.clearTimeout.bind(dom);
        let nextTimerId = 100_000;
        const setTimeoutSpy = spyOn(dom, "setTimeout").mockImplementation(((cb: TimerHandler, delay?: number, ...args: unknown[]) => {
            if (typeof delay === "number" && delay >= 10_000) {
                const id = ++nextTimerId;
                activePollTimers.add(id);
                return id as unknown as ReturnType<typeof setTimeout>;
            }
            return origSetTimeout(cb, delay, ...args);
        }) as typeof dom.setTimeout);
        const clearTimeoutSpy = spyOn(dom, "clearTimeout").mockImplementation(((id?: number) => {
            if (typeof id === "number" && activePollTimers.has(id)) {
                activePollTimers.delete(id);
                return;
            }
            origClearTimeout(id);
        }) as typeof dom.clearTimeout);

        requestSpy = spyOn(apiClient, "request").mockImplementation((async (config) => {
            if (config.url === "/tasks" && config.method?.toLowerCase() === "get") {
                const next = deferred<ReturnType<typeof envelope<GenerationTask[]>>>();
                listDeferreds.push(next);
                return next.promise;
            }
            throw new Error(`Unexpected request: ${config.method} ${config.url}`);
        }) as typeof apiClient.request);

        try {
            await act(async () => {
                root.render(
                    <MemoryRouter initialEntries={["/tasks"]}>
                        <App>
                            <TasksPage />
                        </App>
                    </MemoryRouter>,
                );
                await flushMicrotasks();
            });
            expect(listDeferreds).toHaveLength(1);

            // 首次轮询尚未返回，连续触发两次切回可见
            Object.defineProperty(document, "hidden", { configurable: true, value: false });
            await act(async () => {
                document.dispatchEvent(new dom.Event("visibilitychange"));
                document.dispatchEvent(new dom.Event("visibilitychange"));
                await flushMicrotasks();
            });
            expect(listDeferreds).toHaveLength(3);

            // 最新请求最先到，之前的两个请求不得覆盖它或另起轮询。
            await act(async () => {
                listDeferreds[2].resolve(envelope([makeTask({ prompt: "最新轮询" })]));
                await flushMicrotasks();
                listDeferreds[1].resolve(envelope([]));
                listDeferreds[0].resolve(envelope([]));
                await flushMicrotasks();
            });
            expect(activePollTimers.size).toBe(1);
            expect(host.textContent).toContain("最新轮询");
        } finally {
            setTimeoutSpy.mockRestore();
            clearTimeoutSpy.mockRestore();
        }
    });
});

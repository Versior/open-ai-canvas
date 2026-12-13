import { afterAll, afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import "fake-indexeddb/auto";
import type { StudioProduct } from "@/lib/ecommerce-studio/types";
import type { CreateTaskInput, GenerationTask } from "@/services/api/task-center";

const dom = new Window({ url: "http://localhost:3000/studio", settings: { disableCSSFileLoading: true, disableJavaScriptFileLoading: true, disableComputedStyleRendering: true } });
for (const key of [
    "document",
    "navigator",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLAnchorElement",
    "Element",
    "SVGElement",
    "ShadowRoot",
    "Node",
    "CustomEvent",
    "Event",
    "MutationObserver",
    "ResizeObserver",
    "getComputedStyle",
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "localStorage",
    "sessionStorage",
] as const) {
    const value = dom[key];
    Object.defineProperty(globalThis, key, {
        configurable: true,
        value: typeof value === "function" && ["getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"].includes(key) ? value.bind(dom) : value,
    });
}
Object.defineProperty(globalThis, "window", { configurable: true, value: dom });
Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { configurable: true, value: true });
Object.defineProperty(dom.navigator, "locks", { configurable: true, value: { request: async (_name: string, callback: () => unknown) => callback() } });

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { http } = await import("@/services/api/request");
const { useConfigStore, createModelChannel, defaultConfig } = await import("@/stores/use-config-store");
const { useUserStore } = await import("@/stores/use-user-store");
const { setActiveUserScope } = await import("@/lib/user-scope");
const { createStudioProduct, normalizeStudioProduct } = await import("@/lib/ecommerce-studio/product");
const { createStudioRun } = await import("@/lib/ecommerce-studio/runs");
const { useStudioRunner } = await import("@/pages/ecommerce-studio/use-studio-runner");
const { useStudioStore } = await import("@/pages/ecommerce-studio/use-studio-store");
const { mockEcommerceImageDelivery } = await import("../helpers/ecommerce-media-fixture");
const studioApi = await import("@/services/api/ecommerce-studio");
const taskApi = await import("@/services/api/task-center");

const imageModel = "fixture::gpt-image-1";
const channel = createModelChannel({
    id: "fixture",
    scope: "system",
    models: ["gpt-image-1"],
    modelCosts: [{ model: "gpt-image-1", capability: "image", protocol: "openai-image", billingMode: "fixed_request", unitPriceMicrocredits: 1_000_000 }],
});
const config = { ...defaultConfig, channels: [channel], model: imageModel, imageModel, imageModels: [imageModel] };
const now = "2026-01-01T00:00:00Z";
const store = useStudioStore.getState;

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const originalLimits = useUserStore.getState().runtimeLimits;

function makeProduct(id: string, count = 2) {
    const product = createStudioProduct(id, now);
    product.name = id;
    product.brief.count = count;
    product.photos.push({ id: `${id}-photo`, resourceId: `${id}-photo`, url: "", view: "front", truth: true, addedAt: now });
    return product;
}

function runningTask(id: string): GenerationTask {
    return {
        id,
        projectId: "",
        type: "canvas_image",
        status: "running",
        prompt: "",
        attempts: 1,
        createdAt: now,
        updatedAt: now,
    };
}

function cancelledTask(id: string): GenerationTask {
    return {
        ...runningTask(id),
        status: "cancelled",
    };
}

beforeEach(() => {
    const scope = crypto.randomUUID();
    setActiveUserScope(scope);
    useUserStore.setState({
        user: { id: scope, username: "fixture", displayName: "测试", role: "user", status: "active" },
        runtimeLimits: { ...originalLimits, activeTaskLimit: 4 },
    });
    useConfigStore.setState({ config });
    mockEcommerceImageDelivery();
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
});

afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    useUserStore.setState({ runtimeLimits: originalLimits });
    mock.restore();
});

afterAll(() => dom.happyDOM.abort());

async function settle(ms = 30) {
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, ms));
    });
}

test("deleting a product aborts queued and in-flight submissions and cancels late backend tasks without reviving running", async () => {
    const product = makeProduct("delete-inflight", 2);
    const run = createStudioRun(product, () => crypto.randomUUID());
    product.runs.push(run);

    const persisted = new Map<string, StudioProduct>([[product.id, normalizeStudioProduct(structuredClone(product))!]]);

    spyOn(studioApi, "getStudioWorkspace").mockImplementation(async () => ({
        revision: 1,
        products: [...persisted.values()].map((item) => normalizeStudioProduct(structuredClone(item))!),
    }));
    spyOn(studioApi, "saveStudioProduct").mockImplementation(async (updated, revision) => {
        const next = normalizeStudioProduct(structuredClone({ ...updated, revision: revision + 1 }))!;
        persisted.set(next.id, next);
        return { revision: next.revision, product: next };
    });
    spyOn(studioApi, "deleteStudioProduct").mockImplementation(async (id) => {
        persisted.delete(id);
    });

    const firstTask = Promise.withResolvers<GenerationTask>();
    const createdAttempts: string[] = [];
    const cancelledTaskIds: string[] = [];

    spyOn(http, "post").mockImplementation(async <T,>(path: string, body?: unknown) => {
        if (path === "/tasks") {
            const input = body as CreateTaskInput;
            createdAttempts.push(input.idempotencyKey || "");
            return (await firstTask.promise) as T;
        }
        const cancelMatch = /^\/tasks\/([^/]+)\/cancel$/.exec(path);
        if (cancelMatch) {
            const taskId = decodeURIComponent(cancelMatch[1]);
            cancelledTaskIds.push(taskId);
            return cancelledTask(taskId) as T;
        }
        throw new Error(`unexpected post ${path}`);
    });
    const waitSpy = spyOn(taskApi, "waitForGenerationTask").mockRejectedValue(new Error("已删除商品的晚到任务不应进入监听"));

    await store().load(true);
    let runner!: ReturnType<typeof useStudioRunner>;
    function RunnerProbe() {
        runner = useStudioRunner();
        return null;
    }
    await act(async () => root.render(<RunnerProbe />));

    // 两张图并发进入 submit，第 1 张已发 /tasks 挂起，第 2 张排在 serializeSubmit 后面等待。
    await act(async () => {
        await runner.rerun(product.id, { runId: run.id }, [run.shots[0].id, run.shots[1].id], imageModel);
    });
    await settle();
    expect(createdAttempts).toHaveLength(1);

    // 在途提交期间删除商品：应同步中止两条 submission，阻止第 2 张发起 /tasks。
    await act(async () => {
        await store().remove(product.id);
    });
    expect(store().products.some((item) => item.id === product.id)).toBe(false);

    // 即使第 1 张在途 /tasks 稍后才拿到服务端响应，也必须立即调用 cancelGenerationTask 止损且不写回、不监听。
    firstTask.resolve(runningTask("task-after-delete"));
    await settle();

    expect(createdAttempts).toHaveLength(1);
    expect(cancelledTaskIds).toEqual(["task-after-delete"]);
    expect(waitSpy).not.toHaveBeenCalled();
    expect(store().products.some((item) => item.id === product.id)).toBe(false);
});

test("cancelGroup during in-flight submit cancels late backend task and never revives attempt back to running", async () => {
    const product = makeProduct("cancel-inflight", 2);
    const run = createStudioRun(product, () => crypto.randomUUID());
    product.runs.push(run);

    const persisted = new Map<string, StudioProduct>([[product.id, normalizeStudioProduct(structuredClone(product))!]]);

    spyOn(studioApi, "getStudioWorkspace").mockImplementation(async () => ({
        revision: 1,
        products: [...persisted.values()].map((item) => normalizeStudioProduct(structuredClone(item))!),
    }));
    spyOn(studioApi, "saveStudioProduct").mockImplementation(async (updated, revision) => {
        const next = normalizeStudioProduct(structuredClone({ ...updated, revision: revision + 1 }))!;
        persisted.set(next.id, next);
        return { revision: next.revision, product: next };
    });

    const firstTask = Promise.withResolvers<GenerationTask>();
    const createdAttempts: string[] = [];
    const cancelledTaskIds: string[] = [];

    spyOn(http, "post").mockImplementation(async <T,>(path: string, body?: unknown) => {
        if (path === "/tasks") {
            const input = body as CreateTaskInput;
            createdAttempts.push(input.idempotencyKey || "");
            return (await firstTask.promise) as T;
        }
        const cancelMatch = /^\/tasks\/([^/]+)\/cancel$/.exec(path);
        if (cancelMatch) {
            const taskId = decodeURIComponent(cancelMatch[1]);
            cancelledTaskIds.push(taskId);
            return cancelledTask(taskId) as T;
        }
        throw new Error(`unexpected post ${path}`);
    });
    const waitSpy = spyOn(taskApi, "waitForGenerationTask").mockRejectedValue(new Error("已停止生成的晚到任务不应进入监听"));

    await store().load(true);
    let runner!: ReturnType<typeof useStudioRunner>;
    function RunnerProbe() {
        runner = useStudioRunner();
        return null;
    }
    await act(async () => root.render(<RunnerProbe />));

    await act(async () => {
        await runner.rerun(product.id, { runId: run.id }, [run.shots[0].id, run.shots[1].id], imageModel);
    });
    await settle();
    expect(createdAttempts).toHaveLength(1);

    // 用户点击停止生成：此时第 1 张尚未写回 taskId，第 2 张还在排队。
    const stoppedCount = await act(async () => runner.cancelGroup(product.id, { runId: run.id }));
    expect(stoppedCount).toBe(2);

    const latest = () => store().products.find((item) => item.id === product.id)!;
    expect(latest().runs[0].shots.map((shot) => shot.attempts[0]?.status)).toEqual(["cancelled", "cancelled"]);
    expect(cancelledTaskIds).toEqual([]);

    // 在途 /tasks 晚到返回 running 任务：必须立即发后端 cancel，绝不复活为 running，第 2 张也绝不继续提交。
    firstTask.resolve(runningTask("task-after-stop"));
    await settle();

    expect(createdAttempts).toHaveLength(1);
    expect(cancelledTaskIds).toEqual(["task-after-stop"]);
    expect(waitSpy).not.toHaveBeenCalled();
    expect(latest().runs[0].shots.map((shot) => shot.attempts[0]?.status)).toEqual(["cancelled", "cancelled"]);
    expect(latest().runs[0].shots[0].attempts[0]?.taskId).toBeUndefined();
});

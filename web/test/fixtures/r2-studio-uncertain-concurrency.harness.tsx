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
const { ApiError, http } = await import("@/services/api/request");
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

function succeededTask(id: string): GenerationTask {
    return {
        id,
        projectId: "",
        type: "canvas_image",
        status: "succeeded",
        prompt: "",
        attempts: 1,
        createdAt: now,
        updatedAt: now,
        resultJson: JSON.stringify({ images: [{ storageKey: `resource:${id}-out`, url: `/${id}-out.png` }] }),
    };
}

beforeEach(() => {
    const scope = crypto.randomUUID();
    setActiveUserScope(scope);
    useUserStore.setState({
        user: { id: scope, username: "fixture", displayName: "测试", role: "user", status: "active" },
        runtimeLimits: { ...originalLimits, activeTaskLimit: 2 },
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

test("uncertain attempts from network drops do not block another product's image generation while preserving idempotent recovery", async () => {
    const productA = makeProduct("product-a", 2);
    const runA = createStudioRun(productA, () => crypto.randomUUID());
    productA.runs.push(runA);
    const productB = makeProduct("product-b", 2);
    const runB = createStudioRun(productB, () => crypto.randomUUID());
    productB.runs.push(runB);

    const persisted = new Map<string, StudioProduct>([
        [productA.id, normalizeStudioProduct(structuredClone(productA))!],
        [productB.id, normalizeStudioProduct(structuredClone(productB))!],
    ]);

    spyOn(studioApi, "getStudioWorkspace").mockImplementation(async () => ({
        revision: 1,
        products: [...persisted.values()].map((item) => normalizeStudioProduct(structuredClone(item))!),
    }));
    spyOn(studioApi, "saveStudioProduct").mockImplementation(async (updated, revision) => {
        const next = normalizeStudioProduct(structuredClone({ ...updated, revision: revision + 1 }))!;
        persisted.set(next.id, next);
        return { revision: next.revision, product: next };
    });

    let failProductASubmit = true;
    let failProductAWatch = true;
    const submittedByProduct: Record<string, string[]> = { "product-a": [], "product-b": [] };

    spyOn(http, "post").mockImplementation(async <T,>(path: string, body?: unknown) => {
        expect(path).toBe("/tasks");
        const input = body as CreateTaskInput;
        const meta = input.input?.metadata as { studioProductId?: string; studioShotId?: string } | undefined;
        const pid = meta?.studioProductId || "";
        const opId = input.idempotencyKey || "";
        submittedByProduct[pid] = [...(submittedByProduct[pid] || []), opId];

        if (pid === "product-a" && meta?.studioShotId === runA.shots[0].id && failProductASubmit) {
            throw new ApiError("网络断开超时", { status: 408 });
        }
        return {
            ...succeededTask(`task-${pid}-${opId}`),
            status: pid === "product-a" && meta?.studioShotId === runA.shots[1].id && failProductAWatch ? "running" : "succeeded",
        } as T;
    });

    spyOn(taskApi, "waitForGenerationTask").mockImplementation(async (taskId) => {
        if (taskId.startsWith("task-product-a-") && failProductAWatch) {
            throw new Error("SSE 连接断开");
        }
        return succeededTask(taskId);
    });

    await store().load(true);
    let runner!: ReturnType<typeof useStudioRunner>;
    function RunnerProbe() {
        runner = useStudioRunner();
        return null;
    }
    await act(async () => root.render(<RunnerProbe />));

    // Product A 两张图（刚好等于并发上限 activeTaskLimit=2）分别在 submit 与 watch 阶段断网，全部进入 uncertain。
    await act(async () => {
        await runner.rerun(productA.id, { runId: runA.id }, [runA.shots[0].id, runA.shots[1].id], imageModel);
        await new Promise((resolve) => setTimeout(resolve, 30));
    });

    const latestA = () => store().products.find((item) => item.id === productA.id)!;
    const attemptA0 = latestA().runs[0].shots[0].attempts[0];
    const attemptA1 = latestA().runs[0].shots[1].attempts[0];
    expect(attemptA0.status).toBe("submitting");
    expect(attemptA0.error).toContain("待核对");
    expect(attemptA1.status).toBe("running");
    expect(attemptA1.error).toContain("同步中断");

    // 对 Product A 再次 rerun 不会对仍处于 active/uncertain 的镜头重复创建新 attempt。
    const duplicateCount = await act(async () => runner.rerun(productA.id, { runId: runA.id }, [runA.shots[0].id, runA.shots[1].id], imageModel));
    expect(duplicateCount).toBe(0);

    // 切到 Product B 发起出图：即使 Product A 有 2 个 uncertain（等于并发上限），Product B 必须正常提交并成功，不卡死！
    await act(async () => {
        await runner.rerun(productB.id, { runId: runB.id }, [runB.shots[0].id, runB.shots[1].id], imageModel);
        await new Promise((resolve) => setTimeout(resolve, 30));
    });

    const latestB = store().products.find((item) => item.id === productB.id)!;
    expect(submittedByProduct["product-b"]).toHaveLength(2);
    expect(latestB.runs[0].shots.map((shot) => shot.attempts[0]?.status)).toEqual(["succeeded", "succeeded"]);

    // 网络恢复后显式 resume(productA)，原提交用同一 attemptId 幂等接回并成功。
    failProductASubmit = false;
    failProductAWatch = false;
    await act(async () => {
        runner.resume(latestA());
        await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(submittedByProduct["product-a"]).toEqual([attemptA0.id, attemptA1.id, attemptA0.id]);
    expect(latestA().runs[0].shots.map((shot) => shot.attempts[0]?.status)).toEqual(["succeeded", "succeeded"]);
});

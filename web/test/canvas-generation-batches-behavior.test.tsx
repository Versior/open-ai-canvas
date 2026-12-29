import { afterEach, expect, test } from "bun:test";
import React, { act, useMemo, useRef, useState } from "react";
import { reconciler } from "@react-three/fiber";
import { App } from "antd";
import { createCanvasStateWriter } from "../src/lib/canvas/canvas-editor-state";
import { resetGenerationTaskMetadata } from "../src/lib/canvas/canvas-task-state";
import { synchronizeGenerationSpec } from "../src/lib/canvas/generation-contract";
import { useCanvasContentUpdates } from "../src/pages/canvas/use-canvas-content-updates";
import { useCanvasGenerationBatches } from "../src/pages/canvas/use-canvas-generation-batches";
import { useCanvasBatchTable } from "../src/pages/canvas/use-canvas-batch-table";
import { studioDraft } from "../src/lib/canvas/commerce-studio-generation";
import { useCanvasGenerationExecutor } from "../src/pages/canvas/use-canvas-generation-executor";
import { apiClient } from "../src/services/api/request";
import { skillRuntime } from "../src/services/skill-runtime";
import type { CreateTaskInput, GenerationTask } from "../src/services/api/task-center";
import { setActiveUserScope } from "../src/lib/user-scope";
import { useConfigStore } from "../src/stores/use-config-store";
import { useUserStore } from "../src/stores/use-user-store";
import { CanvasNodeType, type CanvasConnection, type CanvasGenerationBatch, type CanvasNodeData } from "../src/types/canvas";
import { createCanvasBatchInputSnapshot } from "../src/lib/canvas/canvas-batch-input-snapshot";
import { batchRowReceipt } from "../src/lib/canvas/canvas-batch-receipt";
import { batchImageTestConfig, confirmBatchImage } from "./helpers/confirmed-batch-image";

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
const originalAct = Object.getOwnPropertyDescriptor(globalThis, "IS_REACT_ACT_ENVIRONMENT");
const originalUseApp = App.useApp;
const originalRequest = apiClient.request;
const originalSkillPrepare = skillRuntime.prepare;
const originalConfig = useConfigStore.getState().config;
const originalUserState = useUserStore.getState();
let unmount: (() => Promise<void>) | undefined;

afterEach(async () => {
    await unmount?.();
    unmount = undefined;
    App.useApp = originalUseApp;
    apiClient.request = originalRequest;
    skillRuntime.prepare = originalSkillPrepare;
    useConfigStore.setState({ config: originalConfig });
    useUserStore.setState(originalUserState);
    for (const [key, descriptor] of [
        ["window", originalWindow],
        ["navigator", originalNavigator],
        ["IS_REACT_ACT_ENVIRONMENT", originalAct],
    ] as const) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
    }
});

const table: CanvasNodeData = { id: "table", type: CanvasNodeType.BatchTable, title: "Batch table", position: { x: 0, y: 0 }, width: 460, height: 660 };
const image = (id: string): CanvasNodeData => ({ ...table, id, type: CanvasNodeType.Image, metadata: { prompt: "Original " + id, model: "test::gpt-image-2" } });
const envelope = () => ({ data: { code: 0, data: [], msg: "ok" }, status: 200, headers: {} });

async function mountQueue(initial: CanvasNodeData[], realExecutor = false, connections: CanvasConnection[] = []) {
    Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { configurable: true, value: true });
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { locks: { request: async (_: string, operation: () => Promise<unknown>) => operation() } } });
    const intervals = new Set<() => void>();
    const storage = new Map<string, string>();
    Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: {
            localStorage: {
                getItem: (key: string) => storage.get(key) ?? null,
                setItem: (key: string, value: string) => {
                    storage.set(key, value);
                },
                removeItem: (key: string) => {
                    storage.delete(key);
                },
            },
            setInterval(callback: () => void) {
                intervals.add(callback);
                return callback;
            },
            clearInterval(callback: () => void) {
                intervals.delete(callback);
            },
            dispatchEvent() {
                return true;
            },
        },
    });
    setActiveUserScope("user-a");
    const errors: string[] = [];
    const confirmations: Array<{ onOk?: () => void }> = [];
    const app = {
        message: {
            warning() {},
            info() {},
            success() {},
            error(value: string) {
                errors.push(value);
            },
        },
        modal: {
            confirm(options: { onOk?: () => void }) {
                confirmations.push(options);
            },
        },
    };
    App.useApp = (() => app) as typeof App.useApp;
    useConfigStore.setState({ config: batchImageTestConfig });
    useUserStore.setState({ runtimeLimits: { activeTaskLimit: 9, resourceUploadMB: 50 } });
    apiClient.request = (async () => envelope()) as typeof apiClient.request;
    const submitted: Array<{ id: string; prompt: string }> = [];
    const resumed: Array<{ nodeId: string; taskId: string }> = [];
    const generationRequests = new Map<string, AbortController>();
    let runningNodeId: string | null = null;
    let api!: ReturnType<typeof useCanvasGenerationBatches> &
        ReturnType<typeof useCanvasBatchTable> &
        ReturnType<typeof useCanvasContentUpdates> & {
            nodes: CanvasNodeData[];
            ref: { current: CanvasNodeData[] };
            write: ReturnType<typeof createCanvasStateWriter<CanvasNodeData[]>>;
        };
    let generateNode!: ReturnType<typeof useCanvasGenerationExecutor>;
    function Probe() {
        const ref = useRef(initial);
        const [nodes, publish] = useState(ref.current);
        const write = useMemo(() => createCanvasStateWriter(ref, publish), []);
        const fakeGenerate = useMemo(
            () => async (id: string, _mode: unknown, prompt: string) => {
                submitted.push({ id, prompt });
                write((current) => current.map((node) => (node.id === id ? { ...node, metadata: { ...node.metadata, status: "success", content: "data:image/png;base64,test-result" } } : node)));
            },
            [write],
        );
        const executorOptions = useMemo<Parameters<typeof useCanvasGenerationExecutor>[0]>(
            () => ({
                projectId: "test-project",
                addedSkills: [],
                assets: [],
                nodesRef: ref,
                connectionsRef: { current: connections },
                setNodes: write,
                setConnections() {},
                setSelectedNodeIds() {},
                setSelectedConnectionId() {},
                setDialogNodeId() {},
                setRunningNodeId(value) {
                    runningNodeId = typeof value === "function" ? value(runningNodeId) : value;
                },
                startGenerationRequest(target, _origin, _running, controller = new AbortController()) {
                    const previous = generationRequests.get(target);
                    if (previous !== controller) previous?.abort();
                    generationRequests.set(target, controller);
                    return controller;
                },
                finishGenerationRequest(target, controller) {
                    if (generationRequests.get(target) === controller) generationRequests.delete(target);
                },
                bindGenerationTask(targetId, task) {
                    write((current) => current.map((node) => (node.id === targetId ? { ...node, metadata: { ...node.metadata, taskId: task.id, taskStatus: task.status } } : node)));
                },
                async applyGenerationTaskResult(targetId, task) {
                    const result = JSON.parse(task.resultJson || "{}");
                    write((current) => current.map((node) => (node.id === targetId ? { ...node, metadata: { ...node.metadata, status: "success", content: result.images[0].dataUrl } } : node)));
                },
            }),
            [ref, write],
        );
        const executor = useCanvasGenerationExecutor(executorOptions);
        generateNode = executor;
        const handleGenerateNode = realExecutor ? executor : fakeGenerate;
        const resumeRetriedTask = useMemo(
            () =>
                async (node: CanvasNodeData, { initialTask }: { initialTask: GenerationTask }) => {
                    resumed.push({ nodeId: node.id, taskId: initialTask.id });
                    write((current) => current.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, taskStatus: initialTask.status, status: "loading" } } : item)));
                },
            [write],
        );
        const batches = useCanvasGenerationBatches({ projectId: "test-project", projectLoaded: true, nodes, nodesRef: ref, connectionsRef: executorOptions.connectionsRef, assets: [], setNodes: write, handleGenerateNode, resumeRetriedTask });
        api = {
            nodes,
            ref,
            write,
            ...useCanvasContentUpdates(ref, publish),
            ...batches,
            ...useCanvasBatchTable({
                projectId: "test-project",
                assets: [],
                nodesRef: ref,
                connectionsRef: executorOptions.connectionsRef,
                setNodes: write,
                setConnections() {},
                setSelectedNodeIds() {},
                enqueueGenerationBatch: batches.enqueueGenerationBatch,
            }),
        };
        return null;
    }
    const fail = (error: unknown) => {
        throw error;
    };
    const root = reconciler.createContainer({} as never, 1, null, false, null, "", fail, fail, fail, null);
    await act(async () => {
        reconciler.updateContainer(<Probe />, root, null, null);
    });
    unmount = async () => {
        await act(async () => {
            reconciler.updateContainer(null, root, null, null);
        });
    };
    return {
        api: () => api,
        submitted,
        resumed,
        errors,
        confirmations,
        generateNode,
        switchScope: setActiveUserScope,
        activeRequestIds: () => [...generationRequests.keys()],
        runningNodeId: () => runningNodeId,
        supersedeRequest(nodeId: string) {
            generationRequests.get(nodeId)?.abort();
            const controller = new AbortController();
            generationRequests.set(nodeId, controller);
            runningNodeId = nodeId;
            api.write((current) => current.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: "loading", taskStage: "new request" } } : node)));
        },
        tick: () => {
            for (const callback of intervals) callback();
        },
    };
}

test("空画布和无批次画布的调度检查保留当前节点快照", async () => {
    const initial: CanvasNodeData[] = [];
    const queue = await mountQueue(initial);
    expect(queue.api().nodes).toBe(initial);
    const nodes = [image("ordinary")];
    await act(async () => queue.api().write(nodes));
    await act(async () => queue.tick());
    expect(queue.api().nodes).toBe(nodes);
    expect(queue.submitted).toEqual([]);
});

test("停止批次时取消本地等待项，保留原单和确认期间已收到的任务", async () => {
    const source = { ...table, type: CanvasNodeType.ProductDetailPage };
    const waiting = image("waiting");
    const retry: CanvasNodeData = { ...image("retry"), metadata: { status: "error", taskId: "original-task", taskStatus: "failed" } };
    const submitted = image("submitted");
    const outputs = [waiting, retry, submitted].map((node) => ({ ...node, metadata: { ...node.metadata, batchSourceNodeId: source.id, batchRowId: node.id } }));
    const batch: CanvasGenerationBatch = {
        id: "stop-batch",
        projectId: "test-project",
        userScope: "user-a",
        sourceNodeId: source.id,
        mode: "batch_image",
        status: "queued",
        items: outputs.map((node) => ({ id: node.id, nodeId: node.id, rowId: node.id, status: "waiting", taskId: node.metadata.taskId, retryOriginalTask: node.id === retry.id ? true : undefined, retryCount: 0 })),
        createdAt: "",
        updatedAt: "",
    };
    const queue = await mountQueue([source, ...outputs]);
    await act(async () => {
        queue.api().write((nodes) => nodes.map((node) => (node.id === source.id ? { ...node, metadata: { generationBatches: [batch] } } : node)));
    });
    queue.api().stopRemainingBatchItems(source.id, batch.id);
    expect(queue.confirmations).toHaveLength(1);
    await act(async () => {
        queue.api().updateNode(submitted.id, (node) => ({ ...node, metadata: { ...node.metadata, taskId: "accepted-task", taskStatus: "queued" } }));
    });
    await act(async () => queue.confirmations[0].onOk?.());
    const items = queue.api().ref.current[0].metadata?.generationBatches?.[0].items;
    expect(items).toMatchObject([
        { id: waiting.id, status: "cancelled" },
        { id: retry.id, status: "failed", taskId: "original-task" },
        { id: submitted.id, status: "queued", taskId: "accepted-task" },
    ]);
    expect(items?.[1].retryOriginalTask).toBeUndefined();
    expect(queue.resumed).toEqual([]);
});

test("selling point node turns one click into a single batch with the saved settings and no dialog", async () => {
    const original = { ...image("shirt"), metadata: { storageKey: "resource:shirt" } };
    const source: CanvasNodeData = {
        ...table,
        type: CanvasNodeType.StudioHero,
        metadata: { batchTable: { operation: "creative", concurrency: 1, rows: [], generationSettings: { imageModel: batchImageTestConfig.imageModel, quality: "high", count: "2" } } },
    };
    const draft = studioDraft("studio-hero", [original], { brief: "可见袖口走线", count: 2 });
    const queue = await mountQueue([original, source], false, [{ id: "original", fromNodeId: original.id, toNodeId: source.id }]);
    await act(async () => {
        queue.api().generateRows(source.id, undefined, draft);
        queue.api().generateRows(source.id, undefined, draft);
    });
    const batches = queue.api().ref.current.find((node) => node.id === source.id)?.metadata?.generationBatches;
    expect(queue.errors).toEqual([]);
    expect(queue.api().batchGenDialogOpen).toBe(false);
    expect(batches).toHaveLength(1);
    expect(batches?.[0].items).toHaveLength(2);
    for (const item of batches![0].items) {
        expect(item.inputSnapshot?.studioSettings).toMatchObject({ model: batchImageTestConfig.imageModel, quality: "high", count: "1" });
        expect(item.inputSnapshot?.prompt).toContain("可见袖口走线");
    }
});

test("批量创作表保留已确认的请求规格，候选渠道改变协议后不提交", async () => {
    const original = { ...image("shirt"), metadata: { storageKey: "resource:shirt" } };
    const row = { id: "creative-row", enabled: true, inputNodeIds: [original.id], prompt: "保留袖口细节" };
    const source: CanvasNodeData = { ...table, metadata: { batchTable: { operation: "creative", concurrency: 1, rows: [row], generationSettings: { model: batchImageTestConfig.model, quality: "high", count: "2" } } } };
    const queue = await mountQueue([original, source]);
    await act(async () => {
        queue.api().generateRows(source.id);
    });
    const item = () => queue.api().ref.current.find((node) => node.id === source.id)?.metadata?.generationBatches?.[0].items[0];
    expect(item()?.inputSnapshot).toMatchObject({ studioSettings: { model: batchImageTestConfig.imageModel, quality: "high", count: "2" }, studioSpec: { protocol: "openai-image" } });
    await act(async () => {
        useConfigStore.setState({ config: { ...batchImageTestConfig, channels: batchImageTestConfig.channels.map((channel) => ({ ...channel, interfaceType: "gemini-image" })) } });
    });
    expect(queue.submitted).toEqual([]);
    expect(item()).toMatchObject({ status: "failed", notSubmitted: true });
});

test("旧草稿的张数超过账号上限时不入队，改成有效张数后才保存订单", async () => {
    const original = { ...image("shirt"), metadata: { storageKey: "resource:shirt" } };
    const row = { id: "creative-row", enabled: true, inputNodeIds: [original.id], prompt: "保留袖口细节" };
    const source: CanvasNodeData = { ...table, metadata: { batchTable: { operation: "creative", concurrency: 1, rows: [row], generationSettings: { model: batchImageTestConfig.model, count: "2" } } } };
    const queue = await mountQueue([original, source]);
    const batch = () => queue.api().ref.current.find((node) => node.id === source.id)?.metadata?.generationBatches;
    await act(async () => {
        useUserStore.setState(({ runtimeLimits }) => ({ runtimeLimits: { ...runtimeLimits, activeTaskLimit: 1 } }));
        queue.api().generateRows(source.id);
    });
    expect(batch()).toBeUndefined();
    expect(queue.errors).toEqual(["生成张数须为 1 张"]);
    expect(queue.submitted).toEqual([]);
    await act(async () => {
        queue.api().patchTable(source.id, { generationSettings: { count: "1" } });
        queue.api().generateRows(source.id);
    });
    expect(batch()).toHaveLength(1);
    expect(batch()?.[0].items[0].inputSnapshot?.studioSettings?.count).toBe("1");
});

test("等待期间账号上限下降时保留原张数和失败原因，未自动减张提交", async () => {
    const original = { ...image("shirt"), metadata: { storageKey: "resource:shirt" } };
    const row = { id: "creative-row", enabled: true, inputNodeIds: [original.id], prompt: "保留袖口细节" };
    const source: CanvasNodeData = { ...table, metadata: { batchTable: { operation: "creative", concurrency: 1, rows: [row], generationSettings: { model: batchImageTestConfig.model, count: "2" } } } };
    const queue = await mountQueue([original, source]);
    const item = () => queue.api().ref.current.find((node) => node.id === source.id)?.metadata?.generationBatches?.[0].items[0];
    await act(async () => {
        queue.api().generateRows(source.id);
        expect(item()?.status).toBe("waiting");
        useUserStore.setState(({ runtimeLimits }) => ({ runtimeLimits: { ...runtimeLimits, activeTaskLimit: 1 } }));
    });
    await act(async () => queue.tick());
    expect(item()).toMatchObject({ status: "failed", notSubmitted: true, errorDetails: "生成张数须为 1 张", inputSnapshot: { studioSettings: { count: "2" } } });
    expect(queue.submitted).toEqual([]);
});

test("重开画布时未收到回执的批量行不会重复发单，找到原任务后可继续回填", async () => {
    const first = { ...image("disconnected"), metadata: { ...image("disconnected").metadata, status: "loading" as const } };
    const second = image("waiting");
    const source: CanvasNodeData = {
        ...table,
        metadata: {
            generationBatches: [
                {
                    id: "restoring",
                    sourceNodeId: table.id,
                    projectId: "test-project",
                    userScope: "user-a",
                    mode: "batch_image",
                    status: "running",
                    concurrency: 1,
                    createdAt: "",
                    updatedAt: "",
                    items: [
                        { id: "submitted", rowId: "first", nodeId: first.id, status: "submitting", retryCount: 0 },
                        { id: "waiting", rowId: "second", nodeId: second.id, status: "waiting", retryCount: 0 },
                    ],
                },
            ],
        },
    };
    const queue = await mountQueue([source, first, second]);
    const batch = () => queue.api().ref.current[0].metadata?.generationBatches?.[0];
    await act(async () => {
        queue.tick();
    });
    expect(queue.submitted.map(({ id }) => id)).toEqual([second.id]);
    expect(batch()?.items[0]).toMatchObject({ status: "failed", costUncertain: true });
    await act(async () => {
        expect(queue.api().enqueueGenerationBatch(source.id, "batch_image", [{ nodeId: first.id, rowId: "first" }])).toBeUndefined();
        await queue.api().retryFailedBatchItems(source.id, "restoring", "submitted");
        queue.tick();
    });
    expect(queue.submitted.map(({ id }) => id)).toEqual([second.id]);
    await act(async () => {
        queue.api().updateNode(first.id, (node) => ({ ...node, metadata: { ...node.metadata, taskId: "original-task", taskStatus: "succeeded", status: "success", content: "/original.png", storageKey: "resource:original" } }));
    });
    expect(batch()?.items[0]).toMatchObject({ status: "succeeded", taskId: "original-task", costUncertain: false });
});

const roundTargets = Array.from({ length: 5 }, (_, index) => image("round-" + index));

test("卖点主图旧单失败且费用待核对时，仍能重新选择模型并为失败行创建独立新单", async () => {
    const original = { ...image("shirt"), metadata: { storageKey: "resource:shirt" } };
    const draft = studioDraft("studio-hero", [original], { brief: "可见袖口走线" });
    const row = { ...draft.rows[0], outputNodeId: "failed-output" };
    const failed: CanvasNodeData = {
        ...image(row.outputNodeId),
        metadata: { batchSourceNodeId: table.id, batchRowId: row.id, status: "error", taskStatus: "failed", taskId: "old-task", model: batchImageTestConfig.imageModel, errorDetails: "模型服务暂时不可用" },
    };
    const source: CanvasNodeData = {
        ...table,
        type: CanvasNodeType.StudioHero,
        metadata: {
            batchTable: { ...draft, rows: [row] },
            generationBatches: [
                {
                    id: "old-batch",
                    sourceNodeId: table.id,
                    projectId: "test-project",
                    userScope: "user-a",
                    mode: "batch_image",
                    status: "partial_failed",
                    createdAt: "",
                    updatedAt: "",
                    items: [{ id: "old-item", rowId: row.id, nodeId: failed.id, taskId: "old-task", status: "failed", costUncertain: false, retryCount: 0 }],
                },
            ],
        },
    };
    const queue = await mountQueue([original, source, failed], false, [
        { id: "input", fromNodeId: original.id, toNodeId: source.id },
        { id: "output", fromNodeId: source.id, toNodeId: failed.id, relation: "batch-output", storyboardRowId: row.id },
    ]);
    const nextModel = "another::gpt-image-2";
    const config = { ...batchImageTestConfig, channels: [...batchImageTestConfig.channels, { ...batchImageTestConfig.channels[0], id: "another" }] };
    apiClient.request = (async () => ({
        ...envelope(),
        data: { code: 0, data: { id: "old-task", status: "failed", errorCode: "provider_execution_failed", projectId: "test-project", clientContext: { nodeId: failed.id }, billing: { status: "uncertain" } }, msg: "ok" },
    })) as typeof apiClient.request;
    await act(async () => {
        useConfigStore.setState({ config });
        await queue.api().generateRows(source.id, [row.id]);
    });
    expect(queue.api().batchGenDialogOpen).toBe(true);
    expect(queue.api().batchGenDialogPreviousBillingUncertain).toBe(true);
    expect(queue.api().ref.current.find((n) => n.id === failed.id)?.metadata?.taskId).toBe("old-task");
    await act(async () => {
        const selected = confirmBatchImage({ ...config, model: nextModel, imageModel: nextModel });
        await Promise.all([queue.api().confirmBatchGenDialog(selected), queue.api().confirmBatchGenDialog(selected)]);
    });
    const batches = queue.api().ref.current.find((node) => node.id === source.id)?.metadata?.generationBatches;
    expect(queue.errors).toEqual([]);
    expect(queue.api().batchGenDialogOpen).toBe(false);
    expect(batches).toHaveLength(2);
    expect(batches?.[0].items[0]).toMatchObject({ taskId: "old-task", status: "failed", retryCount: 0 });
    expect(batches?.[1].items[0]).toMatchObject({ rowId: row.id, status: "waiting", retryCount: 0, inputSnapshot: { studioSettings: { model: nextModel } } });
    expect(batches?.[1].items[0].taskId).toBeUndefined();
});

test("批量表的多图行部分失败，核对失败子单后只补失败张数并保留原图", async () => {
    const original = { ...image("original"), metadata: { storageKey: "resource:original" } };
    const row = { id: "row", enabled: true, inputNodeIds: [original.id], prompt: "保留原商品", outputNodeId: "group" };
    const source: CanvasNodeData = {
        ...table,
        metadata: {
            batchTable: { operation: "creative", concurrency: 1, rows: [row], generationSettings: { count: "2" } },
            generationBatches: [
                {
                    id: "old-batch",
                    sourceNodeId: table.id,
                    projectId: "test-project",
                    userScope: "user-a",
                    mode: "batch_image",
                    status: "running",
                    createdAt: "",
                    updatedAt: "",
                    items: [{ id: "old-item", rowId: row.id, nodeId: row.outputNodeId, status: "submitting", retryCount: 0 }],
                },
            ],
        },
    };
    const stored = { ...image("existing"), metadata: { batchRootId: row.outputNodeId, status: "success" as const, taskStatus: "succeeded", taskId: "good-task", storageKey: "resource:good", content: "/good.png" } };
    const failed: CanvasNodeData = { ...image("failed"), metadata: { batchRootId: row.outputNodeId, status: "error", taskStatus: "failed", taskId: "failed-task", model: batchImageTestConfig.imageModel } };
    const group: CanvasNodeData = {
        ...image(row.outputNodeId),
        metadata: {
            ...stored.metadata,
            taskId: undefined,
            taskStatus: undefined,
            batchRootId: undefined,
            batchSourceNodeId: source.id,
            batchRowId: row.id,
            isBatchRoot: true,
            batchChildIds: [stored.id, failed.id],
            batchFailedCount: 1,
            primaryImageId: stored.id,
        },
    };
    const queue = await mountQueue([source, original, group, stored, failed]);
    const batches = () => queue.api().ref.current.find((node) => node.id === source.id)?.metadata?.generationBatches;
    expect(batches()?.[0]).toMatchObject({ status: "partial_failed", items: [{ nodeId: group.id, status: "failed" }] });
    let recoverable = true;
    const checked: string[] = [];
    apiClient.request = (async (request: { url?: string }) => {
        checked.push(String(request.url));
        return { ...envelope(), data: { code: 0, data: { id: "failed-task", status: "failed", canRecoverMedia: recoverable, projectId: "test-project", clientContext: { nodeId: failed.id } }, msg: "ok" } };
    }) as typeof apiClient.request;
    await act(async () => {
        await queue.api().generateRows(source.id, [row.id], undefined, "replace");
    });
    expect(queue.api().batchGenDialogOpen).toBe(false);
    expect(batches()).toHaveLength(1);
    expect(queue.errors).toEqual(["请先在任务详情核对原结果或完成恢复"]);
    recoverable = false;
    await act(async () => {
        await queue.api().generateRows(source.id, [row.id], undefined, "replace");
    });
    expect(queue.api().batchGenDialogInitialSettings?.count).toBe("1");
    await act(async () => {
        queue.api().closeBatchGenDialog();
    });
    expect(batches()).toHaveLength(1);
    await act(async () => {
        await queue.api().generateRows(source.id, [row.id], undefined, "replace");
    });
    await act(async () => {
        await queue.api().confirmBatchGenDialog(confirmBatchImage(batchImageTestConfig));
    });
    expect(checked).toEqual(Array(4).fill("/tasks/failed-task"));
    expect(batches()).toHaveLength(2);
    const newItem = batches()?.[1].items[0];
    expect(newItem?.nodeId).not.toBe(group.id);
    expect(queue.api().ref.current.find((node) => node.id === newItem?.nodeId)?.metadata?.count).toBe(1);
    expect(queue.api().ref.current.find((node) => node.id === stored.id)).toEqual(stored);
    expect(queue.api().ref.current.find((node) => node.id === failed.id)?.metadata?.taskId).toBe("failed-task");
});

test("详情页等同一任务的原件真正落地才封存存储键，后续替换不改成功回执", async () => {
    const suite: CanvasNodeData = {
        ...table,
        type: CanvasNodeType.ProductDetailPage,
        metadata: {
            generationBatches: [
                {
                    id: "receipt-batch",
                    projectId: "test-project",
                    userScope: "user-a",
                    sourceNodeId: table.id,
                    mode: "batch_image",
                    status: "running",
                    createdAt: "",
                    updatedAt: "",
                    items: [{ id: "slot", nodeId: "screen", rowId: "detail-1", status: "running", retryCount: 0, taskId: "task-a" }],
                },
            ],
        },
    };
    const screen: CanvasNodeData = { ...image("screen"), metadata: { status: "success", taskStatus: "succeeded", taskId: "task-a", content: "/screen.png", batchSourceNodeId: table.id, batchRowId: "detail-1" } };
    const q = await mountQueue([suite, screen]);
    const item = () => q.api().ref.current[0].metadata!.generationBatches![0].items[0];
    const patch = async (fields: Partial<NonNullable<CanvasNodeData["metadata"]>>) => {
        await act(async () => {
            q.api().write((current) => current.map((n) => (n.id === screen.id ? { ...n, metadata: { ...n.metadata, ...fields } } : n)));
        });
    };
    expect(item().status).toBe("running"); // 仅有展示 URL，不是可装订的原件。
    await patch({ storageKey: "resource:unrelated", taskId: "another-task" });
    expect(item().taskId).toBe("task-a");
    expect(item().resultStorageKey).toBeUndefined();
    await patch({ storageKey: "resource:original", taskId: "task-a" });
    expect(item()).toMatchObject({ status: "succeeded", taskId: "task-a", resultStorageKey: "resource:original" });
    await patch({ storageKey: "resource:replacement" });
    expect(item().resultStorageKey).toBe("resource:original");
    expect(q.submitted).toEqual([]);
});

test("重新保存原任务后，补齐失败行和多图组的回执，不新建批次", async () => {
    const rows = ["screen", "group"].map((id) => ({ id, outputNodeId: id, enabled: true, inputNodeIds: [], prompt: "原图" }));
    const source: CanvasNodeData = {
        ...table,
        type: CanvasNodeType.ProductDetailPage,
        metadata: {
            batchTable: { operation: "product", concurrency: 1, rows },
            generationBatches: [
                {
                    id: "original-batch",
                    projectId: "test-project",
                    userScope: "user-a",
                    sourceNodeId: table.id,
                    mode: "batch_image",
                    status: "partial_failed",
                    createdAt: "",
                    updatedAt: "",
                    items: rows.map((row) => ({
                        id: row.id,
                        nodeId: row.outputNodeId,
                        rowId: row.id,
                        status: "failed",
                        errorDetails: "费用状态不确定",
                        costUncertain: true,
                        retryCount: 0,
                        taskId: row.id === "screen" ? "screen-task" : undefined,
                    })),
                },
            ],
        },
    };
    const screen: CanvasNodeData = { ...image("screen"), metadata: { batchSourceNodeId: source.id, batchRowId: "screen", status: "error", taskStatus: "failed", taskId: "screen-task", taskCanRecoverMedia: true } };
    const group: CanvasNodeData = {
        ...image("group"),
        metadata: { batchSourceNodeId: source.id, batchRowId: "group", status: "success", isBatchRoot: true, batchChildIds: ["ready", "save-failed"], primaryImageId: "ready", content: "/ready.png", storageKey: "resource:ready" },
    };
    const ready: CanvasNodeData = { ...image("ready"), metadata: { batchRootId: group.id, status: "success", taskStatus: "succeeded", taskId: "ready-task", content: "/ready.png", storageKey: "resource:ready" } };
    const failed: CanvasNodeData = { ...image("save-failed"), metadata: { batchRootId: group.id, status: "error", taskStatus: "failed", taskId: "save-task", taskCanRecoverMedia: true } };
    const q = await mountQueue([source, screen, group, ready, failed]);
    const live = (id: string) => q.api().ref.current.find((node) => node.id === id)!;
    const batches = () => live(source.id).metadata!.generationBatches!;
    const patch = async (id: string, metadata: CanvasNodeData["metadata"]) => {
        await act(async () => {
            q.api().write((current) => current.map((node) => (node.id === id ? { ...node, metadata: { ...node.metadata, ...metadata } } : node)));
        });
    };
    await patch(screen.id, { status: "success", taskStatus: "succeeded", taskId: "another-task", content: "/another.png", storageKey: "resource:another" });
    expect(batches()[0].items[0]).toMatchObject({ status: "failed", taskId: "screen-task" });
    await patch(screen.id, { taskId: "screen-task", content: "/screen.png", storageKey: undefined });
    expect(batches()[0].items[0].status).toBe("failed");
    await patch(screen.id, { storageKey: "resource:screen" });
    expect(batches()[0].items[0]).toMatchObject({ status: "succeeded", taskId: "screen-task", resultStorageKey: "resource:screen", costUncertain: false });
    expect(batches()[0].items[1].status).toBe("failed");
    await patch(failed.id, { status: "success", taskStatus: "succeeded", content: "/saved.png", storageKey: "resource:saved" });
    expect(batches()).toHaveLength(1);
    expect(batches()[0]).toMatchObject({ id: "original-batch", status: "completed" });
    expect(batches()[0].items[1]).toMatchObject({ status: "succeeded", resultStorageKey: "resource:ready", costUncertain: false });
    expect(batches()[0].items[1].errorDetails).toBeUndefined();
    for (const row of rows) expect(batchRowReceipt(live(source.id), row, live(row.outputNodeId)).state).toBe("done");
    expect(q.submitted).toEqual([]);
});

test.each([false, true])("详情页只重试失败屏，保持已完成原件，后端支持原任务重试=%s", async (retryInPlace) => {
    const outputs = [0, 1, 2].map((i): CanvasNodeData => ({
        ...image(`screen-${i}`),
        metadata: {
            ...image("").metadata,
            batchSourceNodeId: "detail",
            batchRowId: `row-${i}`,
            taskId: `task-${i}`,
            taskStatus: i === 1 ? "failed" : "succeeded",
            status: i === 1 ? "error" : "success",
            ...(i === 1 ? {} : { storageKey: `resource:screen-${i}`, assetId: `asset-${i}`, content: `/screen-${i}.png` }),
        },
    }));
    const sku = { ...image("sku"), metadata: { storageKey: "resource:sku" } };
    const { spec, ...settings } = confirmBatchImage(batchImageTestConfig, undefined, [1]);
    const items = outputs.map((o, i) => ({
        id: `item-${i}`,
        nodeId: o.id,
        rowId: `row-${i}`,
        status: i === 1 ? ("failed" as const) : ("succeeded" as const),
        costUncertain: false,
        retryCount: 0,
        taskId: `task-${i}`,
        inputSnapshot: { ...createCanvasBatchInputSnapshot(o, [o, sku], [{ id: `input-${i}`, fromNodeId: sku.id, toNodeId: o.id }], []), studioSettings: settings, studioSpec: spec },
    }));
    const suite: CanvasNodeData = {
        ...table,
        type: CanvasNodeType.ProductDetailPage,
        id: "detail",
        metadata: {
            batchTable: {
                operation: "product",
                detailSourceKey: sku.metadata.storageKey,
                productLock: "货号 T1",
                concurrency: 1,
                rows: items.map((i) => ({ id: i.rowId, inputNodeIds: [sku.id], enabled: true, prompt: "展示商品", outputNodeId: i.nodeId })),
            },
            generationBatches: [{ id: "detail-batch", projectId: "test-project", userScope: "user-a", sourceNodeId: "detail", mode: "batch_image", status: "partial_failed", items, concurrency: 1, createdAt: "", updatedAt: "" }],
        },
    };
    const q = await mountQueue([suite, sku, ...outputs], false, [{ id: "in", fromNodeId: sku.id, toNodeId: suite.id }]);
    const retryPosts: string[] = [];
    apiClient.request = (async (request: { url?: string; method?: string }) => {
        if (request.method?.toLowerCase() === "post" && request.url) retryPosts.push(request.url);
        if (request.url === "/tasks/task-1/retry") {
            const task: GenerationTask = { id: "task-1", projectId: "test-project", type: "canvas_image", status: "queued", prompt: "展示商品", attempts: 1, createdAt: "original", updatedAt: "retry" };
            return { ...envelope(), data: { code: 0, data: task, msg: "ok" } };
        }
        return envelope();
    }) as typeof apiClient.request;
    const retryFailedScreen = () => q.api().retryFailedBatchItems("detail", "detail-batch", "item-1", retryInPlace ? "task-1" : undefined);
    const retry = async () => {
        await act(async () => {
            await retryFailedScreen();
        });
    };
    const stage = async (taskStage: string | undefined) => {
        await act(async () => {
            q.api().write((current) => current.map((n) => (n.id === "screen-1" ? { ...n, metadata: { ...n.metadata, taskStage } } : n)));
        });
    };
    await stage("submission_unknown");
    await retry();
    expect(q.submitted).toEqual([]);
    expect(retryPosts).toEqual([]);
    expect(q.api().ref.current[0].metadata!.generationBatches![0].items[1].retryCount).toBe(0);
    await stage(undefined);
    const updateOtherScreen = async (running: boolean) => {
        await act(async () => {
            q.api().write((current) =>
                current.map((node) => {
                    if (node.id === outputs[2].id) return running ? { ...node, metadata: { ...node.metadata, taskStatus: "running", status: "loading" } } : outputs[2];
                    if (node.id !== suite.id) return node;
                    const batch = node.metadata!.generationBatches![0];
                    return { ...node, metadata: { ...node.metadata, generationBatches: [{ ...batch, items: batch.items.map((item) => (item.id === "item-2" ? { ...item, status: running ? "running" : "succeeded" } : item)) }] } };
                }),
            );
        });
    };
    if (retryInPlace) await updateOtherScreen(true);
    await act(async () => {
        q.api().retryFailedBatchItems("detail", "detail-batch", "item-0");
    });
    await act(async () => {
        await Promise.all([retryFailedScreen(), retryFailedScreen()]);
    });
    if (retryInPlace) {
        await act(async () => q.tick());
        expect(retryPosts).toEqual([]);
        expect(q.api().ref.current[0].metadata?.generationBatches?.[0].items[1]).toMatchObject({ status: "waiting", taskId: "task-1", retryCount: 1 });
        await updateOtherScreen(false);
    }
    await act(async () => {
        q.tick();
    });
    expect(retryPosts).toEqual(retryInPlace ? ["/tasks/task-1/retry"] : []);
    expect(q.resumed).toEqual(retryInPlace ? [{ nodeId: "screen-1", taskId: "task-1" }] : []);
    expect(q.submitted.map((x) => x.id)).toEqual(retryInPlace ? [] : ["screen-1"]);
    expect(q.api().ref.current[0].metadata!.generationBatches![0].items[1].retryCount).toBe(1);
    for (const output of [outputs[0], outputs[2]]) expect(q.api().ref.current.find((n) => n.id === output.id)?.metadata).toEqual(output.metadata);
});

/** 同一批节点换一轮提示词后重新入队，模拟批量表格第二轮出图。 */
async function queueRound(queue: Awaited<ReturnType<typeof mountQueue>>, round: number) {
    const prompts = roundTargets.map((_, index) => "Round " + round + " image " + index);
    await act(async () => {
        const api = queue.api();
        api.write((current) =>
            current.map((node) => {
                const index = roundTargets.findIndex((target) => target.id === node.id);
                if (index < 0) return node;
                const prepared = synchronizeGenerationSpec(node, { prompt: prompts[index], composerContent: prompts[index], generationResultPlacement: "replace-node" });
                return { ...prepared, metadata: resetGenerationTaskMetadata(prepared.metadata) };
            }),
        );
        expect(
            api.enqueueGenerationBatch(
                table.id,
                "batch_image",
                roundTargets.map((target) => ({ nodeId: target.id, rowId: target.id })),
            ),
        ).toBeString();
    });
    return prompts;
}

test("two queued rounds on the same nodes keep both generation batches and submit each round", async () => {
    const queue = await mountQueue([table, ...roundTargets]);
    for (let round = 1; round <= 2; round++) {
        const prompts = await queueRound(queue, round);
        expect(queue.api().ref.current).toEqual(queue.api().nodes);
        await act(async () => {
            queue.tick();
        });
        expect(queue.submitted).toHaveLength(round * 5);
        expect(queue.submitted.slice(-5).map((item) => item.prompt)).toEqual(prompts);
        expect(queue.api().nodes.filter((node) => node.type === CanvasNodeType.Image && node.metadata?.status === "success")).toHaveLength(5);
        expect(queue.api().nodes[0].metadata?.generationBatches).toHaveLength(round);
        expect(queue.api().nodes[0].metadata?.generationBatches?.every((batch) => batch.status === "completed")).toBe(true);
        expect(queue.api().ref.current).toEqual(queue.api().nodes);
    }
    expect(new Set(queue.submitted.map((item) => item.id)).size).toBe(5);
});

test("task listing skips deleted nodes and submits the queued prompt snapshot while awaiting capacity", async () => {
    const queue = await mountQueue([table, image("deleted"), image("edited")]);
    let release!: (value: ReturnType<typeof envelope>) => void;
    const pending = new Promise<ReturnType<typeof envelope>>((resolve) => {
        release = resolve;
    });
    apiClient.request = (() => pending) as typeof apiClient.request;
    await act(async () => {
        queue.api().enqueueGenerationBatch(
            table.id,
            "batch_image",
            ["deleted", "edited"].map((nodeId) => ({ nodeId, rowId: nodeId })),
        );
        queue.tick();
    });
    expect(queue.submitted).toHaveLength(0);
    await act(async () => {
        queue.api().write((current) => current.filter((node) => node.id !== "deleted"));
        queue.api().updateNode("edited", (node) => ({ ...node, metadata: { ...node.metadata, prompt: "Latest edited prompt" } }));
    });
    await act(async () => {
        release(envelope());
    });
    expect(queue.submitted).toEqual([{ id: "edited", prompt: "Original edited" }]);
});

test("a batch queued by user A is not submitted after the active scope switches to user B", async () => {
    const queue = await mountQueue([table, image("owned-by-a")], true);
    let release!: (value: ReturnType<typeof envelope>) => void;
    const pending = new Promise<ReturnType<typeof envelope>>((resolve) => {
        release = resolve;
    });
    let taskCreates = 0;
    apiClient.request = (async (config: { url?: string; method?: string }) => {
        if (config.url === "/tasks" && config.method?.toLowerCase() === "post") taskCreates += 1;
        return pending;
    }) as typeof apiClient.request;

    await act(async () => {
        queue.api().enqueueGenerationBatch(table.id, "batch_image", [{ nodeId: "owned-by-a", rowId: "owned-by-a" }]);
        queue.tick();
    });
    expect(queue.api().nodes[0].metadata?.generationBatches?.[0].userScope).toBe("user-a");
    queue.switchScope("user-b");
    await act(async () => {
        release(envelope());
    });

    expect(taskCreates).toBe(0);
    expect(queue.api().nodes[0].metadata?.generationBatches?.[0].items[0].status).toBe("failed");
});

test("direct generation captures its user scope before deferred execution starts", async () => {
    const target = image("direct-owned-by-a");
    const queue = await mountQueue([target], true);
    let taskCreates = 0;
    apiClient.request = (async (config: { url?: string; method?: string }) => {
        if (config.url === "/tasks" && config.method?.toLowerCase() === "post") taskCreates += 1;
        return envelope();
    }) as typeof apiClient.request;

    const generation = queue.generateNode(target.id, "image", "Generate for user A");
    queue.switchScope("user-b");
    await act(async () => {
        await generation.catch(() => undefined);
    });

    expect(taskCreates).toBe(0);
});

test("preflight failures release the request and clear preparation loading", async () => {
    const target = image("preflight-failure");
    const queue = await mountQueue([target], true);

    await act(async () => {
        await queue.generateNode(target.id, "image", "Use @[node:missing-reference]");
    });

    const result = queue.api().nodes.find((node) => node.id === target.id)!;
    expect(queue.activeRequestIds()).toEqual([]);
    expect(queue.runningNodeId()).toBeNull();
    expect(result.metadata?.status).not.toBe("loading");
    expect(result.metadata?.taskStage).toBeUndefined();
    expect(result.metadata?.taskProgress).toBeUndefined();
});

test("an account switch during skill preparation clears the owned loading request", async () => {
    const target = image("scope-switch-preflight");
    const queue = await mountQueue([target], true);
    let enterPreparation!: () => void;
    let releasePreparation!: () => void;
    const entered = new Promise<void>((resolve) => {
        enterPreparation = resolve;
    });
    const pending = new Promise<void>((resolve) => {
        releasePreparation = resolve;
    });
    skillRuntime.prepare = (async () => {
        enterPreparation();
        await pending;
        throw new DOMException("Account changed during skill preparation", "AbortError");
    }) as typeof skillRuntime.prepare;

    let generation!: Promise<unknown>;
    await act(async () => {
        generation = queue.generateNode(target.id, "image", "Generate for user A");
        await entered;
    });
    expect(queue.activeRequestIds()).toEqual([target.id]);
    expect(queue.api().nodes.find((node) => node.id === target.id)?.metadata?.status).toBe("loading");

    queue.switchScope("user-b");
    releasePreparation();
    await act(async () => {
        await generation;
    });

    const result = queue.api().nodes.find((node) => node.id === target.id)!;
    expect(queue.activeRequestIds()).toEqual([]);
    expect(queue.runningNodeId()).toBeNull();
    expect(result.metadata?.status).not.toBe("loading");
    expect(result.metadata?.taskStage).toBeUndefined();
});

test("stale preflight cleanup does not overwrite a newer request for the same node", async () => {
    const target = image("superseded-preflight");
    const queue = await mountQueue([target], true);
    let enterPreparation!: () => void;
    let releasePreparation!: () => void;
    const entered = new Promise<void>((resolve) => {
        enterPreparation = resolve;
    });
    const pending = new Promise<void>((resolve) => {
        releasePreparation = resolve;
    });
    skillRuntime.prepare = (async () => {
        enterPreparation();
        await pending;
        throw new DOMException("Superseded", "AbortError");
    }) as typeof skillRuntime.prepare;

    let generation!: Promise<unknown>;
    await act(async () => {
        generation = queue.generateNode(target.id, "image", "Generate first request");
        await entered;
        queue.supersedeRequest(target.id);
    });
    releasePreparation();
    await act(async () => {
        await generation;
    });

    const result = queue.api().nodes.find((node) => node.id === target.id)!;
    expect(queue.activeRequestIds()).toEqual([target.id]);
    expect(queue.runningNodeId()).toBe(target.id);
    expect(result.metadata?.status).toBe("loading");
    expect(result.metadata?.taskStage).toBe("new request");
});

test("a legacy batch without a user scope is failed instead of being submitted", async () => {
    const queue = await mountQueue([table, image("legacy")]);
    await act(async () => {
        queue.api().enqueueGenerationBatch(table.id, "batch_image", [{ nodeId: "legacy", rowId: "legacy" }]);
        queue.api().updateNode(table.id, (node) => ({
            ...node,
            metadata: {
                ...node.metadata,
                generationBatches: node.metadata!.generationBatches!.map(({ userScope: _userScope, ...batch }) => batch),
            },
        }));
        queue.tick();
    });

    expect(queue.submitted).toHaveLength(0);
    expect(queue.api().nodes[0].metadata?.generationBatches?.[0].items[0].status).toBe("failed");
});
test("invalid references are rejected before a batch is queued", async () => {
    const target = image("invalid-reference");
    target.metadata = { ...target.metadata, prompt: "Use @[node:missing-reference]" };
    const queue = await mountQueue([table, target], true);
    await act(async () => {
        expect(queue.api().enqueueGenerationBatch(table.id, "batch_image", [{ nodeId: target.id, rowId: target.id }])).toBeUndefined();
        queue.tick();
    });
    expect(queue.errors).toHaveLength(1);
    expect(queue.errors[0]).toContain("引用");
    expect(queue.api().nodes[0].metadata?.generationBatches).toBeUndefined();
});

test("invalid references fail a legacy batch without a snapshot instead of requeueing forever", async () => {
    const target = image("invalid-reference");
    const queue = await mountQueue([table, target], true);
    await act(async () => {
        queue.api().enqueueGenerationBatch(table.id, "batch_image", [{ nodeId: target.id, rowId: target.id }]);
        queue
            .api()
            .updateNode(table.id, (node) => ({ ...node, metadata: { ...node.metadata, generationBatches: node.metadata!.generationBatches!.map((batch) => ({ ...batch, items: batch.items.map((item) => ({ ...item, inputSnapshot: undefined })) })) } }));
        queue.api().updateNode(target.id, (node) => ({ ...node, metadata: { ...node.metadata, prompt: "Use @[node:missing-reference]" } }));
        queue.tick();
    });
    const result = queue.api().nodes.find((node) => node.id === target.id)!;
    expect(result.metadata?.status).toBe("error");
    expect(result.metadata?.errorDetails).toBeString();
    const batch = queue.api().nodes[0].metadata?.generationBatches?.[0];
    expect(batch?.items[0].status).toBe("failed");
    expect(batch?.items[0].errorDetails).toBe(result.metadata?.errorDetails);
    await act(async () => {
        queue.tick();
    });
    expect(queue.api().nodes[0].metadata?.generationBatches?.[0].items[0].status).toBe("failed");
});

test("real executor submits and queries distinct backend tasks for two batch rounds", async () => {
    const queue = await mountQueue([table, ...roundTargets], true);
    const requests: CreateTaskInput[] = [];
    const tasks = new Map<string, GenerationTask>();
    const reply = (data: unknown) => ({ data: { code: 0, data, msg: "ok" }, status: 200, headers: {} });
    apiClient.request = (async (config: { url?: string; method?: string; data?: CreateTaskInput }) => {
        if (config.url === "/tasks" && config.method?.toLowerCase() === "post") {
            const input = config.data!;
            requests.push(input);
            const task: GenerationTask = { id: "task-" + requests.length, projectId: "test-project", type: "canvas_image", status: "queued", prompt: input.prompt, attempts: 1, createdAt: "test", updatedAt: "test" };
            tasks.set(task.id, task);
            return reply(task);
        }
        if (config.url?.startsWith("/tasks/")) {
            const task = tasks.get(config.url.slice("/tasks/".length))!;
            return reply({ ...task, status: "succeeded", resultJson: JSON.stringify({ images: [{ dataUrl: "data:image/png;base64," + task.id }] }) });
        }
        if (config.url === "/tasks") return reply([]);
        throw new Error("Unexpected API boundary: " + config.url);
    }) as typeof apiClient.request;
    for (let round = 1; round <= 2; round++) {
        const prompts = await queueRound(queue, round);
        await act(async () => {
            queue.tick();
        });
        expect(
            requests,
            JSON.stringify(
                queue
                    .api()
                    .nodes.map((node) => node.metadata?.errorDetails)
                    .filter(Boolean),
            ),
        ).toHaveLength(round * 5);
        expect(requests.slice(-5).map((request) => request.prompt?.split("\n\n").at(-1))).toEqual(prompts);
        expect(queue.api().nodes.filter((node) => node.type === CanvasNodeType.Image && node.metadata?.content)).toHaveLength(5);
        expect(queue.api().nodes[0].metadata?.generationBatches?.every((batch) => batch.status === "completed")).toBe(true);
    }
    expect(new Set(requests.map((request) => request.input?.metadata && (request.input.metadata as { nodeId: string }).nodeId)).size).toBe(5);
    expect(tasks.size).toBe(10);
});

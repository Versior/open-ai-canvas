import { expect, spyOn, test } from "bun:test";
import { imageLayerOrderSettings, imageLayerProviderMetadata, supportsExperimentalLayerExtraction, supportsLayerDecomposition } from "@/lib/canvas/canvas-image-layers";
import { imageLayerPlannerError, imageLayerRetryConfig } from "@/lib/canvas/canvas-image-layer-plan";
import { layerOrderReference, layerStageOperationId } from "@/lib/canvas/canvas-image-layer-run.mjs";
import { defaultModelCapabilityConfig } from "@/lib/model-capabilities";
import { defaultImageParamsForModel } from "@/lib/model-selection";
import { runBackendCanvasGenerationTask } from "@/lib/canvas/canvas-project-generation";
import { createModelChannel, defaultConfig, type AiConfig } from "@/stores/use-config-store";
import type { CreateTaskInput } from "@/services/api/task-center";
import * as tasks from "@/services/api/task-center";
import * as generation from "@/lib/canvas/canvas-project-generation";
import { runCanvasImageLayerOrder } from "@/pages/canvas/retry-canvas-image-layer";
import { useConfigStore } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

function channel(id: string) {
    const vision = defaultModelCapabilityConfig();
    vision.text!.references.maxImages = 1;
    return createModelChannel({
        id,
        models: ["editor", "vision", "layers"],
        modelCosts: [
            { model: "editor", capability: "image", protocol: "gemini-image", capabilityConfig: defaultModelCapabilityConfig("gemini-image"), billingMode: "fixed_request", unitPriceMicrocredits: 0, defaultOptions: { quality: "high" } },
            { model: "vision", capability: "text", capabilityConfig: vision, billingMode: "token", unitPriceMicrocredits: 0 },
            { model: "layers", capability: "image", protocol: "image-tools-layer-decomposition", billingMode: "fixed_request", unitPriceMicrocredits: 0 },
        ],
    });
}

test("丢回执后按原规格重放，最终 CreateTaskInput 不随音视频偏好、系统提示或渠道默认参数变化", async () => {
    const model = "A::editor";
    const base = { ...defaultConfig, model, channels: [channel("A")] };
    const confirmed = { ...base, ...defaultImageParamsForModel(base, model), systemPrompt: "保持光照", size: "1:1", count: "1" };
    const settings = imageLayerOrderSettings(confirmed);
    const reference = layerOrderReference("source", { storageKey: "resource:original", mimeType: "image/webp" });
    const clientOperationId = await layerStageOperationId("p", "child", "extract");
    const sent: CreateTaskInput[] = [];
    async function send(current: AiConfig) {
        const config = imageLayerRetryConfig(current, model, settings, { width: 1024, height: 1024 });
        await expect(
            runBackendCanvasGenerationTask(
                { projectId: "p", nodeId: "child", mode: "image", prompt: "分离前景", config, referenceImages: [reference], clientOperationId, metadata: { edit: "layer-extraction", sourceNodeId: "source", ...imageLayerProviderMetadata(config, 1) } },
                {
                    createTask: async (input) => {
                        sent.push(JSON.parse(JSON.stringify(input)));
                        throw Error("receipt lost");
                    },
                    waitTask: async () => {
                        throw Error("unexpected poll");
                    },
                    createId: () => {
                        throw Error("unexpected key");
                    },
                },
            ),
        ).rejects.toThrow("receipt lost");
    }
    await send(confirmed);
    const changed = channel("A");
    changed.modelCosts![0].defaultOptions = { size: "auto", quality: "low" };
    await send({ ...confirmed, channels: [changed], systemPrompt: "新偏好", audioInstructions: "另一个任务", videoSeconds: "15", vquality: "4K" });
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[0]).toMatchObject({
        idempotencyKey: clientOperationId,
        model,
        input: { config: { systemPrompt: "保持光照" }, metadata: { providerOptions: { "gemini-image": { quality: "high" } } }, referenceImages: [{ storageKey: reference.storageKey }] },
    });
    expect(settings).not.toHaveProperty("channels");
    expect(settings).not.toHaveProperty("apiKey");
});

test("拆层和规划按可用的确切渠道判断；裸型号、已下架渠道和禁用型号不能落到同名渠道", () => {
    const config = { ...defaultConfig, channels: [channel("B"), channel("A")] };
    expect(imageLayerPlannerError(config, "A::vision")).toBe("");
    expect(supportsExperimentalLayerExtraction(config, "A::editor")).toBe(true);
    expect(supportsLayerDecomposition(config, "A::layers")).toBe(true);
    for (const unavailable of [
        { ...config, channels: [channel("B")] },
        { ...config, channels: [channel("B"), { ...channel("A"), enabled: false }] },
        { ...config, channels: [channel("B"), { ...channel("A"), modelCosts: channel("A").modelCosts!.map((cost) => ({ ...cost, available: false })) }] },
    ]) {
        for (const prefix of ["", "A::"]) {
            expect(imageLayerPlannerError(unavailable, `${prefix}vision`)).not.toBe("");
            expect(supportsExperimentalLayerExtraction(unavailable, `${prefix}editor`)).toBe(false);
            expect(supportsLayerDecomposition(unavailable, `${prefix}layers`)).toBe(false);
        }
    }
});

function layerGraph(total: number, width: number, forPsd = false) {
    const model = "A::editor";
    const channels = ["A", "B"].map((id) => ({ ...channel(id), scope: "system" as const, apiKey: "TEST_ONLY" }));
    const config = { ...defaultConfig, model, channels, ...defaultImageParamsForModel({ ...defaultConfig, channels }, model), size: "1:1" };
    const source = { dataUrl: "", storageKey: "resource:original", mimeType: "image/png" };
    const node = (id: string, metadata: CanvasNodeData["metadata"]): CanvasNodeData => ({ id, metadata, type: CanvasNodeType.Image, position: { x: 0, y: 0 }, width: 200, height: 200 });
    const child = node("child", { status: "error", layerExtraction: { sourceNodeId: "photo", groupId: "group", index: 1, phase: "extract", source, canvas: { width, height: width } } });
    const input = { id: "input", fromNodeId: "photo", toNodeId: "psd" };
    const binding = forPsd ? { toolId: input.toNodeId, edgeId: input.id, sourceId: input.fromNodeId, storageKey: source.storageKey } : undefined;
    const group = node("group", {
        imageLayerWorkflow: {
            sourceNodeId: "photo",
            psdInput: binding,
            startedAt: "",
            plannerModel: "A::vision",
            stage: "extract",
            total,
            stageOrders: true,
            order: { reference: source, settings: imageLayerOrderSettings(config), prompt: "计划中本层指令" },
        },
    });
    const tools = binding ? [{ ...node(binding.toolId, { psdRun: { ...binding, groupId: group.id } }), type: CanvasNodeType.StudioPsd }] : [];
    const nodesRef = { current: [node("photo", { storageKey: source.storageKey, content: "/original" }), ...tools, group, child] };
    const connectionsRef = { current: [...(binding ? [input] : []), { id: "root", fromNodeId: binding?.toolId || "photo", toNodeId: group.id }, { id: "leaf", fromNodeId: group.id, toNodeId: child.id }] };
    const options = { projectId: "p", nodesRef, connectionsRef, config, signal: new AbortController().signal, isAiConfigReady: () => true, setNodes() {}, bindGenerationTask() {}, applyGenerationTaskResult: async () => {} };
    return { child, group, options, config };
}

test("单层发单边界重新读取目录，异步准备时下架 A 不会创建图片订单", async () => {
    const { child, options, config } = layerGraph(2, 1024);
    const previous = useConfigStore.getState().config;
    const sent: string[] = [];
    const order = spyOn(generation, "runCanvasGenerationTaskToConsumer").mockImplementation(async (input) => {
        useConfigStore.setState({ config: { ...config, channels: config.channels.slice(1) } });
        return runBackendCanvasGenerationTask(input, {
            createId: () => "never",
            createTask: async (req) => {
                sent.push(req.model!);
                throw Error("unexpected create");
            },
            waitTask: async () => {
                throw Error("unexpected poll");
            },
        });
    });
    try {
        useConfigStore.setState({ config });
        await expect(runCanvasImageLayerOrder(child, options)).rejects.toThrow(/型号|渠道/);
        expect(order).toHaveBeenCalledTimes(1);
        expect(sent).toEqual([]);
    } finally {
        order.mockRestore();
        useConfigStore.setState({ config: previous });
    }
});

test("删除其他子图不减少确认的五层像素预算；同一超限旧组可只读取回原单", async () => {
    const { child, options, config } = layerGraph(5, 4096);
    const previous = useConfigStore.getState().config;
    const create = spyOn(generation, "runCanvasGenerationTaskToConsumer").mockRejectedValue(Error("unexpected create"));
    const paid = { id: "paid", projectId: "p", type: "canvas_image", status: "succeeded" as const, clientContext: { nodeId: "child" }, prompt: "", attempts: 1, createdAt: "", updatedAt: "" };
    const query = spyOn(tasks, "queryGenerationTask").mockResolvedValue(paid);
    try {
        useConfigStore.setState({ config });
        await expect(runCanvasImageLayerOrder(child, options)).rejects.toThrow(/总像素/);
        child.metadata!.taskId = paid.id;
        const consumed: string[] = [];
        expect(
            await runCanvasImageLayerOrder(child, {
                ...options,
                applyGenerationTaskResult: async (_, t) => {
                    consumed.push(t.id);
                },
            }),
        ).toBe("paid");
        expect(consumed).toEqual(["paid"]);
        expect(create).not.toHaveBeenCalled();
    } finally {
        create.mockRestore();
        query.mockRestore();
        useConfigStore.setState({ config: previous });
    }
});

test("PSD 绑定的 2048 方图：四层可发单，五层拒绝新单但可读回原单", async () => {
    const previous = useConfigStore.getState().config;
    const sent: CreateTaskInput[] = [];
    const submit = spyOn(generation, "runCanvasGenerationTaskToConsumer").mockImplementation(async (input) => {
        await runBackendCanvasGenerationTask(input, {
            createId: () => "never",
            createTask: async (req) => {
                sent.push(req);
                throw Error("reached createTask");
            },
            waitTask: async () => {
                throw Error("unexpected poll");
            },
        });
    });
    const paid = { id: "paid-psd", projectId: "p", type: "canvas_image", status: "succeeded" as const, clientContext: { nodeId: "child" }, prompt: "", attempts: 1, createdAt: "", updatedAt: "" };
    const query = spyOn(tasks, "queryGenerationTask").mockResolvedValue(paid);
    try {
        const four = layerGraph(4, 2048, true);
        useConfigStore.setState({ config: four.config });
        await expect(runCanvasImageLayerOrder(four.child, four.options)).rejects.toThrow("reached createTask");
        expect(sent.map((req) => req.model)).toEqual([four.config.model]);
        const five = layerGraph(5, 2048, true);
        await expect(runCanvasImageLayerOrder(five.child, five.options)).rejects.toThrow(/PSD.*5 层.*4 层/);
        five.child.metadata!.taskId = paid.id;
        const consumed: string[] = [];
        expect(
            await runCanvasImageLayerOrder(five.child, {
                ...five.options,
                applyGenerationTaskResult: async (_, t) => {
                    consumed.push(t.id);
                },
            }),
        ).toBe(paid.id);
        expect(consumed).toEqual([paid.id]);
        expect(query).toHaveBeenCalledTimes(1);
        expect(submit).toHaveBeenCalledTimes(1);
        expect(sent).toHaveLength(1);
    } finally {
        submit.mockRestore();
        query.mockRestore();
        useConfigStore.setState({ config: previous });
    }
});

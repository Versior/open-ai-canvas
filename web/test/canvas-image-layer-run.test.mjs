import assert from "node:assert/strict";
import test from "node:test";
import { assertImageLayerRun, imageLayerRetryAction } from "../src/lib/canvas/canvas-image-layer-run.mjs";
import * as orders from "../src/lib/canvas/canvas-image-layer-run.mjs";

const input = { sourceId: "photo", storageKey: "resource:original", groupId: "group" };
function graph() {
    const source = { id: "photo", type: "image", metadata: { storageKey: input.storageKey, content: "blob:signed" } };
    const group = { id: "group", metadata: { imageLayerWorkflow: { sourceNodeId: source.id } } };
    const child = { id: "layer", metadata: { layerExtraction: { groupId: group.id } } };
    const nodes = [source, group, child];
    const edges = [
        { id: "result", fromNodeId: source.id, toNodeId: group.id },
        { id: "layer-edge", fromNodeId: group.id, toNodeId: child.id },
    ];
    return { source, group, child, nodes, edges };
}

test("普通图与 PSD 拆分均检查原件、结果组和当次子图；原件重签不会改变订单", () => {
    const { source, group, child, nodes, edges } = graph();
    const check = () => assertImageLayerRun(input, nodes, edges, child.id);
    check();
    source.metadata.content = "blob:renewed";
    check();
    source.metadata.storageKey = "resource:replacement";
    assert.throws(check);
    source.metadata.storageKey = input.storageKey;
    assert.throws(() =>
        assertImageLayerRun(
            input,
            nodes.filter((n) => n !== group),
            edges,
        ),
    );
    assert.throws(() =>
        assertImageLayerRun(
            input,
            nodes.filter((n) => n !== child),
            edges,
            child.id,
        ),
    );
    assert.throws(() => assertImageLayerRun(input, nodes, edges.slice(0, 1), child.id));
    assert.throws(() => assertImageLayerRun(input, nodes, edges.slice(1)));
    delete source.metadata.storageKey;
    assert.throws(() => assertImageLayerRun({ ...input, storageKey: undefined, dataUrl: "blob:previous" }, nodes, edges));
    assertImageLayerRun({ ...input, storageKey: undefined, dataUrl: "blob:renewed" }, nodes, edges);
});

test("PSD 断线重接或被下一组接管时，旧组不能再提交任何子任务", () => {
    const { source, group, child, nodes, edges } = graph();
    const binding = { toolId: "psd", edgeId: "input", sourceId: source.id, storageKey: input.storageKey };
    const tool = { id: "psd", type: "studio-psd", metadata: { psdRun: { ...binding, groupId: group.id } } };
    group.metadata.imageLayerWorkflow.psdInput = binding;
    nodes.push(tool);
    edges[0].fromNodeId = tool.id;
    edges.push({ id: binding.edgeId, fromNodeId: source.id, toNodeId: tool.id });
    const check = () => assertImageLayerRun({ ...input, binding }, nodes, edges, child.id);
    check();
    edges[2].id = "reconnected";
    assert.throws(check);
    edges[2].id = binding.edgeId;
    tool.metadata.psdRun.groupId = "new-group";
    assert.throws(check);
});

test("重试先恢复原单；只有已确认的失败或明确的下一阶段才进入新单校验", () => {
    const task = { id: "paid", status: "succeeded" };
    for (const status of ["queued", "running", "succeeded"]) assert.equal(imageLayerRetryAction({ ...task, status }), "restore");
    assert.equal(imageLayerRetryAction({ ...task, status: "failed", mediaStage: "register" }), "recover");
    assert.equal(imageLayerRetryAction({ ...task, status: "failed", canRecoverMedia: true }), "recover");
    for (const extra of [{ errorCode: "provider_submission_unknown" }, { stage: "submission_unknown" }, { billing: { status: "uncertain" } }, { providerCancelStatus: "uncertain" }]) {
        assert.equal(imageLayerRetryAction({ ...task, status: "failed", ...extra }), "review");
    }
    assert.equal(imageLayerRetryAction(task, { rejectedTaskId: "older" }), "restore");
    assert.equal(imageLayerRetryAction(task, { phase: "background-removal-required", extractionTaskId: task.id }), "restore");
    assert.equal(imageLayerRetryAction(task, { phase: "background-removal-required", extractionTaskId: task.id }, "remove-background"), "submit");
    assert.equal(imageLayerRetryAction(task, { phase: "extract", rejectedTaskId: task.id }, "remove-background"), "review");
    assert.equal(imageLayerRetryAction(task, { phase: "background-removal-required", extractionTaskId: "different" }), "review");
    assert.equal(imageLayerRetryAction({ ...task, billing: { status: "uncertain" } }, { rejectedTaskId: task.id }), "review");
    assert.equal(imageLayerRetryAction(task, { rejectedTaskId: task.id }), "submit");
    assert.equal(imageLayerRetryAction({ ...task, status: "failed" }), "submit");
    assert.equal(imageLayerRetryAction({ ...task, status: "cancelled" }), "review");
    assert.equal(imageLayerRetryAction({ ...task, status: "running" }, { phase: "background-removal-required" }), "restore");
});

test("只读取回不补去背景单；明确追加也不能越过正在运行、保存或费用待核对的原单", () => {
    const extraction = { id: "T1", status: "succeeded" };
    const pending = { phase: "background-removal-required", extractionTaskId: extraction.id };
    for (const status of ["queued", "running"]) {
        assert.equal(imageLayerRetryAction({ ...extraction, status }, pending, "remove-background"), "review");
        assert.equal(imageLayerRetryAction({ ...extraction, status }, pending), "restore");
    }
    assert.equal(imageLayerRetryAction({ ...extraction, billing: { status: "uncertain" } }, pending, "remove-background"), "review");
    const removal = { phase: "remove-background", extractionTaskId: extraction.id };
    const failed = { id: "T2", status: "failed" };
    assert.equal(imageLayerRetryAction(failed, removal), "review");
    assert.equal(imageLayerRetryAction(failed, removal, "remove-background"), "submit");
    assert.equal(imageLayerRetryAction({ ...failed, canRecoverMedia: true }, removal), "recover");
    assert.notEqual(imageLayerRetryAction({ ...failed, canRecoverMedia: true }, removal, "remove-background"), "submit");
    assert.equal(imageLayerRetryAction({ ...failed, id: extraction.id }, removal, "remove-background"), "review");
    assert.equal(imageLayerRetryAction({ ...failed, status: "succeeded" }, { ...removal, rejectedTaskId: failed.id }), "review");
    assert.equal(imageLayerRetryAction({ ...failed, status: "succeeded" }, { ...removal, rejectedTaskId: failed.id }, "remove-background"), "submit");
});

test("重新保存只允许恢复已有媒体；状态在点击后改变也不能新建订单", () => {
    const task = { id: "paid", status: "failed" };
    assert.equal(imageLayerRetryAction(task, { phase: "extract" }, "recover-media"), "review");
    assert.equal(imageLayerRetryAction({ ...task, canRecoverMedia: true }, { phase: "extract" }, "recover-media"), "recover");
    assert.equal(imageLayerRetryAction({ ...task, status: "succeeded" }, { phase: "extract" }, "recover-media"), "restore");
    assert.equal(imageLayerRetryAction({ ...task, status: "succeeded" }, { rejectedTaskId: task.id }, "recover-media"), "review");
});

function recoveryFixture() {
    const layer = {
        groupId: "g",
        sourceNodeId: "photo",
        phase: "background-removal-required",
        index: 1,
        extractionTaskId: "T1",
        allowBackgroundRemoval: true,
        backgroundRemovalModel: "A::edit",
        removalSettings: { model: "A::edit" },
        removalSource: { storageKey: "resource:fg" },
    };
    const node = { id: "child", type: "image", metadata: { status: "idle", taskId: "T1", taskStatus: "succeeded", storageKey: "resource:fg", layerExtraction: layer } };
    return { node, layer };
}

test("点击重新获取只查询旧单：不要求型号在架，也不会进入重试、保存或收费去背景", async () => {
    const { node } = recoveryFixture();
    const reads = [],
        submits = [];
    const handlers = {
        isBusy: () => false,
        retry: (...args) => submits.push(args),
        restore: (live) =>
            orders.observeImageLayerTask(live.metadata.taskId, "p", live.id, new AbortController().signal, {
                read: async (id) => {
                    reads.push(id);
                    return { id, type: "canvas_image", projectId: "p", status: "succeeded", owner: "child" };
                },
                wait: () => assert.fail("已结束的订单不应轮询"),
                nodeId: (task) => task.owner,
                update() {},
            }),
    };
    await orders.dispatchImageLayerRecovery(node, node, "restore", handlers);
    assert.deepEqual(reads, ["T1"]);
    assert.deepEqual(submits, []);
    await orders.dispatchImageLayerRecovery(node, node, "remove-background", handlers);
    assert.deepEqual(submits, [[node, "remove-background"]]);
    const failed = { ...node, metadata: { ...node.metadata, status: "error", taskStatus: "failed", taskCanRecoverMedia: true, layerExtraction: { ...node.metadata.layerExtraction, phase: "extract" } } };
    await orders.dispatchImageLayerRecovery(failed, failed, "recover-media", handlers);
    assert.deepEqual(submits[1], [failed, "recover-media"]);
    assert.deepEqual(reads, ["T1"]);
});

test("旧按钮、无意图调用和组内正在执行的点击不抢占控制器，不改变其他子图", () => {
    const { node, layer } = recoveryFixture();
    const controller = new AbortController();
    const requests = new Map([
        ["g", controller],
        ["sibling", controller],
    ]);
    const handlers = { isBusy: (n) => orders.imageLayerRequestBusy(n, requests, new Set()), restore: () => assert.fail("意外接回"), retry: () => controller.abort() };
    for (const action of ["restore", "remove-background"]) orders.dispatchImageLayerRecovery(node, node, action, handlers);
    requests.delete("g");
    for (const live of [undefined, { ...node, id: "other" }, { ...node, metadata: {} }, { ...node, metadata: { ...node.metadata, taskId: "T2" } }, { ...node, metadata: { ...node.metadata, locked: true } }]) {
        for (const action of ["restore", "remove-background"]) orders.dispatchImageLayerRecovery(node, live, action, handlers);
    }
    for (const changes of [{ allowBackgroundRemoval: false }, { backgroundRemovalModel: "B::edit", removalSettings: { model: "B::edit" } }]) {
        orders.dispatchImageLayerRecovery(node, { ...node, metadata: { ...node.metadata, layerExtraction: { ...layer, ...changes } } }, "remove-background", handlers);
    }
    for (const action of [undefined, "retry", "recover-media"]) orders.dispatchImageLayerRecovery(node, node, action, handlers);
    assert.equal(controller.signal.aborted, false);
    assert.equal(requests.get("sibling"), controller);
});

test("拆层操作按阶段显示：恢复不依赖型号；未授权、状态不明、换原件或保存中不出现付费入口", () => {
    const layer = {
        groupId: "g",
        phase: "background-removal-required",
        index: 1,
        extractionTaskId: "T1",
        allowBackgroundRemoval: true,
        backgroundRemovalModel: "A::edit",
        removalSettings: { model: "A::edit" },
        removalSource: { storageKey: "resource:fg" },
    };
    const meta = { status: "idle", taskId: "T1", taskStatus: "succeeded", storageKey: "resource:fg", layerExtraction: layer };
    const actions = (fields = {}) => orders.imageLayerRecoveryActions({ ...meta, ...fields });
    for (const status of ["idle", "error"]) assert.deepEqual(actions({ status }), ["restore", "remove-background"]);
    assert.deepEqual(actions({ layerExtraction: { ...layer, removalSettings: undefined } }), ["restore"]);
    assert.deepEqual(actions({ layerExtraction: { ...layer, allowBackgroundRemoval: false } }), ["restore"]);
    assert.deepEqual(actions({ storageKey: "resource:replaced" }), []);
    assert.deepEqual(actions({ taskId: "another" }), []);
    assert.deepEqual(actions({ status: "loading" }), []);
    assert.deepEqual(actions({ status: "error", taskStage: "submission_unknown" }), []);
    const removal = { ...layer, phase: "remove-background" };
    const failed = { layerExtraction: removal, status: "error", taskStatus: "failed", taskId: "T2" };
    assert.deepEqual(actions(failed), ["remove-background"]);
    assert.deepEqual(actions({ ...failed, taskMediaStage: "upload", taskCanRecoverMedia: true }), ["recover-media"]);
    assert.deepEqual(actions({ ...failed, taskMediaStage: "upload", taskCanRecoverMedia: false }), []);
    assert.deepEqual(actions({ ...failed, taskStatus: "running" }), ["restore"]);
    assert.deepEqual(actions({ ...failed, layerExtraction: { ...layer, phase: "extract" } }), ["retry"]);
    assert.deepEqual(actions({ ...failed, layerExtraction: undefined, layerDecomposition: {}, taskStatus: "succeeded" }), ["restore"]);
    assert.deepEqual(orders.imageLayerRecoveryActions({ status: "error", taskId: "normal" }), []);
});

test("手动操作不抢占整组、同一子图或原单的恢复；其他组仍可执行", () => {
    const child = { id: "child", metadata: { taskId: "T1", layerExtraction: { groupId: "group" } } };
    const requests = new Map(),
        reads = new Set();
    const busy = () => orders.imageLayerRequestBusy(child, requests, reads);
    assert.equal(busy(), false);
    const controller = new AbortController();
    for (const key of ["group", "child"]) {
        requests.set(key, { controller });
        assert.equal(busy(), true);
        requests.delete(key);
    }
    requests.set("other-group", { controller });
    reads.add("T2");
    assert.equal(busy(), false);
    reads.add("T1");
    assert.equal(busy(), true);
    assert.equal(controller.signal.aborted, false);
});

test("重复提交只用同一把阶段键；换项目、子图、阶段或提取原单不能串单，长度不超过后端限制", async () => {
    const key = (...args) => orders.layerStageOperationId(...args);
    const first = ["画布".repeat(120), "child", "extract"];
    const keys = await Promise.all(
        [first, ["other", "child", "extract"], [first[0], "other", "extract"], [first[0], "child", "decompose"], [first[0], "child", "remove-background", "T1"], [first[0], "child", "remove-background", "T2"]].map((args) => key(...args)),
    );
    assert.equal(await key(...first), keys[0]);
    assert.equal(new Set(keys).size, keys.length);
    assert.ok(keys.every((k) => typeof k === "string" && Buffer.byteLength(k) <= 160));
    await assert.rejects(async () => key("p", "child", "remove-background"));

    const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
    try {
        Object.defineProperty(globalThis, "crypto", { configurable: true, value: {} });
        assert.equal(await key(...first), keys[0]);
        assert.equal(await key(first[0], "child", "remove-background", "T1"), keys[4]);
    } finally {
        if (originalCrypto) Object.defineProperty(globalThis, "crypto", originalCrypto);
    }
});

test("只有明确的输出验收错误才拒绝已绑定订单；存储、过期回调、已交付后确认失败保留原单", () => {
    for (const field of ["layerExtraction", "layerDecomposition"]) {
        const node = { id: "child", metadata: { status: "loading", taskId: "paid", [field]: { sourceNodeId: "source" } } };
        const offline = orders.markImageLayerFailure(node, "paid", new Error("download offline"));
        assert.equal(offline.metadata.status, "error");
        assert.equal(offline.metadata.taskId, "paid");
        assert.equal(offline.metadata[field].rejectedTaskId, undefined);
        assert.equal(imageLayerRetryAction({ id: "paid", status: "succeeded" }, offline.metadata[field]), "restore");
        const rejected = orders.markImageLayerFailure(node, "paid", new orders.ImageLayerOutputError("empty pixels"));
        assert.equal(rejected.metadata[field].rejectedTaskId, "paid");
        assert.equal(orders.markImageLayerFailure(node, "old", new Error("late")), node);
        const saved = { ...node, metadata: { ...node.metadata, status: "success", assetId: "asset" } };
        assert.equal(orders.markImageLayerFailure(saved, "paid", new Error("ack lost")), saved);
    }
});

test("有原件键时只读原件；读取失败不访问预览，无键且取图失败不接受错误网页", async () => {
    const blob = new Blob(["original"]);
    let fetches = 0;
    const fetchImage = async () => {
        fetches++;
        return new Response(blob);
    };
    const input = { storageKey: "resource:1", dataUrl: "thumbnail" };
    assert.equal(await orders.readImageLayerBlob(input, async () => blob, undefined, fetchImage), blob);
    await assert.rejects(
        () =>
            orders.readImageLayerBlob(
                input,
                async () => {
                    throw Error("missing original");
                },
                undefined,
                fetchImage,
            ),
        /missing original/,
    );
    assert.equal(fetches, 0);
    await assert.rejects(() =>
        orders.readImageLayerBlob(
            { dataUrl: "broken" },
            async () => blob,
            undefined,
            async () => new Response("error", { status: 503 }),
        ),
    );
    assert.equal(await (await orders.readImageLayerBlob({ dataUrl: "original" }, async () => blob, undefined, fetchImage)).text(), "original");
});

test("提取和去背景只用已登记原件：同一阶段首次与重试的参考图字节描述完全相同", () => {
    const source = { storageKey: "resource:original", dataUrl: "blob:old", mimeType: "image/webp" };
    const ref = orders.layerOrderReference("photo", source);
    assert.deepEqual(ref, { id: "photo", name: "reference-photo.png", type: "image/webp", dataUrl: "", storageKey: "resource:original" });
    assert.deepEqual(orders.layerOrderReference("photo", { ...source, dataUrl: "blob:new" }), ref);
    const extracted = { storageKey: "resource:normalized", mimeType: "image/png" };
    assert.equal(orders.layerOrderReference("child", extracted).storageKey, "resource:normalized");
    assert.throws(() => orders.layerOrderReference("child", { dataUrl: "blob:preview" }));
});

test("无单号只允许按已登记的新阶段重发，旧画布或不明提交留给任务中心核对", () => {
    for (const stageOrders of [undefined, false, true]) {
        assert.equal(orders.canReplayUnboundLayer({ taskStage: "submission_unknown" }, stageOrders), false);
        assert.equal(orders.canReplayUnboundLayer({ taskStatus: "running" }, stageOrders), false);
        assert.equal(orders.canReplayUnboundLayer({ taskId: "other" }, stageOrders), false);
        assert.equal(orders.canReplayUnboundLayer({}, stageOrders), stageOrders === true);
    }
});

test("第一次回执才替换旧单；换单后拒绝旧进度、旧结果和迟到的异常", () => {
    let liveId = "extraction";
    const receipt = orders.layerReceipt(liveId, () => ({ id: "child", metadata: { taskId: liveId } }));
    receipt.check();
    assert.equal(liveId, "extraction");
    let resets = 0;
    const bind = (id) =>
        receipt.bind(id, (first) => {
            if (first) resets++;
            liveId = id;
        });
    bind("removal");
    bind("removal");
    assert.equal(resets, 1);
    assert.throws(() => bind("extraction"), { name: "AbortError" });
    liveId = "another-task";
    assert.throws(() => receipt.check("removal"), { name: "AbortError" });
    assert.equal(orders.markImageLayerFailure({ metadata: { taskId: liveId } }, receipt.id, Error()).metadata.taskId, "another-task");
});

test("新单只接受有效目录的渠道标识；过时或裸型号偏好不抢占可用项", () => {
    const catalog = ["A::image", "B::image", "C::dedicated"];
    assert.equal(
        orders.initialLayerModel(catalog, ["image", "deleted::image"], (m) => m !== catalog[0]),
        "B::image",
    );
    assert.equal(
        orders.initialLayerModel(catalog, ["B::image"], () => true),
        "B::image",
    );
    assert.equal(
        orders.initialLayerModel([], ["image"], () => true),
        "",
    );
});

test("刷新再次接收同一提取单仍等待去背景，不把原图标为完成", () => {
    const layer = { index: 1, phase: "extract", allowBackgroundRemoval: true };
    const pending = orders.completedImageLayerExtraction(layer, "extract-1", false);
    assert.equal(pending.phase, "background-removal-required");
    assert.equal(pending.extractionTaskId, "extract-1");
    const replay = orders.completedImageLayerExtraction(pending, "extract-1", false);
    assert.deepEqual(replay, pending);
    const removal = orders.completedImageLayerExtraction({ ...pending, phase: "remove-background" }, "remove-1", true);
    assert.equal(removal.phase, "complete");
    assert.equal(removal.extractionTaskId, "extract-1");
    assert.throws(() => orders.completedImageLayerExtraction(pending, "another", false), /原单/);
    assert.throws(() => orders.completedImageLayerExtraction({ ...pending, phase: "remove-background" }, "remove-1", false), orders.ImageLayerOutputError);
});

test("拆层预算按原件和整份计划计算，边界可用，缺层数或不可信尺寸不发单", () => {
    const size = { width: 4096, height: 4096 };
    assert.doesNotThrow(() => orders.assertImageLayerPixelBudget(size, 4));
    assert.throws(() => orders.assertImageLayerPixelBudget(size, 5), /总像素/);
    for (const total of [undefined, 0, -1, 2.5, NaN, Infinity]) assert.throws(() => orders.assertImageLayerPixelBudget(size, total), /层数/);
    for (const width of [0, -1, 0.5, NaN, 4097]) assert.throws(() => orders.assertImageLayerPixelBudget({ ...size, width }, 2), /尺寸|单层/);
});

test("PSD 规划前按至少两层，出计划后按实数；普通图片不受 PSD 导出限制", () => {
    const check = (width, height, count, psd = true) => orders.assertImageLayerPixelBudget({ width, height }, count, psd);
    assert.throws(() => check(4096, 4096, 2), /PSD/);
    assert.doesNotThrow(() => check(4096, 4096, 2, false));
    assert.doesNotThrow(() => check(2048, 2048, 4));
    assert.throws(() => check(2048, 2048, 5), /PSD/);
    assert.doesNotThrow(() => check(2048, 2048, 5, false));
    assert.throws(() => check(30001, 1, 2), /PSD/);
    assert.throws(() => check(1, 1, 33), /PSD/);
});

test("去背景只接受同一提取回执、登记的当前原件和用户授权的型号", () => {
    const layer = { phase: "background-removal-required", index: 1, extractionTaskId: "paid", allowBackgroundRemoval: true, backgroundRemovalModel: "A::edit", removalSettings: { model: "A::edit" }, removalSource: { storageKey: "resource:foreground" } };
    const meta = { taskId: "paid", storageKey: layer.removalSource.storageKey, layerExtraction: layer };
    assert.equal(orders.canContinueLayerRemoval(meta), true);
    for (const patch of [
        { taskId: "new" },
        { storageKey: "resource:replacement" },
        ...[{ index: 0 }, { phase: "extract" }, { allowBackgroundRemoval: false }, { backgroundRemovalModel: "B::edit" }, { removalSource: undefined }, { extractionTaskId: undefined }, { rejectedTaskId: "paid" }].map((fields) => ({
            layerExtraction: { ...layer, ...fields },
        })),
    ]) {
        assert.equal(orders.canContinueLayerRemoval({ ...meta, ...patch }), false);
    }
    for (const status of ["idle", "loading", "error"]) {
        const node = { id: "child", metadata: { ...meta, status, errorDetails: "old" } };
        const restored = orders.restorePendingImageLayer(node, "paid");
        assert.equal(restored.metadata.status, "idle");
        assert.equal(restored.metadata.errorDetails, undefined);
        assert.equal(restored.metadata.layerExtraction, layer);
        assert.equal(orders.restorePendingImageLayer(node, "other"), node);
        for (const fields of [{ taskId: "new" }, { storageKey: "resource:replacement" }, { layerExtraction: { ...layer, phase: "remove-background" } }]) {
            const changed = { ...node, metadata: { ...node.metadata, ...fields } };
            assert.equal(orders.restorePendingImageLayer(changed, "paid"), changed);
        }
    }
    const retry = { ...meta, taskId: "removal", taskStatus: "failed", layerExtraction: { ...layer, phase: "remove-background" } };
    assert.equal(orders.canContinueLayerRemoval(retry), true);
    for (const patch of [{ taskStatus: "running" }, { taskId: "paid" }, { taskCanRecoverMedia: true }, { taskStage: "submission_unknown" }, { taskMediaStage: "upload" }, { storageKey: "changed" }])
        assert.equal(orders.canContinueLayerRemoval({ ...retry, ...patch }), false);
});

test("批次前置校验或中断失败：未发单层退出加载，已发单、已完成与其他组不动", () => {
    const node = (id, groupId, status, taskId) => ({ id, metadata: { layerExtraction: { groupId }, status, taskId } });
    const group = { id: "batch", metadata: { status: "loading" } };
    const unbound = node("pending", "batch", "loading");
    const processing = node("paid", "batch", "loading", "order");
    const complete = node("saved", "batch", "success");
    const other = node("unrelated", "elsewhere", "loading");
    const alreadyFailed = node("failed", "batch", "error");
    const fail = (n) => orders.markImageLayerBatchFailure(n, "batch", Error("图层总像素量超过处理上限"));
    for (const n of [group, unbound]) {
        assert.equal(fail(n).metadata.status, "error");
        assert.match(fail(n).metadata.errorDetails, /像素/);
    }
    for (const n of [processing, complete, other, alreadyFailed]) assert.equal(fail(n), n);
});

test("两类拆层仅消费本节点明确绑定、没有被验收拒绝的那一单", () => {
    for (const field of ["layerExtraction", "layerDecomposition"]) {
        const split = { [field]: { rejectedTaskId: "bad" } };
        assert.equal(orders.canConsumeImageLayerTask(split, "recent"), false);
        assert.equal(orders.canConsumeImageLayerTask({ ...split, taskId: "new" }, "late"), false);
        assert.equal(orders.canConsumeImageLayerTask({ ...split, taskId: "bad" }, "bad"), false);
        assert.equal(orders.canConsumeImageLayerTask({ ...split, taskId: "new" }, "new"), true);
    }
    assert.equal(orders.canConsumeImageLayerTask({}, "regular"), true);
});

test("刷新只查询原单，单号、项目或子图不对时不绑定；读取失败不轮询也不另发单", async () => {
    const task = { id: "paid", projectId: "p", type: "canvas_image", clientContext: { nodeId: "child" }, status: "succeeded" };
    const updates = [];
    const run = (read, wait = () => assert.fail("不应进入轮询")) => orders.observeImageLayerTask("paid", "p", "child", new AbortController().signal, { read, wait, nodeId: (t) => t.clientContext.nodeId, update: (t) => updates.push(t.status) });
    await assert.rejects(
        () =>
            run(async () => {
                throw Error("404");
            }),
        /404/,
    );
    for (const patch of [{ id: "other" }, { projectId: "elsewhere" }, { type: "canvas_text" }, { clientContext: { nodeId: "sibling" } }, { clientContext: { nodeId: "" } }]) {
        await assert.rejects(() => run(async () => ({ ...task, ...patch })), /原单/);
    }
    assert.deepEqual(updates, []);
    assert.equal(
        await run(async (id) => {
            assert.equal(id, "paid");
            return task;
        }),
        task,
    );
    assert.equal(
        await run(
            async () => ({ ...task, status: "running" }),
            async (id, options) => {
                assert.equal(id, "paid");
                options.onTaskUpdate(task);
                return task;
            },
        ),
        task,
    );
    assert.deepEqual(updates, ["succeeded", "running", "succeeded"]);
});

import { checkPsdSize, psdInputBinding, psdResultRoot, samePsdInput } from "./layered-psd-plan.mjs";

const SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
    0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
    0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
    0xc67178f2,
]);

/** @param {number} value @param {number} bits @returns {number} */
function rotr(value, bits) {
    return ((value >>> bits) | (value << (32 - bits))) >>> 0;
}

/** 纯 JS 标准 FIPS 180-4 SHA-256，供无 crypto.subtle 的非安全上下文回退，避免 .mjs 依赖 .ts。
 * @param {Uint8Array} data @returns {string} */
function sha256HexFallback(data) {
    const len = data.byteLength;
    const paddedLen = ((len + 9 + 63) >>> 6) << 6;
    const padded = new Uint8Array(paddedLen);
    padded.set(data, 0);
    padded[len] = 0x80;

    const view = new DataView(padded.buffer);
    view.setUint32(paddedLen - 8, Math.floor(len / 0x20000000), false);
    view.setUint32(paddedLen - 4, (len << 3) >>> 0, false);

    let h0 = 0x6a09e667;
    let h1 = 0xbb67ae85;
    let h2 = 0x3c6ef372;
    let h3 = 0xa54ff53a;
    let h4 = 0x510e527f;
    let h5 = 0x9b05688c;
    let h6 = 0x1f83d9ab;
    let h7 = 0x5be0cd19;

    const w = new Uint32Array(64);
    for (let offset = 0; offset < paddedLen; offset += 64) {
        for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4, false);
        for (let i = 16; i < 64; i += 1) {
            const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
            const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
            w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
        }
        let a = h0,
            b = h1,
            c = h2,
            d = h3,
            e = h4,
            f = h5,
            g = h6,
            h = h7;
        for (let i = 0; i < 64; i += 1) {
            const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            const ch = (e & f) ^ (~e & g);
            const temp1 = (h + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
            const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            const maj = (a & b) ^ (a & c) ^ (b & c);
            const temp2 = (s0 + maj) >>> 0;
            h = g;
            g = f;
            f = e;
            e = (d + temp1) >>> 0;
            d = c;
            c = b;
            b = a;
            a = (temp1 + temp2) >>> 0;
        }
        h0 = (h0 + a) >>> 0;
        h1 = (h1 + b) >>> 0;
        h2 = (h2 + c) >>> 0;
        h3 = (h3 + d) >>> 0;
        h4 = (h4 + e) >>> 0;
        h5 = (h5 + f) >>> 0;
        h6 = (h6 + g) >>> 0;
        h7 = (h7 + h) >>> 0;
    }

    const digest = new Uint8Array(32);
    const out = new DataView(digest.buffer);
    out.setUint32(0, h0, false);
    out.setUint32(4, h1, false);
    out.setUint32(8, h2, false);
    out.setUint32(12, h3, false);
    out.setUint32(16, h4, false);
    out.setUint32(20, h5, false);
    out.setUint32(24, h6, false);
    out.setUint32(28, h7, false);
    return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** @param {string} text @returns {Promise<string>} */
async function sha256Hex(text) {
    const bytes = new TextEncoder().encode(text);
    const subtle = globalThis.crypto?.subtle;
    if (typeof subtle?.digest === "function") {
        const digest = await subtle.digest("SHA-256", bytes);
        return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    }
    return sha256HexFallback(bytes);
}

/** @typedef {import('../../types/canvas').CanvasNodeData} Node
 * @typedef {import('../../types/canvas').CanvasConnection} Edge
 * @typedef {import('../../types/canvas').PsdInputBinding} Binding
 * @typedef {import('../../types/canvas').CanvasNodeMetadata} Meta
 * @typedef {import('../../services/api/task-center').GenerationTask} Task
 * @typedef {'extract' | 'remove-background' | 'decompose'} Stage
 * @typedef {'remove-background' | 'recover-media'} ImageLayerRetryIntent
 * @typedef {'restore' | 'retry' | ImageLayerRetryIntent} ImageLayerRecoveryAction */

/** @param {string} projectId @param {string} nodeId @param {Stage} stage @param {string} [extractionTaskId] */
export async function layerStageOperationId(projectId, nodeId, stage, extractionTaskId) {
    if (!projectId || !nodeId || !["extract", "remove-background", "decompose"].includes(stage) || (stage === "remove-background" && !extractionTaskId)) throw new Error("缺少拆分阶段或提取原单，不能提交");
    const identity = JSON.stringify([projectId, nodeId, stage, stage === "remove-background" ? extractionTaskId : null]);
    return `layer:${await sha256Hex(identity)}`;
}

export class ImageLayerOutputError extends Error {}

export const MAX_LAYER_PIXELS = 16_777_216;
export const MAX_GROUP_PIXELS = 67_108_864;

/** @param {{width: number, height: number}} canvas @param {number | undefined} total @param {boolean} [forPsd] */
export function assertImageLayerPixelBudget({ width, height }, total, forPsd = false) {
    if (!total || !Number.isSafeInteger(total) || total < 2) throw new Error("缺少有效的计划层数，请重新确认拆分");
    if (forPsd) checkPsdSize(width, height, total);
    if (![width, height].every((n) => Number.isSafeInteger(n) && n > 0) || width * height > MAX_LAYER_PIXELS) throw new Error("单层尺寸无效或像素量超过处理上限");
    if (width * height * total > MAX_GROUP_PIXELS) throw new Error("图层总像素量超过处理上限");
}

/** @param {Meta | undefined} meta */
export function imageLayerOrder(meta) {
    return meta?.layerExtraction ?? meta?.layerDecomposition;
}

/** @param {Meta | undefined} meta @param {string} taskId */
export function canConsumeImageLayerTask(meta, taskId) {
    const order = imageLayerOrder(meta);
    return !order || (meta?.taskId === taskId && order.rejectedTaskId !== taskId);
}

/** @param {Task} task @param {string} id @param {string} projectId @param {string} childId @param {string} owner */
export function assertImageLayerReceipt(task, id, projectId, childId, owner) {
    if (!owner || owner !== childId || task.id !== id || task.projectId !== projectId || task.type !== "canvas_image") throw new Error("原单不属于此拆分节点，请到任务中心核对");
}

/** 刷新/重新获取只读原单。已结束的单不订阅；读取失败让 UI 退出加载，不能被订阅的自动重连吞掉。
 * @param {string} id @param {string} projectId @param {string} childId @param {AbortSignal} signal
 * @param {{read: typeof import('../../services/api/task-center').queryGenerationTask, wait: typeof import('../../services/api/task-center').waitForGenerationTask, nodeId: (t: Task) => string, update: (t: Task) => void}} deps */
export async function observeImageLayerTask(id, projectId, childId, signal, { read, wait, nodeId, update }) {
    /** @param {Task} task */
    const check = (task) => {
        signal.throwIfAborted();
        assertImageLayerReceipt(task, id, projectId, childId, nodeId(task));
    };
    const task = await read(id, { signal });
    check(task);
    update(task);
    if (task.status !== "queued" && task.status !== "running") return task;
    const completed = await wait(id, {
        signal,
        initialTask: task,
        timeoutMs: 25 * 60_000,
        onTaskUpdate: (t) => {
            check(t);
            update(t);
        },
    });
    check(completed);
    return completed;
}

/** 再次消费提取单不是去背景单的回执；不推进已记录的阶段。
 * @param {NonNullable<Meta['layerExtraction']>} layer @param {string} taskId @param {boolean} transparent @returns {NonNullable<Meta['layerExtraction']>} */
export function completedImageLayerExtraction(layer, taskId, transparent) {
    if (layer.phase === "background-removal-required" && layer.extractionTaskId !== taskId) throw new Error("提取原单已变化");
    if (layer.phase === "remove-background" && !transparent) throw new ImageLayerOutputError("去背景结果未包含有效透明区域；未再次提交模型");
    const extracting = layer.phase === "extract";
    const waiting = (layer.phase === "background-removal-required" && layer.extractionTaskId === taskId) || (extracting && layer.index > 0 && layer.allowBackgroundRemoval && !transparent);
    return { ...layer, phase: waiting ? "background-removal-required" : "complete", extractionTaskId: extracting ? taskId : layer.extractionTaskId, rejectedTaskId: undefined };
}

/** @param {{phase?: string, extractionTaskId?: string} | undefined} layer @param {string | undefined} taskId */
export function isLayerRemovalStage(layer, taskId) {
    return layer?.phase === "background-removal-required" || layer?.phase === "remove-background" || (layer?.phase === "complete" && !!taskId && !!layer.extractionTaskId && layer.extractionTaskId !== taskId);
}

/** 子图和整组共用控制器；手动操作不能用 startGenerationRequest 抢占它。 @param {Node} node @param {ReadonlyMap<string, unknown>} requests @param {ReadonlySet<string>} reads */
export function imageLayerRequestBusy(node, requests, reads) {
    return requests.has(node.id) || requests.has(node.metadata?.layerExtraction?.groupId ?? node.id) || (!!node.metadata?.taskId && reads.has(node.metadata.taskId));
}

/** 两个面板与点击入口共用同一份操作清单；读取原单不要求渠道仍然上架。
 * @param {Meta | undefined} meta @returns {ImageLayerRecoveryAction[]} */
export function imageLayerRecoveryActions(meta) {
    if (!meta || !imageLayerOrder(meta) || (meta.status !== "error" && meta.status !== "idle")) return [];
    if (meta.taskStage === "submission_unknown" || meta.taskErrorCode === "provider_submission_unknown" || meta.generationErrorCode === "provider_submission_unknown" || meta.taskStatus === "cancelled") return [];
    const layer = meta.layerExtraction;
    const id = meta.taskId;
    if (layer?.phase === "background-removal-required") {
        if (!id || layer.extractionTaskId !== id || layer.rejectedTaskId === id || (meta.storageKey && layer.removalSource?.storageKey && layer.removalSource.storageKey !== meta.storageKey)) return [];
        return canContinueLayerRemoval(meta) ? ["restore", "remove-background"] : ["restore"];
    }
    if (meta.status !== "error") return [];
    if (id && meta.taskStatus === "failed" && (meta.taskCanRecoverMedia || meta.taskMediaStage)) return meta.taskCanRecoverMedia === false ? [] : ["recover-media"];
    if (id && meta.taskStatus !== "failed" && imageLayerOrder(meta)?.rejectedTaskId !== id) return ["restore"];
    if (isLayerRemovalStage(layer, id)) return canContinueLayerRemoval(meta) ? ["remove-background"] : [];
    return ["retry"];
}

/** 按钮只授权渲染时显示的操作。换单、换计划或组内占用后，旧点击不能变成另一笔订单。
 * @param {Node} shown @param {Node | undefined} live @param {ImageLayerRecoveryAction | undefined} action
 * @param {{isBusy: (n: Node) => boolean, restore: (n: Node) => Promise<void>, retry: (n: Node, intent?: ImageLayerRetryIntent) => Promise<void>}} handlers */
export function dispatchImageLayerRecovery(shown, live, action, { isBusy, restore, retry }) {
    if (!action || !live || live.id !== shown.id || live.metadata?.locked || live.metadata?.taskId !== shown.metadata?.taskId || isBusy(live)) return;
    if (!imageLayerRecoveryActions(shown.metadata).includes(action) || !imageLayerRecoveryActions(live.metadata).includes(action)) return;
    if (action === "restore") return restore(live);
    if (imageLayerOrder(shown.metadata) !== imageLayerOrder(live.metadata)) return;
    return retry(live, action === "retry" ? undefined : action);
}

/** 只控制付费入口。能否读原单不依赖本机的授权、型号或规格。 @param {Meta | undefined} meta */
export function canContinueLayerRemoval(meta) {
    const layer = meta?.layerExtraction;
    if (
        !layer ||
        !meta.taskId ||
        !isLayerRemovalStage(layer, meta.taskId) ||
        layer.index <= 0 ||
        layer.allowBackgroundRemoval !== true ||
        !layer.extractionTaskId ||
        !meta.storageKey ||
        layer.removalSource?.storageKey !== meta.storageKey ||
        !layer.backgroundRemovalModel ||
        layer.removalSettings?.model !== layer.backgroundRemovalModel ||
        meta.taskStage === "submission_unknown" ||
        meta.taskErrorCode === "provider_submission_unknown" ||
        meta.generationErrorCode === "provider_submission_unknown"
    )
        return false;
    if (layer.phase === "background-removal-required") return layer.extractionTaskId === meta.taskId && layer.rejectedTaskId !== meta.taskId && (!meta.taskStatus || meta.taskStatus === "succeeded");
    return layer.extractionTaskId !== meta.taskId && ((meta.taskStatus === "failed" && !meta.taskMediaStage && !meta.taskCanRecoverMedia) || (meta.taskStatus === "succeeded" && layer.rejectedTaskId === meta.taskId));
}

/** 原件已物化时消费器可能不再写回，重新获取也必须退出 loading，但不能推进阶段。 @param {Node} node @param {string} id @returns {Node} */
export function restorePendingImageLayer(node, id) {
    const meta = node.metadata;
    const layer = meta?.layerExtraction;
    if (!id || meta?.taskId !== id || layer?.phase !== "background-removal-required" || layer.extractionTaskId !== id || layer.rejectedTaskId === id || !meta.storageKey || layer.removalSource?.storageKey !== meta.storageKey) return node;
    if (meta.status === "idle" && !meta.errorDetails && !meta.resourceReloadAvailable) return node;
    return { ...node, metadata: { ...meta, status: "idle", errorDetails: undefined, resourceReloadAvailable: undefined } };
}

/** @param {string} nodeId @param {{storageKey?: string, mimeType?: string} | undefined} source */
export function layerOrderReference(nodeId, source) {
    if (!nodeId || !source?.storageKey) throw new Error("缺少已保存的拆层参考图，请先恢复原件");
    return { id: nodeId, name: `reference-${nodeId}.png`, type: source.mimeType || "image/png", storageKey: source.storageKey, dataUrl: "" };
}

/** @param {Meta} meta @param {boolean | undefined} stageOrders */
export function canReplayUnboundLayer(meta, stageOrders) {
    return stageOrders === true && !meta.taskId && !meta.taskStatus && meta.taskStage !== "submission_unknown" && meta.taskErrorCode !== "provider_submission_unknown" && meta.generationErrorCode !== "provider_submission_unknown";
}

/** @param {string | undefined} originalId @param {() => Node | undefined} read */
export function layerReceipt(originalId, read) {
    let id = originalId;
    let bound = false;
    /** @param {string} [incoming] */
    const check = (incoming) => {
        const live = read();
        if (!live || live.metadata?.taskId !== id || (incoming !== undefined && incoming !== id)) throw new DOMException("拆层订单已变化", "AbortError");
    };
    return {
        get id() {
            return id;
        },
        check,
        /** @param {string} incoming @param {(first: boolean) => void} apply */
        bind(incoming, apply) {
            check(bound ? incoming : undefined);
            if (!incoming) throw new Error("未收到拆层任务单号");
            apply(!bound);
            bound = true;
            id = incoming;
        },
    };
}

/** @param {string[]} catalog @param {string[]} preferred @param {(model: string) => boolean} supports */
export function initialLayerModel(catalog, preferred, supports) {
    return [...preferred.filter((model) => catalog.includes(model)), ...catalog].find(supports) || "";
}

/** Only a verified defect in this order's output authorizes a fresh generation.
 * @param {Node} node @param {string | undefined} expectedId @param {unknown} error @returns {Node} */
export function markImageLayerFailure(node, expectedId, error) {
    const meta = node.metadata;
    if (!meta || meta.taskId !== expectedId || (meta.status === "success" && meta.assetId && !(error instanceof ImageLayerOutputError))) return node;
    const rejected = expectedId && error instanceof ImageLayerOutputError;
    return {
        ...node,
        metadata: {
            ...meta,
            status: "error",
            errorDetails: error instanceof Error ? error.message : "拆层未完成",
            ...(rejected && meta.layerExtraction ? { layerExtraction: { ...meta.layerExtraction, rejectedTaskId: expectedId } } : {}),
            ...(rejected && meta.layerDecomposition ? { layerDecomposition: { ...meta.layerDecomposition, rejectedTaskId: expectedId } } : {}),
            ...(rejected ? { resourceReloadAvailable: undefined } : {}),
        },
    };
}

/** 批次错误只结算这次尚未收到回执的占位，不覆盖其他阶段的结果或诊断。
 * @param {Node} node @param {string} groupId @param {unknown} error */
export function markImageLayerBatchFailure(node, groupId, error) {
    if ((node.id !== groupId && node.metadata?.layerExtraction?.groupId !== groupId) || node.metadata?.status !== "loading" || node.metadata.taskId) return node;
    return markImageLayerFailure(node, undefined, error);
}

/** @param {{dataUrl: string, storageKey?: string}} input @param {(key: string) => Promise<Blob>} readOriginal @param {AbortSignal} [signal] @param {typeof fetch} [fetchImage] */
export async function readImageLayerBlob(input, readOriginal, signal, fetchImage = fetch) {
    signal?.throwIfAborted();
    if (input.storageKey) return readOriginal(input.storageKey);
    if (!input.dataUrl) throw new Error("缺少图层原件");
    const response = await fetchImage(input.dataUrl, { signal });
    if (!response.ok) throw new Error("无法读取完整图层资源");
    return response.blob();
}

/** Re-read the graph at the order boundary, not just when opening the dialog.
 * @param {{sourceId: string, storageKey?: string, dataUrl?: string, binding?: Binding, groupId?: string}} run
 * @param {Node[]} nodes @param {Edge[]} edges @param {string} [childId] */
export function assertImageLayerRun({ sourceId, storageKey, dataUrl, binding, groupId }, nodes, edges, childId) {
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const source = byId.get(sourceId);
    const meta = source?.metadata;
    if (source?.type !== "image" || !meta || meta.storageKey !== storageKey || (!storageKey && (!dataUrl || meta.content !== dataUrl))) throw Error("拆分原图已删除或换版，请重新选择原图");
    const tool = binding && byId.get(binding.toolId);
    if (binding && (binding.sourceId !== sourceId || !samePsdInput(binding, psdInputBinding(tool, byId, edges)))) throw Error("PSD 输入已变化，请重新打开拆分");
    if (!groupId) return;
    const workflow = byId.get(groupId)?.metadata?.imageLayerWorkflow;
    if (
        workflow?.sourceNodeId !== sourceId ||
        (binding ? !samePsdInput(binding, workflow.psdInput) || psdResultRoot(tool, binding, byId, edges)?.id !== groupId : workflow.psdInput || !edges.some((e) => e.fromNodeId === sourceId && e.toNodeId === groupId))
    )
        throw Error("拆分结果组已删除、断线或被替换");
    if (childId && (byId.get(childId)?.metadata?.layerExtraction?.groupId !== groupId || !edges.some((e) => e.fromNodeId === groupId && e.toNodeId === childId))) throw Error("拆分子图已删除或断线，未提交后续任务");
}

/** @param {Task} task @param {{phase?: string, rejectedTaskId?: string, extractionTaskId?: string}} [layer] @param {ImageLayerRetryIntent} [intent] */
export function imageLayerRetryAction(task, layer, intent) {
    const pending = layer?.phase === "background-removal-required";
    const removal = isLayerRemovalStage(layer, task.id);
    const pay = intent === "remove-background";
    if (pay && !removal) return "review";
    if (task.status === "queued" || task.status === "running") return pay ? "review" : "restore";
    if (pending && (task.id !== layer.extractionTaskId || task.status !== "succeeded" || task.id === layer.rejectedTaskId)) return "review";
    if (task.status === "succeeded" && layer?.rejectedTaskId !== task.id && !(pending && pay)) return "restore";
    if (task.status === "failed" && (task.canRecoverMedia || task.mediaStage)) return task.canRecoverMedia === false || pay ? "review" : "recover";
    if (intent === "recover-media" || (removal && (!pay || !layer?.extractionTaskId || (!pending && task.id === layer.extractionTaskId)))) return "review";
    if (task.errorCode === "provider_submission_unknown" || task.stage === "submission_unknown" || task.billing?.status === "uncertain" || task.providerCancelStatus === "uncertain") return "review";
    return task.status === "failed" || task.status === "succeeded" ? "submit" : "review";
}

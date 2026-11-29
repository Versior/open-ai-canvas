/** @typedef {import('../../types/canvas').CanvasNodeData} Node
 * @typedef {import('../../types/canvas').CanvasConnection} Edge
 * @typedef {import('../../types/canvas').PsdInputBinding} Binding */

export function checkPsdSize(width, height, count) {
    if (!Number.isInteger(count) || count < 2 || count > 32) throw Error("PSD 需要 2–32 个独立图层");
    if (![width, height].every((n) => Number.isSafeInteger(n) && n > 0 && n <= 30_000)) throw Error("PSD 尺寸无效：宽和高均须为 1–30000 像素");
    const maxLayers = Math.floor(16_777_216 / (width * height));
    if (count > maxLayers) throw Error(`PSD 按原图 ${width} × ${height} 导出，${count} 层超过总像素上限。${maxLayers < 2 ? "请缩小原图，至少要能容纳两层。" : `请缩小原图，或将图层减少到 ${maxLayers} 层以内。`}`);
}

/** @param {Node | undefined} tool @param {ReadonlyMap<string, Node>} byId @param {Edge[]} edges @returns {Binding | undefined} */
export function psdInputBinding(tool, byId, edges) {
    if (tool?.type !== "studio-psd" || tool.metadata?.locked) return;
    const input = edges.filter((e) => e.toNodeId === tool.id);
    if (input.length !== 1) return;
    const source = byId.get(input[0].fromNodeId);
    if (source?.type !== "image" || !source.metadata?.storageKey || source.metadata.workflowKind === "character") return;
    return { toolId: tool.id, edgeId: input[0].id, sourceId: source.id, storageKey: source.metadata.storageKey };
}

/** @param {Binding | undefined} a @param {Binding | undefined} b */
export function samePsdInput(a, b) {
    return !!a && !!b && a.toolId === b.toolId && a.edgeId === b.edgeId && a.sourceId === b.sourceId && a.storageKey === b.storageKey;
}

/** @param {Node} tool @param {Binding | undefined} binding @param {ReadonlyMap<string, Node>} byId @param {Edge[]} edges */
export function psdResultRoot(tool, binding, byId, edges) {
    const run = tool.metadata?.psdRun;
    if (!run || !samePsdInput(run, binding) || !edges.some((e) => e.fromNodeId === tool.id && e.toNodeId === run.groupId)) return;
    const root = byId.get(run.groupId);
    return root?.metadata?.imageLayerWorkflow?.sourceNodeId === run.sourceId ? root : undefined;
}

/** @param {Node} root @param {ReadonlyMap<string, Node>} byId @param {Edge[]} edges @returns {Binding | undefined} */
export function psdRetryInput(root, byId, edges) {
    const binding = root.metadata?.imageLayerWorkflow?.psdInput;
    const tool = binding && byId.get(binding.toolId);
    if (!binding) return;
    if (!tool || !samePsdInput(binding, psdInputBinding(tool, byId, edges)) || psdResultRoot(tool, binding, byId, edges)?.id !== root.id) throw Error("PSD 工具、结果组或原件已变化，请回到拆分节点重新配置");
    return binding;
}

/** @param {Node} root @param {ReadonlyMap<string, Node>} byId */
export function psdLayerSnapshot(root, byId) {
    const group = root.metadata?.imageLayerGroup;
    if (root.metadata?.status !== "success" || !group || group.incomplete || group.compositeStatus !== "ready") throw Error("图层尚未全部就绪，不能导出 PSD");
    checkPsdSize(group.width, group.height, group.layers.length);
    const keys = new Set();
    const layers = group.layers.map(({ nodeId, x, y, visible }) => {
        const node = byId.get(nodeId);
        const key = node?.metadata?.storageKey;
        if (!key || keys.has(key) || node.metadata.status !== "success" || node.metadata.imageLayer?.groupId !== root.id || !Number.isSafeInteger(x) || !Number.isSafeInteger(y) || typeof visible !== "boolean")
            throw Error("图层原件缺失、重复或不属于当前结果组");
        keys.add(key);
        return { name: node.title, key, left: x, top: y, visible };
    });
    return { width: group.width, height: group.height, layers };
}

export const studioTools = /** @type {const} */ ({
    "studio-cutout": {
        title: "AI 抠图",
        searchAlias: "去除背景",
        group: "主体与图层",
        mode: "hybrid",
        min: 1,
        max: 1,
        source: "主体原图",
        detail: "保留主体和边缘，移除背景并交付透明 PNG",
        local: "本机前景分割",
        prompt: "从图1中抠出完整主体，保留原有轮廓、细小边缘、材质和颜色，不重设计主体，不加投影。移除背景，输出具有真实 alpha 透明背景的 PNG，不绘制白底或棋盘格。",
    },
    "product-variation": {
        title: "商品裂变",
        group: "电商",
        mode: "hybrid",
        min: 1,
        max: 1,
        source: "商品原图",
        detail: "保留同一商品，用不同构图、场景和布光生成候选图",
        local: "保真换底 ZIP",
        prompt: "以图1实拍商品为同一 SKU，生成一张独立电商商品照。保持商品数量、版型、材质、印字和配色，只改变场景、构图与布光。不做拼图，不添加卖点、价格或水印。",
    },
    "print-extraction": {
        title: "印花提取",
        group: "图片精修",
        mode: "hybrid",
        min: 1,
        max: 1,
        source: "印花原图",
        detail: "提取整图或指定区域的印花，交付透明 PNG",
        local: "按底色去背",
        prompt: "只提取图1内的印花图案，去除织物、褶皱、人体、商品轮廓与底色，保留实际可见的图形、字形、颜色和边缘。不补造缺失部分。输出具有真实透明背景的 PNG，不绘制白底、棋盘格或投影。",
    },
    "studio-expand": {
        title: "智能扩图",
        group: "图片精修",
        mode: "hybrid",
        min: 1,
        max: 1,
        source: "画面原图",
        detail: "图片模型生成画外景物；需要保留原像素时选本地延展",
        local: "原像素延展",
        prompt: "以图1为原始构图向画面四周扩展取景，拉远镜头，让原有主体完整地位于画面内并为画外场景留出空间。自然续接透视、光线与地面纹理，不复制主体、不做镜像边框。",
    },
    "studio-detail": {
        title: "服装工艺细节",
        group: "电商",
        mode: "hybrid",
        min: 1,
        max: 1,
        source: "服装原图",
        detail: "用图片模型生成工艺特写。核实针脚请看原图取样",
        local: "原图取样",
        prompt: "根据图1服装生成单幅电商微距工艺特写。优先选择原图清晰可见的领口、袖口、包边、缝线或织纹，按用户指定的部位构图。保留实际可见的针线走向、材料、配色和花纹；不虚构工法、标签、尺寸或针数。不画说明字、放大镜框或拼版。",
    },
    "studio-lineart": {
        title: "AI 线稿",
        group: "图片精修",
        mode: "model",
        min: 1,
        max: 1,
        source: "参考原图",
        detail: "以原图为参考，生成白底黑线的轮廓或结构线稿",
        prompt: "将图1转换为一幅白底黑线的干净线稿：保持物体的原有比例、方向和结构，区分外轮廓与内部结构线。服饰保留可见的接缝、口袋及褶皱，不推断背面，不保留摄影背景、阴影、填色、灰色底纹或标注。",
    },
    "studio-psd": { title: "PSD 拆分", searchAlias: "AI 图层拆分", group: "主体与图层", mode: "layers", min: 1, max: 1, source: "待拆原图", detail: "用模型规划和提取图层，再导出可分别编辑的像素层" },
    "studio-flatlay": {
        title: "服装平铺生成",
        group: "电商",
        mode: "model",
        min: 1,
        max: 1,
        source: "服装实拍",
        detail: "将上身或挂拍服装整理为俯拍平铺图",
        prompt: "把图1的服装转换为一件独立商品的正面俯拍平铺照片，去掉人体、衣架和穿搭配件；自然整理领袖、下摆，保持真实裁片、花纹和颜色，不补造看不到的商标。",
    },
    "studio-try-on": {
        title: "虚拟试穿",
        group: "模特",
        mode: "model",
        min: 2,
        max: 2,
        source: "试穿人物",
        detail: "人物原图 + 指定服装，生成上身效果",
        prompt: "图1是试穿者，图2是指定服装，只给图1的人物穿上图2的服装；保留人物身份、姿态、肤色和背景，合理呈现遮挡、布料褶皱与图案。仅做视觉示意，不标尺码。",
    },
    "studio-on-model": {
        title: "平铺转模特",
        group: "模特",
        mode: "model",
        min: 1,
        max: 3,
        source: "服装平铺图",
        detail: "用平铺服装出上身图，可指定模特与姿势",
        prompt: "根据图1的平铺服装，生成一位虚构成年模特自然穿着它的电商棚拍照片。不模仿公众人物。还原版型、色彩、袖长及印花的位置。",
    },
    "studio-outfit": {
        title: "多单品搭配融合",
        group: "电商",
        mode: "model",
        min: 2,
        max: 6,
        source: "搭配单品",
        detail: "2–6 件单品，一套搭配，一张商品图",
        prompt: "每张输入都是一件不同的单品。将所有输入各使用一次，组合成一套协调的完整搭配，按自然穿搭关系俯拍陈列。只输出一张完整商品图；不要分栏、分格、拼贴或分别出图，不添加未提供的配饰。",
    },
    "studio-scene": {
        title: "场景替换",
        group: "电商",
        mode: "hybrid",
        min: 1,
        max: 2,
        source: "商品原图",
        detail: "描述新场景，或给一张场景参考，让模型匹配透视和光影",
        local: "按底图合成",
        prompt: "将图1的商品放到新场景中。保留其轮廓、比例、颜色、件数和标识，根据新环境生成合理的透视、反光与接触阴影。",
    },
    "studio-retouch": {
        title: "商品精修",
        group: "图片精修",
        mode: "hybrid",
        min: 1,
        max: 1,
        source: "商品原图",
        detail: "生成棚拍精修候选，保留商品版型、印字与材质",
        local: "像素校正",
        prompt: "以图1商品为唯一原件生成精修棚拍照片，处理灰尘、杂乱反光与曝光，不改 SKU、轮廓、印字、配色和材质，不把表面正常纹理当作瑕疵。",
    },
    "studio-hero": {
        title: "卖点主图",
        group: "电商",
        mode: "hybrid",
        min: 1,
        max: 1,
        source: "商品原图",
        detail: "按已核实的卖点生成主视觉；逐字准确请选本地排版",
        local: "精确排字",
        prompt: "以图1的商品为主体，围绕下方已核实的卖点生成一幅电商主图。只使用给出的卖点，不编造价格、活动、商标或功效；主标题清晰且不遮挡商品。",
    },
    "studio-mesh": {
        title: "平铺转3D",
        group: "交付",
        mode: "hybrid",
        min: 1,
        max: 1,
        source: "正面平铺图",
        detail: "图片模型出立体效果图；需要可旋转的文件请选择薄壳 GLB",
        local: "导出薄壳 GLB",
        prompt: "将图1平铺商品表现为单件立体棚拍效果图，用体积、褶皱和柔和阴影展示版型。保留原有图案、颜色与比例，不虚构背面细节、人物或配件。只输出一幅图片。",
    },
    "studio-angles": {
        title: "多角度商品摄影",
        group: "电商",
        mode: "model",
        min: 1,
        max: 1,
        source: "商品原图",
        detail: "一个角度一张图；未拍到的面是模型推测",
        prompt: "用图1中的同一件商品、同一灯光与背景，拍摄指定角度的单幅电商照片。保持比例、印花、件数；不可见面不添加标签、接口或装饰。不做拼图。",
    },
    "studio-recast": {
        title: "模特替换",
        group: "模特",
        mode: "model",
        min: 2,
        max: 2,
        source: "原始穿搭照",
        detail: "更换展示人物，保留服装、机位与构图",
        prompt: "图1提供原始穿搭、服装、姿势、构图与场景；图2是获授权的新展示模特，只引用其人物外观。用新模特重新展示图1的同一套穿搭，勿引入图2的服装或姿势。",
    },
    "studio-face-swap": {
        title: "换脸",
        group: "模特",
        mode: "model",
        min: 2,
        max: 2,
        source: "目标人物照",
        detail: "将授权参考脸用于目标照，不替换整位模特；脸外像素不保证不变",
        prompt: "图1是目标人物照，图2是已获授权的人脸参考。只将图2的面部特征融合到图1人物脸部，匹配头部朝向、表情和光线。沿用图1的身体、发型、衣着、姿势和背景，不采用图2的服饰或构图。",
    },
});

export function defaultStudioExecution(tool, choice = "model") {
    return tool.mode === "file" || (tool.mode === "hybrid" && choice === "local") ? "local" : "model";
}

/** Existing file drafts predate the execution selector. Opening one is not consent to a model order. */
export function studioNodeExecution(kind, metadata) {
    const table = metadata?.batchTable;
    const choice = table?.studioOptions?.execution;
    if (choice === "model" || choice === "local") return choice;
    if (table?.studioInputs?.length && table.rows?.some((row) => row.id.startsWith(`${kind}:`))) return "model";
    if ((kind === "print-extraction" && metadata?.printExtraction) || (kind === "product-variation" && Array.isArray(metadata?.productScenes))) return "local";
    return "model";
}

export const studioViews = { front: "正面", threeQuarter: "斜前方 45°", side: "侧面", back: "背面", overhead: "俯拍" };

/** @param {import('./commerce-studio').StudioModel} kind @param {string[]} ids @param {import('./commerce-studio').StudioOptions} options */
export function studioImageRows(kind, ids, options) {
    const count = options.count ?? 1;
    if (!Number.isInteger(count) || count < 1 || count > 4 || (kind === "studio-outfit" && count !== 1)) throw Error("不支持此出图张数");
    const views = options.views ?? ["front", "threeQuarter", "side"];
    if (kind === "studio-angles" && (!views.length || new Set(views).size !== views.length || views.some((v) => !Object.hasOwn(studioViews, v)))) throw Error("请选择不重复的拍摄角度");
    const shots =
        kind === "studio-angles" ? views.map((v) => studioViews[v]) : Array.from({ length: count }, (_, i) => (kind === "product-variation" ? ["简洁棚拍，留白构图", "生活场景，自然侧光", "材质近景，突出细节", "陈列展示，空间层次"][i] : `方案 ${i + 1}`));
    const prompt =
        kind === "studio-on-model" && ids.length > 1
            ? ["把图1的平铺服装穿在展示模特身上，保持服装版型、印花和颜色。", ids[1] !== options.poseId ? "图2指定展示人物，只参考其人物外观，不采用其服装。" : "使用虚构成年模特。", options.poseId && `图${ids.length}只参考动作，不使用其人物或衣物。`]
                  .filter(Boolean)
                  .join("")
            : studioTools[kind].prompt + (kind === "studio-scene" && ids.length === 2 ? "图2只参考场景，不复制图2中的商品。" : "");
    return shots.map((shot, i) => ({ id: `${kind}:${i + 1}`, enabled: true, inputNodeIds: [...ids], prompt: [prompt, `${kind === "studio-angles" ? "机位" : "画面"}：${shot}。`, options.brief?.trim()].filter(Boolean).join("\n") }));
}

export const requiresTransparentPng = (kind) => kind === "studio-cutout" || kind === "print-extraction";

/** @param {string} kind @param {{inputNodeIds: string[]}[]} rows */
export function batchImageNeeds(kind, rows) {
    const referenceCounts = rows.map((row) => row.inputNodeIds.filter(Boolean).length);
    return { references: referenceCounts.reduce((max, count) => Math.max(max, count), 0), referenceCounts, transparent: requiresTransparentPng(kind) };
}

/** @param {number[]} counts @param {(input: import('../model-selection').ModelInputSummary) => import('../../services/api/logical-models').ModelQuoteRequest | undefined} makeRequest */
export function batchImageQuotePlan(counts, makeRequest) {
    const groups = new Map();
    for (const n of counts) groups.set(n, (groups.get(n) ?? 0) + 1);
    const plan = [];
    for (const [imageCount, rows] of groups) {
        const request = makeRequest({ textCount: 0, imageCount, videoCount: 0, audioCount: 0, characterCount: 0 });
        if (!request) return;
        plan.push({ request, rows });
    }
    return plan.length ? plan : undefined;
}

/** @param {NonNullable<ReturnType<typeof batchImageQuotePlan>>} plan @param {typeof import('../../services/api/logical-models').quoteModel} quote @param {AbortSignal} signal */
export async function batchImageQuoteTotal(plan, quote, signal) {
    const amounts = await Promise.all(
        plan.map(async ({ request, rows }) => {
            const {
                quote: { amountMicrocredits },
            } = await quote(request, signal);
            if (!Number.isSafeInteger(amountMicrocredits) || amountMicrocredits < 0) throw Error("无有效报价");
            return rows * amountMicrocredits;
        }),
    );
    const total = amounts.reduce((sum, amount) => sum + amount, 0);
    if (!Number.isSafeInteger(total)) throw Error("无有效报价");
    return total;
}

/** @template {{ transparentBackground: string }} T @param {T} settings @param {string} model @param {boolean} transparent */
export function batchImageSettings(settings, model, transparent, preserveCount = false) {
    return { ...settings, model, imageModel: model, count: preserveCount ? String(Math.max(1, Math.floor(Number(settings.count)) || 1)) : "1", transparentBackground: transparent ? "true" : settings.transparentBackground };
}

/** Only these public form values may enter the persistent queue, never the channel configuration. */
export function freezeStudioSettings({ model, imageModel, size, imageResolution, imageParameters = "{}", quality, transparentBackground, count }, allowMultiple = false) {
    const outputCount = Number(count);
    if (
        !model ||
        model !== imageModel ||
        !Number.isInteger(outputCount) ||
        outputCount < 1 ||
        outputCount > 15 ||
        (!allowMultiple && outputCount !== 1) ||
        ![size, imageResolution, imageParameters, quality].every((v) => typeof v === "string") ||
        !["true", "false"].includes(transparentBackground)
    )
        throw Error("图片订单参数不完整，请重新确认型号、画幅和画质");
    return { model, imageModel, size, imageResolution, imageParameters, quality, transparentBackground, count };
}

export function studioOrderKind(output, source) {
    const m = output?.metadata;
    if (output?.type !== "image" || !m?.batchRowId) return;
    const kind = m.batchRowId.split(":")[0];
    if (Object.hasOwn(studioTools, kind) || ["multi-model", "pose-variation", "action-variation"].includes(kind)) return kind;
    if (source?.type === "product-detail-page" || (m.batchOperation === "product" && /^detail-\d+$/.test(kind))) return "product-detail-page";
    if (source && (Object.hasOwn(studioTools, source.type) || ["multi-model", "pose-variation", "action-variation"].includes(source.type))) return source.type;
}

/** A result card never reconstructs a paid studio order from its display image or nearby nodes. */
export function studioRetryRoute(output, source, task, receipt) {
    if (!studioOrderKind(output, source)) return;
    if (!task?.id || task.id !== output.metadata.taskId || task.status === "cancelled") return "review";
    if (["queued", "running", "succeeded"].includes(task.status) || (task.status === "failed" && task.canRecoverMedia === true)) return "restore";
    if (task.status !== "failed" || task.mediaStage || task.errorCode === "provider_submission_unknown" || task.stage === "submission_unknown") return "review";
    const bill = task.billing;
    const noCharge =
        (bill?.status === "settled" && bill.chargedMicrocredits === 0) || (bill?.status === "refunded" && Number.isSafeInteger(bill.reservedMicrocredits) && bill.reservedMicrocredits >= 0 && bill.refundedMicrocredits === bill.reservedMicrocredits);
    return source && noCharge && receipt?.state === "retry" ? "requeue" : "review";
}

/** Validate again after asynchronous reads/uploads. Reading a captured graph here would miss disconnects. */
/** @param {any} output @param {() => { nodes: any[], connections: any[] }} graph @param {any[]} refs @param {any} config @param {{ studioSettings?: {model: string}, studioModel?: string, printInput?: import('./commerce-studio').PrintInput }} [snapshot] @param {Function} [draftCurrent] */
export function bindStudioOrder(output, graph, refs, config, snapshot, draftCurrent) {
    const sourceId = output?.metadata?.batchSourceNodeId;
    const rowId = output?.metadata?.batchRowId;
    const kind = studioOrderKind(
        output,
        graph().nodes.find((n) => n.id === sourceId),
    );
    const selectedModel = snapshot?.studioSettings?.model ?? snapshot?.studioModel;
    if (!kind && !selectedModel) return;
    const check = () => {
        const { nodes, connections } = graph();
        const tool = nodes.find((n) => n.id === sourceId),
            current = nodes.find((n) => n.id === output.id),
            m = current?.metadata;
        const table = tool?.metadata?.batchTable,
            row = table?.rows.find((r) => r.id === rowId);
        if (
            !kind ||
            tool?.type !== kind ||
            tool.metadata?.locked ||
            studioNodeExecution(kind, tool.metadata) !== "model" ||
            !row?.enabled ||
            row.outputNodeId !== output.id ||
            current?.type !== "image" ||
            m?.locked ||
            m?.batchSourceNodeId !== sourceId ||
            m?.batchRowId !== rowId
        )
            throw Error("功能节点、草稿或结果连接已变化，请回到原节点核对");
        const supportsMultipleOutputs = ["multi-model", "pose-variation", "action-variation"].includes(kind);
        if (
            config.taskWorkflowProvider !== "model" ||
            (m.workflowProvider && m.workflowProvider !== "model") ||
            (!supportsMultipleOutputs && config.count !== "1") ||
            !config.model ||
            m.model !== config.model ||
            (snapshot && selectedModel !== config.model)
        )
            throw Error("结果型号与已确认的图片订单不一致，未提交任务");
        if ((m.count != null && String(m.count) !== config.count) || ["size", "quality", "imageResolution", "imageParameters", "transparentBackground"].some((key) => config[key] !== undefined && m[key] !== config[key]))
            throw Error("结果参数已变化，请重新确认图片订单");
        const bindings = table.studioInputs ?? table.poseInputs ?? table.multiModel?.confirmedInputs ?? (kind === "product-detail-page" ? [{ id: row.inputNodeIds[0], storageKey: table.detailSourceKey }] : []);
        const incoming = connections.filter((e) => e.toNodeId === tool.id),
            wires = connections.filter((e) => e.toNodeId === output.id);
        const versions = new Map(bindings.map((b) => [b.id, b.storageKey]));
        if (
            !bindings.length ||
            incoming.length !== bindings.length ||
            !bindings.every((b) => {
                const n = nodes.find((n) => n.id === b.id);
                return b.storageKey && n?.type === "image" && n.metadata?.workflowKind !== "character" && n.metadata?.storageKey === b.storageKey && incoming.some((e) => e.fromNodeId === b.id && e.relation !== "batch-output");
            }) ||
            (draftCurrent && !draftCurrent(tool, nodes, connections))
        )
            throw Error("功能节点的原图已断开、换版或草稿已变化");
        const ids = row.inputNodeIds;
        if (
            !ids.length ||
            refs.length !== ids.length ||
            wires.length !== ids.length + 1 ||
            !wires.some((e) => e.fromNodeId === sourceId && e.relation === "batch-output") ||
            !refs.every((r, i) => r.id === ids[i] && r.storageKey && r.storageKey === versions.get(r.id) && wires.some((e) => e.fromNodeId === r.id && e.relation !== "batch-output"))
        )
            throw Error("结果参考图与已确认的原件或图序不一致");
        return printOrderBinding(current, nodes, connections, refs, snapshot);
    };
    const print = check();
    return { kind, print, check };
}

export function currentPrintCrop(settings, id, storageKey) {
    if (settings === undefined) return undefined;
    if (!storageKey || settings?.source !== `${id}:${storageKey}`) throw Error("印花选区的原件已变化，请重新框选或明确使用整图");
    const c = settings.crop;
    if (!c || ![c.x, c.y, c.width, c.height].every(Number.isFinite) || c.x < 0 || c.y < 0 || c.width <= 0 || c.height <= 0 || c.x + c.width > 1 + 1e-9 || c.y + c.height > 1 + 1e-9) throw Error("印花选区无效，请重新框选");
    return c.x === 0 && c.y === 0 && c.width === 1 && c.height === 1 ? undefined : c;
}

/** @param {import('../../types/canvas').CanvasNodeData | undefined} input @param {import('./commerce-studio').PrintRegion} [region] @returns {import('./commerce-studio').PrintInput} */
export function freezePrintInput(input, region) {
    const storageKey = input?.metadata?.storageKey;
    if (!input?.id || !storageKey) throw Error("印花原件未保存");
    const crop = currentPrintCrop(region, input.id, storageKey);
    return { id: input.id, storageKey, ...(crop && { crop: { ...crop } }) };
}

export function checkPrintInput(bound, refs, inputs) {
    const ref = refs[0],
        input = inputs[0];
    if (!bound?.id || !bound.storageKey || refs.length !== 1 || inputs.length !== 1 || ref?.id !== bound.id || ref.storageKey !== bound.storageKey || input?.id !== bound.id || input.metadata?.storageKey !== bound.storageKey)
        throw Error("印花原件已断开或换版，请重新保存草稿");
    return ref;
}

function samePrintInput(a, b) {
    return a && b && a.id === b.id && a.storageKey === b.storageKey && (a.crop === b.crop || (a.crop && b.crop && ["x", "y", "width", "height"].every((k) => a.crop[k] === b.crop[k])));
}

/** Validate the *result* node against both incoming wires and the tool's own live input; queued context alone is not proof that either wire still exists. */
export function printOrderBinding(output, nodes, edges, refs, snapshot) {
    const m = output?.metadata;
    if (!m?.printInput && !snapshot?.printInput && !m?.batchRowId?.startsWith("print-extraction:")) return;
    const tool = nodes.find((n) => n.id === m?.batchSourceNodeId);
    const bound = m?.printInput;
    if (!bound || tool?.type !== "print-extraction" || tool.metadata?.locked || (snapshot && !samePrintInput(bound, snapshot.printInput)) || !tool.metadata?.batchTable?.rows.some((row) => row.id === m.batchRowId && row.outputNodeId === output.id))
        throw Error("印花草稿或入队范围已失效，请从印花节点重新生成");
    const inputEdges = edges.filter((e) => e.toNodeId === tool.id);
    const wires = edges.filter((e) => e.toNodeId === output.id);
    if (inputEdges.length !== 1 || wires.length !== 2 || !wires.some((e) => e.fromNodeId === tool.id && e.relation === "batch-output") || !wires.some((e) => e.fromNodeId === bound.id && e.relation !== "batch-output"))
        throw Error("印花原件或结果连线已变化");
    const input = nodes.find((n) => n.id === inputEdges[0].fromNodeId);
    checkPrintInput(bound, refs, input?.type === "image" && input.metadata?.workflowKind !== "character" ? [input] : []);
    if (!samePrintInput(bound, freezePrintInput(input, tool.metadata.batchTable.studioOptions?.printRegion))) throw Error("印花范围已变化，请重新保存草稿");
    return bound;
}

/** Rebuild the reference, never spread the original locator onto the cropped upload. */
export async function printModelReferences(selection, refs, readOriginal, cropPixels) {
    if (!selection) return refs;
    const [ref] = refs;
    if (refs.length !== 1 || !ref.storageKey || selection.source !== `${ref.id}:${ref.storageKey}`) throw Error("印花选区的原件已变化，请重新保存草稿");
    const crop = currentPrintCrop(selection, ref.id, ref.storageKey);
    if (!crop) return refs;
    const source = await readOriginal({ metadata: { storageKey: ref.storageKey } });
    try {
        const dataUrl = await cropPixels(source.url, crop);
        return [{ id: ref.id, name: "print-region.png", type: "image/png", dataUrl }];
    } finally {
        source.release();
    }
}

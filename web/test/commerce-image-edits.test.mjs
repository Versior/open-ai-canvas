import assert from "node:assert/strict";
import test from "node:test";
import { encode } from "fast-png";
import { studioTools, defaultStudioExecution, batchImageNeeds, currentPrintCrop } from "../src/lib/canvas/commerce-image-edits.mjs";
import { functionGroups } from "../scripts/canvas-function-library.mjs";
import * as edits from "../src/lib/canvas/commerce-image-edits.mjs";

test("原有节点默认走图片模型，本地处理必须明确选择", () => {
    for (const id of ["studio-cutout", "product-variation", "print-extraction"]) {
        assert.equal(defaultStudioExecution(studioTools[id]), "model");
        assert.equal(defaultStudioExecution(studioTools[id], "local"), "local");
    }
    assert.equal(defaultStudioExecution({ mode: "file" }), "local");
    assert.equal(defaultStudioExecution({ mode: "model" }, "local"), "model");
});

test("单任务 PNG 堆叠按原单恢复，多任务拼成的父节点不能用其子任务冒充原单", async () => {
    const { isPngTaskStack } = await import("../src/lib/canvas/canvas-transparent-png.mjs");
    const root = { id: "root", type: "image", metadata: { batchRowId: "studio-cutout:1", isBatchRoot: true, taskId: "t", batchChildIds: ["root:task:t:image:0", "root:task:t:image:1"] } };
    assert.equal(isPngTaskStack(root), true);
    for (const change of [{ taskId: "another" }, { batchChildIds: [] }, { batchChildIds: ["root:task:t:image:0", "unrelated"] }, { batchRowId: "studio-detail:1" }]) {
        assert.equal(isPngTaskStack({ ...root, metadata: { ...root.metadata, ...change } }), false);
    }
});

test("型号能力按单行最多原件筛选，只有抠图与印花强制透明交付", () => {
    const rows = [{ inputNodeIds: ["a", "b"] }, { inputNodeIds: ["a", "c", "d"] }];
    for (const kind of ["studio-cutout", "print-extraction", "product-variation", "studio-detail"]) {
        assert.deepEqual(batchImageNeeds(kind, rows), { references: 3, referenceCounts: [2, 3], transparent: ["studio-cutout", "print-extraction"].includes(kind) });
    }
    assert.equal(batchImageNeeds("batch-table", [{ inputNodeIds: ["", "a", ""] }]).references, 1);
    assert.equal(
        batchImageNeeds(
            "studio-angles",
            ["front", "back", "side"].map(() => ({ inputNodeIds: ["shirt"] })),
        ).references,
        1,
    );
});

test("失效的默认型号不是订单；手选另一渠道后面板和订单共用同一型号、参数和透明交付要求", () => {
    const defaults = { model: "text", imageModel: "gone", quality: "low", count: "4", transparentBackground: "false" };
    const pending = edits.batchImageSettings(defaults, "", true);
    assert.equal(pending.model, "");
    assert.equal(pending.imageModel, "");
    const selected = edits.batchImageSettings({ ...pending, quality: "high", transparentBackground: "false" }, "channel-b::edit", true);
    assert.deepEqual([selected.model, selected.imageModel, selected.quality, selected.transparentBackground, selected.count], ["channel-b::edit", "channel-b::edit", "high", "true", "1"]);
    assert.equal(edits.batchImageSettings(defaults, "channel-a::photo", false).transparentBackground, "false");
});

test("批量报价按每行实际参考数询价，相同订单规格只查一次，不把任一失败的行算成免费", async () => {
    const request = (input) => ({ channelId: "selected", modelKey: "detail", intent: { inputs: { image: input.imageCount }, options: { size: "3:4", imageResolution: "2K", quality: "high", count: 1 } } });
    const plan = edits.batchImageQuotePlan([2, 3, 2], request);
    const seen = [];
    const signal = new AbortController().signal;
    const quote = async (req, received) => {
        assert.equal(received, signal);
        seen.push(req);
        return { quote: { amountMicrocredits: req.intent.inputs.image === 2 ? 1300000 : 2400000 } };
    };
    assert.equal(await edits.batchImageQuoteTotal(plan, quote, signal), 5000000);
    assert.deepEqual(seen, [request({ imageCount: 2 }), request({ imageCount: 3 })]);
    assert.equal(await edits.batchImageQuoteTotal(edits.batchImageQuotePlan([2, 3], request), quote, signal), 3700000);
    assert.equal(
        edits.batchImageQuotePlan([2, 3], (input) => (input.imageCount === 2 ? request(input) : undefined)),
        undefined,
    );
    await assert.rejects(edits.batchImageQuoteTotal(plan, async (req) => (req.intent.inputs.image === 3 ? Promise.reject(Error("报价失败")) : { quote: { amountMicrocredits: 0 } }), signal));
    await assert.rejects(edits.batchImageQuoteTotal(plan, async () => ({ quote: {} }), signal));
    assert.equal(await edits.batchImageQuoteTotal(plan, async () => ({ quote: { amountMicrocredits: 0 } }), signal), 0);
});

test("印花框选绑定原件版本；换图不继承选区，损坏的选区不退回整图", () => {
    const crop = { x: 0.2, y: 0.1, width: 0.5, height: 0.4 };
    const settings = { source: "shirt:resource:one", crop };
    assert.deepEqual(currentPrintCrop(settings, "shirt", "resource:one"), crop);
    assert.throws(() => currentPrintCrop(settings, "shirt", "resource:two"), /原件/);
    assert.throws(() => currentPrintCrop({ ...settings, crop: { ...crop, width: -1 } }, "shirt", "resource:one"), /选区/);
    assert.equal(currentPrintCrop({ ...settings, crop: { x: 0, y: 0, width: 1, height: 1 } }, "shirt", "resource:one"), undefined);
});

test("印花只交付裁片给通道：无原件定位、缩略图或第三方素材标识；失败不退回整图", async () => {
    const crop = { x: 0.25, y: 0, width: 0.5, height: 0.5 };
    const select = { source: "a:resource:a", crop };
    const ref = { id: "a", storageKey: "resource:a", url: "https://example.invalid/full", sourceResourceId: "a", arkAssetId: "original", dataUrl: "preview", width: 1000 };
    let released = 0;
    const read = async ({ metadata }) => {
        assert.equal(metadata.storageKey, "resource:a");
        return {
            url: "blob:original",
            release: () => {
                released++;
            },
        };
    };
    const cropPixels = async (url, rect) => {
        assert.equal(url, "blob:original");
        assert.deepEqual(rect, crop);
        return "data:image/png;base64,Y3JvcA==";
    };
    const [result] = await edits.printModelReferences(select, [ref], read, cropPixels);
    assert.deepEqual(result, { id: "a", name: "print-region.png", type: "image/png", dataUrl: "data:image/png;base64,Y3JvcA==" });
    await assert.rejects(
        edits.printModelReferences(select, [ref], read, async () => {
            throw Error("裁片失败");
        }),
        /裁片失败/,
    );
    await assert.rejects(edits.printModelReferences(select, [{ ...ref, storageKey: "resource:b" }], read, cropPixels), /原件/);
    assert.equal(released, 2);
});

test("印花入队冻结原件与范围，重新生成不能用断开或换版的原件，整图也须绑定", async () => {
    const input = { id: "original", metadata: { storageKey: "resource:v1" } };
    const region = { source: "original:resource:v1", crop: { x: 0.5, y: 0, width: 0.5, height: 1 } };
    const bound = edits.freezePrintInput(input, region);
    region.crop.x = 0;
    assert.equal(bound.crop.x, 0.5);
    const ref = { id: input.id, storageKey: input.metadata.storageKey };
    assert.deepEqual(edits.checkPrintInput(bound, [ref], [input]), ref);
    assert.throws(() => edits.checkPrintInput(bound, [ref], []), /原件/);
    assert.throws(() => edits.checkPrintInput(bound, [], [input]), /原件/);
    assert.throws(() => edits.checkPrintInput(bound, [ref], [{ ...input, metadata: { storageKey: "resource:v2" } }]), /原件/);
    assert.throws(() => edits.checkPrintInput(bound, [ref, ref], [input]), /原件/);
    assert.deepEqual(edits.freezePrintInput(input), { id: input.id, storageKey: input.metadata.storageKey });
});

test("每个商品摄影节点的默认模式、参考数和模型指令分别声明；GLB 下载不冒充模型出图", () => {
    const expected = {
        "studio-detail": [1, 1],
        "studio-expand": [1, 1],
        "studio-cutout": [1, 1],
        "studio-scene": [1, 2],
        "studio-retouch": [1, 1],
        "studio-hero": [1, 1],
        "print-extraction": [1, 1],
        "product-variation": [1, 1],
        "studio-lineart": [1, 1],
        "studio-flatlay": [1, 1],
        "studio-try-on": [2, 2],
        "studio-on-model": [1, 3],
        "studio-outfit": [2, 6],
        "studio-angles": [1, 1],
        "studio-recast": [2, 2],
        "studio-face-swap": [2, 2],
        "studio-mesh": [1, 1],
    };
    for (const [id, limits] of Object.entries(expected)) {
        const tool = edits.studioTools[id];
        assert.deepEqual([tool.min, tool.max], limits, id);
        assert.equal(defaultStudioExecution(tool), "model", id);
        assert.ok(tool.prompt?.length > 20, id);
        if (tool.mode === "hybrid") assert.equal(defaultStudioExecution(tool, "local"), "local", id);
    }
    assert.equal(edits.studioTools["studio-psd"].mode, "layers");
    assert.match(edits.studioTools["studio-mesh"].local, /GLB/);
});

test("左栏独立验收清单包含 26 个不同的功能节点，换脸与替换整位模特分开", () => {
    const names = Object.values(functionGroups).flat();
    assert.equal(new Set(names).size, 26);
    assert.equal(names.length, 26);
    assert.ok(["AI 线稿", "AI 图层拆分", "换脸", "模特替换"].every((name) => names.includes(name)));
});

test("结果卡重试不猜参考图：接回原任务；仅已确认失败且绑定齐全的订单可以回原批次", () => {
    const output = { type: "image", metadata: { batchRowId: "print-extraction:1", taskId: "old" } };
    const route = (task, receipt) => edits.studioRetryRoute(output, { type: "print-extraction" }, task, receipt);
    const failed = { id: "old", status: "failed", billing: { status: "refunded", reservedMicrocredits: 120, refundedMicrocredits: 120 } };
    const receipt = { state: "retry", batchId: "batch", itemId: "item" };
    for (const status of ["running", "succeeded", "queued"]) assert.equal(route({ ...failed, status }, receipt), "restore");
    assert.equal(route({ ...failed, canRecoverMedia: true }, receipt), "restore");
    assert.equal(route({ ...failed, mediaStage: "download", canRecoverMedia: false }, receipt), "review");
    assert.equal(route(failed, receipt), "requeue");
    assert.equal(route({ ...failed, billing: { status: "settled", chargedMicrocredits: 0 } }, receipt), "requeue");
    for (const task of [undefined, { ...failed, status: "cancelled" }, { ...failed, id: "another" }, { ...failed, errorCode: "provider_submission_unknown" }, { ...failed, stage: "submission_unknown" }]) assert.equal(route(task, receipt), "review");
    for (const billing of [undefined, { status: "settled" }, { status: "settled", chargedMicrocredits: 1 }, { status: "refunded", reservedMicrocredits: 120, refundedMicrocredits: 119 }, { status: "uncertain", chargedMicrocredits: 0 }]) {
        assert.equal(route({ ...failed, billing }, receipt), "review");
    }
    assert.equal(route(failed, { state: "review" }), "review");
    assert.equal(edits.studioRetryRoute(output, undefined, failed, undefined), "review");
    assert.equal(edits.studioRetryRoute({ type: "image", metadata: {} }, undefined, failed, undefined), undefined);
});

function pngFixture(alphaAt, width = 8, height = 8) {
    const data = new Uint8Array(width * height * 4).fill(200);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data[(y * width + x) * 4 + 3] = alphaAt(x, y);
    return encode({ width, height, channels: 4, data });
}

const cutoutFixture = () => pngFixture((x, y) => (x >= 2 && x <= 5 && y >= 2 && y <= 5 ? 255 : 0));

test("工具栏去背景和功能库抠图都验原件，普通编辑不强制透明", async () => {
    const { submittedPngTool, verifyCanvasPngOutput } = await import("../src/lib/canvas/canvas-transparent-png.mjs");
    const opaque = new Blob([pngFixture(() => 255)]),
        clear = new Blob([cutoutFixture()]);
    for (const metadata of [{ edit: "remove-background" }, { studioTool: "studio-cutout" }, { studioTool: "print-extraction" }]) {
        const tool = submittedPngTool(metadata);
        await assert.rejects(
            verifyCanvasPngOutput(tool, { storageKey: "resource:opaque" }, async () => opaque),
            /透明背景/,
        );
        assert.equal((await verifyCanvasPngOutput(tool, { storageKey: "resource:clear" }, async () => clear)).blob, clear);
    }
    for (const metadata of [undefined, { edit: "image-edit" }, { edit: "layer-extraction" }]) {
        assert.equal(await verifyCanvasPngOutput(submittedPngTool(metadata), { storageKey: "resource:opaque" }, () => assert.fail("普通图不应读取透明通道")), undefined);
    }
});

test("透明成品收据必须绑定当前任务、每个输出序号和原件，重开及切主图后仍可核对", async () => {
    const { pngDeliveryMatches } = await import("../src/lib/canvas/canvas-transparent-png.mjs");
    const node = (id, outputIndex, storageKey) => ({ id, metadata: { taskId: "t", storageKey, verifiedPng: { taskId: "t", outputIndex, storageKey }, generationOutputCount: 1 } });
    const one = node("root", 0, "key:a");
    assert.equal(pngDeliveryMatches(one, [one], "t", ["key:a"]), true);
    for (const [id, key, stamp] of [
        ["previous", "key:a", one.metadata.verifiedPng],
        ["t", "key:b", one.metadata.verifiedPng],
        ["t", "key:a", undefined],
    ]) {
        assert.equal(pngDeliveryMatches({ ...one, metadata: { ...one.metadata, verifiedPng: stamp } }, [one], id, [key]), false);
    }
    const a = node("c1", 0, "key:a"),
        b = node("c2", 1, "key:b");
    a.metadata.batchRootId = b.metadata.batchRootId = "root";
    const root = { ...one, metadata: { ...b.metadata, batchRootId: undefined, generationOutputCount: 2, batchChildIds: [a.id, b.id], primaryImageId: b.id } };
    const graph = [root, a, b];
    assert.equal(pngDeliveryMatches(root, graph, "t", ["key:a", "key:b"]), true);
    assert.equal(pngDeliveryMatches(root, graph, "t", ["key:b", "key:a"]), false);
    assert.equal(pngDeliveryMatches({ ...root, metadata: { ...root.metadata, primaryImageId: a.id } }, graph, "t"), false);
    for (const stale of [{ verifiedPng: undefined }, { storageKey: "deleted" }, { taskId: "previous" }]) {
        assert.equal(pngDeliveryMatches(root, [root, a, { ...b, metadata: { ...b.metadata, ...stale } }], "t"), false);
    }
    assert.equal(pngDeliveryMatches(root, [root, a], "t"), false);
});

test("仅有 URL 的任务也不能用另一张合格透明预览冒充已入库原件", async () => {
    const { verifyCanvasPngOutput } = await import("../src/lib/canvas/canvas-transparent-png.mjs");
    const original = new Blob([cutoutFixture()]);
    const preview = new Blob([pngFixture((x) => (x > 3 ? 255 : 0))]);
    const dataUrl = `data:image/png;base64,${Buffer.from(await original.arrayBuffer()).toString("base64")}`;
    const read = async () => preview;
    await assert.rejects(verifyCanvasPngOutput("studio-cutout", { dataUrl }, read, undefined, "asset:key"), /不一致/);
    assert.equal((await verifyCanvasPngOutput("studio-cutout", { dataUrl }, async () => original, undefined, "asset:key")).info.bytes, original.size);
});

test("透明交付验原件而不验预览：抠图、印花按输出序号，普通图片不读取原件", async () => {
    const { verifyCanvasPngOutput } = await import("../src/lib/canvas/canvas-transparent-png.mjs");
    const good = new Blob([cutoutFixture()]);
    const white = new Blob([pngFixture(() => 255)]);
    const preview = `data:image/png;base64,${Buffer.from(await good.arrayBuffer()).toString("base64")}`;
    const outputs = [
        { storageKey: "resource:white", dataUrl: preview },
        { storageKey: "resource:good", dataUrl: "unusable preview", width: 8 },
    ];
    const reads = [];
    const read = async (key) => {
        reads.push(key);
        return key === "resource:good" ? good : white;
    };
    for (const kind of ["studio-cutout", "print-extraction"]) {
        await assert.rejects(verifyCanvasPngOutput(kind, outputs[0], read), /透明背景/);
        const accepted = await verifyCanvasPngOutput(kind, outputs[1], read);
        assert.deepEqual(accepted.info, { width: 8, height: 8, bytes: good.size, mimeType: "image/png" });
        assert.equal(accepted.blob, good);
    }
    assert.equal(await verifyCanvasPngOutput("studio-detail", outputs[0], read), undefined);
    assert.deepEqual(reads, ["resource:white", "resource:good", "resource:white", "resource:good"]);
});

test("无存储键只接受任务成品，不采信缩略图、损坏内容或单边尺寸冲突", async () => {
    const { verifyCanvasPngOutput } = await import("../src/lib/canvas/canvas-transparent-png.mjs");
    const bytes = cutoutFixture();
    const dataUrl = `data:application/octet-stream;base64,${Buffer.from(bytes).toString("base64")}`;
    const verify = (image) =>
        verifyCanvasPngOutput("print-extraction", image, async () => {
            throw Error("原件已失效");
        });
    assert.equal((await verify({ dataUrl })).info.bytes, bytes.length);
    await assert.rejects(verify({ height: 9, dataUrl }), /尺寸/);
    await assert.rejects(verify({ width: 7, dataUrl }), /尺寸/);
    await assert.rejects(verify({ storageKey: "resource:gone", dataUrl }), /原件已失效/);
    await assert.rejects(verify({ previewUrl: dataUrl }), /原件/);
    await assert.rejects(verify({ dataUrl: "data:image/png;base64,AAAA" }), /PNG/);
});

test("印花验收读取真实 PNG 成品，不依赖响应 MIME，且回填实际尺寸", async () => {
    const { inspectTransparentPng } = await import("../src/lib/canvas/canvas-transparent-png.mjs");
    const bytes = cutoutFixture();
    assert.deepEqual(await inspectTransparentPng(new Blob([bytes], { type: "application/octet-stream" })), { width: 8, height: 8, bytes: bytes.length, mimeType: "image/png" });
    const indexed = encode({
        width: 4,
        height: 4,
        channels: 1,
        palette: [
            [0, 0, 0, 0],
            [100, 50, 40, 255],
        ],
        data: new Uint8Array([0, 0, 0, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 0, 0, 0]),
    });
    assert.equal((await inspectTransparentPng(new Blob([indexed]))).width, 4);
});

test("印花验收拒绝伪 PNG、损坏的 CRC、截断和不符尺寸的成品", async () => {
    const { inspectTransparentPng } = await import("../src/lib/canvas/canvas-transparent-png.mjs");
    const valid = cutoutFixture();
    const corrupt = valid.slice();
    corrupt[corrupt.length - 1] ^= 1;
    for (const bytes of [new Uint8Array([0xff, 0xd8]), corrupt, valid.subarray(0, -1)]) {
        await assert.rejects(inspectTransparentPng(new Blob([bytes], { type: "image/png" })), /PNG/);
    }
    await assert.rejects(inspectTransparentPng(new Blob([valid]), { width: 9, height: 8 }), /尺寸/);
});

test("印花必须同时有可见主体与连接到外缘的透明背景", async () => {
    const { inspectTransparentPng } = await import("../src/lib/canvas/canvas-transparent-png.mjs");
    const cases = [() => 0, () => 255, () => 128, (x, y) => (x > 1 && x < 6 && y > 1 && y < 6 ? 0 : 255), (x, y) => (y === 0 && x % 2 === 0 ? 0 : 255)];
    for (const alphaAt of cases) await assert.rejects(inspectTransparentPng(new Blob([pngFixture(alphaAt)])), /透明|主体/);
    const narrowEntrance = pngFixture((x, y) => ((x === 3 && y === 0) || (x >= 2 && x <= 5 && y >= 1 && y <= 3) ? 0 : 255));
    assert.equal((await inspectTransparentPng(new Blob([narrowEntrance]))).height, 8);
});

test("摄影草稿按实际订单分行：细节保留参数，三件搭配同单，三个机位分别下单", () => {
    const settings = edits.batchImageSettings({ quality: "high", size: "3:4", imageResolution: "2K", imageParameters: "{}", transparentBackground: "false" }, "chosen::photo", false);
    const details = edits.studioImageRows("studio-detail", ["shirt"], { count: 2, brief: "袖口双排明线" });
    assert.equal(details.length, 2);
    for (const row of details) {
        assert.deepEqual(row.inputNodeIds, ["shirt"]);
        assert.match(row.prompt, /袖口双排明线/);
    }
    assert.deepEqual([settings.model, settings.imageResolution, settings.size, settings.quality, settings.count], ["chosen::photo", "2K", "3:4", "high", "1"]);
    const outfit = edits.studioImageRows("studio-outfit", ["top", "pants", "bag"], {});
    assert.deepEqual(
        outfit.map((r) => r.inputNodeIds),
        [["top", "pants", "bag"]],
    );
    const angles = edits.studioImageRows("studio-angles", ["shirt"], { views: ["front", "side", "back"] });
    assert.deepEqual(
        angles.map((r) => r.inputNodeIds),
        [["shirt"], ["shirt"], ["shirt"]],
    );
    for (const [i, view] of ["正面", "侧面", "背面"].entries()) assert.ok(angles[i].prompt.includes(`机位：${view}`));
    assert.match(angles[1].prompt, /90°/);
    assert.match(angles[2].prompt, /180°/);

    const heroZh = edits.studioImageRows("studio-hero", ["sweater"], { brief: "保暖针织毛衣" });
    assert.equal(heroZh.length, 1);
    assert.match(heroZh[0].prompt, /简体中文/);
    assert.match(heroZh[0].prompt, /严禁出现任何英文/);
    assert.match(heroZh[0].prompt, /保暖针织毛衣/);
    assert.doesNotMatch(heroZh[0].prompt, /画面：方案 1/);

    const heroPlatform = edits.studioImageRows("studio-hero", ["sweater"], { brief: "保暖针织毛衣", heroLanguage: "none", heroPlatform: "xiaohongshu" });
    assert.match(heroPlatform[0].prompt, /小红书/);
    assert.match(heroPlatform[0].prompt, /严禁绘制任何文字/);

    const meshGhost = edits.studioImageRows("studio-mesh", ["sweater"], {});
    assert.match(meshGhost[0].prompt, /隐形假模|ghost mannequin/);
    assert.match(meshGhost[0].prompt, /严禁.*平铺/);
    const meshThreeQuarter = edits.studioImageRows("studio-mesh", ["sweater"], { meshStyle: "threeQuarter" });
    assert.match(meshThreeQuarter[0].prompt, /45°/);
});

test("印花结果发单必须同时匹配草稿、入队快照、结果连线和当前原件", () => {
    const input = { id: "a", type: "image", metadata: { storageKey: "resource:a" } };
    const region = { source: "a:resource:a", crop: { x: 0, y: 0, width: 0.5, height: 1 } };
    const bound = { id: "a", storageKey: "resource:a", crop: region.crop };
    const output = { id: "out", metadata: { batchSourceNodeId: "tool", batchRowId: "print-extraction:1", printInput: bound } };
    const tool = { id: "tool", type: "print-extraction", metadata: { batchTable: { studioOptions: { printRegion: region }, rows: [{ id: "print-extraction:1", outputNodeId: "out" }] } } };
    const edges = [
        { fromNodeId: "a", toNodeId: "tool" },
        { fromNodeId: "a", toNodeId: "out" },
        { fromNodeId: "tool", toNodeId: "out", relation: "batch-output" },
    ];
    const refs = [{ id: "a", storageKey: "resource:a" }];
    const check = (o = output, e = edges, snap = { printInput: bound }) => edits.printOrderBinding(o, [input, tool, o], e, refs, snap);
    assert.deepEqual(check(), bound);
    for (let i = 0; i < edges.length; i++)
        assert.throws(
            () =>
                check(
                    output,
                    edges.filter((_, j) => i !== j),
                ),
            /印花/,
        );
    assert.throws(() => check(output, edges, {}), /印花/);
    assert.throws(() => check(output, edges, { printInput: { ...bound, crop: undefined } }), /印花/);
    assert.throws(() => check({ ...output, metadata: { ...output.metadata, printInput: undefined } }), /印花/);
    tool.metadata.batchTable.studioOptions = {};
    assert.throws(() => check(), /印花/);
});

test("实际订单绑定：多件搭配保持输入顺序，断线、替换型号和删掉结果均不能发单", () => {
    const kind = "studio-outfit",
        ids = ["shirt", "bag", "shoes"];
    const inputs = ids.map((id) => ({ id, type: "image", metadata: { storageKey: `resource:${id}` } }));
    const refs = inputs.map((n) => ({ id: n.id, storageKey: n.metadata.storageKey }));
    const tool = { id: "tool", type: kind, metadata: { batchTable: { studioInputs: refs, rows: [{ id: `${kind}:1`, enabled: true, inputNodeIds: ids, outputNodeId: "out" }] } } };
    const out = { id: "out", type: "image", metadata: { model: "chosen", batchRowId: `${kind}:1`, batchSourceNodeId: tool.id } };
    const graph = { nodes: [tool, out, ...inputs], connections: [...ids.flatMap((id) => [tool.id, out.id].map((toNodeId) => ({ fromNodeId: id, toNodeId }))), { fromNodeId: tool.id, toNodeId: out.id, relation: "batch-output" }] };
    const order = () => edits.bindStudioOrder(out, () => graph, refs, { model: "chosen", count: "1", taskWorkflowProvider: "model" }, { studioModel: "chosen" });
    const bound = order();
    assert.equal(bound.kind, kind);
    assert.doesNotThrow(bound.check);
    assert.throws(() => edits.bindStudioOrder(out, () => graph, refs.toReversed(), { model: "chosen", count: "1", taskWorkflowProvider: "model" }));
    graph.connections.shift();
    assert.throws(bound.check);
    graph.connections.push({ fromNodeId: ids[0], toNodeId: tool.id });
    out.metadata.model = "changed";
    assert.throws(bound.check);
    out.metadata.model = "chosen";
    graph.nodes = graph.nodes.filter((n) => n !== out);
    assert.throws(bound.check);
});

test("一图多模只向每单发当行人物及同款衣服，不把整组模特发给图片模型", () => {
    const kind = "multi-model",
        ids = ["garment", "one", "two"];
    const bindings = ids.map((id) => ({ id, storageKey: `resource:${id}` }));
    const row = { id: `${kind}:2`, enabled: true, inputNodeIds: ["two", "garment"], outputNodeId: "result" };
    const tool = { id: "tool", type: kind, metadata: { batchTable: { multiModel: { confirmedInputs: bindings }, rows: [row] } } };
    const out = { id: "result", type: "image", metadata: { batchRowId: row.id, batchSourceNodeId: tool.id, model: "channel::editor" } };
    const graph = {
        nodes: [tool, out, ...bindings.map((b) => ({ id: b.id, type: "image", metadata: { storageKey: b.storageKey } }))],
        connections: [...ids.map((fromNodeId) => ({ fromNodeId, toNodeId: tool.id })), ...row.inputNodeIds.map((fromNodeId) => ({ fromNodeId, toNodeId: out.id })), { fromNodeId: tool.id, toNodeId: out.id, relation: "batch-output" }],
    };
    const refs = [bindings[2], bindings[0]];
    const config = { model: out.metadata.model, count: "1", taskWorkflowProvider: "model" };
    assert.doesNotThrow(edits.bindStudioOrder(out, () => graph, refs, config).check);
    assert.throws(() => edits.bindStudioOrder(out, () => graph, bindings, config));
    assert.throws(() => edits.bindStudioOrder(out, () => graph, refs, { ...config, taskWorkflowProvider: "runninghub" }));
    graph.nodes.shift();
    assert.throws(() => edits.bindStudioOrder(out, () => graph, refs, config));
    assert.equal(
        edits.bindStudioOrder({ id: "regular", type: "image", metadata: {} }, () => graph, [], config),
        undefined,
    );
});

test("确认设置只保留图片订单字段，恢复时不读新的默认型号、工作流或张数", () => {
    const selected = { model: "b::detail", imageModel: "b::detail", size: "3:4", imageResolution: "2K", imageParameters: '{"detail":"fine"}', quality: "high", transparentBackground: "false", count: "1" };
    const order = edits.freezeStudioSettings({ ...selected, channels: [{ privateSetting: true }], cameraControl: {} });
    assert.deepEqual(order, selected);
    assert.deepEqual(edits.freezeStudioSettings(JSON.parse(JSON.stringify(order))), order);
    for (const patch of [{ imageModel: "a::detail" }, { model: "" }, { count: "2" }]) assert.throws(() => edits.freezeStudioSettings({ ...selected, ...patch }));
});

test("服装工艺细节实际发单守卫：使用已保存原件，只发一张，上传期间换版或取消该行即拦截", () => {
    const ref = { id: "shirt", storageKey: "resource:original" };
    const source = { id: ref.id, type: "image", metadata: { storageKey: ref.storageKey } };
    const row = { id: "studio-detail:1", enabled: true, inputNodeIds: [ref.id], outputNodeId: "macro" };
    const tool = { id: "details", type: "studio-detail", metadata: { batchTable: { rows: [row], studioInputs: [ref] } } };
    const out = { id: row.outputNodeId, type: "image", metadata: { batchSourceNodeId: tool.id, batchRowId: row.id, model: "b::detail" } };
    const graph = {
        nodes: [source, tool, out],
        connections: [
            { fromNodeId: source.id, toNodeId: tool.id },
            { fromNodeId: source.id, toNodeId: out.id },
            { fromNodeId: tool.id, toNodeId: out.id, relation: "batch-output" },
        ],
    };
    const cfg = { model: out.metadata.model, count: "1", taskWorkflowProvider: "model" };
    const check = edits.bindStudioOrder(out, () => graph, [ref], cfg).check;
    assert.doesNotThrow(check);
    source.metadata.storageKey = "resource:replacement";
    assert.throws(check);
    source.metadata.storageKey = ref.storageKey;
    row.enabled = false;
    assert.throws(check);
    row.enabled = true;
    assert.throws(() => edits.bindStudioOrder(out, () => graph, [ref], { ...cfg, count: "2" }));
});

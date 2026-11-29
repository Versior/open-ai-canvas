import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFile } from "node:fs/promises";
import { initializeCanvas, readPsd } from "ag-psd";
import { encodeLayeredPsd } from "../src/lib/canvas/layered-psd.mjs";

// The reader can return straight RGBA without a browser canvas.
initializeCanvas(
    () => {
        throw Error("Unexpected canvas allocation");
    },
    (width, height) => pixels(width, height),
);
function pixels(width, height) {
    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}
function sample() {
    const base = pixels(4, 3),
        item = pixels(4, 3),
        hidden = pixels(4, 3),
        composite = pixels(4, 3);
    for (let i = 0; i < base.data.length; i += 4) base.data.set([20, 40, 60, 255], i);
    item.data.set([220, 80, 40, 128], 0);
    hidden.data.set([0, 255, 0, 255], 0);
    composite.data.set(base.data);
    composite.data.set([120, 60, 50, 255], (4 + 1) * 4);
    return {
        composite,
        layers: [
            { name: "背景", left: 0, top: 0, visible: true, imageData: base },
            { name: "衣物", left: 1, top: 1, visible: true, imageData: item },
            { name: "备选标识", left: 0, top: 0, visible: false, imageData: hidden },
        ],
    };
}

test("输出真正的 PSD：从底到顶的独立像素层、中文名、位置、隐藏状态、半透明及合成预览", async () => {
    const { composite, layers } = sample();
    const bytes = encodeLayeredPsd(composite, layers);
    assert.equal(Buffer.from(bytes).subarray(0, 4).toString(), "8BPS");
    const doc = readPsd(bytes, { useImageData: true });
    assert.deepEqual([doc.width, doc.height], [4, 3]);
    assert.deepEqual(
        doc.children.map((l) => l.name),
        ["背景", "衣物", "备选标识"],
    );
    assert.deepEqual([doc.children[1].left, doc.children[1].top, !!doc.children[2].hidden], [1, 1, true]);
    assert.deepEqual([...doc.children[1].imageData.data.slice(0, 8)], [220, 80, 40, 128, 0, 0, 0, 0]);
    assert.deepEqual([...doc.imageData.data], [...composite.data]);
    if (process.env.STUDIO_PSD_SAMPLE) await writeFile(process.env.STUDIO_PSD_SAMPLE, new Uint8Array(bytes));
});

test("单层拼版、缺失的真实透明度或错尺寸不交付为拆分文件", () => {
    const { composite, layers } = sample();
    assert.throws(() => encodeLayeredPsd(composite, layers.slice(0, 1)), /至少|图层/);
    assert.throws(() => encodeLayeredPsd(composite, [layers[0], layers[0]]), /透明/);
    assert.throws(() => encodeLayeredPsd(composite, [layers[0], { ...layers[1], imageData: pixels(3, 4) }]), /尺寸/);
});

import assert from "node:assert/strict";
import test from "node:test";
import { canvasOriginalDimensions } from "../src/lib/canvas/canvas-image-measurement.mjs";
import * as geometry from "../src/lib/canvas/canvas-image-measurement.mjs";

test("画布图片编辑占位框锚定左上角，普通生成及逐层提取继续围绕中心调整", () => {
    for (const edit of ["image-edit", "remove-background", "region-strict", "region-crop", "region-reference", "mask", "region", "annotation", "text"]) {
        assert.equal(geometry.keepsImageEditOrigin(edit), true, edit);
    }
    for (const edit of [undefined, "", "layer-extraction", "layer-planning"]) assert.equal(geometry.keepsImageEditOrigin(edit), false);
});

const decoded = { naturalWidth: 480, naturalHeight: 640 };
test("预览可以显示，但不把缩略图、回退地址或缺一边的元数据当作原图尺寸", () => {
    for (const variant of ["thumbnail", "playback", undefined]) {
        for (const size of [{}, { width: 2400 }, { height: 3200 }, { width: NaN, height: 3200 }]) {
            assert.equal(canvasOriginalDimensions(decoded, variant, size), undefined);
        }
        assert.deepEqual(canvasOriginalDimensions(decoded, variant, { width: 2400, height: 3200 }), { width: 2400, height: 3200 });
    }
});
test("确为原件时缺元数据用完整解码尺寸，绝不拼接宽高", () => {
    assert.deepEqual(canvasOriginalDimensions(decoded, "original", { width: 2400 }), { width: 480, height: 640 });
    assert.equal(canvasOriginalDimensions({ ...decoded, naturalHeight: 0 }, "original"), undefined);
});

import { expect, test } from "bun:test";
import { decode } from "fast-png";
import { cropDetail, expandTexture, retouchProduct, rasterPNG, type StudioRaster } from "@/lib/canvas/commerce-studio-raster";
import { garmentGLB } from "@/lib/canvas/commerce-studio-mesh";
const w = 35,
    h = 27;
const data = new Uint8ClampedArray(w * h * 4);
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([x * 6, y * 8, 97, x > 5 && x < 28 && y > 3 && y < 23 ? 255 : 0], (y * w + x) * 4);
const input: StudioRaster = { width: w, height: h, data };
test("扩图实际 PNG：奇数边距、低 alpha 和全透明像素的四通道均原样保留", async () => {
    const out = expandTexture(input, 1.5),
        png = decode(new Uint8Array(await rasterPNG(out).arrayBuffer()), { checkCrc: true });
    expect([png.width, png.height]).toEqual([53, 41]);
    const ox = Math.floor((png.width - w) / 2),
        oy = Math.floor((png.height - h) / 2);
    for (let y = 0; y < h; y++) expect(Array.from(png.data.subarray(((y + oy) * png.width + ox) * 4, ((y + oy) * png.width + ox + w) * 4))).toEqual(Array.from(data.subarray(y * w * 4, (y + 1) * w * 4)));
    expect(() => expandTexture(input, 1)).toThrow();
    expect(() => expandTexture({ ...input, width: 8000, height: 8000 }, 2)).toThrow();
});
test("工艺细节输出原片局部，精修不改变透明度或尺寸，强度确实影响成品", () => {
    const crop = cropDetail(input, 100, 100, 50);
    expect([crop.width, crop.height]).toEqual([18, 14]);
    expect([...crop.data.slice(-4)]).toEqual([...data.slice(-4)]);
    const ret = retouchProduct(input, 65);
    expect(ret.data).not.toEqual(data);
    expect(ret.data.filter((_, i) => i % 4 === 3)).toEqual(data.filter((_, i) => i % 4 === 3));
    expect(retouchProduct(input, 0).data).toEqual(data);
    // ImageData's dimensions on Chrome are prototype getters rather than own properties.
    const decoded = Object.create({ width: w, height: h, data }) as StudioRaster;
    expect(retouchProduct(decoded, 60)).toMatchObject({ width: w, height: h });
});
test("主体保护扩图：袖口贴着上边界也不在新增画幅复制衣物，中央保持原字节", () => {
    const width = 12,
        height = 10,
        original = new Uint8ClampedArray(width * height * 4),
        matte = new Uint8ClampedArray(original.length);
    for (let p = 0; p < width * height; p++) {
        const sleeve = p % width >= 5 && p % width <= 7;
        original.set(sleeve ? [190, 12, 24, 255] : [34, 67, 91, 255], 4 * p);
        matte[4 * p + 3] = sleeve ? 255 : 0;
    }
    const src = { width, height, data: original },
        out = expandTexture(src, 2, matte),
        ox = 6,
        oy = 5;
    for (let y = 0; y < out.height; y++)
        for (let x = 0; x < out.width; x++) {
            const i = 4 * (y * out.width + x),
                inside = x >= ox && x < ox + width && y >= oy && y < oy + height,
                j = 4 * ((y - oy) * width + x - ox);
            expect(Array.from(out.data.slice(i, i + 4))).toEqual(inside ? Array.from(original.slice(j, j + 4)) : [34, 67, 91, 255]);
        }
    expect(() => expandTexture(src, 2, matte.fill(255))).toThrow(/背景/);
});
test("GLB 是有厚度的轮廓三角网格，内嵌可解码的原色纹理，不以 PNG 冒充模型", async () => {
    const bytes = new Uint8Array(await garmentGLB(input, 8).arrayBuffer()),
        dv = new DataView(bytes.buffer);
    expect(dv.getUint32(0, true)).toBe(0x46546c67);
    expect(dv.getUint32(8, true)).toBe(bytes.length);
    const size = dv.getUint32(12, true),
        json = JSON.parse(new TextDecoder().decode(bytes.slice(20, 20 + size)));
    const prim = json.meshes[0].primitives[0],
        pos = json.accessors[prim.attributes.POSITION];
    expect(pos.min[2]).toBeLessThan(pos.max[2]);
    expect(json.accessors[prim.indices].count).toBeGreaterThan(12);
    const image = json.bufferViews[json.images[0].bufferView];
    const offset = 28 + size + image.byteOffset;
    expect(decode(bytes.subarray(offset, offset + image.byteLength), { checkCrc: true })).toMatchObject({ width: w, height: h });
    expect(() => garmentGLB({ ...input, data: new Uint8ClampedArray(data.length) }, 8)).toThrow();
});

import { expect, test } from "bun:test";
import { decode, encode } from "fast-png";
import { renderRegionColorPNG } from "../src/lib/canvas/png-utilities";
import { originalRaster } from "../src/lib/canvas/object-transfer-raster";

const size = { width: 6, height: 3 };
const input = new Uint8Array(6 * 3 * 4).fill(128);
input.set([42, 59, 99, 0], 4);
const blob = new Blob([encode({ ...size, channels: 4, data: input }).slice().buffer]);
const edit = { index: 1, x: 1, y: 0, width: 3, height: 2 };
const protect = { index: 2, x: 2, y: 0, width: 1, height: 2, protect: true };

test("local recolor writes only visible, editable pixels; protection wins regardless of ordering", async () => {
    const result = await renderRegionColorPNG(blob, size, [protect, edit, { ...edit, index: 3 }], "#2450a0");
    const png = decode(new Uint8Array(await result.arrayBuffer()), { checkCrc: true });
    const expected = input.slice();
    for (const pixel of [3, 7, 9]) expected.set([36, 80, 160, 128], pixel * 4);
    expect([png.width, png.height, png.depth, png.channels]).toEqual([6, 3, 8, 4]);
    expect([...png.data]).toEqual([...expected]);
});

test("rejects stale coordinates, invalid colors and edits with no effective pixels", async () => {
    await expect(renderRegionColorPNG(blob, { width: 7, height: 3 }, [edit], "#123456")).rejects.toThrow(/尺寸/);
    await expect(renderRegionColorPNG(blob, size, [{ ...edit, x: -1 }], "#123456")).rejects.toThrow(/区域/);
    await expect(renderRegionColorPNG(blob, size, [edit], "bad")).rejects.toThrow(/颜色/);
    await expect(renderRegionColorPNG(blob, size, [edit, { ...edit, index: 2, protect: true }], "#123456")).rejects.toThrow(/没有/);
    await expect(renderRegionColorPNG(blob, size, [edit], "#808080")).rejects.toThrow(/没有/);
});

test("12MP is only allowed for local recolor, not for transparent transfer", async () => {
    const large = { width: 4000, height: 3000 };
    const source = new Blob([encode({ ...large, channels: 1, data: new Uint8Array(large.width * large.height).fill(128) }).slice().buffer]);
    await expect(originalRaster(source, large)).rejects.toThrow(/8388608/);
    const png = await renderRegionColorPNG(source, large, [edit], "#123456");
    expect(png.type).toBe("image/png");
    expect(png.size).toBeGreaterThan(1000);
}, 30000);

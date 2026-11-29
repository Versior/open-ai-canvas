import { expect, test } from "bun:test";
import { decode, encode } from "fast-png";
import { readZip } from "@/lib/zip";
import { detailSliceLayout } from "@/lib/canvas/detail-slices";
import { exportDetailSlices, exportPrintColorPlates } from "@/lib/canvas/png-utilities";
import { prepareProductPNG, printAlphaPlatePNG, printDensity300PNG, trimTransparentPNG, productColorSwatches, swatchSVG, whiteEdgeReport } from "@/lib/canvas/png-utilities";

test("印花实色分版按可见 RGB 输出原尺寸灰度覆盖版：透明底不计色，半透明保留，白色也单独成版", async () => {
    const data = Uint8Array.from([255, 255, 255, 255, 4, 16, 48, 127, 22, 32, 46, 0, 4, 16, 48, 255, 255, 255, 255, 1, 0, 0, 0, 253]);
    const bytes = encode({ width: 3, height: 2, channels: 4, data });
    const source = new Blob([bytes.slice().buffer]);
    const archive = await exportPrintColorPlates(source);
    expect(archive.type).toBe("application/zip");
    const files = await readZip(archive);
    expect([...files.keys()]).toEqual(["000000.png", "041030.png", "FFFFFF.png"]);
    for (const [name, file] of files) {
        const plate = decode(new Uint8Array(await file.arrayBuffer()), { checkCrc: true });
        expect([plate.width, plate.height, plate.channels, plate.depth]).toEqual([3, 2, 1, 8]);
        const color = parseInt(name.slice(0, 6), 16);
        expect([...plate.data]).toEqual(Array.from({ length: 6 }, (_, p) => (data[p * 4] * 65536 + data[p * 4 + 1] * 256 + data[p * 4 + 2] === color ? data[p * 4 + 3] : 0)));
    }
    expect(new Uint8Array(await source.arrayBuffer())).toEqual(bytes);
});

test("实色分版最多八个可见色：不量化、不猜底色、不导出空包，解码前限制尺寸", async () => {
    const image = (colors: number, alpha: number, clear = true) =>
        new Blob([encode({ width: colors + Number(clear), height: 1, channels: 4, data: Uint8Array.from([...Array.from({ length: colors }, (_, i) => [0, i + 1, 0, alpha]).flat(), ...(clear ? [210, 61, 91, 0] : [])]) }).slice().buffer]);
    expect((await readZip(await exportPrintColorPlates(image(8, 255)))).size).toBe(8);
    await expect(exportPrintColorPlates(image(9, 255))).rejects.toThrow(/8 种/);
    await expect(exportPrintColorPlates(image(1, 0))).rejects.toThrow(/完全透明/);
    await expect(exportPrintColorPlates(image(2, 255, false))).rejects.toThrow(/透明底/);
    const big = encode({ width: 1, height: 1, channels: 4, data: new Uint8Array(4) }).slice();
    new DataView(big.buffer).setUint32(16, 4_000_001);
    await expect(exportPrintColorPlates(new Blob([big]))).rejects.toThrow(/4000000/);
    await expect(exportPrintColorPlates(new Blob(["not a png"]))).rejects.toThrow(/PNG/);
});

test("详情长图切片：顺序解压拼回每一行，包括透明像素的隐藏颜色；不改原件", async () => {
    const width = 5,
        height = 3001;
    const data = Uint8Array.from({ length: width * height * 4 }, (_, i) => (Math.floor(i / 13) + i * 7) & 255);
    const bytes = encode({ width, height, channels: 4, data });
    const source = new Blob([bytes.slice().buffer]);
    const archive = await exportDetailSlices(source, { width, height }, "generic");
    expect(archive.type).toBe("application/zip");
    const files = await readZip(archive);
    expect([...files.keys()]).toEqual([1, 2, 3].map((i) => `商品_详情_0${i}of03_v1.png`));
    let row = 0;
    for (const file of files.values()) {
        const png = decode(new Uint8Array(await file.arrayBuffer()), { checkCrc: true });
        expect([png.width, png.channels, png.depth]).toEqual([width, 4, 8]);
        expect(png.height).toBeGreaterThan(0);
        expect(png.height).toBeLessThanOrEqual(1500);
        expect(png.data).toEqual(data.subarray(row * width * 4, (row + png.height) * width * 4));
        row += png.height;
    }
    expect(row).toBe(height);
    expect(new Uint8Array(await source.arrayBuffer())).toEqual(bytes);
    await expect(exportDetailSlices(source, { width: 4, height }, "generic")).rejects.toThrow(/尺寸/);
});

test("切片规格按原高计算，不重采样；超预算或未知规格不生成空 ZIP", async () => {
    const layout = (width: number, height: number, platform = "generic") => detailSliceLayout({ width, height }, platform);
    expect(layout(300, 13).pieces).toEqual([{ index: 1, top: 0, height: 13 }]);
    expect(layout(750, 3001, "douyin").pieces).toHaveLength(2);
    expect(layout(600, 16001, "douyin").issue).toMatch(/16000/);
    expect(layout(1, 100000).issue).toMatch(/64/);
    expect(layout(4001, 3000).issue).toMatch(/1200 万/);
    expect(layout(6, 20, "missing").issue).toMatch(/规格/);
    await expect(exportDetailSlices(new Blob(["not an image"]), { width: 5, height: 3001 }, "generic")).rejects.toThrow();
});

test("商品主图方版居中补白，不裁切或拉伸；奇数留白多出的一像素放在右或下", async () => {
    const rgba = Uint8Array.from([1, 22, 44, 255, 5, 15, 25, 128, 70, 90, 80, 0, 95, 8, 36, 255]);
    const white = [255, 255, 255];
    for (const [width, height] of [
        [4, 1],
        [1, 4],
        [2, 2],
    ]) {
        const bytes = encode({ width, height, channels: 4, data: rgba });
        const source = new Blob([bytes.slice().buffer]);
        const output = await prepareProductPNG(source, "square-white", { width, height });
        expect(output.type).toBe("image/png");
        const image = decode(new Uint8Array(await output.arrayBuffer()), { checkCrc: true });
        const side = Math.max(width, height);
        expect([image.width, image.height, image.channels, image.depth]).toEqual([side, side, 3, 8]);
        const colors = [[1, 22, 44], [130, 135, 140], white, [95, 8, 36]];
        for (let y = 0; y < side; y++)
            for (let x = 0; x < side; x++) {
                const sx = x - (width === 1 ? 1 : 0),
                    sy = y - (height === 1 ? 1 : 0);
                const i = (y * side + x) * 3;
                expect([...image.data.subarray(i, i + 3)]).toEqual(sx >= 0 && sx < width && sy >= 0 && sy < height ? colors[sy * width + sx] : white);
            }
        expect(new Uint8Array(await source.arrayBuffer())).toEqual(bytes);
    }
});

test("商品主图方版按实际输出面积限额，窄长原图也不能分配超大的正方形", async () => {
    const bytes = encode({ width: 3465, height: 1, channels: 1, data: new Uint8Array(3465) });
    await expect(prepareProductPNG(new Blob([bytes.slice().buffer]), "square-white")).rejects.toThrow(/方图.*1200 万/);
});

test("300 PPI 印花交付只改物理密度，不重采样或改写图像块，再次处理不重复写 pHYs", async () => {
    const rgba = Uint8Array.from([31, 47, 88, 0, 40, 59, 20, 1, 245, 67, 24, 127, 255, 251, 244, 255]);
    const png = encode({ width: 2, height: 2, channels: 4, data: rgba, text: { Title: "proof" } });
    const oldDensity = Uint8Array.from([0, 0, 0, 9, 112, 72, 89, 115, 0, 0, 11, 19, 0, 0, 11, 19, 1, 0, 154, 156, 24]); // 72 PPI, valid CRC
    const source = (...chunks: Uint8Array<ArrayBuffer>[]) => new Blob([png.slice(0, 33), ...chunks, png.slice(33)]);
    for (const input of [source(), source(oldDensity)]) {
        const output = await printDensity300PNG(input);
        const bytes = new Uint8Array(await output.arrayBuffer()),
            decoded = decode(bytes, { checkCrc: true });
        expect(output.type).toBe("image/png");
        expect(decoded.resolution).toEqual({ x: 11811, y: 11811, unit: 1 });
        expect(decoded.data).toEqual(rgba);
        expect(bytes.slice(0, 33)).toEqual(png.slice(0, 33));
        expect(bytes.slice(54)).toEqual(png.slice(33));
        expect(new Uint8Array(await (await printDensity300PNG(output)).arrayBuffer())).toEqual(bytes);
    }
    await expect(printDensity300PNG(source(oldDensity, oldDensity))).rejects.toThrow();
    const damaged = png.slice();
    damaged[damaged.length - 1] ^= 1;
    await expect(printDensity300PNG(new Blob([damaged]))).rejects.toThrow();
    await expect(printDensity300PNG(new Blob(["not a PNG"]))).rejects.toThrow();
});

test("印花透明度版输出单通道 PNG，逐像素保留覆盖量，不凭 RGB 或纯白背景猜测主体", async () => {
    const png = (alpha: number[]) => new Blob([encode({ width: alpha.length, height: 1, channels: 4, data: Uint8Array.from(alpha.flatMap((a) => [255, 255, 255, a])) }).slice().buffer]);
    const samples = [0, 1, 128, 254, 255];
    const source = png(samples),
        result = await printAlphaPlatePNG(source);
    expect(result.type).toBe("image/png");
    const plate = decode(new Uint8Array(await result.arrayBuffer()), { checkCrc: true });
    expect([plate.width, plate.height, plate.channels, plate.depth, ...plate.data]).toEqual([5, 1, 1, 8, ...samples]);
    await expect(printAlphaPlatePNG(png([255, 255]))).rejects.toThrow(/不透明/);
    await expect(printAlphaPlatePNG(png([0, 0]))).rejects.toThrow(/完全透明/);
    await expect(printAlphaPlatePNG(new Blob(["not a PNG"]))).rejects.toThrow(/PNG/);
});

test("铺白保持原尺寸并按 alpha 混色；平铺打样在两个方向逐字节保留透明边和隐形 RGB", async () => {
    const pixels = [12, 35, 78, 0, 30, 50, 70, 255, 205, 55, 15, 128, 0, 1, 2, 1];
    const original = encode({ width: 2, height: 2, channels: 4, data: Uint8Array.from(pixels) });
    const blob = new Blob([original.slice().buffer]);
    const render = async (kind: "flatten-white" | "tile-proof") => decode(new Uint8Array(await (await prepareProductPNG(blob, kind)).arrayBuffer()), { checkCrc: true });
    const flat = await render("flatten-white");
    expect([flat.width, flat.height, flat.channels]).toEqual([2, 2, 3]);
    expect([...flat.data]).toEqual([255, 255, 255, 30, 50, 70, 230, 155, 135, 254, 254, 254]);
    const tiled = await render("tile-proof");
    expect([tiled.width, tiled.height, tiled.channels]).toEqual([4, 4, 4]);
    for (let y = 0; y < 4; y++)
        for (let x = 0; x < 4; x++) {
            const i = (y * 4 + x) * 4,
                j = ((y % 2) * 2 + (x % 2)) * 4;
            expect([...tiled.data.slice(i, i + 4)]).toEqual(pixels.slice(j, j + 4));
        }
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(original);
    await expect(prepareProductPNG(blob, "flatten-white", { width: 1, height: 1 })).rejects.toThrow(/尺寸/);
    const big = encode({ width: 2000, height: 1501, channels: 1, data: new Uint8Array(2000 * 1501) });
    await expect(prepareProductPNG(new Blob([big.slice().buffer]), "tile-proof")).rejects.toThrow(/3000000|300 万/);
    await expect(prepareProductPNG(new Blob(["not an image"]), "tile-proof")).rejects.toThrow();
});

test("热转印镜像逐行左右反转，保留奇数宽中列、半透明和透明像素的 RGB；反转两次还原", async () => {
    const pixels = Uint8Array.from([14, 26, 51, 0, 219, 57, 78, 1, 91, 72, 13, 99, 45, 24, 93, 250, 14, 53, 26, 255, 10, 18, 42, 0]);
    const source = new Blob([encode({ width: 3, height: 2, channels: 4, data: pixels }).slice().buffer]);
    const mirrored = await prepareProductPNG(source, "mirror-print", { width: 3, height: 2 });
    const image = decode(new Uint8Array(await mirrored.arrayBuffer()), { checkCrc: true });
    expect([image.width, image.height, image.channels, image.depth]).toEqual([3, 2, 4, 8]);
    expect([...image.data]).toEqual([2, 1, 0, 5, 4, 3].flatMap((i) => [...pixels.slice(i * 4, i * 4 + 4)]));
    const restored = await prepareProductPNG(mirrored, "mirror-print");
    expect([...decode(new Uint8Array(await restored.arrayBuffer())).data]).toEqual([...pixels]);
});

test("白底检查只统计四周，近白按每通道判断，非全不透明不冒充白色", () => {
    const pixels = new Uint8ClampedArray(3 * 3 * 4).fill(255);
    pixels.set([0, 0, 0, 255], 4 * 4); // 中心不是背景证据
    pixels.set([245, 249, 255, 255], 0);
    pixels.set([255, 244, 255, 255], 4);
    pixels.set([255, 255, 255, 254], 8);
    pixels.set([255, 255, 255, 0], 12);
    expect(whiteEdgeReport({ width: 3, height: 3 }, pixels)).toEqual({ total: 8, white: 4, nearWhite: 1, nonWhite: 1, nonOpaque: 2 });
});

test("窄图与单像素图的边缘不重复取样，拒绝不完整的像素数据", () => {
    for (const [width, height] of [
        [1, 1],
        [1, 4],
        [4, 1],
        [2, 2],
        [3, 2],
    ]) {
        const total = width * height;
        expect(whiteEdgeReport({ width, height }, new Uint8ClampedArray(total * 4).fill(255))).toEqual({ total, white: total, nearWhite: 0, nonWhite: 0, nonOpaque: 0 });
    }
    expect(() => whiteEdgeReport({ width: 2, height: 1 }, new Uint8ClampedArray(4))).toThrow();
});

test("裁边按 alpha > 0 定位，内部透明孔、低 alpha 和隐藏 RGB 逐字节保留", async () => {
    const rgba = new Uint8Array(5 * 4 * 4);
    rgba.set([40, 20, 10, 1, 11, 22, 33, 0, 140, 60, 20, 255], 24);
    rgba.set([0, 4, 5, 0, 80, 60, 40, 150, 3, 1, 2, 0], 44);
    const bytes = encode({ width: 5, height: 4, channels: 4, data: rgba });
    const input = new Blob([bytes.slice().buffer]);
    const out = decode(new Uint8Array(await (await trimTransparentPNG(input)).arrayBuffer()), { checkCrc: true });
    expect([out.width, out.height, out.channels]).toEqual([3, 2, 4]);
    expect([...out.data]).toEqual([...rgba.slice(24, 36), ...rgba.slice(44, 56)]);
    const blank = encode({ width: 1, height: 1, channels: 4, data: new Uint8Array(4) });
    await expect(trimTransparentPNG(new Blob([blank.slice().buffer]))).rejects.toThrow(/透明/);
    await expect(trimTransparentPNG(new Blob([".png"]))).rejects.toThrow(/PNG/);
});

test("主色卡忽略透明区、按可见覆盖量计权，以真实 RGB 输出可读 SVG", () => {
    const rgba = new Uint8ClampedArray([0, 0, 255, 255, 255, 0, 0, 255, 1, 4, 250, 255, 255, 0, 0, 7, 0, 255, 0, 0]);
    const colors = productColorSwatches(rgba);
    expect(colors).toEqual(["#0102fd", "#ff0000"]);
    const svg = swatchSVG(colors);
    for (const hex of colors) {
        expect(svg).toContain(`fill="${hex}"`);
        expect(svg).toContain(hex.toUpperCase());
    }
    expect(() => productColorSwatches(new Uint8ClampedArray(12))).toThrow(/可见/);
});

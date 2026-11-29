import { assertPixelSize } from "./image-operation-plan";

export function assertPrintVectorSize(width: number, height: number) {
    assertPixelSize({ width, height });
    if (width * height > 2_097_152 || Math.max(width, height) > 4096) throw new Error("描摹尺寸超过 2,097,152 像素或单边 4096；请先裁出印花，不会缩小原图。");
}

/** 每色一条复合路径：扫描同色游程，只纵向合并完全相同的区间。保留像素阶梯和透明孔，不虚构贝塞尔曲线。 */
export function tracePrintSVG(data: Uint8ClampedArray, width: number, height: number, dropWhite: boolean) {
    assertPrintVectorSize(width, height);
    if (data.length !== width * height * 4) throw new Error("印花像素与尺寸不符");
    const layers = new Map<number, string[]>();
    type Run = { x: number; y: number; w: number; color: number };
    let open = new Map<number, Run>(),
        fragments = 0;
    const colorAt = (i: number) => {
        if (!data[i + 3]) return -1;
        if (data[i + 3] !== 255) throw new Error("含半透明边缘，当前只描摹平色印花，不会强制抹掉边缘。");
        const rgb = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
        return dropWhite && rgb === 0xffffff ? -1 : rgb;
    };
    for (let y = 0; y <= height; y++) {
        const next = new Map<number, Run>();
        for (let x = 0; y < height && x < width;) {
            const start = x,
                color = colorAt(4 * (width * y + x++));
            while (x < width && colorAt(4 * (width * y + x)) === color) x++;
            if (color < 0) continue;
            const w = x - start,
                prior = open.get(start);
            if (prior && prior.color === color && prior.w === w) {
                next.set(start, prior);
                open.delete(start);
            } else {
                if (++fragments > 16_384) throw new Error("图案碎片过多（上限 16,384），请裁出较简单的印花。");
                if (!layers.has(color)) {
                    if (layers.size === 16) throw new Error("超过 16 种实色，请使用平色印花；不会自动把照片量化。");
                    layers.set(color, []);
                }
                next.set(start, { x: start, y, w, color });
            }
        }
        for (const r of open.values()) layers.get(r.color)!.push(`M${r.x} ${r.y}h${r.w}v${y - r.y}h-${r.w}Z`);
        open = next;
    }
    if (!layers.size) throw new Error("没有可描摹的颜色；请检查原件或保留白色。");
    const paths = Array.from(layers, ([color, runs]) => {
        const hex = color.toString(16).padStart(6, "0");
        return `<path id="ink-${hex}" fill="#${hex}" d="${runs.join("")}"/>`;
    });
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges">${paths.join("")}</svg>`;
}

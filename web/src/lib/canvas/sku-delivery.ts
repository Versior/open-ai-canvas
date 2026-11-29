import { assertPixelSize } from "./image-operation-plan";

// 通用交付画幅，不代表任何平台的上架审核规则。
export const SKU_FORMATS = [
    { id: "800x800", label: "方形主图", width: 800, height: 800 },
    { id: "1200x1600", label: "竖版展示", width: 1200, height: 1600 },
    { id: "1600x900", label: "横版展示", width: 1600, height: 900 },
] as const;
export type SkuDeliverySettings = { sizes: string[]; background: "white" | "transparent" };
export const DEFAULT_SKU_DELIVERY: SkuDeliverySettings = { sizes: ["800x800"], background: "white" };

export function skuDeliveryFormats(sizes: string[]) {
    if (!sizes.every((id) => SKU_FORMATS.some((f) => f.id === id))) throw new Error("含有不支持的规格，请重新选择导出尺寸");
    return SKU_FORMATS.filter((f) => sizes.includes(f.id));
}

export function skuContainRect(w: number, h: number, boxW: number, boxH: number) {
    assertPixelSize({ width: w, height: h });
    assertPixelSize({ width: boxW, height: boxH });
    const scale = Math.min(boxW / w, boxH / h);
    const width = Math.max(1, Math.round(w * scale)),
        height = Math.max(1, Math.round(h * scale));
    return { x: Math.floor((boxW - width) / 2), y: Math.floor((boxH - height) / 2), width, height };
}

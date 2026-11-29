import { ECOMMERCE_SLICE_SPECS, ecommerceSlicePlan, type EcommerceSlicePiece } from "@/lib/ecommerce/ecommerce-slice";
import type { PixelSize } from "./image-operation-plan";

/** 输入为已排好的原图，只借用各平台的片高方案，不按建议宽度重采样。 */
export function detailSliceLayout({ width, height }: PixelSize, platform: string): { pieces: EcommerceSlicePiece[]; issue?: string } {
    const spec = ECOMMERCE_SLICE_SPECS.find((s) => s.id === platform);
    if (!spec) return { pieces: [], issue: "请选择有效的切片规格。" };
    if (![width, height].every((n) => Number.isSafeInteger(n) && n > 0)) return { pieces: [], issue: "无法确认原图尺寸。" };
    if (width * height > 12_000_000) return { pieces: [], issue: "切片支持最多 1200 万像素，请缩小原图。" };
    if (spec.maxTotalHeight && height > spec.maxTotalHeight) return { pieces: [], issue: `原图超过此规格的总高 ${spec.maxTotalHeight} px，可换用通用规格。` };
    if (Math.ceil(height / spec.maxSliceHeight) > 64) return { pieces: [], issue: "单次最多导出 64 张切片，请先拆分长图。" };
    return { pieces: ecommerceSlicePlan({ totalHeight: height, platform: spec.id }).pieces };
}

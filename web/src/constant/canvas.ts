import { CanvasNodeType } from "@/types/canvas";
import type { CanvasNodeMetadata } from "@/types/canvas";
import { DEFAULT_SKU_DELIVERY } from "@/lib/canvas/sku-delivery";
import { studioMap } from "@/lib/canvas/commerce-studio";
import { STORYBOARD_SIZE } from "@/lib/canvas/canvas-panel-layout.mjs";

type CanvasNodeSpec = {
    width: number;
    height: number;
    title: string;
    metadata?: CanvasNodeMetadata;
};

export const NODE_DEFAULT_SIZE = {
    ...studioMap((_type, tool) => ({ width: 416, height: tool.max > 1 ? 516 : 458, title: tool.title })),
    [CanvasNodeType.Image]: { width: 720, height: 405, title: "图片" },
    [CanvasNodeType.Text]: { width: 340, height: 240, title: "Note" },
    [CanvasNodeType.Drawing]: { width: 440, height: 300, title: "绘图" },
    [CanvasNodeType.Script]: { ...STORYBOARD_SIZE, title: "分镜脚本" },
    [CanvasNodeType.Skill]: { width: 360, height: 220, title: "技能" },
    // 配置节点同时承载模式、渠道、工作流和参数；预留稳定空间，避免控件和错误状态互相挤压。
    [CanvasNodeType.Config]: { width: 480, height: 390, title: "生成配置" },
    [CanvasNodeType.Video]: { width: 720, height: 405, title: "视频" },
    [CanvasNodeType.Audio]: { width: 340, height: 120, title: "Audio" },
    [CanvasNodeType.Frame]: { width: 760, height: 520, title: "未命名背板" },
    [CanvasNodeType.Panorama]: { width: 520, height: 300, title: "全景" },
    [CanvasNodeType.ColorGrade]: { width: 420, height: 360, title: "调色" },
    [CanvasNodeType.MediaConversion]: { width: 480, height: 460, title: "转换" },
    [CanvasNodeType.PrintExtraction]: { width: 400, height: 430, title: "印花提取" },
    [CanvasNodeType.PrintVector]: { width: 380, height: 320, title: "印花矢量描摹" },
    [CanvasNodeType.TrimTransparent]: { width: 360, height: 256, title: "透明边裁切" },
    [CanvasNodeType.ProductPalette]: { width: 360, height: 256, title: "商品主色卡" },
    [CanvasNodeType.ProductWhiteCheck]: { width: 388, height: 350, title: "商品白底检查" },
    [CanvasNodeType.ProductWhiteMatte]: { width: 360, height: 256, title: "商品铺白底" },
    [CanvasNodeType.ProductSquare]: { width: 360, height: 256, title: "商品主图方版" },
    [CanvasNodeType.DetailSlices]: { width: 368, height: 340, title: "详情长图切片" },
    [CanvasNodeType.PrintTileProof]: { width: 360, height: 256, title: "印花平铺打样" },
    [CanvasNodeType.PrintMirror]: { width: 360, height: 256, title: "热转印镜像" },
    [CanvasNodeType.PrintAlphaPlate]: { width: 360, height: 256, title: "印花透明度版" },
    [CanvasNodeType.PrintColorPlates]: { width: 360, height: 268, title: "印花实色分版" },
    [CanvasNodeType.PrintDensity300]: { width: 360, height: 268, title: "印花印刷尺寸" },
    [CanvasNodeType.LocalEdit]: { width: 396, height: 396, title: "局部修改" },
    [CanvasNodeType.ProductDetailPage]: { width: 440, height: 520, title: "一键详情页" },
    [CanvasNodeType.SkuDelivery]: { width: 388, height: 408, title: "SKU 多规格交付" },
    [CanvasNodeType.ProductVariation]: { width: 400, height: 430, title: "商品裂变" },
    [CanvasNodeType.PoseVariation]: { width: 412, height: 478, title: "姿势裂变" },
    [CanvasNodeType.ActionVariation]: { width: 412, height: 496, title: "动作裂变" },
    [CanvasNodeType.MultiModel]: { width: 412, height: 496, title: "一图多模" },
    [CanvasNodeType.ModelTryOn]: { width: 408, height: 472, title: "模特换装" },
    [CanvasNodeType.ObjectTransfer]: { width: 408, height: 516, title: "万物迁移" },
    [CanvasNodeType.BatchTable]: { width: 1280, height: 560, title: "批量创作表" },
    // 旧版电商画布已下线：以下类型只为存量画布保留默认尺寸，不再新建。
    [CanvasNodeType.EcommerceStudio]: { width: 640, height: 740, title: "电商生图台" },
    [CanvasNodeType.Product]: { width: 460, height: 660, title: "商品" },
    [CanvasNodeType.ShotRecipe]: { width: 420, height: 580, title: "拍法" },
    [CanvasNodeType.SellingPoint]: { width: 400, height: 440, title: "卖点" },
    [CanvasNodeType.Copy]: { width: 380, height: 400, title: "文案" },
    [CanvasNodeType.Style]: { width: 400, height: 460, title: "品牌风格" },
    [CanvasNodeType.Layout]: { width: 560, height: 620, title: "排版" },
    [CanvasNodeType.Infographic]: { width: 560, height: 660, title: "信息图" },
    [CanvasNodeType.Replica]: { width: 460, height: 560, title: "爆款复刻" },
    [CanvasNodeType.Teardown]: { width: 560, height: 620, title: "竞品拆解" },
    [CanvasNodeType.Delivery]: { width: 620, height: 640, title: "交付" },
    [CanvasNodeType.Revision]: { width: 460, height: 620, title: "改稿" },
    [CanvasNodeType.EcommerceVideo]: { width: 640, height: 660, title: "电商视频" },
    [CanvasNodeType.Aplus]: { width: 600, height: 660, title: "A+ 内容" },
} satisfies Record<CanvasNodeType, { width: number; height: number; title: string }>;

export const NODE_SPECS = {
    ...studioMap((type): CanvasNodeSpec => ({ ...NODE_DEFAULT_SIZE[type], metadata: { status: "idle", batchTable: { operation: "creative", concurrency: 1, rows: [] } } })),
    [CanvasNodeType.Image]: {
        ...NODE_DEFAULT_SIZE[CanvasNodeType.Image],
        metadata: { content: "", status: "idle" },
    },
    [CanvasNodeType.Text]: {
        ...NODE_DEFAULT_SIZE[CanvasNodeType.Text],
        metadata: { content: "", status: "idle", fontSize: 14 },
    },
    [CanvasNodeType.Drawing]: {
        ...NODE_DEFAULT_SIZE[CanvasNodeType.Drawing],
        metadata: { status: "success" },
    },
    [CanvasNodeType.Script]: {
        ...NODE_DEFAULT_SIZE[CanvasNodeType.Script],
        metadata: {
            status: "idle",
            workflowKind: "script",
            storyboard: {
                rows: [],
                visibleColumns: ["shotNumber", "durationSeconds", "videoMotionPrompt", "dialogue", "assets"],
                referenceNodeIds: [],
            },
        },
    },
    [CanvasNodeType.Skill]: {
        ...NODE_DEFAULT_SIZE[CanvasNodeType.Skill],
        metadata: { status: "success" },
    },
    [CanvasNodeType.Config]: {
        ...NODE_DEFAULT_SIZE[CanvasNodeType.Config],
        metadata: { content: "", status: "idle", generationMode: "image" },
    },
    [CanvasNodeType.Video]: {
        ...NODE_DEFAULT_SIZE[CanvasNodeType.Video],
        metadata: { content: "", status: "idle" },
    },
    [CanvasNodeType.Audio]: {
        ...NODE_DEFAULT_SIZE[CanvasNodeType.Audio],
        metadata: { content: "", status: "idle" },
    },
    [CanvasNodeType.Frame]: {
        ...NODE_DEFAULT_SIZE[CanvasNodeType.Frame],
        metadata: { frame: { collapsed: false, expandedWidth: NODE_DEFAULT_SIZE[CanvasNodeType.Frame].width, expandedHeight: NODE_DEFAULT_SIZE[CanvasNodeType.Frame].height } },
    },
    [CanvasNodeType.Panorama]: {
        ...NODE_DEFAULT_SIZE[CanvasNodeType.Panorama],
        metadata: { content: "", status: "idle" },
    },
    [CanvasNodeType.ColorGrade]: {
        ...NODE_DEFAULT_SIZE[CanvasNodeType.ColorGrade],
        metadata: { status: "idle" },
    },
    [CanvasNodeType.MediaConversion]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.MediaConversion], metadata: { status: "idle" } },
    [CanvasNodeType.PrintExtraction]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.PrintExtraction], metadata: { status: "idle" } },
    [CanvasNodeType.PrintVector]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.PrintVector], metadata: { status: "idle", printVectorDropWhite: false } },
    [CanvasNodeType.TrimTransparent]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.TrimTransparent], metadata: { status: "idle" } },
    [CanvasNodeType.ProductPalette]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.ProductPalette], metadata: { status: "idle" } },
    [CanvasNodeType.ProductWhiteCheck]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.ProductWhiteCheck], metadata: { status: "idle" } },
    [CanvasNodeType.ProductWhiteMatte]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.ProductWhiteMatte], metadata: { status: "idle" } },
    [CanvasNodeType.ProductSquare]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.ProductSquare], metadata: { status: "idle" } },
    [CanvasNodeType.DetailSlices]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.DetailSlices], metadata: { status: "idle" } },
    [CanvasNodeType.PrintTileProof]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.PrintTileProof], metadata: { status: "idle" } },
    [CanvasNodeType.PrintMirror]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.PrintMirror], metadata: { status: "idle" } },
    [CanvasNodeType.PrintAlphaPlate]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.PrintAlphaPlate], metadata: { status: "idle" } },
    [CanvasNodeType.PrintColorPlates]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.PrintColorPlates], metadata: { status: "idle" } },
    [CanvasNodeType.PrintDensity300]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.PrintDensity300], metadata: { status: "idle" } },
    [CanvasNodeType.LocalEdit]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.LocalEdit], metadata: { status: "idle" } },
    [CanvasNodeType.ProductDetailPage]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.ProductDetailPage], metadata: { status: "idle", batchTable: { operation: "product", concurrency: 1, rows: [] } } },
    [CanvasNodeType.ProductVariation]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.ProductVariation], metadata: { status: "idle" } },
    [CanvasNodeType.PoseVariation]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.PoseVariation], metadata: { status: "idle", batchTable: { operation: "creative", concurrency: 1, rows: [] } } },
    [CanvasNodeType.ActionVariation]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.ActionVariation], metadata: { status: "idle", batchTable: { operation: "creative", concurrency: 1, rows: [] } } },
    [CanvasNodeType.MultiModel]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.MultiModel], metadata: { status: "idle", batchTable: { operation: "try_on", concurrency: 1, rows: [] } } },
    [CanvasNodeType.ModelTryOn]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.ModelTryOn], metadata: { status: "idle" } },
    [CanvasNodeType.ObjectTransfer]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.ObjectTransfer], metadata: { status: "idle" } },
    [CanvasNodeType.SkuDelivery]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.SkuDelivery], metadata: { status: "idle", skuDelivery: DEFAULT_SKU_DELIVERY } },
    [CanvasNodeType.BatchTable]: {
        ...NODE_DEFAULT_SIZE[CanvasNodeType.BatchTable],
        metadata: {
            status: "idle",
            batchTable: {
                referenceMode: "cells",
                operation: "try_on",
                concurrency: 10,
                referenceColumns: [
                    { id: "reference-1", label: "参考图 1" },
                    { id: "reference-2", label: "参考图 2" },
                    { id: "reference-3", label: "参考图 3" },
                ],
                rows: [],
            },
        },
    },
    // 已下线的电商节点不再提供初始内容，只保留尺寸。
    [CanvasNodeType.EcommerceStudio]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.EcommerceStudio], metadata: {} },
    [CanvasNodeType.Product]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.Product], metadata: {} },
    [CanvasNodeType.ShotRecipe]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.ShotRecipe], metadata: {} },
    [CanvasNodeType.SellingPoint]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.SellingPoint], metadata: {} },
    [CanvasNodeType.Copy]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.Copy], metadata: {} },
    [CanvasNodeType.Style]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.Style], metadata: {} },
    [CanvasNodeType.Layout]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.Layout], metadata: {} },
    [CanvasNodeType.Infographic]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.Infographic], metadata: {} },
    [CanvasNodeType.Replica]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.Replica], metadata: {} },
    [CanvasNodeType.Teardown]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.Teardown], metadata: {} },
    [CanvasNodeType.Delivery]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.Delivery], metadata: {} },
    [CanvasNodeType.Revision]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.Revision], metadata: {} },
    [CanvasNodeType.EcommerceVideo]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.EcommerceVideo], metadata: {} },
    [CanvasNodeType.Aplus]: { ...NODE_DEFAULT_SIZE[CanvasNodeType.Aplus], metadata: {} },
} satisfies Record<CanvasNodeType, CanvasNodeSpec>;

export function getNodeSpec(type: CanvasNodeType) {
    return NODE_SPECS[type];
}

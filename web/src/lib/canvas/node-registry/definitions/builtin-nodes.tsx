import {
    Aperture,
    ArrowRightLeft,
    BadgeCheck,
    Blend,
    Blocks,
    ChartColumn,
    Contrast,
    Clapperboard,
    Code,
    Columns2,
    Crop,
    Copy,
    FileText,
    Film,
    FlipHorizontal2,
    Globe,
    Grid2X2,
    Layers2,
    History,
    Image as ImageIcon,
    Layers,
    LayoutTemplate,
    Music2,
    Package,
    PackageCheck,
    PaintBucket,
    PanelTop,
    Ruler,
    Rows3,
    ScanLine,
    Palette,
    Pencil,
    PenLine,
    PersonStanding,
    Search,
    Settings2,
    Shirt,
    Shapes,
    Square,
    SquareDashed,
    SwatchBook,
    Table2,
    Type,
    UsersRound,
    Video,
} from "lucide-react";

import type { ReactNode } from "react";
import { NODE_SPECS } from "@/constant/canvas";
import { RETIRED_ECOMMERCE_NODE_NAMES, type RetiredEcommerceNodeType } from "@/lib/canvas/canvas-retired-nodes";
import { MEDIA_NODE_MIN_SIZE } from "@/lib/canvas/canvas-node-size";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import { studioMap } from "@/lib/canvas/commerce-studio";
import { studioIcons } from "@/components/canvas/studio-icons";

import type { CanvasNodeDefinition } from "../node-definition";
import { registerNodeDefinitions } from "../node-registry";

/** 非媒体节点的拉伸下限 */
const DEFAULT_MIN_SIZE = { width: 220, height: 160 } as const;

/**
 * 旧版电商画布已下线的节点类型：保留定义只为打开存量画布。
 *
 * 不进任何新建菜单，没有输入/输出连接点，不作为素材，也不参与生成；
 * 内容区统一由 RetiredEcommerceNodeContent 显示占位（见 canvas-retired-nodes.ts）。
 */
function retiredEcommerceNodeTraits(type: RetiredEcommerceNodeType, icon: ReactNode) {
    const name = RETIRED_ECOMMERCE_NODE_NAMES[type];
    return {
        label: `${name}（已下线）`,
        listLabel: `${name}节点（已下线）`,
        icon,
        minSize: DEFAULT_MIN_SIZE,
        showInCreateMenu: false,
        showOutputConnection: false,
        resourceKind: () => null,
    };
}
/**
 * 每种内置节点的自有特征。
 *
 * 尺寸、默认标题与初始 metadata 不在这里重复——它们的数据源是 constant/canvas.ts 的
 * NODE_SPECS，下方装配时统一读取。
 *
 * 内置节点保持集中定义；第三方节点通过同一 registry 以命名空间 ID 动态注册。
 */
const BUILTIN_NODE_TRAITS = {
    ...studioMap((type, tool) => {
        const Icon = studioIcons[type];
        return { label: tool.title, icon: <Icon />, paletteGroup: tool.group, minSize: { width: 210, height: 200 }, showInCreateMenu: true, acceptsInputKind: "image" as const, maxInputCount: tool.max, showOutputConnection: false };
    }),
    [CanvasNodeType.Image]: {
        label: "图片",
        icon: <ImageIcon />,
        minSize: MEDIA_NODE_MIN_SIZE,
        keepAspectRatio: (node: CanvasNodeData) => !node.metadata?.freeResize,
        showInCreateMenu: true,
        resourceKind: (node: CanvasNodeData) => (node.metadata?.content || node.metadata?.storageKey || node.metadata?.status === "loading" ? "image" : null),
        generationMode: () => "image",
        inputKind: "image",
    },
    [CanvasNodeType.Text]: {
        label: "文本",
        icon: <Type />,
        minSize: DEFAULT_MIN_SIZE,
        showInCreateMenu: true,
        resourceKind: (node: CanvasNodeData) => (node.metadata?.content || node.metadata?.prompt || node.metadata?.status === "loading" ? "text" : null),
        generationMode: () => "text",
        inputKind: "text",
    },
    [CanvasNodeType.Drawing]: {
        label: "绘图",
        icon: <Pencil />,
        minSize: DEFAULT_MIN_SIZE,
        showInCreateMenu: true,
        // 绘图产出的是图像，所以作为素材与输入都按图片计。
        resourceKind: (node: CanvasNodeData) => (node.metadata?.drawingId ? "image" : null),
        inputKind: "image",
    },
    [CanvasNodeType.Script]: {
        label: "分镜脚本",
        icon: <Clapperboard />,
        // 分镜脚本的表格布局需要更宽的下限；高度仍由内容动态撑开（见 canvas-node.tsx）。
        minSize: { width: 800, height: DEFAULT_MIN_SIZE.height },
        showInCreateMenu: true,
        generationMode: () => "text",
        inputKind: "text",
    },
    [CanvasNodeType.Skill]: {
        label: "技能",
        icon: <Blocks />,
        minSize: DEFAULT_MIN_SIZE,
        // 技能节点由技能库插入，不占创建菜单格位。
        showInCreateMenu: false,
        // 技能注入的是提示词文本，故按文本素材计。
        resourceKind: (node: CanvasNodeData) => (node.metadata?.skillSnapshot || node.metadata?.content ? "text" : null),
        inputKind: "text",
    },
    [CanvasNodeType.Config]: {
        label: "生成配置",
        icon: <Settings2 />,
        minSize: DEFAULT_MIN_SIZE,
        // 生成配置由连线时自动创建。
        showInCreateMenu: false,
        // 生成模式由用户在配置节点上选择，缺省按图片。
        generationMode: (node: CanvasNodeData) => node.metadata?.generationMode || "image",
        // 不设 inputKind：配置节点本身不是参考素材，不参与容量计数。
    },
    [CanvasNodeType.Video]: {
        label: "视频",
        icon: <Video />,
        minSize: MEDIA_NODE_MIN_SIZE,
        keepAspectRatio: () => true,
        showInCreateMenu: true,
        resourceKind: (node: CanvasNodeData) => (node.metadata?.content || node.metadata?.storageKey || node.metadata?.status === "loading" ? "video" : null),
        generationMode: () => "video",
        inputKind: "video",
    },
    [CanvasNodeType.Audio]: {
        label: "音频",
        icon: <Music2 />,
        minSize: DEFAULT_MIN_SIZE,
        showInCreateMenu: true,
        resourceKind: (node: CanvasNodeData) => (node.metadata?.content || node.metadata?.storageKey || node.metadata?.status === "loading" ? "audio" : null),
        generationMode: () => "audio",
        inputKind: "audio",
    },
    [CanvasNodeType.Frame]: {
        label: "背板",
        // 背板在列表里就叫「背板」，不是「背板节点」——显式钉住，避免被 label 派生改写。
        listLabel: "背板",
        icon: <PanelTop />,
        minSize: DEFAULT_MIN_SIZE,
        showInCreateMenu: true,
        // 背板只是视觉容器，既不是素材也不参与计数。
    },
    [CanvasNodeType.Panorama]: {
        label: "全景",
        icon: <Globe />,
        minSize: MEDIA_NODE_MIN_SIZE,
        showInCreateMenu: true,
        // 查看器：只消费 1 张上游图片，自身不作为素材输出。
        acceptsInputKind: "image",
        maxInputCount: 1,
        showOutputConnection: false,
        inputKind: "image",
    },
    [CanvasNodeType.BatchTable]: { label: "批量创作表", icon: <Table2 />, minSize: { width: 1080, height: 420 }, showInCreateMenu: true, acceptsInputKind: "image", inputKind: "text", resourceKind: () => null },
    [CanvasNodeType.PrintExtraction]: { label: "印花提取", paletteGroup: "图片精修", icon: <Shirt />, minSize: { width: 210, height: 200 }, showInCreateMenu: true, acceptsInputKind: "image", maxInputCount: 1, showOutputConnection: false },
    [CanvasNodeType.PrintVector]: { label: "印花矢量描摹", paletteGroup: "交付", icon: <Shapes />, minSize: { width: 200, height: 180 }, showInCreateMenu: false, acceptsInputKind: "image", maxInputCount: 1, showOutputConnection: false },
    [CanvasNodeType.TrimTransparent]: { label: "透明边裁切", paletteGroup: "图片精修", icon: <Crop />, minSize: { width: 196, height: 156 }, showInCreateMenu: false, acceptsInputKind: "image", maxInputCount: 1, showOutputConnection: false },
    [CanvasNodeType.ProductPalette]: { label: "商品主色卡", paletteGroup: "电商", icon: <SwatchBook />, minSize: { width: 196, height: 156 }, showInCreateMenu: false, acceptsInputKind: "image", maxInputCount: 1, showOutputConnection: false },
    [CanvasNodeType.ProductWhiteCheck]: { label: "商品白底检查", paletteGroup: "电商", icon: <ScanLine />, minSize: { width: 200, height: 180 }, showInCreateMenu: false, acceptsInputKind: "image", maxInputCount: 1, showOutputConnection: false },
    [CanvasNodeType.ProductWhiteMatte]: { label: "商品铺白底", paletteGroup: "电商", icon: <PaintBucket />, minSize: { width: 196, height: 156 }, showInCreateMenu: false, acceptsInputKind: "image", maxInputCount: 1, showOutputConnection: false },
    [CanvasNodeType.ProductSquare]: { label: "商品主图方版", paletteGroup: "电商", icon: <Square />, minSize: { width: 196, height: 156 }, showInCreateMenu: false, acceptsInputKind: "image", maxInputCount: 1, showOutputConnection: false },
    [CanvasNodeType.DetailSlices]: { label: "详情长图切片", paletteGroup: "交付", icon: <Rows3 />, minSize: { width: 200, height: 180 }, showInCreateMenu: false, acceptsInputKind: "image", maxInputCount: 1, showOutputConnection: false },
    [CanvasNodeType.PrintTileProof]: { label: "印花平铺打样", paletteGroup: "交付", icon: <Grid2X2 />, minSize: { width: 196, height: 156 }, showInCreateMenu: false, acceptsInputKind: "image", maxInputCount: 1, showOutputConnection: false },
    [CanvasNodeType.PrintMirror]: { label: "热转印镜像", paletteGroup: "交付", icon: <FlipHorizontal2 />, minSize: { width: 196, height: 156 }, showInCreateMenu: false, acceptsInputKind: "image", maxInputCount: 1, showOutputConnection: false },
    [CanvasNodeType.PrintAlphaPlate]: { label: "印花透明度版", paletteGroup: "交付", icon: <Contrast />, minSize: { width: 196, height: 156 }, showInCreateMenu: false, acceptsInputKind: "image", maxInputCount: 1, showOutputConnection: false },
    [CanvasNodeType.PrintColorPlates]: { label: "印花实色分版", paletteGroup: "交付", icon: <Layers2 />, minSize: { width: 196, height: 164 }, showInCreateMenu: false, acceptsInputKind: "image", maxInputCount: 1, showOutputConnection: false },
    [CanvasNodeType.PrintDensity300]: { label: "印花印刷尺寸", paletteGroup: "交付", icon: <Ruler />, minSize: { width: 196, height: 164 }, showInCreateMenu: false, acceptsInputKind: "image", maxInputCount: 1, showOutputConnection: false },
    [CanvasNodeType.LocalEdit]: { label: "局部修改", paletteGroup: "图片精修", icon: <SquareDashed />, minSize: { width: 200, height: 190 }, showInCreateMenu: true, acceptsInputKind: "image", maxInputCount: 1, showOutputConnection: false },
    [CanvasNodeType.ProductVariation]: { label: "商品裂变", paletteGroup: "电商", icon: <Blend />, minSize: { width: 210, height: 200 }, showInCreateMenu: true, acceptsInputKind: "image", maxInputCount: 1, showOutputConnection: false },
    [CanvasNodeType.ProductDetailPage]: { label: "一键详情页", paletteGroup: "电商", icon: <LayoutTemplate />, minSize: { width: 224, height: 230 }, showInCreateMenu: true, acceptsInputKind: "image", maxInputCount: 1, showOutputConnection: false },
    [CanvasNodeType.PoseVariation]: { label: "姿势裂变", paletteGroup: "模特", icon: <PersonStanding />, minSize: { width: 210, height: 210 }, showInCreateMenu: true, acceptsInputKind: "image", maxInputCount: 7, showOutputConnection: false },
    [CanvasNodeType.ActionVariation]: { label: "动作裂变", paletteGroup: "模特", icon: <Film />, minSize: { width: 210, height: 216 }, showInCreateMenu: true, acceptsInputKind: "image", maxInputCount: 7, showOutputConnection: false },
    [CanvasNodeType.MultiModel]: { label: "一图多模", paletteGroup: "模特", icon: <UsersRound />, minSize: { width: 210, height: 216 }, showInCreateMenu: true, acceptsInputKind: "image", maxInputCount: 7, showOutputConnection: false },
    [CanvasNodeType.ModelTryOn]: { label: "模特换装", paletteGroup: "模特", icon: <Shirt />, minSize: { width: 210, height: 210 }, showInCreateMenu: true, acceptsInputKind: "image", maxInputCount: 2, showOutputConnection: false },
    [CanvasNodeType.ObjectTransfer]: { label: "万物迁移", paletteGroup: "电商", icon: <ArrowRightLeft />, minSize: { width: 210, height: 224 }, showInCreateMenu: true, acceptsInputKind: "image", showOutputConnection: false },
    [CanvasNodeType.SkuDelivery]: { label: "SKU 多规格交付", paletteGroup: "交付", icon: <PackageCheck />, minSize: { width: 204, height: 196 }, showInCreateMenu: true, acceptsInputKind: "image", maxInputCount: 1, showOutputConnection: false },
    [CanvasNodeType.MediaConversion]: {
        label: "转换",
        paletteGroup: "交付",
        icon: <ArrowRightLeft />,
        minSize: { width: 400, height: 360 },
        showInCreateMenu: false,
        resourceKind: (node: CanvasNodeData) => {
            const c = node.metadata?.mediaConversion;
            return c?.status === "completed" && c.resultStorageKey ? (c.outputKind === "video" ? "video" : "image") : null;
        },
        acceptsInputKind: ["image", "video"],
        maxInputCount: 1,
        inputKind: "image",
    },
    [CanvasNodeType.ColorGrade]: {
        label: "调色",
        paletteGroup: "图片精修",
        icon: <Palette />,
        minSize: MEDIA_NODE_MIN_SIZE,
        showInCreateMenu: false,
        acceptsInputKind: "image",
        maxInputCount: 1,
        // 无条件返回 image：它的图来自上游而不是自身 metadata，用「有没有 content」判断
        // 会让它永远不被当成素材、从而进不了生成输入。没有上游时由
        // readReferenceImage 返回 null 跳过，不需要在这里提前判空。
        resourceKind: () => "image",
        inputKind: "image",
    },
    // 旧版电商画布已下线：这些类型只为打开存量画布保留，见 retiredEcommerceNodeTraits。
    [CanvasNodeType.EcommerceStudio]: retiredEcommerceNodeTraits(CanvasNodeType.EcommerceStudio, <ImageIcon />),
    [CanvasNodeType.Product]: retiredEcommerceNodeTraits(CanvasNodeType.Product, <Package />),
    [CanvasNodeType.ShotRecipe]: retiredEcommerceNodeTraits(CanvasNodeType.ShotRecipe, <Aperture />),
    [CanvasNodeType.SellingPoint]: retiredEcommerceNodeTraits(CanvasNodeType.SellingPoint, <BadgeCheck />),
    [CanvasNodeType.Copy]: retiredEcommerceNodeTraits(CanvasNodeType.Copy, <PenLine />),
    [CanvasNodeType.Style]: retiredEcommerceNodeTraits(CanvasNodeType.Style, <SwatchBook />),
    [CanvasNodeType.Layout]: retiredEcommerceNodeTraits(CanvasNodeType.Layout, <LayoutTemplate />),
    [CanvasNodeType.Infographic]: retiredEcommerceNodeTraits(CanvasNodeType.Infographic, <Table2 />),
    [CanvasNodeType.Replica]: retiredEcommerceNodeTraits(CanvasNodeType.Replica, <Copy />),
    [CanvasNodeType.Teardown]: retiredEcommerceNodeTraits(CanvasNodeType.Teardown, <Search />),
    [CanvasNodeType.Delivery]: retiredEcommerceNodeTraits(CanvasNodeType.Delivery, <PackageCheck />),
    [CanvasNodeType.Revision]: retiredEcommerceNodeTraits(CanvasNodeType.Revision, <History />),
    [CanvasNodeType.EcommerceVideo]: retiredEcommerceNodeTraits(CanvasNodeType.EcommerceVideo, <Clapperboard />),
    [CanvasNodeType.Aplus]: retiredEcommerceNodeTraits(CanvasNodeType.Aplus, <Layers />),
} satisfies Record<string, Omit<CanvasNodeDefinition, "type" | "defaultTitle" | "defaultSize" | "defaultMetadata">>;

export const BUILTIN_NODE_DEFINITIONS: CanvasNodeDefinition[] = (Object.keys(BUILTIN_NODE_TRAITS) as CanvasNodeType[]).map((type) => {
    const spec = NODE_SPECS[type];
    return {
        type,
        ...BUILTIN_NODE_TRAITS[type],
        defaultTitle: spec.title,
        defaultSize: { width: spec.width, height: spec.height },
        defaultMetadata: spec.metadata,
    };
});

registerNodeDefinitions(BUILTIN_NODE_DEFINITIONS);

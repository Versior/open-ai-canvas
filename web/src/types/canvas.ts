import type { CanvasColorGrade } from "@/lib/canvas/canvas-color-grade";
import type { PrintInput, StudioOptions } from "@/lib/canvas/commerce-studio";
import type { AiConfig } from "@/stores/use-config-store";
import type { ImageRequestSpec } from "@/lib/image-request-size.mjs";
import type { PrintExtractionSettings } from "@/lib/canvas/print-extraction";
import type { LocalEditDraft } from "@/lib/canvas/local-edit";
import type { EcommerceSlicePlatform } from "@/lib/ecommerce/ecommerce-slice";
import type { ProductSceneId } from "@/lib/canvas/product-variation";
import type { SkuDeliverySettings } from "@/lib/canvas/sku-delivery";
import type { MediaConversionNodeState } from "@/lib/media-conversion/contracts";
import type { AssetCategory } from "@/lib/asset-category";
import type { PortraitTextureSettings } from "@/lib/canvas/canvas-portrait-texture";
import type { StyleExecutionPlan } from "@/lib/canvas/style-profile";
import type { ArtCritiqueNodeState } from "@/lib/art-critique/contracts";
import type { CameraControlOptions } from "@/lib/canvas/camera-prompt-library";
import type { SrtEntry, SubtitleHighlight, SubtitleStyle } from "@/types/timeline";
import type { GenerationSpec } from "@/lib/canvas/generation-contract.generated";
import type { GenerationTask } from "@/services/api/task-center";
import type { ReferenceImage } from "@/types/image";
import type { ReferenceAudio, ReferenceVideo } from "@/types/media";

export type Position = {
    x: number;
    y: number;
};

export type ViewportTransform = {
    x: number;
    y: number;
    k: number;
};

export type CanvasFrameColor = "blue" | "green" | "violet" | "amber" | "rose" | "teal" | "slate";

export type PsdInputBinding = { toolId: string; sourceId: string; edgeId: string; storageKey: string };

export enum CanvasNodeType {
    Image = "image",
    Text = "text",
    Drawing = "drawing",
    Script = "script",
    Skill = "skill",
    Config = "config",
    Video = "video",
    Audio = "audio",
    Frame = "frame",
    Panorama = "panorama",
    ColorGrade = "colorgrade",
    MediaConversion = "media-conversion",
    PrintExtraction = "print-extraction",
    ProductDetailPage = "product-detail-page",
    ProductVariation = "product-variation",
    PrintVector = "print-vector",
    TrimTransparent = "trim-transparent",
    ProductPalette = "product-palette",
    ProductWhiteCheck = "product-white-check",
    ProductWhiteMatte = "product-white-matte",
    ProductSquare = "product-square",
    DetailSlices = "detail-slices",
    PrintTileProof = "print-tile-proof",
    PrintMirror = "print-mirror",
    PrintAlphaPlate = "print-alpha-plate",
    PrintColorPlates = "print-color-plates",
    PrintDensity300 = "print-density-300",
    LocalEdit = "local-edit",
    SkuDelivery = "sku-delivery",
    PoseVariation = "pose-variation",
    ActionVariation = "action-variation",
    MultiModel = "multi-model",
    ModelTryOn = "model-try-on",
    ObjectTransfer = "object-transfer",
    StudioCutout = "studio-cutout",
    StudioExpand = "studio-expand",
    StudioDetail = "studio-detail",
    StudioLineart = "studio-lineart",
    StudioPsd = "studio-psd",
    StudioFlatlay = "studio-flatlay",
    StudioTryOn = "studio-try-on",
    StudioOnModel = "studio-on-model",
    StudioOutfit = "studio-outfit",
    StudioScene = "studio-scene",
    StudioRetouch = "studio-retouch",
    StudioHero = "studio-hero",
    StudioMesh = "studio-mesh",
    StudioAngles = "studio-angles",
    StudioRecast = "studio-recast",
    StudioFaceSwap = "studio-face-swap",
    BatchTable = "batch-table",
    /**
     * 以下十四种是旧版电商画布的节点类型，已下线（见 lib/canvas/canvas-retired-nodes.ts）。
     * 存量画布仍保存这些类型，枚举值必须保留；它们不可新建，只显示「已下线」占位。
     */
    EcommerceStudio = "ecommerce-studio",
    /** 电商创作：商品档案，输出商品身份。 */
    Product = "product",
    /** 电商创作：拍法，输出拍摄方案。 */
    ShotRecipe = "shot-recipe",
    /** 电商创作：卖点清单，输出可验证的商品主张。 */
    SellingPoint = "selling-point",
    /** 电商创作：文案，输出图上要出现的文字。 */
    Copy = "ecommerce-copy",
    /** 电商创作：品牌风格，输出跨整组图统一的视觉规范。 */
    Style = "ecommerce-style",
    /** 电商创作：排版，把文案叠在成品图上并导出多尺寸。文字不烧进像素。 */
    Layout = "ecommerce-layout",
    /** 电商创作：信息图，标注与规格表逐字进提示词；文字错不起时改走本地精确合成。 */
    Infographic = "ecommerce-infographic",
    /** 电商创作：爆款复刻，参考图给结构、产品图给主体。复刻公式不复刻画面。 */
    Replica = "ecommerce-replica",
    /** 电商创作：竞品拆解，把别人的详情页拆成可执行的大纲。 */
    Teardown = "ecommerce-teardown",
    /** 电商创作：交付，汇总一套图、按平台校验、按规范命名、导出清单。 */
    Delivery = "ecommerce-delivery",
    /** 电商创作：改稿，一张图的版本链与局部修改。 */
    Revision = "ecommerce-revision",
    /** 电商创作：视频，把一套图编排成主图视频/轮播视频/种草短视频。 */
    EcommerceVideo = "ecommerce-video",
    /** 电商创作：A+ 内容，亚马逊详情页的模块化版式，每个模块有精确到像素的规格。 */
    Aplus = "ecommerce-aplus",
}

/** Runtime IDs contributed by plugins share the persisted node type field. */
export type PluginCanvasNodeType = string & { readonly __pluginCanvasNodeType?: unique symbol };
export type CanvasNodeTypeId = CanvasNodeType | PluginCanvasNodeType;

const pngUtilityTypes = [
    CanvasNodeType.TrimTransparent,
    CanvasNodeType.ProductPalette,
    CanvasNodeType.ProductWhiteCheck,
    CanvasNodeType.ProductWhiteMatte,
    CanvasNodeType.ProductSquare,
    CanvasNodeType.DetailSlices,
    CanvasNodeType.PrintTileProof,
    CanvasNodeType.PrintMirror,
    CanvasNodeType.PrintAlphaPlate,
    CanvasNodeType.PrintColorPlates,
    CanvasNodeType.PrintDensity300,
] as const;
export function isPngUtilityNode(type: CanvasNodeTypeId): type is (typeof pngUtilityTypes)[number] {
    return pngUtilityTypes.some((kind) => kind === type);
}

export function isBuiltinCanvasNodeType(type: CanvasNodeTypeId): type is CanvasNodeType {
    return Object.values(CanvasNodeType).includes(type as CanvasNodeType);
}

/** 从连线菜单能直接建出来的节点类型。 */
export type CanvasCreatableNodeType = CanvasNodeType.Image | CanvasNodeType.Text | CanvasNodeType.Script | CanvasNodeType.BatchTable | CanvasNodeType.Video | CanvasNodeType.Audio | CanvasNodeType.Drawing | CanvasNodeType.Config;

export type CanvasNodeStatus = "idle" | "success" | "loading" | "error";
export type CanvasWorkspaceMode = "simple" | "professional";
export type CanvasToolMode = "move" | "box-select";
export type CanvasFolderStyle = "glass" | "stacked" | "midnight" | "paper" | "cinema" | "compact";
export type CanvasFolderTheme = "aurora" | "obsidian" | "ember" | "pearl";
export type StoryboardShotDuration = "auto" | "5" | "10" | "15" | "30";
export type StoryboardShotCount = "auto" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "10";
export type StoryboardVideoInputMode = "direct" | "keyframe";
export type CanvasGenerationMode = "text" | "image" | "video" | "audio";
export type CanvasGenerationBatchMode = "storyboard_image" | "storyboard_video" | "action_board" | "batch_image";
export type CanvasGenerationBatchStatus = "queued" | "running" | "partial_failed" | "completed" | "cancelled";
export type CanvasGenerationBatchItemStatus = "waiting" | "submitting" | "queued" | "running" | "succeeded" | "failed" | "cancelled";
export type CanvasImageGenerationType = "generation" | "edit";
export type CanvasWorkflowKind = "free" | "script" | "story_input" | "character" | "scene" | "storyboard" | "shot" | "final" | "styleboard" | "reference_set" | "reference_video" | "action_board";
export type CanvasVideoEditOperation = "text_to_video" | "image_to_video" | "reference_to_video" | "extend" | "inpaint" | "replace_element" | "camera_motion" | "style_transfer" | "audio_to_video" | "compare_versions" | "concat" | "enhance" | "depth";
export type CanvasVideoReferenceMode = "text" | "all" | "frames";
export type CanvasSkillCategory = "writing" | "storyboard" | "image" | "video" | "utility";
export type CanvasSkillOutputMode = "text" | "json" | "image_prompt" | "workflow";
export type StoryboardColumn =
    | "shotNumber"
    | "durationSeconds"
    | "plotDescription"
    | "dialogue"
    | "narrativeIntent"
    | "viewerPOV"
    | "performanceBlocking"
    | "shotSize"
    | "emotion"
    | "lightingAndAtmosphere"
    | "audioEffects"
    | "camera"
    | "motion"
    | "timeBeats"
    | "imageGenerationPrompt"
    | "videoMotionPrompt"
    | "assets"
    | "continuityOut"
    | "negativePrompt";

export type StoryboardAssetRole = "character" | "environment" | "wardrobe" | "prop" | "weapon" | "style" | "motion" | "audio";

export type StoryboardAssetBinding = {
    nodeId: string;
    role: StoryboardAssetRole;
    priority: number;
};

export type StoryboardCharacterReference = {
    characterName: string;
    characterAssetId?: string;
    characterVersionId?: string;
    characterDescription?: string;
    characterImageNodeId?: string;
};

export type StoryboardRow = {
    id: string;
    shotNumber: number;
    durationSeconds: number;
    plotDescription: string;
    dialogue: string;
    characters: StoryboardCharacterReference[];
    narrativeIntent: string;
    viewerPOV: string;
    performanceBlocking: string;
    shotSize: string;
    emotion: string;
    lightingAndAtmosphere: string;
    audioEffects: string;
    camera: string;
    motion: string;
    timeBeats: string;
    imageGenerationPrompt: string;
    videoMotionPrompt: string;
    imagePromptTemplateVariables?: Record<string, string>;
    videoPromptTemplateVariables?: Record<string, string>;
    mustHave: string[];
    optionalDetails: string[];
    continuityOut: string;
    continuityFromRowId?: string;
    negativePrompt: string;
    assetBindings: StoryboardAssetBinding[];
    /** 原视频拆解时的时间范围，用于自动抽取关键帧。 */
    sourceStartMs?: number;
    sourceEndMs?: number;
    keyframeTimeMs?: number;
    /** 视频复刻拆解记下的原片信息：切点类型、画面文字、商品出镜和关键颜色、制作方式判断、口播来源和关键帧资源。 */
    sourceAnalysis?: {
        boundary?: "start" | "cut" | "split";
        onScreenText?: string;
        /** 商品怎么出现；productRole 为 none / dynamic / hero_real / package_text，早期分析里为空。 */
        product?: string;
        productRole?: "" | "none" | "dynamic" | "hero_real" | "package_text";
        keyColors?: string;
        production?: string;
        productionConfidence?: string;
        dialogueSource?: "asr" | "subtitle" | "none";
        keyframeResourceId?: string;
    };
    imageNodeId?: string;
    videoNodeId?: string;
    status?: CanvasNodeStatus;
    errorDetails?: string;
    /** 与该分镜行关联的世界引擎场景 ID。由 Agent 或用户创建预演后写入。 */
    previsSceneId?: string;
    /** 最后一次生成白膜预演后的缩略图 URL，用于在分镜行内展示预览图。 */
    previsSnapshotUrl?: string;
};

export type StoryboardData = {
    rows: StoryboardRow[];
    visibleColumns: StoryboardColumn[];
    referenceNodeIds: string[];
};

/** 批量创作入队时的输入，保留资源版本；队列重试继续使用同一份输入。 */
export type CanvasBatchInputSnapshot = {
    version: 1;
    prompt: string;
    studioSettings?: Pick<AiConfig, "model" | "imageModel" | "size" | "imageResolution" | "imageParameters" | "quality" | "transparentBackground" | "count">;
    studioSpec?: ImageRequestSpec;
    printInput?: PrintInput;
    context: {
        prompt: string;
        referenceImages: ReferenceImage[];
        referenceVideos: ReferenceVideo[];
        referenceAudios: ReferenceAudio[];
        referenceImageSlots: Array<{ nodeId: string; kind: "image" | "character"; imageId?: string }>;
        characterReferences: Array<{ nodeId: string; assetId: string; requestedVersionId?: string }>;
        resolvedCharacterVersions: Array<{ assetId: string; versionId: string }>;
        resolvedCharacterVoices: Array<{ assetId: string; versionId: string; characterName: string; voiceKey: string; sampleResourceId?: string; language?: string; voiceAge?: string; timbre?: string; deliveryInstructions?: string; instructions: string }>;
        textCount: number;
        imageCount: number;
        videoCount: number;
        audioCount: number;
    };
};

export type CanvasGenerationBatchItem = {
    id: string;
    rowId: string;
    nodeId: string;
    taskId?: string;
    status: CanvasGenerationBatchItemStatus;
    retryCount: number;
    errorDetails?: string;
    costUncertain?: boolean;
    /** 用户确认按原任务重试，等待本批次有空余并发位。 */
    retryOriginalTask?: true;
    /** 页面离开时还没收到任务编号。原任务可以恢复，这个结果位不能自动重发。 */
    receiptUnconfirmed?: boolean;
    /** 调度器在调用生成入口前已确认拦下，服务端没有收到该次提交。 */
    notSubmitted?: boolean;
    /** 详情页验收的成品版本；后续手动换图不能把别的商品装订进原套图。 */
    resultStorageKey?: string;
    inputSnapshot?: CanvasBatchInputSnapshot;
};

export type CanvasGenerationBatch = {
    id: string;
    projectId: string;
    userScope?: string;
    sourceNodeId: string;
    mode: CanvasGenerationBatchMode;
    status: CanvasGenerationBatchStatus;
    items: CanvasGenerationBatchItem[];
    concurrency?: number;
    createdAt: string;
    updatedAt: string;
};

export type CanvasBatchOperation = "try_on" | "model_swap" | "pose_variation" | "action_variation" | "creative" | "product";
/** 电商创作的产物配方。只描述"怎么拍"，商品长什么样由锁定块负责。 */
export type CanvasBatchProductRecipe = "main" | "scene" | "detail" | "selling_point" | "model" | "detail_page" | "promo" | "ugc";
export type CanvasBatchRow = {
    id: string;
    enabled: boolean;
    inputNodeIds: string[];
    /** Stable column IDs explicitly edited by the user, including deliberately empty cells. */
    referenceOverrides?: string[];
    /** Text nodes selected for this row; their contents are appended to prompt. */
    textNodeIds?: string[];
    prompt: string;
    /** 电商创作专用：本行使用的配方。缺失时按自由提示词处理。 */
    recipe?: CanvasBatchProductRecipe;
    outputNodeId?: string;
    /** Fingerprint of the inputs used when this row was last queued. */
    generatedInputSignature?: string;
    inputChanged?: boolean;
    /** AI-generated cell content keyed by column id (for aiGenerated tables). */
    cells?: Record<string, string>;
};
export type CanvasBatchColumnType = "image" | "text";
export type CanvasBatchTableContentKind = "content" | "storyboard";
export type CanvasBatchReferenceColumn = {
    id: string;
    label: string;
    type?: CanvasBatchColumnType;
};
export type CanvasBatchTableData = {
    /** 最近一次在功能节点/批量表中确认的图片生成参数，用于重开后恢复选择。 */
    generationSettings?: Partial<Pick<AiConfig, "model" | "imageModel" | "imageResolution" | "imageParameters" | "quality" | "size" | "transparentBackground" | "count">> & { cameraControl?: CameraControlOptions };
    studioInputs?: { id: string; storageKey: string }[];
    studioOptions?: StudioOptions;
    operation: CanvasBatchOperation;
    concurrency: number;
    /** 详情页草稿所绑定的 SKU 原图版本；换图不能复用旧屏。 */
    detailSourceKey?: string;
    /** 静态姿势组的原件版本。首项由用户指定为模特，后续每项只提供一个动作。 */
    poseInputs?: { id: string; storageKey: string }[];
    poseSubjectId?: string;
    /** 动作关键帧的编排顺序；原件版本与主体仍采用 poseInputs。 */
    actionStepIds?: string[];
    /** 初次生成前取消勾选的参考图；生成后由各行的 enabled 记录。 */
    excludedVariantIds?: string[];
    /** 一图多模：首项为固定服装，其余为用户确认有使用权的模特原件版本。 */
    multiModel?: { garmentId: string; confirmedInputs?: { id: string; storageKey: string }[] };
    /** AI 输出的业务结构；分镜表会保留标准 StoryboardRow，避免依赖列名猜测。 */
    contentKind?: CanvasBatchTableContentKind;
    storyboardRows?: StoryboardRow[];
    storyboardTitle?: string;
    storyboardSourceNodeIds?: string[];
    /** Optional prompt override applied to every batch row while non-empty. */
    globalPrompt?: string;
    /**
     * 电商创作的商品锁定块：用户确认过的商品事实，逐行拼在每个配方提示词前面。
     * 这是文本约束，不是蒙版——影策不做抠图，商品一致性靠提示词压住。
     */
    productLock?: string;
    referenceColumns?: CanvasBatchReferenceColumn[];
    textColumns?: CanvasBatchReferenceColumn[];
    rows: CanvasBatchRow[];
    /** When true, columns are AI-generated with dynamic headers. */
    aiGenerated?: boolean;
    /** Cell overrides coexist with live column connections. */
    referenceMode?: "cells";
    /** 上次已应用的列输入顺序；行插入、删除及重开不重复分配引用。 */
    referenceColumnInputs?: Record<string, string[]>;
};

export type CanvasSkillSnapshot = {
    id: string;
    name: string;
    description: string;
    category: CanvasSkillCategory;
    template: string;
    outputMode: CanvasSkillOutputMode;
    outputContract: string;
    version: number;
    tags: string[];
};

/** 媒体字段沿用 metadata 原字段名，资源引用扫描和本地缓存清理可直接识别 storageKey/content。 */
export type CanvasMediaVersionMedia = Pick<
    CanvasNodeMetadata,
    | "content"
    | "storageKey"
    | "previewContent"
    | "mimeType"
    | "bytes"
    | "durationMs"
    | "hasAudio"
    | "waveform"
    | "waveformVersion"
    | "naturalWidth"
    | "naturalHeight"
    | "videoPreview"
    | "imageRotation"
    | "assetId"
    // 签名属于这一次媒体本身：切回旧版本时必须连同输入/结果签名成对回滚，
    // 否则旧图会被当成当前方案的结果。两者一起进、一起出。
    | "batchInputSignature"
    | "batchResultInputSignature"
>;

export type CanvasMediaVersionGeneration = Pick<CanvasNodeMetadata, "prompt" | "model" | "producedModel" | "size" | "quality" | "seconds" | "references" | "taskId" | "taskDurationMs"> & {
    /** 仅记录已完成的版本。null 表示普通视频，缺失时可按原任务核实。 */
    videoDraft?: { stage: "draft_ready"; sourceTaskId: string; resolution?: string } | { stage: "final_ready" } | null;
};

export type CanvasMediaVersion = {
    id: string;
    /** 展示为 V1、V2…，按创建顺序递增。 */
    number: number;
    createdAt: string;
    source: "generate" | "upload";
    media: CanvasMediaVersionMedia;
    generation?: CanvasMediaVersionGeneration;
};

/**
 * 从短剧投送到精修画布的对象：设定参考图（cast）、剧情段（segment，挂在段框与段视频上）、成片（final）。
 * 采用到短剧、侧栏定位和“短剧侧已更新”提示都依赖它；画布只保存绑定与投送时的快照，短剧数据以服务端为准。
 */
export type CanvasDramaRef = {
    projectId: string;
    kind: "cast" | "segment" | "final";
    id: string;
    /** 区分作品设定和段内参考图，使拖动到其他分组后仍能定位原设定。 */
    castRole?: "setting" | "reference";
    episodeId?: string;
    segmentIndex?: number;
    /** 投送或最近一次同步时短剧侧的当前资源；短剧现状与它不同且与节点媒体也不同，说明短剧侧已更新。 */
    baseResourceId?: string;
};

export type ImageLayerOrderSettings = Pick<import("@/stores/use-config-store").AiConfig, "model" | "size" | "quality" | "imageResolution" | "imageParameters" | "transparentBackground"> & {
    /** 仅图片生成指令和公开规格；渠道连接、凭据及完整请求不属于画布。 */
    systemPrompt?: string;
    protocol?: import("@/stores/use-config-store").ChannelInterfaceType;
    defaultOptions?: Record<string, string | number | boolean>;
    /** null 表示已确认由模型决定；旧记录未登记出网尺寸。 */
    wire?: { parameter: string; value: string } | null;
};

export type CanvasNodeMetadata = {
    /** Credential-free editable generation contract; submitted recipes live with tasks. */
    generationSpec?: GenerationSpec;
    dramaRef?: CanvasDramaRef;
    /** 段内图片的原始引用槽，精修换图或移出组后仍用于避免重复投送。 */
    dramaSegmentImage?: { segmentId: string; slot: string };
    /** Namespaced extension ownership for nodes contributed by a unified plugin. */
    pluginId?: string;
    pluginNodeId?: string;
    pluginData?: Record<string, unknown>;
    importSource?:
        | {
              provider: "libtv";
              projectUuid: string;
              nodeKey: string;
              batchId: string;
              sourceType?: string;
              styleAssetUuid?: string;
              styleVersionUuid?: string;
              styleName?: string;
          }
        | {
              provider: "tapnow";
              shareId: string;
              nodeId: string;
              batchId: string;
              sourceType?: string;
          }
        | {
              provider: "jimeng";
              projectId: string;
              nodeId: string;
              /** 即梦侧的素材 ID。画布保存会把名为 resourceId 的字段当作影策资源校验，不能沿用那个名字。 */
              mediaResourceId?: string;
              batchId: string;
              sourceType?: string;
              /** 即梦临时媒体地址的过期时间；素材转存后不再依赖它。 */
              expiresAt?: string;
          };
    content?: string;
    officialAssetId?: string;
    previewContent?: string;
    /** Original file and immutable pixel-corrected variants; references share the current content/storageKey. */
    imageRotation?: {
        quarterTurns: 0 | 1 | 2 | 3;
        original: { content: string; storageKey?: string; width: number; height: number; bytes?: number; mimeType?: string };
        variants?: Partial<Record<1 | 2 | 3, { content: string; storageKey: string; width: number; height: number; bytes: number; mimeType: string }>>;
    };
    videoPreview?: {
        content: string;
        storageKey?: string;
        width?: number;
        height?: number;
        bytes?: number;
        mimeType?: string;
    };
    richText?: Record<string, unknown>;
    textFormat?: "plain" | "markdown";
    composerContent?: string;
    prompt?: string;
    /** 文本节点是否处于列表模式；用于触发多模态分析并创建多维表格。 */
    listMode?: boolean;
    promptTemplateOperation?: string;
    promptTemplateVariables?: Record<string, string>;
    status?: CanvasNodeStatus;
    /** 浏览器文件上传，与模型生成任务状态独立。 */
    fileUpload?: "uploading" | "error";
    fileUploadProgress?: number;
    /** Original local filename, including its extension; never a physical storage key. */
    originalFileName?: string;
    locked?: boolean;
    errorDetails?: string;
    generationErrorCode?: string;
    resourceReloadAvailable?: boolean;
    failedPromptFingerprint?: string;
    lastGenerationRequestFingerprint?: string;
    fontSize?: number;
    generationMode?: CanvasGenerationMode;
    generationType?: CanvasImageGenerationType;
    /** 选用模型：下一次生成将使用的模型，随提示词面板下拉变化。 */
    model?: string;
    /** 节点内用于 AI 识图分析与自动填写文案的文本模型。 */
    textModel?: string;
    /** 当前视频节点的样片模式。 */
    videoDraftMode?: boolean;
    /** 样片到成片的节点级流程状态。 */
    videoDraftStage?: "draft_generating" | "draft_ready" | "final_generating" | "final_ready";
    /** 影策样片任务 ID，用于后续生成成片。 */
    videoDraftSourceTaskId?: string;
    videoDraftResolution?: string;
    /** 正式版升级失败时保留样片并提示用户重试。 */
    videoDraftError?: string;
    /** 产出模型：当前图片、视频或音频内容生成成功时冻结的模型身份。 */
    producedModel?: string;
    /** 本次生成已提交、尚未成功落盘的模型身份。失败或改下拉都不改产出模型。 */
    producedModelCandidate?: string;
    workflowProvider?: "model" | "runninghub";
    runningHubWorkflowId?: string;
    runningHubWorkflowKind?: "workflow" | "app";
    /** 当前画布节点覆盖的工作流动态字段，键为 source:* 或 field:nodeId:fieldName。 */
    workflowParameters?: Record<string, unknown>;
    size?: string;
    /** 图片尺寸来源：user 为用户在图像设置中选择；default / reference 为模型默认值或参考图比例填入，图生图时继续跟随参考图。缺省且已有 size 按用户选择处理。 */
    imageSizeSource?: "user" | "default" | "reference";
    quality?: string;
    imageResolution?: string;
    imageParameters?: string;
    transparentBackground?: string;
    count?: number;
    textCount?: number;
    seconds?: string;
    vquality?: string;
    generateAudio?: string;
    watermark?: string;
    audioVoice?: string;
    audioMode?: string;
    audioVoiceBindings?: Array<{ characterNodeId: string; audioNodeId: string }>;
    audioFormat?: string;
    audioSpeed?: string;
    audioLanguage?: string;
    audioDialect?: string;
    audioInstructions?: string;
    audioEmotionControlMethod?: string;
    audioEmotionRandom?: string;
    audioEmotionHappy?: string;
    audioEmotionAngry?: string;
    audioEmotionSad?: string;
    audioEmotionAfraid?: string;
    audioEmotionDisgusted?: string;
    audioEmotionMelancholic?: string;
    audioEmotionSurprised?: string;
    audioEmotionCalm?: string;
    references?: string[];
    naturalWidth?: number;
    naturalHeight?: number;
    freeResize?: boolean;
    isBatchRoot?: boolean;
    batchRootId?: string;
    batchChildIds?: string[];
    batchFailedCount?: number;
    batchUsesReferenceImages?: boolean;
    primaryImageId?: string;
    imageBatchExpanded?: boolean;
    /** 后台为当前模型开启原生分层后，一次提示词返回一组从底到顶的 PNG 图层。 */
    layeredGeneration?: { enabled: boolean; layerCount: number; layerDescriptions?: string[] };
    /** 拆层请求身份与画布展开位置分离，恢复任务时沿用同一结果消费流程。 */
    layerDecomposition?: { sourceNodeId: string; canvas?: { width: number; height: number }; source?: import("@/lib/canvas/canvas-image-layer-strategy").ImageLayerSource; rejectedTaskId?: string };
    psdRun?: PsdInputBinding & { groupId: string };
    /** 一次拆分从视觉规划起计时；刷新不续发尚未提交的拆图请求。 */
    imageLayerWorkflow?: {
        sourceNodeId: string;
        startedAt: string;
        stage: "planning" | "extract";
        total?: number;
        plannerModel?: string;
        planningTaskId?: string;
        psdInput?: PsdInputBinding;
        stageOrders?: true;
        order?: { reference: import("@/lib/canvas/canvas-image-layer-strategy").ImageLayerSource; settings: ImageLayerOrderSettings; prompt: string };
    };
    /** 普通生图模型逐层提取；刷新只恢复已提交任务，不自动提交下一次付费请求。 */
    experimentalLayerPlan?: {
        sourceNodeId: string;
        requests: Array<{
            nodeId: string;
            target: string;
            removeFromBackground?: boolean;
            extraction?: import("@/lib/canvas/canvas-image-layer-strategy").ImageLayerExtraction;
            generation?: import("@/lib/canvas/canvas-image-layers").ImageLayerGeneration;
        }>;
        errorSignature?: string;
        composedSignature?: string;
        plannerModel?: string;
        planningTaskId?: string;
        progress?: string;
    };
    layerExtraction?: {
        sourceNodeId: string;
        groupId: string;
        index: number;
        strategy?: import("@/lib/canvas/canvas-image-layer-strategy").ImageLayerExtraction;
        source?: import("@/lib/canvas/canvas-image-layer-strategy").ImageLayerSource;
        backgroundPatch?: import("@/lib/canvas/canvas-image-layer-strategy").ImageLayerBackgroundPatch;
        allowBackgroundRemoval?: boolean;
        backgroundRemovalModel?: string;
        removalSettings?: ImageLayerOrderSettings;
        removalSource?: import("@/lib/canvas/canvas-image-layer-strategy").ImageLayerSource;
        phase?: "extract" | "background-removal-required" | "remove-background" | "complete";
        extractionTaskId?: string;
        /** 原任务资源与本地归一化/修补后的资源分开登记，不能沿用原素材身份。 */
        sourceResultStorageKey?: string;
        rejectedTaskId?: string;
        canvas?: { width: number; height: number };
    };
    imageLayerGroup?: {
        width: number;
        height: number;
        /** 从底到顶；x/y 为合成像素坐标，不是画布节点位置。 */
        layers: Array<{ nodeId: string; x: number; y: number; visible: boolean }>;
        compositeSignature?: string;
        compositeStatus?: "ready" | "updating" | "error";
        compositeError?: string;
        incomplete?: { completed: number; total: number; failed: number; missingBackground: boolean };
    };
    imageLayer?: { groupId: string; outputIndex: number; kind?: "base" | "transparent" };
    /** 裁切素材与完整画布尺寸的图层合成分别保存。 */
    imageLayerMaterials?: { auto?: boolean; status?: "loading" | "ready" | "error"; groupId?: string; error?: string };
    imageLayerMaterial?: { sourceLayerId: string; sourceGroupId: string; bounds: { left: number; top: number; width: number; height: number } };
    storageKey?: string;
    mimeType?: string;
    bytes?: number;
    durationMs?: number;
    /** Normalized waveform peak samples (0..1) for audio visualization. */
    waveform?: number[];
    waveformVersion?: number;
    /** Whether the video file contains an audio track when this is known. */
    hasAudio?: boolean;
    assetId?: string;
    assetVersionId?: string;
    assetTags?: string[];
    assetCategory?: AssetCategory;
    workflowKind?: CanvasWorkflowKind;
    workflowTitle?: string;
    workflowDescription?: string;
    stylePresetId?: string;
    styleProfileJson?: string;
    styleExecutionPlan?: StyleExecutionPlan;
    skillIds?: string[];
    skillVersions?: Array<{ skillId: string; versionId: string; version: string }>;
    skillFiles?: Array<{ skillId: string; path: string; sha256?: string }>;
    chapterId?: string;
    chapterTitle?: string;
    shotIndex?: number;
    sceneId?: string;
    characterIds?: string[];
    referenceSetId?: string;
    referenceAssetNodeIds?: string[];
    assetBindings?: StoryboardAssetBinding[];
    characterName?: string;
    characterPrompt?: string;
    characterAliases?: string[];
    characterDefinition?: Record<string, unknown>;
    characterAssetId?: string;
    characterVersionId?: string;
    characterVersionPolicy?: "current" | "pinned";
    characterVisualStatus?: string;
    characterVoiceStatus?: string;
    characterVoiceName?: string;
    characterVoiceSampleResourceId?: string;
    characterVoiceSampleUrl?: string;
    sharedCharacter?: boolean;
    /** 仅由公开分享接口生成。没有批次、商品事实或私有存储键。 */
    sharedDetailScreens?: { id: string; headline: string }[];
    selectedOutfitId?: string;
    officialCharacterSnapshot?: import("@/services/api/official-assets").OfficialAssetReference["character"];
    characterVoiceProfile?: {
        name: string;
        provider: string;
        language: string;
        timbre: string;
    };
    characterVoiceInstructions?: string;
    characterCoverUrl?: string;
    characterView?: "front" | "side" | "back" | "multi";
    characterViewNodeIds?: {
        front?: string;
        side?: string;
        back?: string;
    };
    actionBoardRows?: number;
    actionBoardColumns?: number;
    taskId?: string;
    taskClientOperationId?: string;
    retryOf?: string;
    attemptGroupId?: string;
    taskStatus?: "queued" | "running" | "succeeded" | "failed" | "cancelled" | string;
    taskProgress?: number;
    taskStage?: string;
    taskMediaStage?: GenerationTask["mediaStage"];
    taskCanRecoverMedia?: boolean;
    taskBillingStatus?: NonNullable<GenerationTask["billing"]>["status"];
    taskProvider?: string;
    taskStartedAt?: string;
    taskCompletedAt?: string;
    taskDurationMs?: number;
    taskErrorCode?: string;
    taskOfficialStatus?: "pending" | "processing" | "completed" | "failed" | "cancelled";
    taskReceiptRecorded?: boolean;
    taskCreatedAt?: string;
    taskUpdatedAt?: string;
    generationEffectKeys?: string[];
    generationOutputCount?: number;
    verifiedPng?: { taskId: string; outputIndex: number; storageKey: string };
    agentGenerationContinuation?: {
        id: string;
        taskId: string;
        conversationId?: string;
        messageId?: string;
        source?: "online" | "local";
        status: "pending" | "completed" | "failed";
        effectKey?: string;
    };
    sessionId?: string;
    /** 视频画质增强任务参数；重试按这里重建请求，而不是沿用源节点的生成配置。 */
    videoEnhance?: {
        sourceNodeId: string;
        model: string;
        resolution: string;
        fps?: number;
        bitrateLevel?: "low" | "medium" | "high";
        bitrate?: number;
    };
    /** 相对深度视频任务参数，供结果节点重试使用。 */
    videoDepth?: { sourceNodeId: string; model: string };
    videoEditOperation?: CanvasVideoEditOperation;
    videoReferenceMode?: CanvasVideoReferenceMode;
    videoRemake?: boolean;
    arkPrivateAssetUpload?: string;
    videoCameraMoveId?: string;
    videoCameraMovePrompt?: string;
    videoStartFrameNodeId?: string;
    videoEndFrameNodeId?: string;
    videoFrameSourceNodeId?: string;
    videoFrameTimeMs?: number;
    versionOfNodeId?: string;
    versionLabel?: string;
    versionPrimary?: boolean;
    /** 节点内媒体版本历史；切换版本只替换媒体字段，节点 ID 与连线保持不变。 */
    mediaVersions?: CanvasMediaVersion[];
    currentMediaVersionId?: string;
    copiedFromNodeId?: string;
    /** Explicit editing copy; subsequent orientation tools modify this node in place. */
    imageEditSourceNodeId?: string;
    generationResultPlacement?: "replace-node" | "new-version";
    previsSceneId?: string;
    previsShotId?: string;
    previsPreviewNodeId?: string;
    previsDepthNodeId?: string;
    previsDepthVideoNodeId?: string;
    previsNormalNodeId?: string;
    previsClayVideoNodeId?: string;
    subtitleEntries?: SrtEntry[];
    subtitleHighlights?: SubtitleHighlight[];
    subtitleStyle?: SubtitleStyle;
    subtitleUpdatedAt?: string;
    skillId?: string;
    skillVersion?: number;
    skillSnapshot?: CanvasSkillSnapshot;
    /** 调色节点的参数；缺省视为未调色。 */
    colorGrade?: CanvasColorGrade;
    mediaConversion?: MediaConversionNodeState;
    printExtraction?: PrintExtractionSettings;
    printExtractionResult?: string;
    printVectorDropWhite?: boolean;
    localEditDraft?: LocalEditDraft;
    detailSlicePlatform?: EcommerceSlicePlatform;
    skuDelivery?: SkuDeliverySettings;
    productScenes?: ProductSceneId[];
    tryOnPersonId?: string;
    tryOnNodeId?: string;
    transferTargetId?: string;
    transferSubject?: string;
    transferSubjects?: Record<string, string>;
    transferNodeId?: string;
    /** 用户手动拉伸过尺寸；图片按真实比例自动适配时避让它。 */
    manualSize?: boolean;
    /** 尺寸基准的视口倍率；新建或沿用手调尺寸时记录，用于预览、卡片内容和拖角下限，不是实时视口倍率。 */
    creationZoom?: number;
    /** 当前画布内手动调尺寸的顺序，创建和生成不更新。 */
    manualSizeOrder?: number;
    /** true 表示保留节点名称，false 表示由生成提示词自动命名。 */
    manualTitle?: boolean;
    /** true 表示内部系统提示词（如功能节点模板）不在画布 UI 中暴露；false 表示用户已手动改写为公开提示词。 */
    hidePrompt?: boolean;
    storyboard?: StoryboardData;
    storyboardShotDuration?: StoryboardShotDuration;
    storyboardShotCount?: StoryboardShotCount;
    storyboardVideoInputMode?: StoryboardVideoInputMode;
    storyboardComposerHeight?: number;
    generationBatches?: CanvasGenerationBatch[];
    batchTable?: CanvasBatchTableData;
    batchSourceNodeId?: string;
    /** 创建此结果图的画布功能。普通引用连线不会改变图片的来源。 */
    functionResultKind?: CanvasNodeTypeId;
    batchRowId?: string;
    printInput?: PrintInput;
    studioHeroCopy?: string;
    batchOperation?: CanvasBatchOperation;
    batchInputNodeIds?: string[];
    /**
     * 旧版电商画布的落盘字段（已下线）。存量画布还带着商品档案、套图方案等字段，前端不再读写，原样保存。
     * 这里只声明仍被读取的一项：带 ecommerceFlowId 的批量表是旧电商创作表，只显示占位、不参与运行。
     */
    ecommerceFlowId?: string;
    /** 本次批量生成准备时的输入签名；不代表旧缩略图已采用这些输入。 */
    batchInputSignature?: string;
    /** 只有成功媒体写入后才记录，等待或失败时保持空缺。 */
    batchResultInputSignature?: string;
    frame?: {
        collapsed: boolean;
        expandedWidth: number;
        expandedHeight: number;
        /** 语义色名（如 Agent 搭看板时按幕着色），具体颜色由主题样式映射。 */
        color?: CanvasFrameColor;
    };
    folder?: {
        style: CanvasFolderStyle;
        theme?: CanvasFolderTheme;
        createdAt: string;
        // 自定义主题资源覆盖预置主题；目录内容永远从 childNodes 读取。
        themeCover?: string;
        assetFolderId?: string;
        projectId?: string;
    };
    drawingId?: string;
    /** 导入组的附属工程身份，撤销时只移除本组内容，素材记录独立保留。 */
    transferGroup?: { nodeIds: string[]; sceneIds: string[]; clipIds: string[]; trackIds: string[]; createdTimeline?: boolean };
    /** 导入副本的绘图快照随节点持久化，本机缓存缺失时仍可跨设备恢复。 */
    drawingDocument?: import("@/lib/canvas/canvas-drawing-storage").CanvasDrawingSnapshot & { previewStorageKey?: string; generationRender?: { storageKey: string; pageId: string; width: number; height: number; mimeType: string; background: "white" } };
    drawingEngine?: "tldraw" | "excalidraw";
    drawingRevision?: number;
    drawingUpdatedAt?: string;
    drawingPreviewStorageKey?: string;
    drawingPreviewUrl?: string;
    drawingShapeCount?: number;
    drawingPageCount?: number;
    strictRegionSourceId?: string;
    emotionEdit?: {
        sourceNodeId: string;
        characterName: string;
        presetId: string;
        intimacy: number;
        arousal: number;
        label: string;
        faceBox: {
            id: string;
            x: number;
            y: number;
            width: number;
            height: number;
            confidence?: number;
            source: "detected" | "manual";
        };
        editRegion?: {
            x: number;
            y: number;
            width: number;
            height: number;
        };
        sourceWidth?: number;
        sourceHeight?: number;
        providerSize?: string;
        maskStorageKey?: string;
        editMode?: "provider-mask" | "local-composite";
    };
    portraitTexture?: PortraitTextureSettings;
    /** AI 审美批改节点只保存当前报告和输入指纹，不保存图片二进制。 */
    artCritique?: ArtCritiqueNodeState;
    /** 摄像机控制选项，启用后生成时自动追加摄影机/镜头/焦距/光圈提示词。 */
    cameraControl?: CameraControlOptions;
    /** 全景节点配置：投影方式、生成方式和比例兜底开关。 */
    panoramaConfig?: {
        projection: "spherical" | "cylindrical";
        sourceMode: "ai" | "image";
        smartBase: boolean;
        directImageUrl?: string | null;
    };
};

export type CanvasNodeData = {
    id: string;
    type: CanvasNodeTypeId;
    title: string;
    createdAt?: string;
    updatedAt?: string;
    position: Position;
    width: number;
    height: number;
    parentId?: string;
    metadata?: CanvasNodeMetadata;
};

export type CanvasConnection = {
    id: string;
    fromNodeId: string;
    toNodeId: string;
    fromHandleId?: string;
    toHandleId?: string;
    fromAnchorRatio?: number;
    toAnchorRatio?: number;
    relation?: "storyboard-output" | "storyboard-asset-reference" | "batch-output" | "batch-input";
    storyboardRowId?: string;
};

export type CanvasDisplayConnection = {
    connection: CanvasConnection;
    from: CanvasNodeData;
    to: CanvasNodeData;
};

export type CanvasAssistantReference = {
    id: string;
    type: CanvasNodeTypeId;
    title: string;
    dataUrl?: string;
    storageKey?: string;
    text?: string;
};

export type CanvasAssistantImage = {
    id: string;
    dataUrl: string;
    storageKey?: string;
    prompt: string;
};

export type CanvasAssistantMessage = {
    id: string;
    role: "user" | "assistant" | "system" | "tool" | "error";
    title?: string;
    text: string;
    meta?: string;
    detail?: unknown;
    references?: CanvasAssistantReference[];
};

export type CanvasAssistantPendingBackendSession = {
    id: string;
    kind: "cinematic";
    messageId: string;
    status: "pending";
    startedAt: string;
};

export type CanvasAssistantSession = {
    id: string;
    title: string;
    messages: CanvasAssistantMessage[];
    pendingBackendSession?: CanvasAssistantPendingBackendSession;
    generationEffectKeys?: string[];
    createdAt: string;
    updatedAt: string;
};

export type ConnectionHandle = {
    nodeId: string;
    handleType: "source" | "target";
    handleId?: string;
    anchorRatio?: number;
};

export type CanvasSelectionStrategy = "replace" | "add" | "toggle" | "subtract";
export type CanvasSelectionHitMode = "contain" | "intersect";

export type SelectionBox = {
    startWorldX: number;
    startWorldY: number;
    currentWorldX: number;
    currentWorldY: number;
    strategy: CanvasSelectionStrategy;
    hitMode: CanvasSelectionHitMode;
};

export type ContextMenuState =
    | {
          type: "canvas";
          x: number;
          y: number;
          position: Position;
          createOpen?: boolean;
      }
    | {
          type: "node";
          x: number;
          y: number;
          nodeId: string;
      }
    | {
          type: "connection";
          x: number;
          y: number;
          connectionId: string;
      };

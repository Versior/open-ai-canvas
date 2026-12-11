import type { ImageCropRect, PixelSize } from "@/lib/canvas/image-operation-plan";
import type { ImageCapabilityConfig } from "@/lib/model-capabilities";
import { imageResolutionUsesQuality, imageSingleSizeTier } from "@/lib/image-size-presets";
import { pairedReferenceIssue, transferSourceInstructions, type PairedEditKind } from "./paired-region-edit";
import { CanvasNodeType } from "@/types/canvas";

/** 区域框使用原图像素坐标；index 创建后不再变化，删除区域不会重排已写进提示词的 @区域N。 */
export type ImageEditRegion = { index: number; x: number; y: number; width: number; height: number; protect?: boolean };
export type RegionPoint = { x: number; y: number };
export type RegionEditMode = "strict" | "crop" | "reference";

export const LOCAL_RECOLOR_MAX_PIXELS = 12_000_000;

/** Only edit boxes determine what can leave the server. A distant protection box must not enlarge the crop. */
export function localEditCrop(size: PixelSize, regions: readonly ImageEditRegion[]): ImageCropRect | undefined {
    if (!validEditRegions(size, regions)) return;
    const edit = regions.filter((r) => !r.protect);
    if (!edit.length) return;
    const left = Math.min(...edit.map((r) => r.x)),
        top = Math.min(...edit.map((r) => r.y));
    const right = Math.max(...edit.map((r) => r.x + r.width)),
        bottom = Math.max(...edit.map((r) => r.y + r.height));
    for (const margin of [32, 0]) {
        const x = Math.max(0, left - margin),
            y = Math.max(0, top - margin);
        const width = Math.min(size.width, right + margin) - x,
            height = Math.min(size.height, bottom + margin) - y;
        if (width < size.width || height < size.height) return { x, y, width, height };
    }
}

export function regionsInCrop(crop: ImageCropRect, regions: readonly ImageEditRegion[]): ImageEditRegion[] {
    return regions.flatMap((r) => {
        const x = Math.max(r.x, crop.x),
            y = Math.max(r.y, crop.y);
        const width = Math.min(r.x + r.width, crop.x + crop.width) - x,
            height = Math.min(r.y + r.height, crop.y + crop.height) - y;
        return width > 0 && height > 0 ? [{ ...r, x: x - crop.x, y: y - crop.y, width, height }] : [];
    });
}

export function validEditRegions(size: PixelSize, regions: readonly ImageEditRegion[]) {
    if (![size.width, size.height].every((v) => Number.isSafeInteger(v) && v > 0) || !Array.isArray(regions) || regions.length > 128) return false;
    const indexes = new Set<number>();
    return regions.every((r) => {
        if (
            !r ||
            ![r.index, r.x, r.y, r.width, r.height].every(Number.isSafeInteger) ||
            r.index <= 0 ||
            indexes.has(r.index) ||
            r.x < 0 ||
            r.y < 0 ||
            r.width < 1 ||
            r.height < 1 ||
            r.x + r.width > size.width ||
            r.y + r.height > size.height ||
            (r.protect !== undefined && typeof r.protect !== "boolean")
        )
            return false;
        indexes.add(r.index);
        return true;
    });
}

type MaskReferences = { maxImages: number; maskSupported: boolean; strictRegionVerified?: boolean };

export function supportsStrictEdit(refs: MaskReferences | undefined, paired = false) {
    return !!refs?.strictRegionVerified && refs.maskSupported && refs.maxImages >= (paired ? 2 : 1);
}

export function strictEditSizeIssue(size: PixelSize) {
    return size.width * size.height > 8_388_608 ? `原图 ${size.width} × ${size.height} 超过严格生成上限（8,388,608 像素）。请用裁切后的新原图重新框选。` : "";
}

/** The crop and mask must share a known wire frame; a ratio-only provider is not a pixel contract. */
export function strictCropFrame(profile: ImageCapabilityConfig | undefined, protocol: string | undefined, selection: { size?: string; imageResolution?: string; quality?: string }): PixelSize | undefined {
    if (!profile || !selection.size || selection.size === "auto") return;
    const field = profile.parameters?.find((p) => p.name === "size" && p.enabled !== false);
    const pixels = profile.parameters ? field?.encoding === "pixels" : profile.size.parameter === "size" || (profile.size.parameter === "aspect_ratio" && protocol === "openai-image");
    if (!pixels) return;
    let value = selection.size;
    if (value.includes(":")) {
        const tiers: Record<string, string> = { low: "1k", medium: "2k", high: "4k" };
        const choice = profile.resolution.supported ? selection.imageResolution : selection.quality;
        const fallback = profile.resolution.supported ? profile.resolution.default : profile.quality.default;
        const configured = (!choice || choice === "auto" ? fallback : choice).toLowerCase();
        const tier =
            profile.parameters && !profile.resolution.supported
                ? imageSingleSizeTier(profile)
                : profile.resolution.supported || imageResolutionUsesQuality(profile)
                  ? (tiers[configured] ?? configured)
                  : /^\d+(\.\d+)?k$/.test(configured)
                    ? configured
                    : undefined;
        const options = profile.size.presets?.filter((p) => p.ratio === value && (!tier || tier === "auto" || p.tier.toLowerCase() === tier));
        // Ambiguous presets must not be advertised as one definite frame.
        if (!options?.length || options.some((p) => p.size !== options[0].size)) return;
        value = options[0].size;
    }
    const match = /^([1-9]\d*)x([1-9]\d*)$/.exec(value);
    if (!match) return;
    const width = Number(match[1]),
        height = Number(match[2]);
    return width * height <= 8_388_608 ? { width, height } : undefined;
}

/** 只建议本型号声明、按当前档位能解析的画幅。此处不修改设置。 */
export function suggestedCropFrame(profile: ImageCapabilityConfig | undefined, protocol: string | undefined, selection: Parameters<typeof strictCropFrame>[2]) {
    if (!profile || strictCropFrame(profile, protocol, selection)) return;
    for (const candidate of new Set([profile.size.default, ...profile.size.values])) {
        const preset = profile.size.presets?.find((p) => p.size === candidate);
        const size = preset && profile.size.values.includes(preset.ratio) ? preset.ratio : candidate;
        const frame = strictCropFrame(profile, protocol, { ...selection, size });
        if (frame) return { size, ...frame };
    }
}

export function localCropIssue(size: PixelSize, crop: ImageCropRect | undefined) {
    if (size.width * size.height > LOCAL_RECOLOR_MAX_PIXELS) return "局改原件最多 1200 万像素，请先裁切原图。";
    if (!crop || !validEditRegions(size, [{ ...crop, index: 1 }]) || (crop.width === size.width && crop.height === size.height)) return "请框选局部区域，模型不能接收整张原图。";
    return crop.width * crop.height > 8_388_608 ? "选区裁片超过 8,388,608 像素，请缩小修改区或分次修改。" : "";
}

export function regionEditIssue(
    mode: RegionEditMode,
    refs: MaskReferences | undefined,
    size: PixelSize,
    { pairedKind, pairedReferenceCount = 2, hasProtection, localEdit, crop }: { pairedKind?: PairedEditKind; pairedReferenceCount?: number; hasProtection?: boolean; localEdit?: boolean; crop?: ImageCropRect } = {},
) {
    const pairedLabel = pairedKind === CanvasNodeType.ObjectTransfer ? "万物迁移" : "模特换装";
    if (mode === "crop" && (!localEdit || pairedKind)) return "裁片重绘仅用于独立的单图局部修改节点。";
    if (localEdit && mode === "reference") return "局部修改节点只支持严格局改或裁片重绘，不会整图重绘。";
    if (hasProtection && mode === "reference") return "整图参考重绘不能保护选区；请先移除保护区。";
    if (pairedKind && pairedReferenceCount > 2 && mode === "strict") return "多物件迁移暂不支持严格蒙版，请使用参考选区。";
    if (pairedKind && (!refs || refs.maxImages < pairedReferenceCount)) return pairedReferenceCount === 2 ? `${pairedLabel}需要支持两张参考图的图片型号。` : pairedReferenceIssue(pairedReferenceCount, refs?.maxImages ?? 0);
    if (!refs?.maxImages) return "当前模型不支持参考图编辑";
    if (mode === "reference") return "";
    if (mode === "crop") return localCropIssue(size, crop);
    if (pairedKind && (!refs.maskSupported || !refs.strictRegionVerified)) return `该型号未通过严格蒙版实测，不能提交${pairedLabel}。`;
    if (localEdit && (!refs.maskSupported || !refs.strictRegionVerified)) return "该型号未通过严格蒙版实测。可以保存草稿，请选择已验证型号后再生成。";
    if (!refs.maskSupported || !refs.strictRegionVerified) return "该模型未通过严格蒙版实测。请选择已验证模型，或明确切换到参考重绘。";
    return pairedKind ? strictEditSizeIssue(size) : localCropIssue(size, crop);
}

/** Preserve PNG bytes (including RGB under transparent pixels). Other formats
 * use the same oriented, decoded browser raster the user actually selected. */
export function regionSourcePNG(url: string, image: HTMLImageElement, size: PixelSize) {
    if (url.startsWith("data:image/png;base64,")) return url;
    const surface = document.createElement("canvas");
    Object.assign(surface, size);
    const ctx = surface.getContext("2d");
    if (!ctx) throw new Error("无法冻结局改原图");
    ctx.drawImage(image, 0, 0, size.width, size.height);
    const png = surface.toDataURL("image/png");
    if (!png.startsWith("data:image/png;base64,")) throw new Error("局改原图导出失败");
    return png;
}

/** 标注参考图与编辑器共用的框色：模型看到的颜色必须与界面一致，所以不跟随主题。 */
export const IMAGE_REGION_COLOR = "#2f7cf6";
const REGION_MENTION_PATTERN = /@区域(\d+)/g;

export function regionInstructionIssue(prompt: string) {
    return prompt
        .replace(REGION_MENTION_PATTERN, "")
        .replace(/\u200b/g, "")
        .trim()
        ? ""
        : "请写下修改要求，例如：裤子换深蓝色。";
}

export function regionMentionLabel(index: number) {
    return `区域${index}`;
}

export function regionLabel(region: ImageEditRegion) {
    return region.protect ? `保护区${region.index}` : regionMentionLabel(region.index);
}

export function nextRegionIndex(regions: readonly ImageEditRegion[]) {
    return regions.reduce((max, region) => Math.max(max, region.index), 0) + 1;
}

/** 太小的框通常是误点；按原图短边 1% 设下限，至少 8px。 */
export function minRegionSide(size: PixelSize) {
    return Math.max(8, Math.round(Math.min(size.width, size.height) * 0.01));
}

export function clampRegionPoint(point: RegionPoint, size: PixelSize): RegionPoint {
    return { x: Math.min(Math.max(point.x, 0), size.width), y: Math.min(Math.max(point.y, 0), size.height) };
}

export function regionFromPoints(start: RegionPoint, end: RegionPoint, size: PixelSize) {
    const a = clampRegionPoint(start, size);
    const b = clampRegionPoint(end, size);
    const x = Math.round(Math.min(a.x, b.x));
    const y = Math.round(Math.min(a.y, b.y));
    return { x, y, width: Math.round(Math.max(a.x, b.x)) - x, height: Math.round(Math.max(a.y, b.y)) - y };
}

/** 平移后保持尺寸不变并留在图内。 */
export function moveRegion(region: ImageEditRegion, dx: number, dy: number, size: PixelSize): ImageEditRegion {
    const x = Math.round(Math.min(Math.max(region.x + dx, 0), size.width - region.width));
    const y = Math.round(Math.min(Math.max(region.y + dy, 0), size.height - region.height));
    return { ...region, x, y };
}

/** 去重排序后的被引用区域编号。 */
export function referencedRegionIndexes(prompt: string) {
    const indexes = new Set<number>();
    for (const match of prompt.matchAll(REGION_MENTION_PATTERN)) indexes.add(Number(match[1]));
    return [...indexes].sort((a, b) => a - b);
}

export function regionMentionToken(index: number) {
    return `@${regionMentionLabel(index)}`;
}

/**
 * 区域增删（含撤销/重做）后同步提示词：新区域追加一行 “@区域N ”；
 * 被删区域连同以它开头的整行一起移除，其他位置的引用只去掉令牌，避免残留失效引用。
 */
export function syncRegionPrompt(prompt: string, before: readonly ImageEditRegion[], after: readonly ImageEditRegion[]) {
    before = before.filter((region) => !region.protect);
    after = after.filter((region) => !region.protect);
    const kept = new Set(after.map((region) => region.index));
    const previous = new Set(before.map((region) => region.index));
    let next = prompt;
    for (const index of previous) {
        if (kept.has(index)) continue;
        const leading = new RegExp(`^\\s*@区域${index}(?!\\d)`);
        next = next
            .split("\n")
            .filter((line) => !leading.test(line))
            .join("\n")
            .replace(new RegExp(`@区域${index}(?!\\d) ?`, "g"), "");
    }
    const referenced = new Set(referencedRegionIndexes(next));
    for (const region of [...after].sort((a, b) => a.index - b.index)) {
        if (previous.has(region.index) || referenced.has(region.index)) continue;
        next = `${next}${next && !next.endsWith("\n") ? "\n" : ""}${regionMentionToken(region.index)} `;
    }
    return next;
}

export function missingRegionReferences(prompt: string, regions: readonly ImageEditRegion[]) {
    const known = new Set(regions.filter((r) => !r.protect).map((r) => r.index));
    return referencedRegionIndexes(prompt).filter((index) => !known.has(index));
}

function percent(value: number, total: number) {
    return `${Math.round((value / Math.max(1, total)) * 1000) / 10}%`;
}

export function describeRegionPosition(region: ImageEditRegion, size: PixelSize) {
    return `左 ${percent(region.x, size.width)}，上 ${percent(region.y, size.height)}，宽 ${percent(region.width, size.width)}，高 ${percent(region.height, size.height)}`;
}

/**
 * 把用户写的 @区域N 编译成模型可执行的区域编辑提示词。
 * 位置用相对百分比给出，标注参考图只是辅助；不支持多图的模型仍能按坐标定位。
 */
export function buildRegionEditPrompt(input: {
    prompt: string;
    regions: readonly ImageEditRegion[];
    size: PixelSize;
    annotatedReference: boolean;
    mask: boolean;
    cropped?: boolean;
    pairedEdit?: { kind: PairedEditKind; sources: readonly { subject: string }[] };
}) {
    const issue = regionInstructionIssue(input.prompt);
    if (issue) throw new Error(issue);
    const regions = [...input.regions].sort((a, b) => a.index - b.index);
    const intro =
        input.pairedEdit?.kind === CanvasNodeType.ObjectTransfer
            ? input.pairedEdit.sources.length === 1
                ? `万物迁移。第一张参考图是目标底图，决定成品的主体、构图与空间。第二张参考图是来源图，只用于识别「${input.pairedEdit.sources[0].subject}」。将该物件自然融入第一张图的选区，匹配原场景的比例、透视、遮挡、光照和接触阴影，保留物件本身的形状、材质与图案。成品只呈现一个连贯场景，第二张图的背景、其他物件和人物不出现在成品里。`
                : `万物迁移。第一张参考图是唯一目标底图。${transferSourceInstructions(input.pairedEdit.sources)}。把这些指定物件一起自然放入图 1 的选区，按区域指令与物件说明安排位置。保留每个物件的形状、图案和材质，匹配底图的透视、遮挡、光照和阴影。只生成一张连贯成品，不带入来源图的背景、无关人物或物件。`
            : input.pairedEdit?.kind === CanvasNodeType.ModelTryOn
              ? "模特换装。第一张参考图是人物原图，第二张参考图是指定服装。在指定选区为图一人物换上图二服装，保留服装的颜色、印花、标识与版型，以图一人物的身份、姿势和场景完成一张自然照片。"
              : input.annotatedReference
                ? "图片区域编辑。第一张参考图是原图；第二张参考图是在原图上画了蓝色编号矩形框的标注图，框线和编号只用于标示位置。"
                : input.cropped
                  ? "图片局部编辑。参考图只含选区附近的裁片，不要移动、缩放或裁切内容。"
                  : "图片区域编辑。参考图是原图。";
    const lines = [
        intro,
        ...(input.mask ? ["只编辑蒙版透明的像素。保护区即使与修改框重叠，也必须保留原图。"] : []),
        input.cropped ? "区域位置（相对裁片有效内容，不含补边，原点在有效内容左上角）：" : "区域位置（相对原图宽高的百分比，原点在左上角）：",
        ...regions.map((region) => `${regionLabel(region)}${region.protect ? "（禁止改动）" : ""}：${describeRegionPosition(region, input.size)}`),
        "修改要求：",
        input.prompt.trim().replace(REGION_MENTION_PATTERN, (_match, index: string) => `【${regionMentionLabel(Number(index))}】`),
        "只修改上述区域内的内容，区域外的构图、主体、光影、色彩和细节保持原图不变；最终图片中不要出现任何框线、编号或标注痕迹。",
    ];
    return lines.join("\n");
}

function badgeRadius(size: PixelSize) {
    return Math.max(12, Math.round(Math.min(size.width, size.height) * 0.022));
}

/** 原图 + 编号框的标注参考图；用 JPEG 控制大图体积，模型只需要看清框和编号。 */
export function renderRegionAnnotatedImage(source: CanvasImageSource, size: PixelSize, regions: readonly ImageEditRegion[]) {
    const surface = document.createElement("canvas");
    Object.assign(surface, { width: size.width, height: size.height });
    const context = surface.getContext("2d");
    if (!context) throw new Error("无法创建标注画布");
    // JPEG 不支持透明通道，先铺白底避免透明底原图导出标注参考图时变成纯黑底。
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(source, 0, 0, size.width, size.height);
    const line = Math.max(2, Math.round(Math.min(size.width, size.height) * 0.004));
    const radius = badgeRadius(size);
    for (const region of regions) {
        if (region.protect) continue; // 保护由二值蒙版强制执行，不在参考图上标成蓝色修改目标。
        context.lineWidth = line;
        context.strokeStyle = IMAGE_REGION_COLOR;
        context.strokeRect(region.x + line / 2, region.y + line / 2, Math.max(1, region.width - line), Math.max(1, region.height - line));
        const cx = Math.min(Math.max(region.x + radius, radius), size.width - radius);
        const cy = Math.min(Math.max(region.y + radius, radius), size.height - radius);
        context.beginPath();
        context.arc(cx, cy, radius, 0, Math.PI * 2);
        context.fillStyle = IMAGE_REGION_COLOR;
        context.fill();
        context.fillStyle = "#ffffff";
        context.font = `600 ${Math.round(radius * 1.15)}px sans-serif`;
        context.textAlign = "center";
        context.textBaseline = "middle";
        context.fillText(String(region.index), cx, cy + radius * 0.05);
    }
    const dataUrl = surface.toDataURL("image/jpeg", 0.92);
    if (!dataUrl.startsWith("data:image/jpeg")) throw new Error("标注参考图导出失败");
    return dataUrl;
}

/** 先并集所有修改框，再扣去所有保护框。透明像素可编辑；画框先后不影响成品。 */
export function exportRegionMask(size: PixelSize, regions: readonly ImageEditRegion[], cropped = false) {
    if (!regions.some((r) => !r.protect)) throw new Error("请先框选需要修改的区域");
    const surface = document.createElement("canvas");
    Object.assign(surface, { width: size.width, height: size.height });
    const context = surface.getContext("2d");
    if (!context) throw new Error("无法创建遮罩画布");
    context.fillStyle = "black";
    context.fillRect(0, 0, size.width, size.height);
    for (const r of regions) if (!r.protect) context.clearRect(r.x, r.y, r.width, r.height);
    for (const r of regions) if (r.protect) context.fillRect(r.x, r.y, r.width, r.height);
    // 仅在确认提交时读回一次；提前拒绝无效蒙版，不上传原图也不创建结果节点。
    const pixels = context.getImageData(0, 0, size.width, size.height).data;
    let mixed = false;
    for (let i = 7; i < pixels.length; i += 4) {
        if (pixels[i] !== pixels[3]) {
            mixed = true;
            break;
        }
    }
    if (!mixed && (pixels[3] === 255 || !cropped)) throw new Error(pixels[3] === 255 ? "没有可修改的像素，请缩小保护区或增大修改区。" : "严格局改不能覆盖整张图，请缩小修改区或添加保护区。");
    const png = surface.toDataURL("image/png");
    if (!png.startsWith("data:image/png")) throw new Error("遮罩导出失败");
    return png;
}

/** 区域缩略图，供列表和 @ 菜单识别。 */
export function renderRegionThumbnail(source: CanvasImageSource, region: ImageEditRegion, edge = 192) {
    const scale = edge / Math.max(region.width, region.height, 1);
    const surface = document.createElement("canvas");
    Object.assign(surface, { width: Math.max(1, Math.round(region.width * scale)), height: Math.max(1, Math.round(region.height * scale)) });
    const context = surface.getContext("2d");
    if (!context) return "";
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, surface.width, surface.height);
    context.drawImage(source, region.x, region.y, region.width, region.height, 0, 0, surface.width, surface.height);
    return surface.toDataURL("image/jpeg", 0.8);
}

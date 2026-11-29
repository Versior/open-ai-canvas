import type { AiConfig } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";
import { isFashionOriginal } from "./fashion-batch";
import type { PixelSize } from "./image-operation-plan";
import { validEditRegions, type ImageEditRegion } from "./image-region-edit";

export type LocalEditBinding = { toolId: string; sourceId: string; storageKey: string };
const fields = ["model", "size", "quality", "count", "imageResolution", "imageParameters", "transparentBackground"] as const;
type Options = Partial<Pick<AiConfig, (typeof fields)[number]>>;
export type LocalEditDraft = { sourceId: string; storageKey: string; size: PixelSize; regions: ImageEditRegion[]; prompt: string; settings: Options; editMode?: "crop"; recolor?: { color: string } };

/** 白名单双向使用。项目里的设置不能覆盖当前账户、渠道和权限。 */
export function localEditSettings(config?: Options): Options {
    return Object.fromEntries(fields.filter((f) => typeof config?.[f] === "string").map((f) => [f, config![f]]));
}

export function currentLocalEditInput(binding: LocalEditBinding, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    const tool = nodes.find((n) => n.id === binding.toolId);
    const input = nodes.find((n) => n.id === binding.sourceId);
    const edges = connections.filter((c) => c.toNodeId === binding.toolId);
    if (tool?.type !== CanvasNodeType.LocalEdit || tool.metadata?.locked || edges.length !== 1 || edges[0].fromNodeId !== binding.sourceId || !input || !isFashionOriginal(input) || input.metadata?.storageKey !== binding.storageKey)
        throw new Error("原图已换版、断线或节点已锁定，请关闭后重新选择原件。");
    return input;
}

export function canRestoreLocalEditDraft(draft: LocalEditDraft | undefined, binding: LocalEditBinding, size: PixelSize) {
    if (
        !draft ||
        draft.sourceId !== binding.sourceId ||
        draft.storageKey !== binding.storageKey ||
        draft.size?.width !== size.width ||
        draft.size?.height !== size.height ||
        typeof draft.prompt !== "string" ||
        (draft.editMode !== undefined && (draft.editMode !== "crop" || draft.recolor !== undefined)) ||
        (draft.recolor !== undefined && !/^#[a-f\d]{6}$/i.test(draft.recolor?.color || ""))
    )
        return false;
    return validEditRegions(size, draft.regions);
}

export function createLocalEditDraft({ sourceId, storageKey, toolId }: LocalEditBinding, size: PixelSize, regions: ImageEditRegion[], prompt: string, config: Options, color?: string, editMode?: "crop"): LocalEditDraft {
    const draft = {
        sourceId,
        storageKey,
        size,
        regions: regions.map(({ index, x, y, width, height, protect }) => ({ index, x, y, width, height, protect })),
        prompt,
        settings: localEditSettings(config),
        ...(editMode && { editMode }),
        ...(color !== undefined && { recolor: { color } }),
    };
    if (!canRestoreLocalEditDraft(draft, { sourceId, storageKey, toolId }, size)) throw new Error("无法保存：最多 128 个区域，编号不能重复，坐标须为原图内的整数。");
    return draft;
}

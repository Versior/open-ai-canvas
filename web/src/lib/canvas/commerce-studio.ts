import { studioTools, studioViews, studioHeroLanguages, studioHeroPlatforms, studioMeshStyles, defaultStudioExecution } from "./commerce-image-edits.mjs";
import type { ImageCropRect } from "./image-operation-plan";

export { studioTools, studioViews, studioHeroLanguages, studioHeroPlatforms, studioMeshStyles };

export type StudioType = keyof typeof studioTools;
type ToolsWithMode<M extends string> = { [K in StudioType]: (typeof studioTools)[K]["mode"] extends M ? K : never }[StudioType];
export type StudioModel = ToolsWithMode<"model" | "hybrid">;
// These two nodes keep their existing registry entries, connection handles and file exporters.
type RegisteredStudio = Exclude<StudioType, "print-extraction" | "product-variation">;
export type StudioFile = Extract<ToolsWithMode<"file" | "hybrid">, RegisteredStudio>;
export const studioTypes = (Object.keys(studioTools) as StudioType[]).filter((id): id is RegisteredStudio => id !== "print-extraction" && id !== "product-variation");
export const isStudioType = (s?: string): s is StudioType => !!s && Object.hasOwn(studioTools, s);
export const isStudioModel = (s?: string): s is StudioModel => isStudioType(s) && (studioTools[s].mode === "model" || studioTools[s].mode === "hybrid");
export const studioFileMode = (s: StudioType, o: StudioOptions): StudioFile | undefined => {
    if (s !== "product-variation" && s !== "print-extraction" && defaultStudioExecution(studioTools[s], o.execution) === "local") return s as StudioFile;
};
export function studioMap<T>(map: (type: RegisteredStudio, tool: (typeof studioTools)[RegisteredStudio]) => T) {
    return Object.fromEntries(studioTypes.map((id) => [id, map(id, studioTools[id])])) as Record<RegisteredStudio, T>;
}

export type StudioView = keyof typeof studioViews;
export type StudioHeroLanguage = keyof typeof studioHeroLanguages;
export type StudioHeroPlatform = keyof typeof studioHeroPlatforms;
export type StudioMeshStyle = keyof typeof studioMeshStyles;
export type PrintRegion = { source: string; crop: ImageCropRect };
export type PrintInput = { id: string; storageKey: string; crop?: ImageCropRect };
export type StudioOptions = {
    execution?: "model" | "local";
    printRegion?: PrintRegion;
    leadId?: string;
    modelId?: string;
    poseId?: string;
    brief?: string;
    heroLanguage?: StudioHeroLanguage;
    heroPlatform?: StudioHeroPlatform;
    detailScreenCount?: number;
    meshStyle?: StudioMeshStyle;
    count?: number;
    views?: StudioView[];
    consent?: boolean;
    scale?: number;
    x?: number;
    y?: number;
    strength?: number;
    extendMode?: "subject" | "mirror";
    model?: string;
    textModel?: string;
    imageModel?: string;
    imageResolution?: string;
    imageParameters?: string;
    quality?: string;
    size?: string;
    transparentBackground?: string;
};
export const needsStudioConsent = (kind: StudioType, inputCount: number) => kind === "studio-try-on" || kind === "studio-recast" || kind === "studio-face-swap" || (kind === "studio-on-model" && inputCount > 1);

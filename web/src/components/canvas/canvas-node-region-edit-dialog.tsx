import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Button, Segmented } from "antd";
import { ArrowUp, Redo2, RotateCcw, Shield, SquareDashed, Undo2, X } from "lucide-react";

import { AppModal } from "@/components/ui/product/app-modal";
import { Tooltip } from "@/components/ui/base/tooltip";
import { ModelPicker } from "@/components/model-picker";
import { CachedResourceImage } from "@/components/cached-resource-image";
import { reviewRegionImageEdit } from "@/lib/canvas/canvas-image-edit-order";
import type { ImageRequestSpec } from "@/lib/image-request-size.mjs";
import type { PairedEditSession } from "@/lib/canvas/paired-region-edit";
import { CanvasNodeType } from "@/types/canvas";
import { canRestoreLocalEditDraft, createLocalEditDraft, localEditSettings, type LocalEditBinding, type LocalEditDraft } from "@/lib/canvas/local-edit";
import { configuredModelDisplayName, defaultImageParamsForModel } from "@/lib/model-selection";
import { exactModelOptionLabel } from "@/lib/model-picker-groups";
import { modelCapabilityConfigFor } from "@/lib/model-capabilities";
import { useGenerationBatchLimit } from "@/lib/generation-batch-limit";
import { loadRasterImage } from "@/lib/image-raster";
import type { PixelSize } from "@/lib/canvas/image-operation-plan";
import type { CanvasResourceReference } from "@/lib/canvas/canvas-resource-references";
import {
    IMAGE_REGION_COLOR,
    exportRegionMask,
    localEditCrop,
    localCropIssue,
    regionsInCrop,
    minRegionSide,
    missingRegionReferences,
    moveRegion,
    nextRegionIndex,
    regionFromPoints,
    regionInstructionIssue,
    regionLabel,
    regionMentionLabel,
    regionMentionToken,
    renderRegionAnnotatedImage,
    renderRegionThumbnail,
    regionEditIssue,
    strictCropFrame,
    suggestedCropFrame,
    strictEditSizeIssue,
    supportsStrictEdit,
    regionSourcePNG,
    type RegionEditMode,
    syncRegionPrompt,
    type ImageEditRegion,
    type RegionPoint,
} from "@/lib/canvas/image-region-edit";
import { imageToDataUrl } from "@/services/image-storage";
import { resolveModelRequestConfig, selectableModelsByCapability, type AiConfig } from "@/stores/use-config-store";
import { CanvasImageSettingsPopover } from "./canvas-image-settings-popover";
import { CanvasBatchImageEstimate } from "./canvas-function-generation-settings";
import { CanvasResourceMentionTextarea } from "./canvas-resource-mention-textarea";
import { CanvasFunctionTextAssist } from "./canvas-function-text-assist";
import "./canvas-node-region-edit-dialog.css";

export type CanvasImageRegionEditPayload = {
    editMode: RegionEditMode;
    pairedEdit?: PairedEditSession;
    localEdit?: LocalEditBinding;
    sourcePNG?: string;
    /** 用户原文，保留 @区域N，由调用方编译为模型提示词。 */
    prompt: string;
    regions: ImageEditRegion[];
    size: PixelSize;
    /** 原图叠加编号框，供支持多参考图的模型定位。 */
    annotatedDataUrl: string;
    /** 透明像素为可编辑区域；仅在模型支持蒙版时提交。 */
    maskDataUrl: string;
    generationConfig?: Partial<Pick<AiConfig, "model" | "imageModel" | "size" | "quality" | "imageResolution" | "imageParameters" | "count" | "transparentBackground">>;
    requestSpec?: ImageRequestSpec;
};

type RegionEditorProps = {
    image: { url: string; storageKey?: string };
    pairedEdit?: PairedEditSession;
    localEdit?: LocalEditBinding;
    localDraft?: LocalEditDraft;
    onSaveDraft?: (draft: LocalEditDraft) => Promise<void>;
    onSettingsChange?: (patch: LocalEditDraft["settings"]) => void;
    open: boolean;
    config: AiConfig;
    onClose: () => void;
    onConfirm: (payload: CanvasImageRegionEditPayload) => void | Promise<unknown>;
};

type DragState =
    | { kind: "create"; pointerId: number; start: RegionPoint; protect: boolean }
    | { kind: "move"; pointerId: number; index: number; origin: RegionPoint; initial: ImageEditRegion }
    | { kind: "resize"; pointerId: number; index: number; anchor: RegionPoint };

type Corner = "nw" | "ne" | "sw" | "se";
const CORNERS: Corner[] = ["nw", "ne", "sw", "se"];
const MENTION_MENU_LABELS = { connected: "图片区域", search: "搜索区域" };

function regionModelOptions(config: AiConfig, model: string) {
    return { ...localEditSettings(config), ...(model !== config.model && localEditSettings(defaultImageParamsForModel(config, model))), model, imageModel: model };
}

export function CanvasNodeRegionEditDialog(props: RegionEditorProps) {
    const identity = props.image.storageKey || props.image.url;
    return props.open && identity ? <RegionEditor key={JSON.stringify([identity, props.localEdit?.toolId, props.pairedEdit?.toolId, props.pairedEdit?.sources.map((source) => source.storageKey)])} {...props} /> : null;
}

/** 富文本编辑器在有引用时是 contentEditable，否则是 textarea；两种都把光标放到末尾。 */
function focusEditorEnd(container: HTMLElement | null) {
    const editable = container?.querySelector<HTMLElement>('[contenteditable="true"], textarea');
    if (!editable) return;
    editable.focus({ preventScroll: true });
    if (editable instanceof HTMLTextAreaElement) {
        editable.setSelectionRange(editable.value.length, editable.value.length);
    } else {
        const range = document.createRange();
        range.selectNodeContents(editable);
        range.collapse(false);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
    }
    editable.scrollTop = editable.scrollHeight;
}

function RegionEditor({ image, config, pairedEdit, localEdit, localDraft, onSaveDraft, onSettingsChange, onClose, onConfirm }: RegionEditorProps) {
    const countLimit = Math.min(15, useGenerationBatchLimit());
    const transfer = pairedEdit?.kind === CanvasNodeType.ObjectTransfer;
    const multiTransfer = transfer && pairedEdit.sources.length > 1;
    const title = transfer ? "万物迁移" : pairedEdit ? "模特换装" : localEdit ? "局部修改" : "区域标注";
    const surfaceRef = useRef<HTMLDivElement>(null);
    const editorRef = useRef<HTMLDivElement>(null);
    const primaryRef = useRef<HTMLButtonElement>(null);
    const offerDescriptionId = useId();
    const dragRef = useRef<DragState | null>(null);
    const dragBeforeRef = useRef<ImageEditRegion[] | null>(null);
    const thumbnailCache = useRef(new Map<string, string>());
    const [source, setSource] = useState<{ url: string; element: HTMLImageElement; size: PixelSize } | null>(null);
    const [loadError, setLoadError] = useState("");
    const [initial] = useState(() => (localEdit && localDraft?.size && canRestoreLocalEditDraft(localDraft, localEdit, localDraft.size) ? localDraft : undefined));
    const [regions, setRegions] = useState<ImageEditRegion[]>(initial?.regions || []);
    const [past, setPast] = useState<ImageEditRegion[][]>([]);
    const [future, setFuture] = useState<ImageEditRegion[][]>([]);
    const [selected, setSelected] = useState<number | null>(null);
    const [focusRequest, setFocusRequest] = useState(0);
    const [draft, setDraft] = useState<Omit<ImageEditRegion, "index"> | null>(null);
    const [dragging, setDragging] = useState(false);
    const [prompt, setPrompt] = useState(initial?.prompt || (transfer ? `将${multiTransfer ? "所有指定物件" : pairedEdit.sources[0].subject}放入选区，匹配底图的光照与透视。` : pairedEdit ? "将选区内的衣物换为指定服装，保留人物原来的身份和动作。" : ""));
    const [error, setError] = useState("");
    const pending = useRef<AbortController | null>(null);
    const [action, setAction] = useState<"save" | "submit" | null>(null);
    useEffect(() => () => pending.current?.abort(), []);
    const [editMode, setEditMode] = useState<RegionEditMode>(initial?.editMode ?? (pairedEdit ? "reference" : "strict"));
    const [drawingProtection, setDrawingProtection] = useState(false);
    const [options, setOptions] = useState(() => {
        const saved = localEditSettings(initial?.settings);
        const model = saved.model || config.imageModel || config.model;
        return { ...localEditSettings(config), ...saved, model, imageModel: model };
    });
    // Keep draft choices, never freeze the live account's model catalog in the dialog.
    const settings = useMemo(() => ({ ...config, ...options }), [config, options]);
    function updateOptions(patch: LocalEditDraft["settings"]) {
        setOptions((previous) => ({ ...previous, ...patch }));
        onSettingsChange?.(patch);
    }
    function chooseModel(model: string) {
        if (model !== settings.model) updateOptions(regionModelOptions(settings, model));
        setError("");
    }
    const size = source?.size || null;
    // 云同步会把展示 URL 归一化；同一资源的选区、提示与正在进行的拖动不能随之重置。
    const storageKey = image.storageKey;
    const sourceUrl = storageKey ? undefined : image.url;

    useEffect(() => {
        const request = new AbortController();
        void imageToDataUrl({ url: sourceUrl, storageKey })
            .then((dataUrl) => {
                if (!dataUrl) throw new Error("图片读取失败");
                return loadRasterImage(dataUrl, request.signal).then((element) => ({ url: dataUrl, element }));
            })
            .then(({ url, element }) => {
                if (request.signal.aborted) return;
                const size = { width: element.naturalWidth, height: element.naturalHeight };
                if (initial && (initial.size.width !== size.width || initial.size.height !== size.height)) {
                    setRegions([]);
                    setPrompt("");
                    setError("原图尺寸与已存草稿不符，未套用任何旧选区。请重新框选。");
                }
                setSource({ url, element, size });
            })
            .catch((failure: unknown) => {
                if (!request.signal.aborted) setLoadError(failure instanceof Error ? failure.message : "图片读取失败");
            });
        return () => request.abort();
    }, [storageKey, sourceUrl, initial]);

    // 新框画完后光标落到它那一行末尾，连续“画框 → 写要求”。等编辑器渲染出新胶囊后再定位。
    useEffect(() => {
        if (!focusRequest) return;
        const frame = requestAnimationFrame(() => focusEditorEnd(editorRef.current));
        return () => cancelAnimationFrame(frame);
    }, [focusRequest]);

    // 拖拽过程中不重绘缩略图，松手后按最终框位生成并缓存。
    const thumbnails = useMemo(() => {
        const result = new Map<number, string>();
        if (!source) return result;
        for (const region of regions) {
            const key = `${region.x},${region.y},${region.width},${region.height}`;
            let url = thumbnailCache.current.get(key);
            if (!url && !dragging) {
                url = renderRegionThumbnail(source.element, region);
                thumbnailCache.current.set(key, url);
            }
            if (url) result.set(region.index, url);
        }
        return result;
    }, [dragging, regions, source]);

    const orderedRegions = useMemo(() => [...regions].sort((a, b) => a.index - b.index), [regions]);
    const editRegions = useMemo(() => orderedRegions.filter((r) => !r.protect), [orderedRegions]);
    const hasProtection = editRegions.length !== regions.length;
    // 区域以画布引用的形式交给 @ 编辑器，提示词里显示成带缩略图的胶囊。
    const mentionReferences = useMemo<CanvasResourceReference[]>(
        () =>
            editRegions.map((region) => ({
                id: `region-${region.index}`,
                nodeId: "",
                kind: "image",
                label: regionMentionLabel(region.index),
                title: `${regionMentionLabel(region.index)} · ${region.width}×${region.height}`,
                previewUrl: thumbnails.get(region.index),
                mentionToken: regionMentionToken(region.index),
                active: true,
            })),
        [editRegions, thumbnails],
    );
    const trimmedPrompt = prompt.trim();
    const strict = editMode === "strict";
    const cropRedraw = editMode === "crop";
    const imageModels = useMemo(() => selectableModelsByCapability(settings, "image"), [settings]);
    const cropModels = useMemo(() => (localEdit && !pairedEdit ? imageModels.filter((model) => resolveModelRequestConfig(settings, model).cropRedraw) : []), [imageModels, localEdit, pairedEdit, settings]);
    const eligible = useMemo(
        () => (cropRedraw ? cropModels : strict ? imageModels.filter((model) => supportsStrictEdit(modelCapabilityConfigFor(settings, model).image?.references, !!pairedEdit)) : []),
        [cropRedraw, cropModels, strict, imageModels, settings, pairedEdit],
    );
    const cropOfferModel = strict && !eligible.length ? (cropModels.find((model) => model === settings.model) ?? (cropModels.length === 1 ? cropModels[0] : undefined)) : undefined;
    const cropOffer = useMemo(() => {
        if (!cropOfferModel) return;
        const options = regionModelOptions(settings, cropOfferModel);
        const profile = modelCapabilityConfigFor(settings, cropOfferModel).image;
        if (!profile?.references.maxImages) return;
        const protocol = resolveModelRequestConfig(settings, cropOfferModel).interfaceType;
        const fixed = strictCropFrame(profile, protocol, options);
        if (fixed) return { ...fixed, options };
        const suggested = suggestedCropFrame(profile, protocol, options);
        if (suggested) return { width: suggested.width, height: suggested.height, options: { ...options, size: suggested.size } };
    }, [cropOfferModel, settings]);
    const missingModel = (strict || cropRedraw) && !eligible.includes(settings.model);
    const modelIssue = !missingModel
        ? ""
        : cropRedraw
          ? eligible.length
              ? "此型号不支持裁片重绘，请选择可用型号。"
              : "当前没有支持裁片文件编辑的型号。"
          : eligible.length
            ? "该型号未通过严格蒙版实测。请选择已验证型号。"
            : localEdit
              ? "当前没有通过严格蒙版实测的型号。"
              : "当前目录没有通过严格蒙版实测的可用型号。请管理员验证渠道、型号和协议后再生成。";
    const singleCrop = (strict || cropRedraw) && !pairedEdit;
    const crop = singleCrop && size ? localEditCrop(size, orderedRegions) : undefined;
    const sizeIssue = (strict || cropRedraw) && size ? (singleCrop ? localCropIssue(size, crop) : strictEditSizeIssue(size)) : "";
    // The primary action, its validation and the submitted draft must describe the same edit.
    const submitMode = cropOffer ? "crop" : editMode;
    const submitSettings = cropOffer ? { ...settings, ...cropOffer.options } : settings;
    const imageProfile = modelCapabilityConfigFor(submitSettings, submitSettings.model).image;
    const pairedStrictAvailable = !!pairedEdit && !multiTransfer && supportsStrictEdit(imageProfile?.references, true);
    const protocol = singleCrop ? resolveModelRequestConfig(submitSettings, submitSettings.model).interfaceType : undefined;
    const frame = singleCrop ? strictCropFrame(imageProfile, protocol, submitSettings) : undefined;
    const outputSizeIssue = singleCrop && !frame ? "请在生成设置选择固定画幅；自动尺寸不能用于裁片。" : "";
    const referenceCount = pairedEdit ? pairedEdit.sources.length + 1 : submitMode === "reference" && (imageProfile?.references.maxImages ?? 0) >= 2 ? 2 : 1;
    const functionOrder = pairedEdit || localEdit ? reviewRegionImageEdit(submitSettings, referenceCount, countLimit) : undefined;
    const countIssue = functionOrder?.countIssue;
    const correctedCount = Number(submitSettings.count) > countLimit ? countLimit : 1;
    const issue =
        (!cropOffer && modelIssue) ||
        (size ? regionEditIssue(submitMode, imageProfile?.references, size, { pairedKind: pairedEdit?.kind, pairedReferenceCount: referenceCount, hasProtection, localEdit: !!localEdit, crop }) : "") ||
        outputSizeIssue ||
        functionOrder?.issue;
    const instructionIssue = regionInstructionIssue(trimmedPrompt);
    const canSubmit = Boolean(source && editRegions.length && !instructionIssue && !issue);
    const frameChoice = outputSizeIssue && !missingModel ? suggestedCropFrame(imageProfile, protocol, settings) : undefined;
    function changeLocalMode(value: string) {
        if (value === "crop" && cropOffer) updateOptions(cropOffer.options);
        setEditMode(value === "crop" ? "crop" : "strict");
        setError("");
    }

    const applyRegions = (next: ImageEditRegion[], previous: ImageEditRegion[]) => {
        setRegions(next);
        setPrompt((current) => syncRegionPrompt(current, previous, next));
        setError("");
    };
    const commit = (next: ImageEditRegion[], before = regions) => {
        setPast((items) => [...items, before]);
        setFuture([]);
        applyRegions(next, before);
    };
    const undo = () => {
        const previous = past.at(-1);
        if (!previous) return;
        setPast((items) => items.slice(0, -1));
        setFuture((items) => [...items, regions]);
        applyRegions(previous, regions);
        setSelected(null);
    };
    const redo = () => {
        const next = future.at(-1);
        if (!next) return;
        setFuture((items) => items.slice(0, -1));
        setPast((items) => [...items, regions]);
        applyRegions(next, regions);
        setSelected(null);
    };
    const removeRegion = (index: number) => {
        commit(regions.filter((region) => region.index !== index));
        if (selected === index) setSelected(null);
    };
    const addRegion = (rect: Omit<ImageEditRegion, "index">, protect: boolean, before = regions) => {
        const index = nextRegionIndex(regions);
        commit([...regions, { ...rect, index, protect }], before);
        setSelected(index);
        if (!protect) setFocusRequest((v) => v + 1);
    };

    const pointAt = (clientX: number, clientY: number): RegionPoint => {
        const rect = surfaceRef.current!.getBoundingClientRect();
        return {
            x: ((clientX - rect.left) / Math.max(1, rect.width)) * size!.width,
            y: ((clientY - rect.top) / Math.max(1, rect.height)) * size!.height,
        };
    };
    const beginDrag = (event: PointerEvent<HTMLElement>, state: DragState) => {
        if (event.button !== 0 || dragRef.current || !size) return;
        event.preventDefault();
        event.stopPropagation();
        surfaceRef.current?.setPointerCapture(event.pointerId);
        surfaceRef.current?.focus({ preventScroll: true });
        dragRef.current = state;
        dragBeforeRef.current = regions;
        setDragging(true);
    };
    const onSurfacePointerMove = (event: PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId || !size) return;
        event.preventDefault();
        const point = pointAt(event.clientX, event.clientY);
        if (drag.kind === "create") {
            setDraft({ ...regionFromPoints(drag.start, point, size), protect: drag.protect });
        } else if (drag.kind === "move") {
            const next = moveRegion(drag.initial, point.x - drag.origin.x, point.y - drag.origin.y, size);
            setRegions((current) => current.map((region) => (region.index === drag.index ? next : region)));
        } else {
            const rect = regionFromPoints(drag.anchor, point, size);
            const min = minRegionSide(size);
            if (rect.width < min || rect.height < min) return;
            setRegions((current) => current.map((region) => (region.index === drag.index ? { ...region, ...rect } : region)));
        }
    };
    const finishDrag = (event: PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId || !size) return;
        dragRef.current = null;
        if (surfaceRef.current?.hasPointerCapture(event.pointerId)) surfaceRef.current.releasePointerCapture(event.pointerId);
        const before = dragBeforeRef.current || regions;
        dragBeforeRef.current = null;
        setDragging(false);
        if (drag.kind === "create") {
            const rect = regionFromPoints(drag.start, pointAt(event.clientX, event.clientY), size);
            setDraft(null);
            const min = minRegionSide(size);
            // 小于下限视为单击空白处：取消选中，不新增区域。
            if (rect.width < min || rect.height < min) {
                setSelected(null);
                return;
            }
            addRegion(rect, drag.protect, before);
            return;
        }
        // 移动和缩放不改变区域集合，只记历史，不动提示词。
        if (before.some((region, position) => region !== regions[position])) {
            setPast((items) => [...items, before]);
            setFuture([]);
        }
    };
    const cancelDrag = (event: PointerEvent<HTMLDivElement>) => {
        if (dragRef.current?.pointerId !== event.pointerId) return;
        dragRef.current = null;
        if (dragBeforeRef.current) setRegions(dragBeforeRef.current);
        dragBeforeRef.current = null;
        setDraft(null);
        setDragging(false);
    };
    const onSurfaceKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        const mod = event.metaKey || event.ctrlKey;
        if ((event.key === "Delete" || event.key === "Backspace") && selected !== null) {
            event.preventDefault();
            removeRegion(selected);
        } else if (mod && event.key.toLowerCase() === "z") {
            event.preventDefault();
            if (event.shiftKey) redo();
            else undo();
        } else if (event.key === "Escape" && selected !== null) {
            event.preventDefault();
            event.stopPropagation();
            setSelected(null);
        }
    };

    async function saveDraft(draftSettings = settings, mode = editMode) {
        if (!localEdit || !size || !onSaveDraft) throw new Error("当前局改草稿不能保存");
        await onSaveDraft(createLocalEditDraft(localEdit, size, orderedRegions, prompt, draftSettings, undefined, mode === "crop" ? "crop" : undefined));
    }
    async function runAction(type: NonNullable<typeof action>, perform: (signal: AbortSignal) => Promise<unknown>) {
        if (pending.current) return;
        const request = new AbortController();
        pending.current = request;
        setAction(type);
        setError("");
        try {
            await perform(request.signal);
        } catch (failure) {
            if (!request.signal.aborted) setError(failure instanceof Error ? failure.message : "操作未完成，请重试");
        } finally {
            pending.current = null;
            if (!request.signal.aborted) setAction(null);
        }
    }
    const submit = () =>
        runAction("submit", async (signal) => {
            if (!source || !size) return;
            if (issue) return setError(issue);
            if (!editRegions.length) return setError("请先在图片上添加至少一个修改区");
            if (instructionIssue) return setError(instructionIssue);
            const missing = missingRegionReferences(trimmedPrompt, regions);
            if (missing.length) return setError(`提示词引用了不存在的 ${missing.map((index) => regionMentionToken(index)).join("、")}`);
            let annotatedDataUrl: string;
            let maskDataUrl: string;
            let sourcePNG: string | undefined;
            try {
                maskDataUrl = submitMode !== "reference" ? exportRegionMask(crop ?? size, crop ? regionsInCrop(crop, orderedRegions) : orderedRegions, !!crop) : "";
                if (submitMode !== "reference") sourcePNG = regionSourcePNG(source.url, source.element, size);
                annotatedDataUrl = pairedEdit || submitMode !== "reference" ? "" : renderRegionAnnotatedImage(source.element, size, orderedRegions);
                if (localEdit) await saveDraft(submitSettings, submitMode);
                signal.throwIfAborted();
            } catch (failure) {
                setError(failure instanceof Error ? failure.message : "区域标注导出失败");
                return;
            }
            await onConfirm({
                editMode: submitMode,
                pairedEdit,
                localEdit,
                sourcePNG,
                prompt: trimmedPrompt,
                regions: orderedRegions,
                size,
                annotatedDataUrl,
                maskDataUrl,
                generationConfig: { ...localEditSettings(submitSettings), imageModel: submitSettings.model },
                requestSpec: functionOrder?.spec,
            });
        });

    const percentStyle = (rect: Omit<ImageEditRegion, "index">): CSSProperties =>
        size
            ? {
                  left: `${(rect.x / size.width) * 100}%`,
                  top: `${(rect.y / size.height) * 100}%`,
                  width: `${(rect.width / size.width) * 100}%`,
                  height: `${(rect.height / size.height) * 100}%`,
              }
            : {};

    return (
        <AppModal open centered flush closable={false} footer={null} width="min(1360px, calc(100vw - 48px))" onCancel={onClose} title={pairedEdit || localEdit ? `${title}选区` : title} classNames={{ header: "sr-only" }}>
            <div className="rgn" style={{ "--rgn-color": IMAGE_REGION_COLOR } as CSSProperties}>
                <section className="rgn-stage" aria-label="标注画面" inert={!!action}>
                    <div className="rgn-stage-hint">
                        <SquareDashed className="size-3.5" aria-hidden />
                        {drawingProtection ? "框住要保留的手、脸或标识 · 重叠处优先保留" : transfer ? "拖拽框选迁入位置" : "拖拽框选要修改的地方，可框选多个"} · <kbd>Delete</kbd> 删除
                    </div>
                    <div className="rgn-canvas">
                        {source && size ? (
                            <div className="rgn-frame">
                                <img src={source.url} alt="待标注图片" draggable={false} />
                                <div
                                    ref={surfaceRef}
                                    role="application"
                                    tabIndex={0}
                                    aria-label={`在图片上拖拽添加${drawingProtection ? "保护区" : "修改区"}，也可按像素添加`}
                                    className="rgn-surface"
                                    data-drawing-protection={drawingProtection}
                                    onPointerDown={(event) => {
                                        if (event.target !== event.currentTarget) return;
                                        setSelected(null);
                                        beginDrag(event, { kind: "create", pointerId: event.pointerId, start: pointAt(event.clientX, event.clientY), protect: drawingProtection });
                                    }}
                                    onPointerMove={onSurfacePointerMove}
                                    onPointerUp={finishDrag}
                                    onPointerCancel={cancelDrag}
                                    onLostPointerCapture={cancelDrag}
                                    onKeyDown={onSurfaceKeyDown}
                                >
                                    {regions.map((region) => {
                                        const active = region.index === selected;
                                        return (
                                            <div
                                                key={region.index}
                                                className={`rgn-box${region.protect ? " is-protect" : ""}${active ? " is-active" : ""}`}
                                                style={percentStyle(region)}
                                                onPointerDown={(event) => {
                                                    setSelected(region.index);
                                                    beginDrag(event, { kind: "move", pointerId: event.pointerId, index: region.index, origin: pointAt(event.clientX, event.clientY), initial: region });
                                                }}
                                            >
                                                <span className="rgn-badge">{region.protect ? `保${region.index}` : region.index}</span>
                                                {active ? (
                                                    <>
                                                        <button type="button" aria-label={`删除${regionLabel(region)}`} className="rgn-box-delete" onPointerDown={(event) => event.stopPropagation()} onClick={() => removeRegion(region.index)}>
                                                            <X className="size-3.5" strokeWidth={2.4} />
                                                        </button>
                                                        {CORNERS.map((corner) => (
                                                            <span
                                                                key={corner}
                                                                aria-hidden
                                                                data-corner={corner}
                                                                className="rgn-handle"
                                                                onPointerDown={(event) => {
                                                                    const anchor = {
                                                                        x: corner === "nw" || corner === "sw" ? region.x + region.width : region.x,
                                                                        y: corner === "nw" || corner === "ne" ? region.y + region.height : region.y,
                                                                    };
                                                                    beginDrag(event, { kind: "resize", pointerId: event.pointerId, index: region.index, anchor });
                                                                }}
                                                            />
                                                        ))}
                                                    </>
                                                ) : null}
                                            </div>
                                        );
                                    })}
                                    {draft ? <div className={`rgn-box is-draft${draft.protect ? " is-protect" : ""}`} style={percentStyle(draft)} /> : null}
                                </div>
                            </div>
                        ) : (
                            <p className="rgn-loading">{loadError || "正在读取图片…"}</p>
                        )}
                    </div>
                    <div className="rgn-dock" role="toolbar" aria-label="区域标注工具">
                        <button
                            type="button"
                            className="rgn-dock-mode"
                            aria-pressed={!drawingProtection}
                            onClick={() => {
                                setDrawingProtection(false);
                                setSelected(null);
                            }}
                        >
                            <SquareDashed className="size-4" aria-hidden />
                            修改区
                        </button>
                        {editMode !== "reference" && (
                            <button
                                type="button"
                                className="rgn-dock-mode is-protect"
                                aria-pressed={drawingProtection}
                                onClick={() => {
                                    setDrawingProtection(true);
                                    setSelected(null);
                                }}
                            >
                                <Shield className="size-4" aria-hidden />
                                保护区
                            </button>
                        )}
                        <span aria-hidden className="rgn-dock-divider" />
                        <DockButton title="撤销 ⌘Z" disabled={!past.length} onClick={undo}>
                            <Undo2 className="size-4" />
                        </DockButton>
                        <DockButton title="重做 ⇧⌘Z" disabled={!future.length} onClick={redo}>
                            <Redo2 className="size-4" />
                        </DockButton>
                        <DockButton
                            title="清空全部区域"
                            disabled={!regions.length}
                            onClick={() => {
                                commit([]);
                                setSelected(null);
                            }}
                        >
                            <RotateCcw className="size-4" />
                        </DockButton>
                        <span aria-hidden className="rgn-dock-divider" />
                        <span className="rgn-dock-count" aria-live="polite">
                            已标记 <strong>{regions.length}</strong> 处
                        </span>
                    </div>
                </section>

                <aside className="rgn-panel" aria-label={`${title}设置`}>
                    <header className="rgn-panel-header">
                        <div className="rgn-panel-heading">
                            <h2>{title}</h2>
                            <p>{localEdit ? "框选修改区。要保留的手、脸或背景，另画保护区。" : transfer ? "在目标底图框选迁入位置。" : pairedEdit ? "框选人物身上要更换的衣物。" : "用 @区域N 描述怎么改。严格局改可另框要保留的部分。"}</p>
                        </div>
                        <button type="button" className="rgn-close" aria-label="关闭" onClick={onClose}>
                            <X className="size-4" />
                        </button>
                    </header>

                    <div className="rgn-body" inert={!!action} role="group" aria-label="编辑参数" tabIndex={0} data-canvas-wheel-scroll>
                        <section className="rgn-section">
                            <h3 className="rgn-label">{localEdit ? "修改方式" : pairedEdit ? "来源素材" : "成品保护"}</h3>
                            {pairedEdit ? (
                                pairedEdit.sources.map((input, index) => (
                                    <div key={input.id} className="flex items-center gap-3 rounded-lg border border-border p-2">
                                        <span className="size-14 shrink-0 overflow-hidden rounded-md bg-foreground/5">
                                            <CachedResourceImage storageKey={input.storageKey} variant="thumbnail" alt={transfer ? `本次迁移的来源图 ${index + 1}` : "本次试穿的指定服装"} className="size-full object-contain" />
                                        </span>
                                        <div className="min-w-0 flex-1">
                                            <strong>{transfer ? `来源图 · 图 ${index + 2}` : "指定服装 · 图 2"}</strong>
                                            <p className="truncate">{input.title}</p>
                                            {transfer ? <p className="break-words">{input.subject}</p> : null}
                                        </div>
                                    </div>
                                ))
                            ) : localEdit ? (
                                <Segmented
                                    block
                                    aria-label="修改方式"
                                    value={editMode}
                                    options={[
                                        { value: "strict", label: "严格蒙版" },
                                        { value: "crop", label: "裁片重绘" },
                                    ]}
                                    onChange={changeLocalMode}
                                />
                            ) : (
                                <Segmented
                                    block
                                    aria-label="局改模式"
                                    value={editMode}
                                    options={[
                                        { value: "strict", label: "严格局改" },
                                        { value: "reference", label: "参考重绘", disabled: hasProtection },
                                    ]}
                                    onChange={(value) => {
                                        setEditMode(value as RegionEditMode);
                                        setDrawingProtection(false);
                                        setError("");
                                    }}
                                />
                            )}
                            {pairedEdit && (pairedStrictAvailable || strict) && (
                                <Segmented
                                    block
                                    aria-label="双图编辑模式"
                                    value={editMode}
                                    options={[
                                        { value: "reference", label: "参考选区", disabled: hasProtection },
                                        { value: "strict", label: "严格蒙版", disabled: !pairedStrictAvailable },
                                    ]}
                                    onChange={(value) => {
                                        setEditMode(value as RegionEditMode);
                                        setDrawingProtection(false);
                                        setError("");
                                    }}
                                />
                            )}
                            <div className="rgn-policy" data-blocked={!!issue}>
                                <p role="status">
                                    {issue ||
                                        (cropOffer
                                            ? "暂无已验证的严格蒙版型号。可用裁片重绘，成品的框外与保护区保留原像素。"
                                            : cropRedraw
                                              ? "模型只看裁片。蒙版留在本站，成品的框外与保护区保留原像素。"
                                              : strict
                                                ? "成品保留框外和保护区的原图像素。"
                                                : multiTransfer
                                                  ? "多物件使用参考选区，模型生成整张成品，框外细节也可能变化。严格蒙版仅用于单张来源图。"
                                                  : "选区提供位置，图片模型生成整张成品，框外细节也可能变化。")}
                                    {sizeIssue && issue !== sizeIssue && <span className="block">{sizeIssue}</span>}
                                    {crop && !sizeIssue && (
                                        <span className="block">
                                            原图裁片 {crop.width} × {crop.height} px{frame && ` → 模型输入 ${frame.width} × ${frame.height} px`}。{submitMode === "crop" ? "仅发送裁片。" : "只发送裁片和蒙版。"}
                                        </span>
                                    )}
                                    {localEdit && issue && <span className="block">选区仍可保存为草稿，不会扣费。</span>}
                                </p>
                                {missingModel && eligible.length === 1 && (
                                    <button type="button" className="rgn-verified-choice" onClick={() => chooseModel(eligible[0])}>
                                        {cropRedraw ? "选用裁片型号" : "选用已验证型号"}：{configuredModelDisplayName(settings, eligible[0])}
                                    </button>
                                )}
                                {frameChoice && issue === outputSizeIssue && (
                                    <button
                                        type="button"
                                        className="rgn-verified-choice"
                                        onClick={() => {
                                            updateOptions({ size: frameChoice.size });
                                            setError("");
                                        }}
                                    >
                                        使用固定画幅 · {frameChoice.width} × {frameChoice.height}
                                    </button>
                                )}
                                {countIssue && issue === countIssue && (
                                    <button
                                        type="button"
                                        className="rgn-verified-choice"
                                        onClick={() => {
                                            updateOptions({ count: String(correctedCount) });
                                            setError("");
                                        }}
                                    >
                                        改为 {correctedCount} 张
                                    </button>
                                )}
                            </div>
                            {!localEdit && hasProtection && <small>移除全部保护区后才能切换参考重绘。</small>}
                        </section>
                        <section className="rgn-section">
                            <h3 className="rgn-label">区域{regions.length ? <span className="rgn-label-count">{regions.length}</span> : null}</h3>
                            {size && (
                                <details className="rgn-coordinates">
                                    <summary>按像素添加区域</summary>
                                    <form
                                        onSubmit={(e) => {
                                            e.preventDefault();
                                            const values = new FormData(e.currentTarget);
                                            const [x, y, width, height] = ["左", "上", "宽", "高"].map((name) => Number(values.get(name)));
                                            if (![x, y, width, height].every(Number.isInteger) || x < 0 || y < 0 || width < 1 || height < 1 || x + width > size.width || y + height > size.height)
                                                return setError(`请输入 ${size.width} × ${size.height} 原图内的整数坐标。`);
                                            addRegion({ x, y, width, height }, drawingProtection);
                                        }}
                                    >
                                        <fieldset aria-label="原图像素坐标">
                                            <legend>
                                                原图 {size.width} × {size.height} px
                                            </legend>
                                            {["左", "上", "宽", "高"].map((name, i) => (
                                                <label key={name}>
                                                    {name}
                                                    <input name={name} type="number" step="1" min={i < 2 ? 0 : 1} required />
                                                </label>
                                            ))}
                                            <button type="submit">添加{drawingProtection ? "保护区" : "修改区"}</button>
                                        </fieldset>
                                    </form>
                                </details>
                            )}
                            {orderedRegions.length ? (
                                <div className="rgn-tiles">
                                    {orderedRegions.map((region) => {
                                        const label = regionLabel(region);
                                        const thumbnail = thumbnails.get(region.index);
                                        return (
                                            <div key={region.index} className={`rgn-tile${region.protect ? " is-protect" : ""}`}>
                                                <button
                                                    type="button"
                                                    className="rgn-tile-select"
                                                    aria-pressed={region.index === selected}
                                                    aria-label={`选中${label}`}
                                                    onClick={() => {
                                                        setDrawingProtection(!!region.protect);
                                                        setSelected(region.index);
                                                    }}
                                                >
                                                    {thumbnail ? <img src={thumbnail} alt="" draggable={false} /> : null}
                                                    <span className="rgn-tile-badge">{region.protect ? `保${region.index}` : region.index}</span>
                                                </button>
                                                <span className="rgn-tile-name">{label}</span>
                                                <button type="button" className="rgn-tile-remove" aria-label={`删除${label}`} onClick={() => removeRegion(region.index)}>
                                                    <X className="size-3" strokeWidth={2.4} />
                                                </button>
                                            </div>
                                        );
                                    })}
                                </div>
                            ) : (
                                <div className="rgn-empty">
                                    <span className="rgn-empty-icon">
                                        <SquareDashed className="size-5" />
                                    </span>
                                    <div>
                                        <strong>还没有区域</strong>
                                        <span>在图片上画框，或按像素添加。</span>
                                    </div>
                                </div>
                            )}
                        </section>
                        <section className="rgn-section">
                            <h3 className="rgn-label">修改要求</h3>
                            <CanvasFunctionTextAssist
                                nodeId={pairedEdit?.toolId || localEdit?.toolId || "region-edit"}
                                referenceNodes={
                                    storageKey || source?.url
                                        ? [
                                              {
                                                  id: "region-target",
                                                  type: CanvasNodeType.Image,
                                                  title: pairedEdit?.target.title || "当前原图",
                                                  position: { x: 0, y: 0 },
                                                  width: size?.width || 512,
                                                  height: size?.height || 512,
                                                  metadata: { storageKey, content: storageKey ? undefined : source?.url },
                                              },
                                          ]
                                        : []
                                }
                                assistContext={{ scene: "region-edit", regionCount: editRegions.length, currentValue: prompt }}
                                maxLength={240}
                                actionLabel="AI 识图填要求"
                                title="AI 文本分析模型"
                                disabled={action !== null}
                                onApplyText={(text) => {
                                    const firstEdit = editRegions[0];
                                    const token = firstEdit ? regionMentionToken(firstEdit.index) : "";
                                    const nextPrompt = token && !text.includes(token) ? `${token} ${text}` : text;
                                    setPrompt(nextPrompt);
                                    setError("");
                                }}
                            />
                            <div ref={editorRef} className="rgn-editor">
                                <CanvasResourceMentionTextarea
                                    value={prompt}
                                    references={mentionReferences}
                                    mentionMenuLabels={MENTION_MENU_LABELS}
                                    mentionMenuWidth={280}
                                    sendOnEnter={false}
                                    onSubmit={() => {
                                        if (cropOffer && canSubmit) primaryRef.current?.focus();
                                        else void submit();
                                    }}
                                    onChange={(value) => {
                                        setPrompt(value);
                                        setError("");
                                    }}
                                    containerClassName="rgn-editor-input"
                                    className="h-full w-full resize-none border-none bg-transparent px-4 py-3 text-[var(--fs-body)] leading-7 !outline-none !ring-0 !shadow-none placeholder:text-current placeholder:opacity-40"
                                    style={{ color: "var(--foreground)", outline: "none", boxShadow: "none" }}
                                    placeholder={regions.length ? (transfer ? "例如：将手提包放在桌面上" : pairedEdit ? "例如：换成指定服装的裤子" : "例如：裤子换深蓝色") : "先在左侧框选区域"}
                                    aria-label="区域修改要求，可输入 @ 引用区域"
                                />
                                <div className="rgn-editor-tip">
                                    <span>{editRegions.length && instructionIssue ? "已标出位置，还需写下怎么改" : "输入 @ 引用区域"}</span>
                                    <span>
                                        <kbd>Ctrl / ⌘</kbd> <kbd>Enter</kbd> {cropOffer ? "查看裁片方案" : "生成"}
                                    </span>
                                </div>
                            </div>
                        </section>
                    </div>

                    {error || loadError ? (
                        <p role="alert" className="rgn-error">
                            {error || loadError}
                        </p>
                    ) : null}
                    <footer className="rgn-footer">
                        {cropOffer ? (
                            <div className="rgn-crop-offer">
                                <span id={offerDescriptionId}>
                                    {exactModelOptionLabel(settings, submitSettings.model)} · {cropOffer.width} × {cropOffer.height} · {submitSettings.count} 张
                                </span>
                                <button type="button" className="rgn-verified-choice" disabled={!!action} onClick={() => changeLocalMode("crop")}>
                                    调整参数
                                </button>
                            </div>
                        ) : (
                            <details open={localEdit || pairedEdit ? undefined : true}>
                                <summary hidden={!localEdit && !pairedEdit} className="cursor-pointer text-sm text-muted-foreground">
                                    {configuredModelDisplayName(settings, settings.model)} · 调整设置
                                </summary>
                                <div className="rgn-model-row" role="group" aria-label="生成设置" inert={!!action}>
                                    <ModelPicker
                                        className="!h-9 !w-full !min-w-0 !justify-start !rounded-[var(--r-lg)] !text-[var(--fs-caption)] !font-normal"
                                        fullWidth
                                        config={settings}
                                        value={settings.model}
                                        capability="image"
                                        variant="creation"
                                        showSelectedPrice={false}
                                        exactModel
                                        modelDisabledReason={
                                            strict || cropRedraw
                                                ? (model) => (eligible.includes(model) ? "" : cropRedraw ? "不支持裁片文件编辑" : "未通过本次严格蒙版实测")
                                                : pairedEdit
                                                  ? (model) => ((modelCapabilityConfigFor(settings, model).image?.references.maxImages ?? 0) >= 2 ? "" : "需要支持两张参考图")
                                                  : undefined
                                        }
                                        onChange={chooseModel}
                                    />
                                    <CanvasImageSettingsPopover
                                        config={settings}
                                        referenceCounts={[referenceCount]}
                                        countLimit={pairedEdit || localEdit ? countLimit : undefined}
                                        placement="topLeft"
                                        buttonClassName="!h-9 !max-w-full !min-w-0 !justify-start !rounded-[var(--r-lg)] !px-2 !text-[var(--fs-caption)]"
                                        onConfigChange={(key, value) => updateOptions({ [key]: value })}
                                    />
                                </div>
                            </details>
                        )}
                        <div className="rgn-footer-row" role="group" aria-label="编辑器操作">
                            {canSubmit && functionOrder?.spec && <CanvasBatchImageEstimate config={{ ...submitSettings, count: "1" }} referenceCounts={Array<number>(Number(submitSettings.count)).fill(referenceCount)} />}
                            {localEdit && (
                                <Button
                                    loading={action === "save"}
                                    disabled={!source || !!action}
                                    onClick={() =>
                                        void runAction("save", async (signal) => {
                                            await saveDraft();
                                            if (!signal.aborted) onClose();
                                        })
                                    }
                                >
                                    保存草稿
                                </Button>
                            )}
                            <Button
                                ref={primaryRef}
                                aria-describedby={cropOffer ? offerDescriptionId : undefined}
                                className="rgn-submit"
                                type="primary"
                                shape="round"
                                icon={<ArrowUp className="size-4" strokeWidth={2.4} />}
                                loading={action === "submit"}
                                disabled={!!action || !canSubmit}
                                onClick={submit}
                            >
                                {cropOffer ? "用裁片重绘生成" : "生成"}
                            </Button>
                        </div>
                    </footer>
                </aside>
            </div>
        </AppModal>
    );
}

function DockButton({ title, disabled, onClick, children }: { title: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
    return (
        <Tooltip title={title}>
            <button type="button" className="rgn-dock-button" aria-label={title} disabled={disabled} onClick={onClick}>
                {children}
            </button>
        </Tooltip>
    );
}

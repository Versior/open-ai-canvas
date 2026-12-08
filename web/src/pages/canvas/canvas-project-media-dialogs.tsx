import { CanvasNodeAnnotationDialog, type CanvasImageAnnotationPayload } from "@/components/canvas/canvas-node-annotation-dialog";
import { CanvasNodeCropDialog, type CanvasImageCropRect } from "@/components/canvas/canvas-node-crop-dialog";
import { CanvasNodeRegionEditDialog, type CanvasImageRegionEditPayload } from "@/components/canvas/canvas-node-region-edit-dialog";
import { CanvasNodeUpscaleDialog, type CanvasImageUpscaleParams } from "@/components/canvas/canvas-node-upscale-dialog";
import { CanvasNodeImageEditDialog, type CanvasImageEditPayload } from "@/components/canvas/canvas-node-image-edit-dialog";
import { CanvasNodeLayerDecompositionDialog, type CanvasImageLayerDecompositionPayload } from "@/components/canvas/canvas-node-layer-decomposition-dialog";
import { CanvasOriginalImageDialog } from "@/components/canvas/canvas-original-image-dialog";
import { CanvasNodeTextEditDialog, type CanvasImageTextEditPayload } from "@/components/canvas/canvas-node-text-edit-dialog";
import type { CanvasNodeData } from "@/types/canvas";
import type { PairedEditSession } from "@/lib/canvas/paired-region-edit";
import type { LocalEditBinding, LocalEditDraft } from "@/lib/canvas/local-edit";
import type { AiConfig } from "@/stores/use-config-store";
import { nodeBatchImageSelection } from "@/lib/canvas/canvas-batch-image-model";

type CanvasProjectMediaDialogsProps = {
    cropNode: CanvasNodeData | null;
    annotationNode: CanvasNodeData | null;
    annotationEditNode: CanvasNodeData | null;
    regionEditNode: CanvasNodeData | null;
    pairedEdit?: PairedEditSession;
    localEdit?: LocalEditBinding;
    onSaveLocalDraft: (draft: LocalEditDraft) => Promise<void>;
    onRegionSettingsChange: (nodeId: string, patch: LocalEditDraft["settings"]) => void;
    imageEditNode: CanvasNodeData | null;
    layerDecompositionNode: CanvasNodeData | null;
    layerDecompositionToolNode?: CanvasNodeData | null;
    forPsd: boolean;
    textEditNode: CanvasNodeData | null;
    imageEditPreset?: "remove-background" | null;
    upscaleNode: CanvasNodeData | null;
    onCloseCrop: () => void;
    onCloseAnnotation: () => void;
    onCloseAnnotationEdit: () => void;
    onCloseRegionEdit: () => void;
    onCloseUpscale: () => void;
    onCloseImageEdit: () => void;
    onCloseLayerDecomposition: () => void;
    onCloseTextEdit: () => void;
    onCrop: (node: CanvasNodeData, crop: CanvasImageCropRect) => void;
    onAnnotate: (node: CanvasNodeData, dataUrl: string) => void;
    onAnnotationEdit: (node: CanvasNodeData, payload: CanvasImageAnnotationPayload) => void;
    onRegionEdit: (node: CanvasNodeData, payload: CanvasImageRegionEditPayload) => void | Promise<unknown>;
    onUpscale: (node: CanvasNodeData, params: CanvasImageUpscaleParams) => void;
    onImageOperation: (node: CanvasNodeData, payload: CanvasImageEditPayload) => void;
    onLayerDecomposition: (node: CanvasNodeData, payload: CanvasImageLayerDecompositionPayload) => void;
    onDetectText: () => Promise<import("@/components/canvas/canvas-node-text-edit-dialog").CanvasImageTextLine[]>;
    onTextEdit: (node: CanvasNodeData, payload: CanvasImageTextEditPayload) => void;
    config: AiConfig;
};

export function CanvasProjectMediaDialogs({
    cropNode,
    annotationNode,
    annotationEditNode,
    regionEditNode,
    pairedEdit,
    localEdit,
    onSaveLocalDraft,
    onRegionSettingsChange,
    imageEditNode,
    layerDecompositionNode,
    layerDecompositionToolNode,
    forPsd,
    textEditNode,
    imageEditPreset,
    upscaleNode,
    onCloseCrop,
    onCloseAnnotation,
    onCloseAnnotationEdit,
    onCloseRegionEdit,
    onCloseUpscale,
    onCloseImageEdit,
    onCloseLayerDecomposition,
    onCloseTextEdit,
    onCrop,
    onAnnotate,
    onAnnotationEdit,
    onRegionEdit,
    onUpscale,
    onImageOperation,
    onLayerDecomposition,
    onDetectText,
    onTextEdit,
    config,
}: CanvasProjectMediaDialogsProps) {
    const imageKey = pairedEdit?.target.storageKey || localEdit?.storageKey || regionEditNode?.metadata?.storageKey;
    const regionMeta = regionEditNode?.metadata;
    const toolSettings =
        pairedEdit || localEdit
            ? nodeBatchImageSelection(config, {
                  model: regionMeta?.model,
                  imageResolution: regionMeta?.imageResolution,
                  imageParameters: regionMeta?.imageParameters,
                  size: regionMeta?.size,
                  quality: regionMeta?.quality,
                  transparentBackground: regionMeta?.transparentBackground,
                  count: regionMeta?.count === undefined ? undefined : String(regionMeta.count),
              })
            : undefined;
    return (
        <>
            {cropNode?.metadata?.content ? <CanvasNodeCropDialog dataUrl={cropNode.metadata.content} open onClose={onCloseCrop} onConfirm={(crop) => onCrop(cropNode, crop)} /> : null}
            {annotationNode?.metadata?.content ? (
                <CanvasNodeAnnotationDialog
                    image={{ url: annotationNode.metadata.content, storageKey: annotationNode.metadata.storageKey }}
                    open
                    onClose={onCloseAnnotation}
                    onConfirm={(dataUrl) => {
                        if (typeof dataUrl === "string") onAnnotate(annotationNode, dataUrl);
                    }}
                />
            ) : null}
            {annotationEditNode?.metadata?.content ? (
                <CanvasNodeAnnotationDialog
                    image={{ url: annotationEditNode.metadata.content, storageKey: annotationEditNode.metadata.storageKey }}
                    editMode
                    open
                    onClose={onCloseAnnotationEdit}
                    onConfirm={(payload) => {
                        if (typeof payload !== "string") onAnnotationEdit(annotationEditNode, payload);
                    }}
                />
            ) : null}
            {regionEditNode && (imageKey || regionEditNode.metadata?.content) ? (
                <CanvasNodeRegionEditDialog
                    image={{ url: regionEditNode.metadata?.content || "", storageKey: imageKey }}
                    pairedEdit={pairedEdit}
                    localEdit={localEdit}
                    localDraft={regionEditNode.metadata?.localEditDraft}
                    onSaveDraft={onSaveLocalDraft}
                    onSettingsChange={toolSettings ? (patch) => onRegionSettingsChange(regionEditNode.id, patch) : undefined}
                    config={
                        toolSettings
                            ? { ...config, ...toolSettings }
                            : {
                                  ...config,
                                  model: regionEditNode.metadata?.model || config.model,
                                  imageModel: regionEditNode.metadata?.model || config.imageModel,
                                  imageResolution: regionEditNode.metadata?.imageResolution || config.imageResolution,
                                  imageParameters: regionEditNode.metadata?.imageParameters || config.imageParameters,
                                  size: regionEditNode.metadata?.size || config.size,
                                  quality: regionEditNode.metadata?.quality || config.quality,
                                  transparentBackground: regionEditNode.metadata?.transparentBackground || config.transparentBackground,
                                  count: String(regionEditNode.metadata?.count || config.count),
                              }
                    }
                    open
                    onClose={onCloseRegionEdit}
                    onConfirm={(payload) => onRegionEdit(regionEditNode, payload)}
                />
            ) : null}
            {upscaleNode?.metadata?.content ? <CanvasNodeUpscaleDialog dataUrl={upscaleNode.metadata.content} open onClose={onCloseUpscale} onConfirm={(params) => onUpscale(upscaleNode, params)} /> : null}
            {imageEditNode && (imageEditNode.metadata?.storageKey || imageEditNode.metadata?.content) ? (
                <CanvasOriginalImageDialog
                    key={`${imageEditNode.id}:${imageEditPreset || "edit"}:${imageEditNode.metadata.storageKey || imageEditNode.metadata.content}`}
                    node={imageEditNode}
                    title={imageEditPreset === "remove-background" ? "去除背景" : "图片编辑"}
                    onClose={onCloseImageEdit}
                >
                    {(url) => (
                        <CanvasNodeImageEditDialog
                            dataUrl={url}
                            preset={imageEditPreset}
                            config={{
                                ...config,
                                imageModel: imageEditNode.metadata?.model || config.imageModel,
                                size: imageEditNode.metadata?.size ?? config.size,
                                quality: imageEditNode.metadata?.quality ?? config.quality,
                                imageResolution: imageEditNode.metadata?.imageResolution ?? config.imageResolution,
                                imageParameters: imageEditNode.metadata?.imageParameters ?? config.imageParameters,
                                transparentBackground: imageEditNode.metadata?.transparentBackground ?? config.transparentBackground,
                            }}
                            open
                            onClose={onCloseImageEdit}
                            onConfirm={(payload) => onImageOperation(imageEditNode, payload)}
                        />
                    )}
                </CanvasOriginalImageDialog>
            ) : null}
            {layerDecompositionNode && (layerDecompositionNode.metadata?.storageKey || layerDecompositionNode.metadata?.content) ? (
                <CanvasOriginalImageDialog key={`${layerDecompositionNode.id}:${layerDecompositionNode.metadata.storageKey || layerDecompositionNode.metadata.content}`} node={layerDecompositionNode} title="AI 图层拆分" onClose={onCloseLayerDecomposition}>
                    {(url) => (
                        <CanvasNodeLayerDecompositionDialog
                            dataUrl={url}
                            sourceNode={layerDecompositionNode}
                            forPsd={forPsd}
                            config={{
                                ...config,
                                model: layerDecompositionToolNode?.metadata?.model || layerDecompositionNode.metadata?.model || config.model,
                                imageModel: layerDecompositionToolNode?.metadata?.model || layerDecompositionNode.metadata?.model || config.imageModel,
                                imageResolution: layerDecompositionToolNode?.metadata?.imageResolution || layerDecompositionNode.metadata?.imageResolution || config.imageResolution,
                                imageParameters: layerDecompositionToolNode?.metadata?.imageParameters || layerDecompositionNode.metadata?.imageParameters || config.imageParameters,
                                quality: layerDecompositionToolNode?.metadata?.quality || layerDecompositionNode.metadata?.quality || config.quality,
                                size: layerDecompositionToolNode?.metadata?.size || layerDecompositionNode.metadata?.size || config.size,
                            }}
                            open
                            onClose={onCloseLayerDecomposition}
                            onConfirm={(payload) => onLayerDecomposition(layerDecompositionNode, payload)}
                        />
                    )}
                </CanvasOriginalImageDialog>
            ) : null}
            {textEditNode?.metadata?.content ? <CanvasNodeTextEditDialog dataUrl={textEditNode.metadata.content} open onClose={onCloseTextEdit} onDetect={onDetectText} onConfirm={(payload) => onTextEdit(textEditNode, payload)} /> : null}
        </>
    );
}

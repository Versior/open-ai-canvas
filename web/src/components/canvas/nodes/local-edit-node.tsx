import { useState } from "react";
import { Button } from "antd";
import { Scan } from "lucide-react";
import { CachedResourceImage } from "@/components/cached-resource-image";
import { FunctionCard } from "./function-card";
import { isFashionOriginal } from "@/lib/canvas/fashion-batch";
import { IMAGE_REGION_COLOR } from "@/lib/canvas/image-region-edit";
import { canRestoreLocalEditDraft, type LocalEditBinding, type LocalEditDraft } from "@/lib/canvas/local-edit";
import { CanvasFunctionGenerationSettings } from "../canvas-function-generation-settings";
import { useEffectiveConfig } from "@/stores/use-config-store";
import type { CanvasNodeData, CanvasNodeMetadata } from "@/types/canvas";

type Props = { node: CanvasNodeData; inputs: CanvasNodeData[]; onOpen: (binding: LocalEditBinding) => void; onPatch?: (patch: Partial<CanvasNodeMetadata>) => void };

function InputGuide() {
    return (
        <figure className="local-edit-guide" aria-label="连接原图提示">
            <svg className="local-edit-wiring" viewBox="0 0 228 76" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                <g transform="rotate(-8 55 38)">
                    <rect x="13" y="9" width="63" height="48" rx="4" fill="var(--plate-wash)" opacity=".45" />
                </g>
                <g transform="rotate(-4 55 40)">
                    <rect x="22" y="17" width="65" height="47" rx="3" fill="var(--plate-paper)" />
                    <path d="M28 23h53v33H28Z" fill="var(--plate-wash)" />
                    <path d="m29 55 18-21 10 11 7-8 16 19" fill="var(--plate-accent)" />
                    <circle cx="67" cy="31" r="3" fill="currentColor" />
                </g>
                <path d="M88 40h19c11 0 10-11 19-11h16" stroke="var(--plate-accent)" strokeDasharray="3 4" />
                <circle cx="88" cy="40" r="3" fill="var(--plate-accent)" />
                <g transform="rotate(4 170 38)">
                    <rect x="143" y="11" width="65" height="49" rx="4" fill="var(--plate-stage)" stroke="var(--plate-accent)" />
                    <rect x="153" y="21" width="38" height="27" rx="1" fill="var(--plate-accent)" fillOpacity=".2" stroke="var(--plate-accent)" strokeDasharray="3 3" />
                    <path d="M150 25v-7h7m30 0h7v7m0 18v8h-7m-30 0h-7v-8" stroke="var(--plate-paper)" />
                    <circle cx="143" cy="31" r="3" fill="var(--plate-accent)" />
                </g>
            </svg>
            <figcaption>
                <strong>连接一张原图</strong>
                <span>从图片节点连到左侧输入口</span>
            </figcaption>
        </figure>
    );
}

function SourcePlate({ input, draft }: { input: CanvasNodeData; draft: LocalEditDraft | null }) {
    const [pixels, setPixels] = useState<{ width: number; height: number } | null>(null);
    // 缩略图可能经过裁切。仅在已解码的原件与草稿像素尺寸一致时叠加坐标。
    const aligned = draft && pixels?.width === draft.size.width && pixels.height === draft.size.height;
    return (
        <figure className="local-edit-source" aria-label="原图与选区预览">
            <div className="local-edit-film">
                <CachedResourceImage
                    storageKey={input.metadata?.storageKey}
                    src={input.metadata?.content}
                    variant={draft ? "original" : "thumbnail"}
                    alt="局改原件预览"
                    draggable={false}
                    onLoad={({ currentTarget: img }) => setPixels({ width: img.naturalWidth, height: img.naturalHeight })}
                    onError={() => setPixels(null)}
                    fallback={<span>无法载入原图预览</span>}
                    loadingFallback={<span>载入原图…</span>}
                />
                {aligned && (
                    <svg data-region-overlay="" viewBox={`0 0 ${draft.size.width} ${draft.size.height}`} aria-hidden="true" focusable="false">
                        {[...draft.regions.filter((r) => !r.protect), ...draft.regions.filter((r) => r.protect)].map((r) => (
                            <rect
                                key={r.index}
                                data-region-kind={r.protect ? "protect" : "edit"}
                                x={r.x}
                                y={r.y}
                                width={r.width}
                                height={r.height}
                                vectorEffect="non-scaling-stroke"
                                fill="currentColor"
                                fillOpacity=".15"
                                stroke="currentColor"
                                strokeWidth="1.5"
                                strokeDasharray={r.protect ? "3 2" : undefined}
                                color={r.protect ? "var(--status-success)" : IMAGE_REGION_COLOR}
                            />
                        ))}
                    </svg>
                )}
            </div>
            <figcaption>
                <strong title={input.title}>{input.title || "目标原图"}</strong>
                {draft && pixels && !aligned ? (
                    <span>尺寸变化，未叠加选区</span>
                ) : (
                    !!input.metadata?.naturalWidth &&
                    !!input.metadata.naturalHeight && (
                        <span>
                            {input.metadata.naturalWidth} × {input.metadata.naturalHeight}
                        </span>
                    )
                )}
            </figcaption>
        </figure>
    );
}

export function LocalEditNodeContent({ node, inputs, onOpen, onPatch }: Props) {
    const globalConfig = useEffectiveConfig();
    const input = inputs.length === 1 && isFashionOriginal(inputs[0]) ? inputs[0] : undefined;
    const key = input?.metadata?.storageKey;
    const binding = input && key ? { toolId: node.id, sourceId: input.id, storageKey: key } : undefined;
    const draft = node.metadata?.localEditDraft;
    const saved = binding && draft?.size && canRestoreLocalEditDraft(draft, binding, draft.size) ? draft : null;
    const protectedCount = saved?.regions.filter((r) => r.protect).length ?? 0;
    const generationSettings = saved?.settings || {
        model: node.metadata?.model,
        imageModel: node.metadata?.model,
        imageResolution: node.metadata?.imageResolution,
        imageParameters: node.metadata?.imageParameters,
        quality: node.metadata?.quality,
        size: node.metadata?.size,
        transparentBackground: node.metadata?.transparentBackground,
        count: node.metadata?.count === undefined ? undefined : String(node.metadata.count),
    };
    return (
        <FunctionCard
            tool={node.type}
            title="局部修改"
            detail="只改选区，框外和保护区不变"
            actions={
                <>
                    <span role="status" className="local-edit-state" data-connected={!!binding}>
                        {!binding ? "未接入原图" : saved ? "草稿已保存" : "原图已连接"}
                    </span>
                    <Button type="primary" icon={<Scan className="size-4" />} disabled={!binding || node.metadata?.locked} onClick={() => binding && onOpen(binding)}>
                        {saved ? "继续编辑选区" : "编辑选区"}
                    </Button>
                </>
            }
        >
            <CanvasFunctionGenerationSettings
                config={globalConfig}
                values={generationSettings}
                referenceCount={1}
                onChange={(patch) => {
                    if (saved) onPatch?.({ localEditDraft: { ...saved, settings: { ...saved.settings, ...patch } } });
                    const { count, imageModel: _imageModel, ...rest } = patch;
                    onPatch?.({ ...rest, ...(patch.model ? { model: patch.model } : {}), ...(count === undefined ? {} : { count: Math.max(1, Number(count) || 1) }) });
                }}
            />
            {binding && input ? <SourcePlate key={`${binding.storageKey}:${!!saved}`} input={input} draft={saved} /> : <InputGuide />}
            {saved ? (
                <div className="local-edit-record">
                    <strong>
                        {saved.regions.length - protectedCount} 个修改区 · {protectedCount} 个保护区
                    </strong>
                    {saved.prompt && <p className="line-clamp-2 break-words">{saved.prompt}</p>}
                </div>
            ) : (
                draft && <p role="status">原件或选区已变化，请重新框选</p>
            )}
        </FunctionCard>
    );
}

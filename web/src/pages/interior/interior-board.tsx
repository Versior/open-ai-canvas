import { Button, Tooltip } from "antd";
import { ArrowLeftRight, ArrowRight, Box, Download, Layers, LoaderCircle, Maximize2, PencilLine, RefreshCw, RotateCcw, Sparkles, Trash2, TriangleAlert } from "lucide-react";
import { useEffect, useState, type CSSProperties } from "react";
import { SegmentedControl } from "@/components/ui/base/segmented-control";
import { AppModal } from "@/components/ui/product/app-modal";
import { cn } from "@/lib/utils";
import type { InteriorImageRef, InteriorProjectDocument, InteriorRound, InteriorRoundItem } from "@/services/api/interior";
import { TaskSettlement } from "@/components/generation-cost-notice";
import { ImageGenerationPack } from "@/components/image-pack/image-generation-pack";
import { ImagePackNoticeArtwork } from "@/components/image-pack/image-pack-notice-artwork";
import { ImagePackProgress } from "@/components/image-pack/image-pack-progress";
import { interiorImageUrl } from "./interior-models";
import type { InteriorWorkspace } from "./interior-navigator";

export type InteriorOutputTarget = { round: InteriorRound; item: InteriorRoundItem; output: InteriorImageRef; index: number };

export type InteriorQuickStartPreset = {
    workspace?: InteriorWorkspace;
    modeKey?: string;
    roomKeyword?: string;
    styleKeyword?: string;
    tip?: string;
};

type BoardProps = {
    document: InteriorProjectDocument;
    stalled: Record<string, string>;
    busy: boolean;
    downloadingRound: string;
    onRetryWatch: (taskId: string) => void;
    onOpen: (target: InteriorOutputTarget) => void;
    onDownload: (target: InteriorOutputTarget) => void;
    onDownloadRound: (round: InteriorRound) => void;
    onContinue: (target: InteriorOutputTarget) => void;
    /** 用这张效果图生成 3D 模型。 */
    onTo3D: (target: InteriorOutputTarget) => void;
    onReuse: (round: InteriorRound, styleKey?: string) => void;
    onDeleteRound: (round: InteriorRound) => void;
    onQuickStart?: (preset: InteriorQuickStartPreset) => void;
};

function roundTime(value: string) {
    const time = new Date(value);
    return Number.isNaN(time.getTime()) ? "" : time.toLocaleString(undefined, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function roundOutputCount(round: InteriorRound) {
    return round.items.reduce((total, item) => total + (item.status === "succeeded" ? item.outputs.length : 0), 0);
}

/** 卡片按原图的比例排，生成中的占位和结果一样大，图出来时不跳。 */
function aspectOf(image: InteriorImageRef) {
    return image.width && image.height ? `${image.width} / ${image.height}` : "4 / 3";
}

type ItemProps = {
    round: InteriorRound;
    item: InteriorRoundItem;
    stalled?: string;
    busy: boolean;
    onRetryWatch: (taskId: string) => void;
    onReuse: (round: InteriorRound, styleKey?: string) => void;
};

/** 还没出图的风格：生成中由外层 ImageGenerationPack 显示进度，失败和查询中断给出原因和下一步。 */
function PendingCard({ round, item, stalled, busy, onRetryWatch, onReuse, index }: ItemProps & { index: number }) {
    const label = item.styleName || round.modeName;
    if (item.status === "failed") {
        return (
            <div className="itd-card is-failed image-pack-notice" role="group" aria-label={`${label}：生成失败`}>
                <ImagePackNoticeArtwork icon={TriangleAlert} tone="error" />
                <strong>{label} 没有生成出来</strong>
                <span className="itd-card-failure-reason" title={item.error}>
                    {item.error || "生成失败"}
                </span>
                <Button size="small" icon={<RotateCcw className="size-3.5" aria-hidden />} disabled={busy} onClick={() => onReuse(round, item.styleKey)}>
                    用这组设置重试
                </Button>
            </div>
        );
    }
    if (stalled && item.taskId) {
        return (
            <div className="itd-card is-failed is-warning image-pack-notice" role="group" aria-label={`${label}：查询中断`}>
                <ImagePackNoticeArtwork icon={RefreshCw} tone="warning" />
                <strong>结果查询中断</strong>
                <span className="itd-card-failure-reason">图可能已经生成好了，重新查询一下</span>
                <Button size="small" onClick={() => onRetryWatch(item.taskId!)}>
                    重新查询
                </Button>
            </div>
        );
    }
    return (
        <div className="itd-card is-pending" role="status" aria-label={`${label}：生成中`}>
            <span className="itd-card-shimmer" aria-hidden />
            <span className="itd-card-badge">{round.count > 1 ? `${label} · ${index + 1}` : label}</span>
        </div>
    );
}

const SHOWCASE_CASES: Array<{
    id: string;
    badge: string;
    title: string;
    desc: string;
    image: string;
    actionLabel: string;
    preset: InteriorQuickStartPreset;
}> = [
    {
        id: "rough",
        badge: "最热门 · 毛坯蜕变",
        title: "毛坯房秒出精装效果图",
        desc: "严格保留原有梁柱、窗洞与采光透视，一次性输出多风格硬软装方案。",
        image: "/images/create-showcase/yc-interior.webp",
        actionLabel: "套用毛坯精装",
        preset: { modeKey: "rough-to-finished", roomKeyword: "客厅", styleKeyword: "奶油", tip: "已选好「毛坯出精装 · 客厅」，在左侧上传毛坯图即可出图" },
    },
    {
        id: "redesign",
        badge: "实景翻新 · 换风格",
        title: "旧房实景焕新与多风格对比",
        desc: "无需重拍，直传实景照片即可对比侘寂、意式极简、法式轻奢等真实落地方案。",
        image: "/welcome/workbench-interior-v2.jpg",
        actionLabel: "套用实景翻新",
        preset: { modeKey: "style-redesign", roomKeyword: "客厅", styleKeyword: "现代", tip: "已选好「实景换风格」，在左侧上传房间照片即可多风格对比" },
    },
    {
        id: "3d-materials",
        badge: "全案深化 · 3D 与选材",
        title: "户型图 3D 漫游与石材排板",
        desc: "上传户型图自动核对结构并生成可漫游 3D 空间，或配置奢石对纹排板直出预算。",
        image: "/images/create-showcase/yc-interior-raw.webp",
        actionLabel: "进入 3D 模型",
        preset: { workspace: "scene" },
    },
];

function InteriorEmptyShowcase({ onQuickStart }: { onQuickStart?: (preset: InteriorQuickStartPreset) => void }) {
    return (
        <div className="itd-showcase" aria-label="室内设计案例展厅">
            <div className="itd-showcase-hero">
                <div className="itd-showcase-copy">
                    <span className="itd-showcase-eyebrow">
                        <Sparkles className="size-3.5" aria-hidden />
                        AI 建筑与室内设计工坊
                    </span>
                    <h2>从毛坯实景到全案落地的沉浸式设计流</h2>
                    <p>左侧三步完成设置，或点击下方案例一键带入配置。拖动右侧滑块体验毛坯房到暖调精装的真实结构还原。</p>
                    <ol className="itd-flow-strip" aria-label="出图流程">
                        <li>
                            <span>01</span>
                            <div>
                                <strong>选方式传原图</strong>
                                <small>支持毛坯、实景、线稿与 Ctrl+V 粘贴</small>
                            </div>
                        </li>
                        <li>
                            <span>02</span>
                            <div>
                                <strong>定空间比风格</strong>
                                <small>一次勾选多风格并排对比决策</small>
                            </div>
                        </li>
                        <li>
                            <span>03</span>
                            <div>
                                <strong>精修或转 3D</strong>
                                <small>大图滑动对比、局部微调或建 3D 漫游</small>
                            </div>
                        </li>
                    </ol>
                    <div className="itd-showcase-hero-actions">
                        <Button type="primary" icon={<Sparkles className="size-4" />} onClick={() => onQuickStart?.({ modeKey: "rough-to-finished", roomKeyword: "客厅", styleKeyword: "奶油" })}>
                            毛坯出图快速开始
                        </Button>
                        <Button icon={<Box className="size-4" />} onClick={() => onQuickStart?.({ workspace: "scene" })}>
                            3D 空间建模
                        </Button>
                        <Button icon={<Layers className="size-4" />} onClick={() => onQuickStart?.({ workspace: "materials" })}>
                            石材选材排板
                        </Button>
                    </div>
                </div>
                <div className="itd-showcase-compare-wrap">
                    <CompareStage before="/images/create-showcase/yc-interior-raw.webp" after="/images/create-showcase/yc-interior.webp" beforeLabel="毛坯原图" afterLabel="AI 精装效果" initialSplit={44} />
                    <span className="itd-showcase-compare-hint">左右拖动中央手柄，感受结构零偏移的毛坯精装蜕变</span>
                </div>
            </div>

            <div className="itd-showcase-grid">
                {SHOWCASE_CASES.map((item) => (
                    <article key={item.id} className="itd-case-card">
                        <div className="itd-case-media">
                            <img src={item.image} alt={item.title} loading="lazy" />
                            <span className="itd-case-badge">{item.badge}</span>
                        </div>
                        <div className="itd-case-body">
                            <h3>{item.title}</h3>
                            <p>{item.desc}</p>
                            <button type="button" className="itd-case-cta" onClick={() => onQuickStart?.(item.preset)}>
                                <span>{item.actionLabel}</span>
                                <ArrowRight className="size-3.5" aria-hidden />
                            </button>
                        </div>
                    </article>
                ))}
            </div>
        </div>
    );
}

export function InteriorBoard({ document, stalled, busy, downloadingRound, onRetryWatch, onOpen, onDownload, onDownloadRound, onContinue, onTo3D, onReuse, onDeleteRound, onQuickStart }: BoardProps) {
    const [sourcePreview, setSourcePreview] = useState<string | null>(null);

    if (!document.rounds.length) {
        return <InteriorEmptyShowcase onQuickStart={onQuickStart} />;
    }

    return (
        <div className="itd-rounds">
            {document.rounds.map((round) => {
                const outputCount = roundOutputCount(round);
                const pending = round.items.filter((item) => item.status === "pending").length;
                const failed = round.items.filter((item) => item.status === "failed").length;
                const styles = round.items.map((item) => item.styleName).filter(Boolean);
                const meta = [round.roomName, styles.length > 1 ? `${styles.length} 个风格对比` : styles[0], round.count > 1 ? `每个 ${round.count} 张` : "", round.size, round.model].filter(Boolean);
                return (
                    <article key={round.id} className="itd-round" style={{ ["--itd-aspect" as string]: aspectOf(round.source) } as CSSProperties}>
                        <header className="itd-round-head">
                            <div className="itd-round-title">
                                <strong>{round.modeName}</strong>
                                <span className={cn("itd-round-state", pending ? "is-pending" : failed ? "is-failed" : "is-done")}>{pending ? `${pending} 个生成中` : failed ? `${failed} 个失败` : `${outputCount} 张`}</span>
                                <span className="itd-round-time">{roundTime(round.createdAt)}</span>
                            </div>
                            <div className="itd-round-actions">
                                <Button size="small" type="text" icon={<RotateCcw className="size-3.5" aria-hidden />} disabled={busy} onClick={() => onReuse(round)}>
                                    再来一次
                                </Button>
                                <Tooltip title={outputCount ? `下载这一轮的 ${outputCount} 张图` : "这一轮还没有可下载的图"}>
                                    <button type="button" className="itd-icon-button" aria-label="下载这一轮" disabled={!outputCount || Boolean(downloadingRound)} onClick={() => onDownloadRound(round)}>
                                        {downloadingRound === round.id ? <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden /> : <Download className="size-4" aria-hidden />}
                                    </button>
                                </Tooltip>
                                <Tooltip title="删除这一轮记录（图片仍保留在资产里）">
                                    <button type="button" className="itd-icon-button" aria-label="删除这一轮" onClick={() => onDeleteRound(round)}>
                                        <Trash2 className="size-4" aria-hidden />
                                    </button>
                                </Tooltip>
                            </div>
                        </header>
                        {meta.length ? (
                            <div className="itd-round-meta">
                                {meta.map((text) => (
                                    <span key={text}>{text}</span>
                                ))}
                            </div>
                        ) : null}
                        {round.notes ? <p className="itd-round-notes">「{round.notes}」</p> : null}
                        <TaskSettlement ids={round.items.flatMap((item) => (item.taskId ? [item.taskId] : []))} />
                        <div className="itd-gallery">
                            <figure className="itd-card is-source">
                                <button type="button" className="itd-card-media" aria-label="放大查看原图" onClick={() => setSourcePreview(interiorImageUrl(round.source.resourceId))}>
                                    <img src={interiorImageUrl(round.source.resourceId, true)} alt="原图" loading="lazy" />
                                </button>
                                <figcaption className="itd-card-badge">原图</figcaption>
                                {round.references.length ? <span className="itd-card-badge is-corner">{`+${round.references.length} 张参考图`}</span> : null}
                            </figure>
                            {round.items.flatMap((item) => {
                                const label = item.styleName || round.modeName;
                                const count = item.status === "succeeded" ? item.outputs.length : item.status === "pending" && !(item.taskId && stalled[item.taskId]) ? Math.max(1, round.count) : 1;
                                return Array.from({ length: count }, (_, index) => {
                                    const output = item.outputs[index];
                                    const target = { round, item, output, index };
                                    return (
                                        <ImageGenerationPack
                                            key={`${item.id}-${index}`}
                                            pending={item.status === "pending" && !stalled[item.taskId || ""]}
                                            succeeded={item.status === "succeeded"}
                                            style={{ aspectRatio: output ? aspectOf(output) : aspectOf(round.source) }}
                                            label={<ImagePackProgress task={{ status: "running", createdAt: round.createdAt }} />}
                                        >
                                            {item.status !== "succeeded" ? (
                                                <PendingCard round={round} item={item} stalled={item.taskId ? stalled[item.taskId] : undefined} busy={busy} onRetryWatch={onRetryWatch} onReuse={onReuse} index={index} />
                                            ) : (
                                                <div className="itd-card is-output" style={{ aspectRatio: aspectOf(output), height: "100%" }}>
                                                    <button type="button" data-image-pack-result className="itd-card-media" aria-label={`放大查看「${label}」第 ${index + 1} 张，和原图对比`} onClick={() => onOpen(target)}>
                                                        <img src={interiorImageUrl(output.resourceId, true)} alt="" loading="lazy" />
                                                    </button>
                                                    <span className="itd-card-badge">{item.outputs.length > 1 ? `${label} · ${index + 1}` : label}</span>
                                                    <span className="itd-card-zoom" aria-hidden>
                                                        <Maximize2 className="size-3.5" />
                                                    </span>
                                                    <div className="itd-card-actions">
                                                        <button type="button" onClick={() => onDownload(target)}>
                                                            <Download className="size-3.5" aria-hidden />
                                                            下载
                                                        </button>
                                                        <button type="button" disabled={busy} onClick={() => onContinue(target)}>
                                                            <PencilLine className="size-3.5" aria-hidden />
                                                            继续改
                                                        </button>
                                                        <button type="button" disabled={busy} onClick={() => onTo3D(target)}>
                                                            <Box className="size-3.5" aria-hidden />
                                                            生成 3D
                                                        </button>
                                                    </div>
                                                </div>
                                            )}
                                        </ImageGenerationPack>
                                    );
                                });
                            })}
                        </div>
                    </article>
                );
            })}
            <AppModal open={Boolean(sourcePreview)} onCancel={() => setSourcePreview(null)} footer={null} width={900} centered title="原图预览">
                {sourcePreview ? <img src={sourcePreview} alt="原图大图" className="itd-source-modal-img" /> : null}
            </AppModal>
        </div>
    );
}

type ViewSide = "compare" | "after" | "before";

/** 原图和效果图叠在一起，拖动分隔线手柄对比；也可以单独看效果图或原图。 */
export function CompareStage({ before, after, beforeLabel = "原图", afterLabel = "效果图", initialSplit = 50 }: { before: string; after: string; beforeLabel?: string; afterLabel?: string; initialSplit?: number }) {
    const [split, setSplit] = useState(initialSplit);
    return (
        <div className="itd-compare" style={{ ["--itd-split" as string]: `${split}%` } as CSSProperties}>
            <img className="itd-compare-after" src={after} alt={afterLabel} />
            <img className="itd-compare-before" src={before} alt={beforeLabel} />
            <input className="itd-compare-range" type="range" min={0} max={100} step={1} value={split} onChange={(event) => setSplit(Number(event.target.value))} aria-label="左右拖动，对比原图和效果图" />
            <span className="itd-compare-line" aria-hidden>
                <span className="itd-compare-knob">
                    <ArrowLeftRight className="size-4" />
                </span>
            </span>
            <span className="itd-compare-tag is-before" aria-hidden>
                {beforeLabel}
            </span>
            <span className="itd-compare-tag is-after" aria-hidden>
                {afterLabel}
            </span>
        </div>
    );
}

export function InteriorViewer({
    target,
    onClose,
    onDownload,
    onContinue,
    onTo3D,
}: {
    target: InteriorOutputTarget | null;
    onClose: () => void;
    onDownload: (target: InteriorOutputTarget) => void;
    onContinue: (target: InteriorOutputTarget) => void;
    onTo3D: (target: InteriorOutputTarget) => void;
}) {
    const [side, setSide] = useState<ViewSide>("compare");
    useEffect(() => {
        if (target) setSide("compare");
    }, [target]);
    return (
        <AppModal open={Boolean(target)} onCancel={onClose} footer={null} width={1080} centered title={target ? target.item.styleName || target.round.modeName : ""}>
            {target ? (
                <div className="itd-viewer">
                    <div className="itd-viewer-stage">
                        {side === "compare" ? (
                            <CompareStage before={interiorImageUrl(target.round.source.resourceId)} after={interiorImageUrl(target.output.resourceId)} />
                        ) : (
                            <img src={interiorImageUrl(side === "after" ? target.output.resourceId : target.round.source.resourceId)} alt={side === "after" ? "效果图" : "原图"} />
                        )}
                    </div>
                    <div className="itd-viewer-bar">
                        <SegmentedControl<ViewSide>
                            size="sm"
                            ariaLabel="查看方式"
                            value={side}
                            onChange={setSide}
                            options={[
                                { value: "compare", label: "拖动对比" },
                                { value: "after", label: "效果图" },
                                { value: "before", label: "原图" },
                            ]}
                        />
                        <div className="itd-viewer-actions">
                            <Button icon={<Download className="size-4" aria-hidden />} onClick={() => onDownload(target)}>
                                下载
                            </Button>
                            <Button icon={<Box className="size-4" aria-hidden />} onClick={() => onTo3D(target)}>
                                生成 3D 模型
                            </Button>
                            <Button type="primary" icon={<PencilLine className="size-4" aria-hidden />} onClick={() => onContinue(target)}>
                                用这张继续改
                            </Button>
                        </div>
                    </div>
                </div>
            ) : null}
        </AppModal>
    );
}

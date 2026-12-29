import { Button } from "antd";
import { Copy, Heart, Pencil, Trash2, ArrowUpRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Tooltip } from "@/components/ui/base/tooltip";
import { AppModal } from "@/components/ui/product/app-modal";
import { MediaPlaceholder } from "@/components/ui/product/media-placeholder";
import { catalogIdOf, type CreationInspiration } from "@/lib/inspirations/catalog";
import { isCustomInspiration } from "@/lib/inspirations/resolve";

export function InspirationDetailModal({
    item,
    favorite = false,
    onClose,
    onUse,
    onEdit,
    onDelete,
    onToggleFavorite,
    onCopy,
}: {
    item: CreationInspiration | null;
    categoryLabel?: (item: CreationInspiration) => string;
    favorite?: boolean;
    onClose: () => void;
    onUse: (item: CreationInspiration) => void;
    onEdit?: (item: CreationInspiration) => void;
    onDelete?: (item: CreationInspiration) => void;
    onToggleFavorite?: (item: CreationInspiration) => void;
    onCopy: (text: string, label: string) => void;
}) {
    const [usingPrompt, setUsingPrompt] = useState(false);
    const custom = item ? isCustomInspiration(catalogIdOf(item)) : false;

    return (
        <AppModal
            open={Boolean(item)}
            onCancel={onClose}
            width="min(1120px, calc(100vw - 32px))"
            title={null}
            footer={null}
            flush
            className="inspiration-detail-modal"
            focusable={{ focusTriggerAfterClose: !usingPrompt }}
            afterOpenChange={(visible) => {
                if (visible) setUsingPrompt(false);
            }}
        >
            {item ? (
                <div className="inspiration-detail-layout">
                    <InspirationDetailMedia key={`${catalogIdOf(item)}:${item.videoUrl ?? item.image}`} item={item} />

                    <div className="inspiration-detail-panel">
                        <div className="inspiration-detail-content">
                            <div className="inspiration-detail-heading">
                                <div className="min-w-0">
                                    <h2 className="text-[var(--fs-heading,16px)] font-semibold leading-6 text-foreground">{item.title}</h2>
                                    {item.description ? <p className="mt-1 text-xs leading-5 text-foreground/58">{item.description}</p> : null}
                                </div>
                                <div className="flex shrink-0 items-center gap-2">
                                    {onToggleFavorite ? (
                                        <Tooltip title={favorite ? "取消收藏" : "收藏"}>
                                            <button type="button" data-icon-only className="inspiration-icon-button" aria-label={favorite ? "取消收藏灵感" : "收藏灵感"} aria-pressed={favorite} onClick={() => onToggleFavorite(item)}>
                                                <span aria-hidden="true">
                                                    <Heart className="size-4" fill={favorite ? "currentColor" : "none"} />
                                                </span>
                                            </button>
                                        </Tooltip>
                                    ) : null}
                                    {onEdit ? (
                                        <Tooltip title="编辑">
                                            <button type="button" data-icon-only className="inspiration-icon-button" aria-label="编辑灵感" onClick={() => onEdit(item)}>
                                                <span aria-hidden="true">
                                                    <Pencil className="size-4" />
                                                </span>
                                            </button>
                                        </Tooltip>
                                    ) : null}
                                    {onDelete ? (
                                        <Tooltip title={custom ? "删除" : "从库中隐藏"}>
                                            <button type="button" data-icon-only className="inspiration-icon-button" aria-label={custom ? "删除灵感" : "隐藏灵感"} onClick={() => onDelete(item)}>
                                                <span aria-hidden="true">
                                                    <Trash2 className="size-4" />
                                                </span>
                                            </button>
                                        </Tooltip>
                                    ) : null}
                                </div>
                            </div>

                            <PromptSection label={item.promptZh ? "提示词 · 中文" : "提示词"} text={item.promptZh || item.prompt} onCopy={onCopy} />
                            {item.promptZh && item.prompt !== item.promptZh ? <PromptSection label="提示词 · 原文" text={item.prompt} onCopy={onCopy} /> : null}
                        </div>

                        <div className="inspiration-detail-actions inspiration-detail-footer">
                            <Button className="inspiration-detail-dismiss" onClick={onClose}>
                                关闭
                            </Button>
                            <Button
                                type="primary"
                                className="inspiration-detail-use"
                                icon={<ArrowUpRight className="size-4" />}
                                onClick={() => {
                                    setUsingPrompt(true);
                                    onClose();
                                    onUse(item);
                                }}
                            >
                                用这个创意创作
                            </Button>
                        </div>
                    </div>
                </div>
            ) : null}
        </AppModal>
    );
}

function InspirationDetailMedia({ item }: { item: CreationInspiration }) {
    const videoRef = useRef<HTMLVideoElement>(null);
    const [failed, setFailed] = useState(false);
    const [hovered, setHovered] = useState(false);
    const [focused, setFocused] = useState(false);
    const [touchControls, setTouchControls] = useState(false);
    const [blocked, setBlocked] = useState(false);
    const [fullscreen, setFullscreen] = useState(false);
    useEffect(() => {
        let active = true;
        const video = videoRef.current;
        if (video && item.videoUrl) {
            video.muted = true;
            video.src = item.videoUrl;
            video.load();
            void video.play().catch(() => {
                if (active) setBlocked(true);
            });
        }
        return () => {
            active = false;
            if (!video) return;
            video.pause();
            video.removeAttribute("src");
            video.load();
        };
    }, [item.videoUrl]);
    useEffect(() => {
        const update = () => setFullscreen(Boolean(videoRef.current && document.fullscreenElement?.contains(videoRef.current)));
        document.addEventListener("fullscreenchange", update);
        return () => document.removeEventListener("fullscreenchange", update);
    }, []);
    return (
        <div className="inspiration-detail-cover">
            {item.image ? <img src={item.image} alt="" aria-hidden="true" className="inspiration-detail-backdrop" referrerPolicy="no-referrer" /> : null}
            <div className="inspiration-detail-stage">
                {item.mode === "video" && item.videoUrl && !failed ? (
                    <video
                        ref={videoRef}
                        poster={item.image}
                        autoPlay
                        muted
                        controls={hovered || focused || touchControls || blocked || fullscreen}
                        playsInline
                        preload="auto"
                        tabIndex={0}
                        aria-label={item.title}
                        onPointerEnter={(event) => {
                            if (event.pointerType === "mouse") setHovered(true);
                        }}
                        onPointerLeave={() => setHovered(false)}
                        onPointerDown={(event) => {
                            if (event.pointerType !== "mouse") setTouchControls(true);
                        }}
                        onFocus={(event) => setFocused(event.currentTarget.matches(":focus-visible"))}
                        onKeyDown={() => setFocused(true)}
                        onBlur={() => {
                            setFocused(false);
                            setTouchControls(false);
                        }}
                        onPlay={() => setBlocked(false)}
                        onError={() => setFailed(true)}
                    />
                ) : (
                    <InspirationCover key={item.image} image={item.image} />
                )}
            </div>
            {failed ? (
                <p className="p-2 text-center text-xs text-foreground/58" role="status">
                    视频暂时无法加载
                </p>
            ) : null}
            {blocked && !failed ? (
                <p className="inspiration-detail-playback-status" role="status">
                    自动播放受限，请点击播放
                </p>
            ) : null}
        </div>
    );
}

export function InspirationCover({ image, defer = false, onDimensions }: { image: string; defer?: boolean; onDimensions?: (width: number, height: number) => void }) {
    const [failed, setFailed] = useState(false);
    const [loaded, setLoaded] = useState(!defer);
    const imageRef = useRef<HTMLImageElement>(null);
    useEffect(() => {
        if (!defer || loaded) return;
        if (typeof IntersectionObserver === "undefined") {
            setLoaded(true);
            return;
        }
        const imageElement = imageRef.current;
        if (!imageElement) return;
        const observer = new IntersectionObserver(
            ([entry]) => {
                if (!entry?.isIntersecting) return;
                setLoaded(true);
                observer.disconnect();
            },
            { rootMargin: "240px" },
        );
        observer.observe(imageElement);
        return () => observer.disconnect();
    }, [defer, loaded]);
    return failed ? (
        <MediaPlaceholder failed />
    ) : (
        <img
            ref={imageRef}
            src={defer && !loaded ? undefined : image}
            alt=""
            loading={defer ? "lazy" : "eager"}
            decoding="async"
            referrerPolicy="no-referrer"
            onLoad={(event) => onDimensions?.(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)}
            onError={() => setFailed(true)}
        />
    );
}

function PromptSection({ label, text, onCopy }: { label: string; text: string; onCopy: (text: string, label: string) => void }) {
    return (
        <section className="inspiration-prompt-section">
            <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-medium text-foreground/58">{label}</h3>
                <Button size="small" icon={<Copy className="size-3.5" />} onClick={() => onCopy(text, label)}>
                    复制
                </Button>
            </div>
            <div className="inspiration-prompt-block">{text}</div>
        </section>
    );
}

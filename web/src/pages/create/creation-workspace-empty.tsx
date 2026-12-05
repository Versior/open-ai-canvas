// 创作页空态：横幅、推荐提示词与精选作品。

import { useInfiniteQuery } from "@tanstack/react-query";
import { useAppearanceStore } from "@/stores/use-appearance-store";
import type { CreationMode } from "./creation-assets";
import { Alert, Button, Popover, Spin } from "antd";
import { ArrowRight, ArrowUp, ChevronDown, Clapperboard, FileText, Image as ImageIcon, Blocks, Bookmark, FolderOpen, Plus, RotateCw } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { libTVGalleryInfiniteQuery, shuffleLibTVGalleryPages } from "@/lib/libtv-gallery";
import { useLibTVGalleryFetcher } from "@/hooks/use-libtv-gallery-fetcher";
import { LibTVWorkDetailDialog } from "@/pages/inspiration/work-detail-dialog";
import { LibTVGalleryCard } from "@/pages/inspiration/gallery-card";
import { InspirationHall } from "@/pages/inspirations";
import type { CreationInspiration } from "@/lib/inspirations/catalog";
import { fillablePrompt } from "@/lib/inspirations/resolve";
import { Link, useNavigate } from "react-router";
import { ProjectPreview } from "@/components/canvas/canvas-project-card";
import { RelativeTime } from "@/components/ui/product/relative-time";
import { curatedInspirations, inspirationSourceOf, inspirationSources } from "@/lib/inspirations/catalog";
import { useSkillLibraryAccess } from "@/lib/skill-access";
import { workspacePath } from "@/lib/workspace-routes";
import { useUserStore } from "@/stores/use-user-store";
import { modeLabels } from "./creation-types";
import { useRecentCanvases } from "./creation-recent-canvases";
import { useTranslation } from "react-i18next";
import { translate } from "@/i18n";

export const creationEmptyBannerFrames = [
    {
        src: "/short-drama-styles/cyberpunk-neon.jpg",
        get caption() {
            return translate("create.empty.frameNeon");
        },
    },
    {
        src: "/short-drama-styles/suspense-noir.jpg",
        get caption() {
            return translate("create.empty.frameAlley");
        },
    },
    {
        src: "/short-drama-styles/retro-hong-kong.jpg",
        get caption() {
            return translate("create.empty.frameRooftop");
        },
    },
];

export function CreationEmptyBanner() {
    const { t } = useTranslation();
    const brandName = useAppearanceStore((state) => state.appearance.brandName);
    return (
        <div className="creation-empty-art" aria-hidden="true">
            {creationEmptyBannerFrames.map((frame, index) => (
                <figure key={frame.caption} className={`creation-empty-art-frame ${index === 1 ? "is-main" : index === 0 ? "is-back" : "is-front"}`}>
                    <img src={frame.src} alt="" />
                    <span>{frame.caption}</span>
                </figure>
            ))}
            <span className="creation-empty-art-caption">
                <span>{brandName}</span>
                {t("create.empty.bannerTagline")}
            </span>
        </div>
    );
}

export const creationEmptySuggestions: Array<{ mode: CreationMode; icon: typeof Clapperboard; title: string; hint: string; prompt: string; openLibrary?: boolean }> = [
    {
        mode: "video",
        icon: Clapperboard,
        get title() {
            return translate("create.empty.suggest.firstShotTitle");
        },
        get hint() {
            return translate("create.empty.suggest.firstShotHint");
        },
        prompt: "雨夜天台，镜头缓缓推近霓虹灯牌下的主角，她回眸看向镜头，强对比电影感布光",
    },
    {
        mode: "image",
        icon: ImageIcon,
        get title() {
            return translate("create.empty.suggest.referenceTitle");
        },
        get hint() {
            return translate("create.empty.suggest.referenceHint");
        },
        prompt: "",
        openLibrary: true,
    },
    {
        mode: "text",
        icon: FileText,
        get title() {
            return translate("create.empty.suggest.storyTitle");
        },
        get hint() {
            return translate("create.empty.suggest.storyHint");
        },
        prompt: "帮我续写一个短剧故事，先聊聊剧情走向：",
    },
    {
        mode: "video",
        icon: Blocks,
        get title() {
            return translate("create.empty.suggest.skillTitle");
        },
        get hint() {
            return translate("create.empty.suggest.skillHint");
        },
        prompt: "调用分镜技能，帮我规划这个镜头的拍摄方案：",
    },
];

type BentoSpotlightSlide = {
    id: string;
    tag: string;
    title: string;
    desc: string;
    cover: string;
    to: string;
};

const BENTO_SKILLS: Array<{ title: string; mode: CreationMode; cover: string; prompt: string }> = [
    {
        title: "人物三视图",
        mode: "image",
        cover: "/skill-covers/character-choice.webp",
        prompt: "生成角色三视图（正、侧、背同尺度全身设定与头肩特写），人物身份特征保持一致：",
    },
    {
        title: "分镜九宫格",
        mode: "image",
        cover: "/skill-covers/shot-board.webp",
        prompt: "生成同一场景的多机位分镜九宫格，冻结动作只改变镜头方位、高度和景别：",
    },
    {
        title: "商品卖点",
        mode: "image",
        cover: "/skill-covers/product-opening.webp",
        prompt: "围绕商品核心卖点设计高质感主图套系与光影氛围：",
    },
    {
        title: "短剧叙事",
        mode: "text",
        cover: "/skill-covers/series-pitch.webp",
        prompt: "帮我策划一个短剧故事大纲并拆分第 1 集的分场与核心冲突：",
    },
];

export function CreationEmptySuggest({ onStartPrompt, onOpenLibrary, onRequireLogin }: { onStartPrompt: (mode: CreationMode, prompt: string) => void; onOpenLibrary: () => void; onRequireLogin?: () => void }) {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const reducedMotion = useReducedMotion();
    const features = useUserStore((state) => state.features);
    const canUseSkills = useSkillLibraryAccess();
    const { userId, sessionHydrated, canvasHydrated, recentProjects, creating, preload, createCanvas } = useRecentCanvases(onRequireLogin || onOpenLibrary);

    const slides = useMemo<BentoSpotlightSlide[]>(() => {
        const list: BentoSpotlightSlide[] = [];
        if (features.shortDramaEnabled) {
            list.push({
                id: "drama",
                tag: "短剧制作工作台",
                title: "一站成片 · 从小说到成片",
                desc: "智能分段 · 造型锁定 · 精修画布与剪映导出",
                cover: "/short-drama-styles/space-opera.jpg",
                to: "/projects",
            });
        }
        list.push({
            id: "canvas",
            tag: "自由无限画布",
            title: "节点编排 · 视频复刻与预演",
            desc: "多模型串联 · 3D 导演台 · 姿势库与小影协作",
            cover: "/short-drama-styles/cyberpunk-neon.jpg",
            to: "/canvas",
        });
        if (features.ecommerceEnabled) {
            list.push({
                id: "ecommerce",
                tag: "电商视觉 Agent",
                title: "商品卖点 · 多平台成套出图",
                desc: "跨平台风格适配 · 主图精修与详情短片",
                cover: "/short-drama-styles/retro-hong-kong.jpg",
                to: "/ecommerce",
            });
        }
        return list;
    }, [features.ecommerceEnabled, features.shortDramaEnabled]);

    const [slideIndex, setSlideIndex] = useState(0);
    const activeSlide = slides[slideIndex % slides.length] || slides[0];

    useEffect(() => {
        if (reducedMotion || slides.length <= 1) return;
        const timer = window.setInterval(() => {
            setSlideIndex((current) => (current + 1) % slides.length);
        }, 5600);
        return () => window.clearInterval(timer);
    }, [reducedMotion, slides.length]);

    const latestCanvas = recentProjects[0];
    const [recentPopoverOpen, setRecentPopoverOpen] = useState(false);

    const studioTiles = useMemo(() => {
        const tiles: Array<{ id: string; title: string; subtitle: string; cover: string; to: string }> = [];
        if (features.shortDramaEnabled) {
            tiles.push({
                id: "projects",
                title: "短剧制作",
                subtitle: "精修画布与 3D 导演台",
                cover: "/skill-covers/continuity-board.webp",
                to: "/projects",
            });
        }
        if (features.videoWorkbenchEnabled) {
            tiles.push({
                id: "video-workbench",
                title: "视频工作台",
                subtitle: "首尾帧与参考片段生成",
                cover: "/skill-covers/prompt-timeline.webp",
                to: "/toolbox/video",
            });
        }
        if (features.imageWorkbenchEnabled) {
            tiles.push({
                id: "image-workbench",
                title: "图片工作台",
                subtitle: "预设构图与批量出图",
                cover: "/skill-covers/comparison-sheet.webp",
                to: "/toolbox/image",
            });
        }
        if (features.ecommerceEnabled) {
            tiles.push({
                id: "ecommerce",
                title: "电商 Agent",
                subtitle: "商品卖点与主图套系",
                cover: "/skill-covers/reference-frames.webp",
                to: "/ecommerce",
            });
        }
        tiles.push({
            id: "assets",
            title: "资产库",
            subtitle: "素材管理 · Eagle 与团队共享",
            cover: "/skill-covers/dialogue-tracks.webp",
            to: "/assets",
        });
        if (features.taskCenterEnabled) {
            tiles.push({
                id: "tasks",
                title: "创作历史",
                subtitle: "生成记录与任务队列",
                cover: "/skill-covers/edit-points.webp",
                to: "/tasks",
            });
        }
        return tiles.slice(0, 4);
    }, [features.ecommerceEnabled, features.imageWorkbenchEnabled, features.shortDramaEnabled, features.taskCenterEnabled, features.videoWorkbenchEnabled]);

    const recentPopoverContent = recentProjects.length ? (
        <div className="creation-recent-popover-list">
            <div className="creation-recent-popover-head">
                <span>{t("create.recent.title")}</span>
                <Link to={workspacePath("/canvas")} onClick={() => setRecentPopoverOpen(false)}>
                    {t("create.recent.viewAll")}
                </Link>
            </div>
            {recentProjects.map((project) => (
                <Link key={project.id} to={workspacePath(`/canvas/${project.id}`)} className="creation-recent-popover-item" onPointerEnter={preload} onClick={() => setRecentPopoverOpen(false)}>
                    <span className="creation-recent-popover-thumb">
                        <ProjectPreview project={{ id: project.id, nodes: project.previewNodes }} preferLatestImage />
                    </span>
                    <span className="creation-recent-popover-copy">
                        <strong>{project.title || t("create.recent.untitledCanvas")}</strong>
                        <small>
                            {t("create.recent.nodeCount", { count: project.nodeCount })} · <RelativeTime value={project.updatedAt} />
                        </small>
                    </span>
                </Link>
            ))}
        </div>
    ) : null;

    return (
        <section className="creation-studio-bento" aria-label={t("create.empty.suggestLabel")}>
            {/* Left: Flagship Workflow Carousel */}
            {activeSlide ? (
                <div className="creation-bento-spotlight">
                    <img className="creation-bento-spotlight-bg" src={activeSlide.cover} alt="" aria-hidden="true" />
                    <div className="creation-bento-spotlight-glaze" aria-hidden="true" />
                    <div className="creation-bento-spotlight-copy">
                        <span className="creation-bento-spotlight-tag">{activeSlide.tag}</span>
                        <h3>{activeSlide.title}</h3>
                        <p>{activeSlide.desc}</p>
                    </div>
                    <div className="creation-bento-spotlight-footer">
                        <div className="creation-bento-dots" role="tablist" aria-label="特色工坊切换">
                            {slides.map((slide, index) => (
                                <button
                                    key={slide.id}
                                    type="button"
                                    role="tab"
                                    aria-selected={index === slideIndex % slides.length}
                                    aria-label={slide.tag}
                                    className={index === slideIndex % slides.length ? "is-active" : undefined}
                                    onClick={() => setSlideIndex(index)}
                                />
                            ))}
                        </div>
                        <button type="button" className="creation-bento-spotlight-cta" onClick={() => navigate(workspacePath(activeSlide.to))}>
                            <span>立即进入</span>
                            <ArrowRight aria-hidden="true" />
                        </button>
                    </div>
                </div>
            ) : null}

            {/* Middle: Featured Skills 2x2 */}
            <div className="creation-bento-skills">
                <header className="creation-bento-skills-head">
                    <h3>创作技能</h3>
                    {canUseSkills ? (
                        <Link to={workspacePath("/skills")} className="creation-bento-skills-more">
                            全部技能 &gt;
                        </Link>
                    ) : null}
                </header>
                <div className="creation-bento-skills-grid">
                    {BENTO_SKILLS.map((skill) => (
                        <button key={skill.title} type="button" className="creation-bento-skill-item" onClick={() => onStartPrompt(skill.mode, skill.prompt)}>
                            <img src={skill.cover} alt="" loading="lazy" />
                            <span>{skill.title}</span>
                        </button>
                    ))}
                </div>
            </div>

            {/* Right: 3x2 Studio Matrix (Create Canvas + Recent Canvas + 4 Real Modules) */}
            <div className="creation-bento-matrix">
                <button type="button" className="creation-bento-tile" disabled={!sessionHydrated || !canvasHydrated || creating} onClick={() => void createCanvas()} onPointerEnter={preload} onFocus={preload}>
                    <span className="creation-bento-tile-thumb is-create">
                        <Plus aria-hidden="true" />
                    </span>
                    <span className="creation-bento-tile-copy">
                        <strong>{creating ? t("create.recent.creating") : "新建自由画布"}</strong>
                        <small>{t("create.recent.fromBlank")}</small>
                    </span>
                </button>

                {latestCanvas ? (
                    <Popover
                        open={recentPopoverOpen}
                        onOpenChange={setRecentPopoverOpen}
                        trigger="hover"
                        placement="bottom"
                        arrow={false}
                        classNames={{ root: "creation-control-popover", container: "creation-control-popover-surface", content: "creation-control-popover-content" }}
                        content={recentPopoverContent}
                    >
                        <Link to={workspacePath(`/canvas/${latestCanvas.id}`)} className="creation-bento-tile" onPointerEnter={preload} onFocus={preload} title={latestCanvas.title}>
                            <span className="creation-bento-tile-thumb">
                                <ProjectPreview project={{ id: latestCanvas.id, nodes: latestCanvas.previewNodes }} preferLatestImage />
                            </span>
                            <span className="creation-bento-tile-copy">
                                <strong>{latestCanvas.title || t("create.recent.untitledCanvas")}</strong>
                                <small>
                                    {t("create.recent.nodeCount", { count: latestCanvas.nodeCount })} · <RelativeTime value={latestCanvas.updatedAt} />
                                </small>
                            </span>
                        </Link>
                    </Popover>
                ) : (
                    <button type="button" className="creation-bento-tile" onClick={() => (userId ? navigate(workspacePath("/canvas")) : onRequireLogin?.())} onPointerEnter={preload}>
                        <span className="creation-bento-tile-thumb is-icon">
                            <FolderOpen aria-hidden="true" />
                        </span>
                        <span className="creation-bento-tile-copy">
                            <strong>{t("create.recent.title")}</strong>
                            <small>{userId ? "查看画布库" : "登录后同步云端画布"}</small>
                        </span>
                    </button>
                )}

                {studioTiles.map((tile) => (
                    <Link key={tile.id} to={workspacePath(tile.to)} className="creation-bento-tile">
                        <span className="creation-bento-tile-thumb">
                            <img src={tile.cover} alt="" loading="lazy" />
                        </span>
                        <span className="creation-bento-tile-copy">
                            <strong>{tile.title}</strong>
                            <small>{tile.subtitle}</small>
                        </span>
                    </Link>
                ))}
            </div>
        </section>
    );
}

/**
 * 精选灵感直接读灵感广场的同一份公开作品（同一个 queryKey，命中缓存，不复制数据、不转存媒体）。
 * 点开画布作品使用原作品弹窗；缺少图片作品时复用单次创作图片灵感及使用提示词操作。
 */
export function CreationFeaturedWorks({ showHeading = true, creationMode, onUseInspiration }: { showHeading?: boolean; creationMode?: CreationMode; onUseInspiration?: (item: CreationInspiration) => void }) {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const [unavailable, setUnavailable] = useState<ReadonlySet<string>>(() => new Set());
    const [activeTemplateUuid, setActiveTemplateUuid] = useState<string>();
    const [shuffleSeed] = useState(() => Math.floor(Math.random() * 0x100000000));
    const fetchGallery = useLibTVGalleryFetcher();
    const loadMoreRef = useRef<HTMLDivElement>(null);
    const { data, isLoading, isError, error, refetch, isFetching, fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError } = useInfiniteQuery(libTVGalleryInfiniteQuery({ keyword: "" }, fetchGallery));

    const allItems = useMemo(() => shuffleLibTVGalleryPages(data?.pages ?? [], shuffleSeed), [data?.pages, shuffleSeed]);
    const items = useMemo(() => allItems.filter((item) => !unavailable.has(item.templateUuid) && (!(creationMode === "image" || creationMode === "video") || item.mediaType === creationMode)), [allItems, creationMode, unavailable]);
    const useImageFallback = !isLoading && creationMode === "image" && items.length === 0;

    useEffect(() => {
        const target = loadMoreRef.current;
        if (!target || useImageFallback || !hasNextPage || isFetching || isError || activeTemplateUuid || typeof IntersectionObserver === "undefined") return;
        let requested = false;
        const observer = new IntersectionObserver(
            (entries) => {
                if (requested || !entries.some((entry) => entry.isIntersecting)) return;
                requested = true;
                void fetchNextPage({ cancelRefetch: false });
            },
            { root: target.closest(".creation-home-scroll, .creation-empty-workspace"), rootMargin: "0px 0px 240px 0px" },
        );
        observer.observe(target);
        return () => observer.disconnect();
    }, [activeTemplateUuid, fetchNextPage, hasNextPage, isError, isFetching, allItems.length, creationMode, items.length, useImageFallback]);
    return (
        <section className="creation-featured-works" aria-label="精选灵感">
            {showHeading ? (
                <div className="creation-featured-heading">
                    <div>
                        <h2 id="creation-featured-title">{t("create.empty.featuredTitle")}</h2>
                    </div>
                </div>
            ) : null}

            {useImageFallback ? (
                <InspirationHall embedded creationMode="image" onUse={onUseInspiration ?? ((item) => navigate("/create", { state: { inspirationMode: item.mode, inspirationPrompt: fillablePrompt(item) } }))} />
            ) : isError && !isFetchNextPageError ? (
                <Alert
                    type="error"
                    showIcon
                    message="暂时读不到灵感广场的作品"
                    description={error instanceof Error ? error.message : "请求出错"}
                    action={
                        <Button size="small" loading={isFetching} onClick={() => void refetch()}>
                            重试
                        </Button>
                    }
                />
            ) : isLoading ? (
                <div className="libtv-gallery-grid" aria-busy="true">
                    {[0, 1, 2].map((key) => (
                        <span key={key} className="libtv-gallery-cover" />
                    ))}
                </div>
            ) : items.length === 0 ? (
                <p className="creation-featured-empty">{hasNextPage ? "当前批次暂无匹配作品，下滑继续查找。" : creationMode === "image" ? "暂无图片画布灵感。" : creationMode === "video" ? "暂无视频画布灵感。" : "灵感广场现在还没有公开作品。"}</p>
            ) : (
                <div className="creation-featured-layout">
                    {items.map((item, index) => (
                        <LibTVGalleryCard
                            key={item.templateUuid}
                            item={item}
                            priority={index < 4}
                            featured
                            hero={index === 0}
                            onUnavailable={() => setUnavailable((current) => new Set(current).add(item.templateUuid))}
                            onClick={() => setActiveTemplateUuid(item.templateUuid)}
                        />
                    ))}
                </div>
            )}

            {!isLoading && !useImageFallback && (allItems.length > 0 || hasNextPage) && (
                <div ref={loadMoreRef} className="creation-inspiration-load-status" role="status" aria-live="polite">
                    {isFetchNextPageError ? (
                        <>
                            <span>下一批灵感加载失败</span>
                            <Button size="small" icon={<RotateCw size={14} />} loading={isFetchingNextPage} disabled={isFetching} onClick={() => void fetchNextPage({ cancelRefetch: false })}>
                                重试
                            </Button>
                        </>
                    ) : isFetchingNextPage ? (
                        <>
                            <Spin size="small" />
                            <span>正在加载更多灵感…</span>
                        </>
                    ) : !hasNextPage ? (
                        <span>已展示全部 {items.length} 个作品</span>
                    ) : (
                        <Button size="small" disabled={isFetching} onClick={() => void fetchNextPage({ cancelRefetch: false })}>
                            加载更多
                        </Button>
                    )}
                </div>
            )}

            <LibTVWorkDetailDialog templateUuid={activeTemplateUuid} onClose={() => setActiveTemplateUuid(undefined)} />
        </section>
    );
}

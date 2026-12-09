// 创作页空态：横幅、推荐提示词与精选作品。

import { useAppearanceStore } from "@/stores/use-appearance-store";
import type { CreationMode } from "./creation-assets";
import { ArrowRight, ArrowUp, ChevronDown, Clapperboard, FileText, Image as ImageIcon, Blocks, Bookmark, FolderOpen, Plus } from "lucide-react";
import { Button, Popover } from "antd";
import { useMemo, useState } from "react";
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

const QUICK_SKILLS: Array<{ title: string; mode: CreationMode; cover: string; prompt: string }> = [
    {
        title: "角色三视图",
        mode: "image",
        cover: "/skill-covers/character-choice.webp",
        prompt: "生成角色三视图（正、侧、背同尺度全身设定与头肩特写），人物身份特征保持一致：",
    },
    {
        title: "九宫格分镜",
        mode: "image",
        cover: "/skill-covers/shot-board.webp",
        prompt: "生成同一场景的多机位分镜九宫格，冻结动作只改变镜头方位、高度和景别：",
    },
    {
        title: "商品主图",
        mode: "image",
        cover: "/skill-covers/product-opening.webp",
        prompt: "围绕商品核心卖点设计高质感主图套系与光影氛围：",
    },
    {
        title: "故事大纲",
        mode: "text",
        cover: "/skill-covers/series-pitch.webp",
        prompt: "帮我策划一个短剧故事大纲并拆分第 1 集的分场与核心冲突：",
    },
];

export function CreationEmptySuggest({ onStartPrompt, onOpenLibrary, onRequireLogin }: { onStartPrompt: (mode: CreationMode, prompt: string) => void; onOpenLibrary: () => void; onRequireLogin?: () => void }) {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const canUseSkills = useSkillLibraryAccess();
    const { userId, sessionHydrated, canvasHydrated, recentProjects, creating, preload, createCanvas } = useRecentCanvases(onRequireLogin || onOpenLibrary);

    const latestCanvas = recentProjects[0];
    const [recentPopoverOpen, setRecentPopoverOpen] = useState(false);

    const recentPopoverContent = useMemo(
        () =>
            recentProjects.length ? (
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
            ) : null,
        [preload, recentProjects, t],
    );

    return (
        <nav className="creation-quick-bar" aria-label={t("create.empty.suggestLabel")}>
            <div className="creation-quick-group">
                <button type="button" className="creation-quick-pill is-primary" disabled={!sessionHydrated || !canvasHydrated || creating} onClick={() => void createCanvas()} onPointerEnter={preload} onFocus={preload}>
                    <span className="creation-quick-thumb is-plus" aria-hidden="true">
                        <Plus size={13} strokeWidth={2.3} />
                    </span>
                    <span>{creating ? t("create.recent.creating") : "新建画布"}</span>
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
                        <Link to={workspacePath(`/canvas/${latestCanvas.id}`)} className="creation-quick-pill is-recent" onPointerEnter={preload} onFocus={preload} title={`继续编辑：${latestCanvas.title}`}>
                            <span className="creation-quick-thumb" aria-hidden="true">
                                <ProjectPreview project={{ id: latestCanvas.id, nodes: latestCanvas.previewNodes }} preferLatestImage />
                            </span>
                            <span>{latestCanvas.title || t("create.recent.untitledCanvas")}</span>
                            <ChevronDown size={12} aria-hidden="true" />
                        </Link>
                    </Popover>
                ) : (
                    <button type="button" className="creation-quick-pill" onClick={() => (userId ? navigate(workspacePath("/canvas")) : onRequireLogin?.())} onPointerEnter={preload}>
                        <span className="creation-quick-thumb is-icon" aria-hidden="true">
                            <FolderOpen size={13} strokeWidth={1.9} />
                        </span>
                        <span>{t("create.recent.title")}</span>
                    </button>
                )}
            </div>
            {canUseSkills ? (
                <Link to={workspacePath("/skills")} className="creation-quick-link">
                    <span>更多技能</span>
                    <ArrowRight size={14} aria-hidden="true" />
                </Link>
            ) : null}
            <div className="creation-quick-skills">
                {QUICK_SKILLS.map((skill) => (
                    <button key={skill.title} type="button" className="creation-quick-skill" onClick={() => onStartPrompt(skill.mode, skill.prompt)}>
                        <span className="creation-quick-skill-cover">
                            <img src={skill.cover} alt="" width={640} height={360} loading="lazy" decoding="async" />
                        </span>
                        <span className="creation-quick-skill-caption">
                            <span>{skill.title}</span>
                            <ArrowRight size={14} aria-hidden="true" />
                        </span>
                    </button>
                ))}
            </div>
        </nav>
    );
}

export function CreationFeaturedWorks({ onStartPrompt }: { onStartPrompt: (mode: CreationMode, prompt: string) => void }) {
    const { t } = useTranslation();
    const [filter, setFilter] = useState<"all" | CreationMode>("all");
    const [limit, setLimit] = useState(12);
    const filtered = curatedInspirations.filter((item) => filter === "all" || item.mode === filter);
    // 只列出真正用到的外部来源；原创条目不写来源声明。
    const declaredSources = Array.from(new Set(curatedInspirations.map((item) => item.sourceId ?? "original")))
        .map((id) => inspirationSources[id])
        .filter((source) => source.notice);
    return (
        <section className="creation-featured-works" aria-labelledby="creation-featured-title">
            <div className="creation-featured-heading">
                <div>
                    <h2 id="creation-featured-title">{t("create.empty.featuredTitle")}</h2>
                </div>
                <p>{t("create.empty.featuredSummary", { count: curatedInspirations.length })}</p>
            </div>
            <div className="creation-inspiration-filters" role="group" aria-label={t("create.empty.filterLabel")}>
                {(["all", "video", "image", "text"] as const).map((value) => (
                    <button
                        key={value}
                        type="button"
                        aria-pressed={filter === value}
                        onClick={() => {
                            setFilter(value);
                            setLimit(12);
                        }}
                    >
                        {value === "all" ? t("create.empty.allInspirations") : modeLabels[value]}
                        <span>{curatedInspirations.filter((item) => value === "all" || item.mode === value).length}</span>
                    </button>
                ))}
            </div>
            <div className="creation-featured-layout">
                {filtered.slice(0, limit).map((item, index) => (
                    <button key={item.title} type="button" className={`product-collection-card creation-featured-card ${index === 0 ? "is-featured-hero" : ""}`} onClick={() => onStartPrompt(item.mode, item.prompt)}>
                        <span className="creation-featured-media">
                            <img src={item.image} alt="" loading="lazy" />
                            <span className="creation-inspiration-overlay">
                                <ArrowUp />
                                {t("create.inspiration.useIdea")}
                            </span>
                        </span>
                        <span className="creation-featured-copy">
                            <strong>{item.title}</strong>
                            <span>{item.description}</span>
                            <em>
                                <Bookmark />
                                {inspirationSourceOf(item).label} · {modeLabels[item.mode]}
                            </em>
                        </span>
                    </button>
                ))}
            </div>
            <footer className="creation-inspiration-footer">
                {limit < filtered.length ? (
                    <Button onClick={() => setLimit((count) => count + 12)}>
                        {t("create.empty.showMore")}
                        <ChevronDown />
                    </Button>
                ) : (
                    <span>{t("create.empty.allShown", { count: filtered.length })}</span>
                )}
                <details>
                    <summary>{t("create.empty.sourcesSummary")}</summary>
                    {declaredSources.map((source) => (
                        <div key={source.name ?? source.label}>
                            <p>{source.notice}</p>
                            {source.repository ? (
                                <a href={source.repository} target="_blank" rel="noreferrer">
                                    {source.name} · {source.license}
                                </a>
                            ) : null}
                        </div>
                    ))}
                </details>
            </footer>
        </section>
    );
}

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Check, ChevronRight, Eye, Gift, LoaderCircle, Maximize2, MessageCircleHeart, MessageSquareQuote, MessageSquareText, Minimize2, Palette, RotateCcw, Search, Shirt, Sparkles, Store } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";

import { AGENT_PET_TONE_ICONS, AgentPetGazeTag, agentPetThemeVars } from "@/components/canvas/agent-pet-picker";
import { AgentPetSprite } from "@/components/canvas/agent-pet-sprite";
import { AgentOrb } from "@/components/ui/agent-orb";
import { Switch } from "@/components/ui/base/switch";
import { agentPetCatalogQueryKey, useApplyAgentPet } from "@/hooks/use-active-agent-pet";
import type { CanvasTheme } from "@/lib/canvas-theme";
import { AGENT_PET_ASPECT, AGENT_PET_SIZE_OPTIONS } from "@/lib/canvas/agent-pet";
import { AGENT_SKINS, type AgentSkin } from "@/lib/canvas/agent-skin";
import { agentPetGreeting, agentPetPersona } from "@/lib/canvas/agent-pet-lines";
import { AGENT_PET_SEARCH_THRESHOLD, AGENT_PET_TONE_LABELS, matchesAgentPetQuery } from "@/lib/canvas/agent-pet-store";
import { agentPetPreviewURL, agentPetSpritesheetURL, getAgentPetCatalog, type AgentPet } from "@/services/api/agent-pets";
import { useAgentPetPrefsStore } from "@/stores/use-agent-pet-prefs-store";
import { useEffectiveCanvasAppearance } from "@/stores/use-appearance-preferences-store";
import { useUserStore } from "@/stores/use-user-store";
import "./agent-pet-store.css";

const MENU_WIDTH = 276;
const MENU_MARGIN = 12;
const HERO_HEIGHT = 56;
const TILE_HEIGHT = 46;
const ITEM_SELECTOR = "[data-agent-pet-menu-item]:not(:disabled)";

const SKIN_SWATCHES: Record<AgentSkin, string> = {
    auto: "conic-gradient(from 135deg, #60a5fa, #a78bfa, #f472b6, #fbbf24, #60a5fa)",
    cloud: "linear-gradient(135deg, #38bdf8, #bae6fd)",
    paper: "linear-gradient(135deg, #d97706, #fde68a)",
    terminal: "linear-gradient(135deg, #10b981, #064e3b)",
    aurora: "linear-gradient(135deg, #8b5cf6, #312e81)",
    site: "linear-gradient(135deg, #18181b 50%, #e4e4e7 50%)",
};

export type AgentPetMenuPoint = { x: number; y: number };

type AgentPetContextMenuProps = {
    theme: CanvasTheme;
    /** 打开位置：右键时是光标，键盘打开时是入口中心。 */
    point: AgentPetMenuPoint;
    /** 当前形象；null 表示站点默认形象。 */
    pet: AgentPet | null;
    agentName: string;
    /** 正在显示宠物形象（未收起）：显示大小。 */
    petShown: boolean;
    collapsed: boolean;
    approvalPending: boolean;
    onOpenAgent: () => void;
    onOpenStore: () => void;
    onSpeak?: () => void;
    onToggleCollapsed: () => void;
    /** restoreFocus 为 true 时焦点回到入口（Esc、执行完命令）；点到外面关闭时不抢焦点。 */
    onClose: (restoreFocus: boolean) => void;
};

/**
 * 智能体入口的右键菜单：顶部是当前形象的名片（说话风格配色、台词），下面是常用操作、大小、头顶气泡和收起。
 * 在光标处打开，靠近屏幕边缘时向内翻转；点外面、按 Esc、窗口尺寸变化或失焦时关闭；方向键在各项之间移动。
 */
export function AgentPetContextMenu({ theme, point, pet, agentName, petShown, collapsed, approvalPending, onOpenAgent, onOpenStore, onSpeak, onToggleCollapsed, onClose }: AgentPetContextMenuProps) {
    const element = useRef<HTMLDivElement>(null);
    const reducedMotion = Boolean(useReducedMotion());
    const userId = useUserStore((state) => state.user?.id || "");
    const [view, setView] = useState<"main" | "pets">("main");
    const size = useAgentPetPrefsStore((state) => state.size);
    const setSize = useAgentPetPrefsStore((state) => state.setSize);
    const chatter = useAgentPetPrefsStore((state) => state.chatter);
    const setChatter = useAgentPetPrefsStore((state) => state.setChatter);
    const skin = useAgentPetPrefsStore((state) => state.skin);
    const setSkin = useAgentPetPrefsStore((state) => state.setSkin);

    useEffect(() => {
        // 捕获阶段监听：入口自己的指针处理会阻止冒泡，点回形象身上也要能关菜单。
        const closeOutside = (event: PointerEvent) => {
            if (event.target instanceof Node && element.current?.contains(event.target)) return;
            onClose(false);
        };
        const closeQuietly = () => onClose(false);
        window.addEventListener("pointerdown", closeOutside, true);
        window.addEventListener("resize", closeQuietly);
        window.addEventListener("blur", closeQuietly);
        return () => {
            window.removeEventListener("pointerdown", closeOutside, true);
            window.removeEventListener("resize", closeQuietly);
            window.removeEventListener("blur", closeQuietly);
        };
    }, [onClose]);

    // 打开和切换子菜单后聚焦当前形象或第一项，键盘可以直接移动。菜单是 fixed，聚焦只滚动菜单自身。
    useEffect(() => {
        const root = element.current;
        (root?.querySelector<HTMLElement>(`${ITEM_SELECTOR}[aria-current="true"]`) ?? root?.querySelector<HTMLElement>(ITEM_SELECTOR))?.focus();
    }, [view]);

    const run = (action: () => void) => {
        onClose(true);
        action();
    };

    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            if (view === "pets") setView("main");
            else onClose(true);
            return;
        }
        const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
        const items = [...(element.current?.querySelectorAll<HTMLElement>(ITEM_SELECTOR) ?? [])];
        if (!items.length || (step === undefined && event.key !== "Home" && event.key !== "End")) return;
        event.preventDefault();
        event.stopPropagation();
        const current = items.indexOf(document.activeElement as HTMLElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (current + (step ?? 0) + items.length) % items.length;
        items[next]?.focus();
    };
    // Tab 移出菜单时关闭，焦点留在用户去的地方。
    const onBlur = (event: FocusEvent<HTMLDivElement>) => {
        if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) onClose(false);
    };

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.max(MENU_MARGIN, Math.min(point.x + MENU_WIDTH + MENU_MARGIN <= vw ? point.x + 4 : point.x - MENU_WIDTH - 4, vw - MENU_WIDTH - MENU_MARGIN));
    // 入口通常在右下角：下方放不下就从光标往上展开，子菜单变长时继续往上长。
    const upward = point.y > vh / 2;
    const placement: CSSProperties = upward ? { bottom: vh - point.y + 4, maxHeight: point.y - 4 - MENU_MARGIN } : { top: point.y + 4, maxHeight: vh - point.y - 4 - MENU_MARGIN };
    const tone = pet?.tone || "gentle";

    const actionCount = 1 + (onSpeak ? 1 : 0) + (userId ? 2 : 0);

    return (
        <div
            ref={element}
            role="group"
            aria-label="智能体形象菜单"
            className="agent-pet-menu-popover agent-pet-toned fixed z-[var(--z-popover)] flex flex-col overflow-hidden"
            data-tone={pet ? tone : undefined}
            style={
                {
                    left,
                    width: MENU_WIDTH,
                    ...placement,
                    ...agentPetThemeVars(theme),
                    background: theme.spatial.elevated,
                    borderColor: theme.toolbar.border,
                    color: theme.node.text,
                    "--menu-hover": theme.toolbar.itemHover,
                    "--tw-ring-color": theme.node.muted,
                } as CSSProperties
            }
            data-canvas-no-zoom
            data-canvas-wheel-scroll
            onContextMenu={(event) => event.preventDefault()}
            onPointerDown={(event) => event.stopPropagation()}
            onKeyDown={onKeyDown}
            onBlur={onBlur}
        >
            <div className="thin-scrollbar min-h-0 overflow-y-auto overscroll-contain">
                {view === "pets" ? (
                    <PetList theme={theme} userId={userId} reducedMotion={reducedMotion} onBack={() => setView("main")} onOpenStore={() => run(onOpenStore)} onDone={() => onClose(true)} />
                ) : (
                    <>
                        <Hero pet={pet} agentName={agentName} collapsed={collapsed} reducedMotion={reducedMotion} theme={theme} />
                        <div className={`agent-pet-menu-actions is-cols-${actionCount === 3 ? 3 : actionCount === 1 ? 1 : 2}`}>
                            <QuickTile icon={<MessageSquareText />} label="打开助手" onClick={() => run(onOpenAgent)} />
                            {onSpeak ? <QuickTile icon={<MessageSquareQuote />} label="说句话" disabled={approvalPending} onClick={() => run(onSpeak)} /> : null}
                            {userId ? (
                                <>
                                    <QuickTile icon={<Shirt />} label="换形象" onClick={() => setView("pets")} />
                                    <QuickTile icon={<Store />} label="形象商店" onClick={() => run(onOpenStore)} />
                                </>
                            ) : null}
                        </div>
                        {petShown ? (
                            <>
                                <MenuDivider theme={theme} />
                                <div className="agent-pet-section-label">形象大小</div>
                                <div className="agent-pet-menu-segmented" role="group" aria-label="形象大小">
                                    {AGENT_PET_SIZE_OPTIONS.map((option) => (
                                        <button
                                            key={option.id}
                                            type="button"
                                            data-agent-pet-menu-item
                                            aria-pressed={size === option.id}
                                            title={option.height ? `${option.height}px 高（画布内可能缩小）` : "跟随站点设置，空间不足时缩小"}
                                            onClick={() => setSize(option.id)}
                                        >
                                            <span>{option.label}</span>
                                            <small>{option.height ? `${option.height}` : "自动"}</small>
                                        </button>
                                    ))}
                                </div>
                                {onSpeak ? (
                                    <label className="agent-pet-toggle-row">
                                        <MessageCircleHeart className="size-4 shrink-0 opacity-70" aria-hidden="true" />
                                        <span className="min-w-0 flex-1">
                                            <span className="agent-pet-toggle-title">头顶气泡</span>
                                            <span className="agent-pet-toggle-sub">{chatter ? "主动提醒与灵感" : "仅提示待审批"}</span>
                                        </span>
                                        <Switch size="sm" checked={chatter} onChange={setChatter} aria-label="头顶气泡" data-agent-pet-menu-item />
                                    </label>
                                ) : null}
                            </>
                        ) : null}
                        <MenuDivider theme={theme} />
                        <div className="agent-pet-section-label">
                            <Palette className="size-3.5" aria-hidden />
                            <span>对话皮肤</span>
                        </div>
                        <div className="agent-pet-skin-grid" role="group" aria-label="对话皮肤">
                            {AGENT_SKINS.map((option) => {
                                const selected = skin === option.id;
                                return (
                                    <button key={option.id} type="button" data-agent-pet-menu-item aria-pressed={selected} title={option.detail} onClick={() => setSkin(option.id)}>
                                        <i style={{ background: SKIN_SWATCHES[option.id] }} aria-hidden />
                                        <span>{option.label}</span>
                                    </button>
                                );
                            })}
                        </div>
                        {!pet ? (
                            <>
                                <MenuDivider theme={theme} />
                                <MenuItem theme={theme} icon={collapsed ? <Maximize2 /> : <Minimize2 />} label={collapsed ? "展开形象" : "收起形象"} trailing={collapsed ? "恢复完整立绘" : "收为小圆球"} onClick={() => run(onToggleCollapsed)} />
                            </>
                        ) : null}
                    </>
                )}
            </div>
        </div>
    );
}

/** 菜单头部的形象名片：展示真实形象预览、名字与精炼状态。 */
function Hero({ pet, agentName, collapsed, reducedMotion, theme }: { pet: AgentPet | null; agentName: string; collapsed: boolean; reducedMotion: boolean; theme: CanvasTheme }) {
    const appearance = useEffectiveCanvasAppearance();
    if (!pet) {
        const useMascotPoster = appearance.avatarType === "bundle" && !appearance.avatarBundleResourceId;
        return (
            <div className="agent-pet-menu-hero is-default">
                <span className="agent-pet-menu-avatar">
                    {useMascotPoster ? (
                        <img src="/doll/mascot-idle.webp" alt="" aria-hidden="true" draggable={false} />
                    ) : appearance.avatarType === "orb" ? (
                        <AgentOrb state="idle" size={28} color="#7164f6" />
                    ) : (
                        <Sparkles className="size-4" aria-hidden="true" />
                    )}
                </span>
                <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                        <span className="truncate text-[13px] font-semibold">{agentName}</span>
                        <span className="agent-pet-menu-pill">{collapsed ? "已收起" : "默认"}</span>
                    </span>
                    <span className="mt-0.5 block truncate text-[11px]" style={{ color: theme.node.muted }}>
                        {collapsed ? "展开后恢复完整助手形象" : "右键或前往商店可切换专属形象"}
                    </span>
                </span>
            </div>
        );
    }
    const tone = pet.tone || "gentle";
    const ToneIcon = AGENT_PET_TONE_ICONS[tone];
    const quote = pet.lines[0] || agentPetGreeting(agentPetPersona(pet), new Date()).text;
    return (
        <div className="agent-pet-menu-hero agent-pet-stage">
            <AgentPetSprite
                src={agentPetSpritesheetURL(pet)}
                version={pet.spriteVersion}
                state="idle"
                stateRows={pet.stateRows}
                width={Math.round(HERO_HEIGHT * AGENT_PET_ASPECT)}
                height={HERO_HEIGHT}
                paused={reducedMotion}
                reducedMotion={reducedMotion}
                pixelated={pet.pixelated}
                lookAtPointer={false}
            />
            <span className="min-w-0 flex-1 pb-0.5">
                {/* 名字长时标签换到下一行，不把名字挤成省略号。 */}
                <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                    <span className="min-w-0 max-w-full truncate text-sm font-semibold">{pet.name}</span>
                    <span className="agent-pet-tag" data-kind="tone">
                        <ToneIcon aria-hidden="true" />
                        {AGENT_PET_TONE_LABELS[tone]}
                    </span>
                    {pet.spriteVersion === 2 ? <AgentPetGazeTag /> : null}
                </span>
                <span className="agent-pet-menu-quote mt-1">{collapsed ? "已收起，展开后继续陪你～" : `“${quote}”`}</span>
            </span>
        </div>
    );
}

/** 「换形象」子菜单：默认形象和当前可用的形象（含累计消费已达标、选择即领取的形象），缩略图格子排列；形象多时可以搜索。 */
function PetList({ theme, userId, reducedMotion, onBack, onOpenStore, onDone }: { theme: CanvasTheme; userId: string; reducedMotion: boolean; onBack: () => void; onOpenStore: () => void; onDone: () => void }) {
    const catalog = useQuery({ queryKey: agentPetCatalogQueryKey(userId), queryFn: ({ signal }) => getAgentPetCatalog(signal), enabled: Boolean(userId) });
    const applyPet = useApplyAgentPet();
    const [busyId, setBusyId] = useState<string | null>(null);
    const [hoverId, setHoverId] = useState("");
    const [query, setQuery] = useState("");
    const selectedId = catalog.data?.selectedPetId ?? "";
    const pets = catalog.data?.pets ?? [];
    const usable = pets.filter((pet) => pet.usable);
    const locked = pets.length - usable.length;
    const searching = query.trim() !== "";
    const matched = usable.filter((pet) => matchesAgentPetQuery(pet, query));
    const grid = useRef<HTMLDivElement>(null);
    const loaded = catalog.isSuccess;
    // 列表读完时焦点还停在返回按钮上，就移到当前形象。
    useEffect(() => {
        if (!loaded || !(document.activeElement instanceof HTMLElement) || !document.activeElement.hasAttribute("data-agent-pet-menu-back")) return;
        grid.current?.querySelector<HTMLElement>('[aria-current="true"]')?.focus();
    }, [loaded]);

    const choose = async (pet: AgentPet | null) => {
        if ((pet?.id ?? "") === selectedId) {
            onDone();
            return;
        }
        setBusyId(pet?.id ?? "");
        const applied = await applyPet(pet);
        setBusyId(null);
        if (applied) onDone();
    };

    return (
        <>
            <div className="mb-1 flex items-center gap-1.5 px-1 pb-1 pt-1">
                <button
                    type="button"
                    data-agent-pet-menu-item
                    data-agent-pet-menu-back
                    onClick={onBack}
                    className="grid size-7 shrink-0 place-items-center rounded-[var(--r-md)] outline-none transition-colors hover:bg-[var(--menu-hover)] focus-visible:ring-2"
                    aria-label="返回"
                >
                    <ArrowLeft className="size-4" />
                </button>
                <span className="min-w-0">
                    <span className="block truncate font-semibold leading-5" style={{ fontSize: "var(--fs-ui)" }}>
                        换形象
                    </span>
                    <span className="block truncate leading-4" style={{ color: theme.node.muted, fontSize: "var(--fs-label)" }}>
                        {loaded ? `可用 ${usable.length + 1} 个 · 只对你自己显示` : "只对你自己显示"}
                    </span>
                </span>
            </div>
            {catalog.isPending ? (
                <div className="flex h-24 items-center justify-center gap-2" style={{ color: theme.node.muted, fontSize: "var(--fs-label)" }} role="status">
                    <LoaderCircle className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
                    正在读取形象…
                </div>
            ) : catalog.isError ? (
                <MenuItem theme={theme} icon={<RotateCcw />} label="读取失败，点此重试" onClick={() => void catalog.refetch()} />
            ) : (
                <>
                    {usable.length >= AGENT_PET_SEARCH_THRESHOLD ? (
                        <label className="agent-pet-menu-search">
                            <Search aria-hidden="true" />
                            <input
                                type="search"
                                data-agent-pet-menu-item
                                value={query}
                                placeholder="搜索形象"
                                aria-label="搜索形象"
                                onChange={(event) => setQuery(event.target.value)}
                                onKeyDown={(event) => {
                                    // 输入框里左右键和 Home / End 移动光标；有关键词时 Esc 先清空，再按一次才返回。
                                    if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") event.stopPropagation();
                                    if (event.key === "Escape" && query) {
                                        event.preventDefault();
                                        event.stopPropagation();
                                        setQuery("");
                                    }
                                }}
                            />
                        </label>
                    ) : null}
                    <div ref={grid} className="agent-pet-menu-grid">
                        {searching ? null : (
                            <button type="button" data-agent-pet-menu-item className="agent-pet-menu-pet agent-pet-toned" aria-current={!selectedId || undefined} aria-label="默认形象" disabled={busyId !== null} onClick={() => void choose(null)}>
                                <span className="agent-pet-stage" style={{ placeItems: "center" }}>
                                    {busyId === "" ? <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" /> : <Sparkles className="size-4 opacity-75" aria-hidden="true" />}
                                </span>
                                {!selectedId ? <TileMark icon={<Check />} /> : null}
                                <span>默认</span>
                            </button>
                        )}
                        {matched.map((pet) => (
                            <button
                                key={pet.id}
                                type="button"
                                data-agent-pet-menu-item
                                className="agent-pet-menu-pet agent-pet-toned"
                                data-tone={pet.tone || "gentle"}
                                aria-current={pet.id === selectedId || undefined}
                                aria-label={pet.claimable ? `${pet.name}（累计消费已达标，选择即领取）` : pet.name}
                                title={pet.claimable ? "累计消费已达标，选择即领取" : pet.description}
                                disabled={busyId !== null}
                                onPointerEnter={() => setHoverId(pet.id)}
                                onPointerLeave={() => setHoverId("")}
                                onClick={() => void choose(pet)}
                            >
                                <span className="agent-pet-stage">
                                    {busyId === pet.id ? (
                                        <LoaderCircle className="mb-3 size-4 motion-safe:animate-spin" aria-hidden="true" />
                                    ) : (
                                        <AgentPetSprite
                                            src={agentPetSpritesheetURL(pet)}
                                            preview={agentPetPreviewURL(pet)}
                                            version={pet.spriteVersion}
                                            state="idle"
                                            stateRows={pet.stateRows}
                                            width={Math.round(TILE_HEIGHT * AGENT_PET_ASPECT)}
                                            height={TILE_HEIGHT}
                                            paused={hoverId !== pet.id}
                                            reducedMotion={reducedMotion}
                                            pixelated={pet.pixelated}
                                            lookAtPointer={false}
                                            lazy
                                        />
                                    )}
                                </span>
                                {pet.id === selectedId ? <TileMark icon={<Check />} /> : pet.claimable ? <TileMark icon={<Gift />} tone="success" /> : null}
                                {pet.spriteVersion === 2 ? (
                                    <span className="agent-pet-menu-pet-gaze" title="视线：待机时会看向鼠标" aria-hidden="true">
                                        <Eye />
                                    </span>
                                ) : null}
                                <span>{pet.name}</span>
                            </button>
                        ))}
                    </div>
                    {searching && matched.length === 0 ? (
                        <p className="px-2 py-3 text-center" style={{ color: theme.node.muted, fontSize: "var(--fs-label)" }} role="status">
                            没有找到「{query.trim()}」
                        </p>
                    ) : null}
                </>
            )}
            <MenuDivider theme={theme} />
            <MenuItem theme={theme} icon={<Store />} label="去形象商店" detail={locked > 0 ? `还有 ${locked} 个形象可以购买或解锁` : "看看有没有新形象"} chevron onClick={onOpenStore} />
        </>
    );
}

function TileMark({ icon, tone = "accent" }: { icon: ReactNode; tone?: "accent" | "success" }) {
    return (
        <span
            className="agent-pet-menu-pet-mark grid size-4 place-items-center rounded-full [&_svg]:size-2.5 [&_svg]:stroke-[3]"
            style={{ background: tone === "success" ? "var(--palette-status-success)" : "var(--pet-accent)", color: "var(--pet-panel)" }}
            aria-hidden="true"
        >
            {icon}
        </span>
    );
}

function QuickTile({ icon, label, disabled = false, onClick }: { icon: ReactNode; label: string; disabled?: boolean; onClick: () => void }) {
    return (
        <button type="button" data-agent-pet-menu-item className="agent-pet-menu-action" disabled={disabled} onClick={onClick}>
            <span className="agent-pet-menu-action-icon" aria-hidden="true">
                {icon}
            </span>
            <span className="truncate">{label}</span>
        </button>
    );
}

/** 整行菜单项（收起、去商店、重试）。 */
function MenuItem({
    theme,
    icon,
    label,
    detail,
    trailing,
    chevron = false,
    disabled = false,
    onClick,
}: {
    theme: CanvasTheme;
    icon: ReactNode;
    label: string;
    detail?: string;
    trailing?: string;
    chevron?: boolean;
    disabled?: boolean;
    onClick: () => void;
}) {
    return (
        <button type="button" data-agent-pet-menu-item className="agent-pet-menu-row group" style={{ color: theme.node.text }} disabled={disabled} onClick={onClick}>
            <span className="agent-pet-menu-row-icon" aria-hidden="true">
                {icon}
            </span>
            <span className="min-w-0 flex-1">
                <span className="block truncate text-[12px] font-medium leading-4">{label}</span>
                {detail ? (
                    <span className="mt-0.5 block truncate text-[11px] leading-4" style={{ color: theme.node.muted }}>
                        {detail}
                    </span>
                ) : null}
            </span>
            {trailing ? (
                <span className="shrink-0 text-[11px]" style={{ color: theme.node.faint }}>
                    {trailing}
                </span>
            ) : null}
            {chevron ? <ChevronRight className="size-3.5 shrink-0" style={{ color: theme.node.faint }} aria-hidden="true" /> : null}
        </button>
    );
}

function MenuDivider({ theme }: { theme: CanvasTheme }) {
    return <div role="separator" className="my-1.5 h-px" style={{ background: theme.toolbar.border, opacity: 0.55 }} />;
}

import { Popover } from "antd";
import { ChevronRight, ChevronsUpDown, CircleUserRound, Clock3, Home, ImagePlay, Images, LibraryBig, Link2, MonitorSmartphone, Package, PanelLeftClose, PanelLeftOpen, ScanSearch, Sofa, Store, UsersRound, Video, Wallet } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { mediaParseQuery } from "@/services/api/media-parse";
import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useRef, useState, type ComponentType, type CSSProperties } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

import { AuthLoginLink } from "@/components/auth/auth-login-link";
import { BrandLogoFrame } from "@/components/brand/brand-logo";
import { UserAvatar } from "@/components/layout/user-avatar";
import { UserGroupAvatarRing } from "@/components/layout/user-group-badge";
import { Kbd } from "@/components/ui/base/kbd";
import { navigationTools, type NavigationToolSlug } from "@/constant/navigation-tools";
import { useWorkspaceLogout } from "@/hooks/use-workspace-logout";
import { aceternityMotion } from "@/lib/aceternity-motion";
import { cn } from "@/lib/utils";
import { preloadWorkspaceRoute } from "@/lib/workspace-route-modules";
import { useUserStore, type FeatureAvailability } from "@/stores/use-user-store";
import { useSkillLibraryAccess } from "@/lib/skill-access";
import { useAppearanceStore } from "@/stores/use-appearance-store";
import { useThemePack } from "@/themes/use-theme-pack";
import { WorkspaceAccountCard } from "./workspace-account-card";
import { WorkspaceSidebarCheckin } from "./workspace-sidebar-checkin";
import { WorkspaceSidebarStorageMeter } from "./workspace-sidebar-storage-meter";
import { openWorkspaceWallet } from "@/lib/workspace-wallet";
import { trackSiteTrafficAction } from "@/services/site-traffic";
import { WorkspaceSidebarHistory } from "./workspace-sidebar-history";
import { TeamSpaceSwitcher } from "./team-space-switcher";
import { teamIdFromPath } from "@/lib/team-query-keys";
import "./workspace-sidebar-history.css";

export type WorkspaceNavItem = {
    id: string;
    title: string;
    collapsedTitle?: string;
    icon?: ComponentType<{ className?: string; strokeWidth?: number }>;
    to?: string;
    shortcut?: string;
    badge?: string | number;
    studioBadge?: "New" | "Hot";
    action?: "search" | "logout";
    children?: WorkspaceNavItem[];
};

type WorkspaceNavGroup = {
    heading?: string;
    defaultOpen?: boolean;
    items: WorkspaceNavItem[];
};

const studioToolBadges: Record<string, WorkspaceNavItem["studioBadge"]> = {
    canvas: "New",
    projects: "Hot",
    skills: "New",
    plugins: "New",
    "toolbox-video": "New",
    "toolbox-media-parse": "New",
    ecommerce: "Hot",
};

function studioNavGroups(groups: WorkspaceNavGroup[]) {
    const [workspace, ...tools] = groups;
    const mainIds = ["home", "canvas", "assets"];
    const primary = mainIds.flatMap((id) => workspace.items.filter((item) => item.id === id));
    const remaining = workspace.items.filter((item) => !mainIds.includes(item.id));
    return [{ items: primary }, { items: remaining }, ...tools].filter((group) => group.items.length).map((group) => ({ ...group, items: group.items.map((item) => ({ ...item, studioBadge: studioToolBadges[item.id] })) }));
}

// 收起侧栏时只显示短名称。
const COLLAPSED_TITLE_KEYS: Record<string, string> = {
    inspiration: "nav.collapsed.inspiration",
    home: "nav.collapsed.home",
    projects: "nav.collapsed.projects",
    canvas: "nav.collapsed.canvas",
    assets: "nav.collapsed.assets",
    skills: "nav.collapsed.skills",
    plugins: "nav.collapsed.plugins",
    bridge: "本地",
    tasks: "nav.collapsed.tasks",
    "video-replication": "nav.collapsed.videoReplication",
    "ecommerce-studio": "nav.collapsed.ecommerceStudio",
    ecommerce: "nav.collapsed.ecommerceAgent",
    interior: "nav.collapsed.interior",
    packaging: "nav.collapsed.packaging",
};

function toolItem(slug: NavigationToolSlug, to: string, t: TFunction): WorkspaceNavItem {
    const tool = navigationTools.find((item) => item.slug === slug);
    return { id: slug, title: tool ? t(tool.labelKey) : slug, icon: tool?.icon, to };
}

function buildNav(features: FeatureAvailability, t: TFunction, guest: boolean, canUseSkills: boolean, showParser: boolean): { groups: WorkspaceNavGroup[]; footer: WorkspaceNavItem[] } {
    const studioItems: WorkspaceNavItem[] = [
        ...(guest || features.shortDramaEnabled ? [{ ...toolItem("projects", "/projects", t), title: t("nav.sidebar.projects") }] : []),
        ...(guest || features.videoReplicationEnabled ? [{ id: "video-replication", title: t("nav.sidebar.videoReplication"), icon: ScanSearch, to: "/video-replication" }] : []),
        ...(guest || features.ecommerceStudioEnabled ? [{ id: "ecommerce-studio", title: t("nav.sidebar.ecommerceStudio"), icon: Images, to: "/studio" }] : []),
        ...(guest || features.ecommerceEnabled ? [{ id: "ecommerce", title: t("nav.sidebar.ecommerce"), icon: Store, to: "/ecommerce" }] : []),
        ...(guest || features.interiorEnabled ? [{ id: "interior", title: t("nav.sidebar.interior"), icon: Sofa, to: "/interior" }] : []),
        { id: "packaging", title: t("nav.sidebar.packaging"), icon: Package, to: "/packaging" },
    ];
    const groups: WorkspaceNavGroup[] = [
        {
            items: [
                { ...toolItem("create", "/", t), id: "home", title: t("nav.sidebar.home") },
                { ...toolItem("canvas", "/canvas", t), title: t("nav.sidebar.canvas") },
                ...(!guest && features.teamsEnabled ? [{ id: "teams", title: "公司与团队", collapsedTitle: "团队", icon: UsersRound, to: "/teams" }] : []),
            ],
        },
        ...(studioItems.length ? [{ heading: t("nav.sections.studio", { defaultValue: "垂直工坊" }), defaultOpen: true, items: studioItems }] : []),
        {
            heading: t("nav.sidebar.headingTools"),
            defaultOpen: false,
            items: [
                ...(guest || features.imageWorkbenchEnabled ? [{ id: "toolbox-image", title: t("nav.sidebar.toolboxImage"), icon: ImagePlay, to: "/toolbox/image" }] : []),
                ...(guest || features.videoWorkbenchEnabled ? [{ id: "toolbox-video", title: t("nav.sidebar.toolboxVideo"), icon: Video, to: "/toolbox/video" }] : []),
                ...(showParser ? [{ id: "toolbox-media-parse", title: t("nav.pageTitles.mediaParse"), icon: Link2, to: "/toolbox/media-parse" }] : []),
                ...(guest || canUseSkills ? [{ ...toolItem("skills", "/skills", t), title: t("nav.sidebar.skills") }] : []),
                ...(guest || features.pluginCenterEnabled ? [{ ...toolItem("plugins", "/plugins", t), title: t("nav.sidebar.plugins") }] : []),
                toolItem("inspiration", "/inspiration", t),
                ...(features.localBridgeEnabled ? [{ id: "bridge", title: "本地连接", collapsedTitle: "本地", icon: MonitorSmartphone, to: "/bridge" }] : []),
                ...(guest || features.taskCenterEnabled ? [{ id: "tasks", title: t("nav.sidebar.history"), icon: Clock3, to: "/tasks" }] : []),
            ],
        },
    ];

    return { groups, footer: [{ ...toolItem("assets", "/assets", t), title: t("nav.sidebar.assets"), icon: LibraryBig }] };
}

function WorkspaceSidebarProfile({ collapsed, user }: { collapsed: boolean; user: NonNullable<ReturnType<typeof useUserStore.getState>["user"]> | null }) {
    const [menuOpen, setMenuOpen] = useState(false);
    const { t } = useTranslation();
    const profileName = user?.displayName || user?.username || t("shell.guest");
    const profileMeta = user?.email || (user ? `@${user.username}` : "");
    const teamId = teamIdFromPath(useLocation().pathname);

    if (!user) {
        return (
            <AuthLoginLink className={cn("app-workspace-sidebar-profile", collapsed && "is-collapsed")} aria-label={t("shell.login")} title={t("shell.login")}>
                <span className="app-workspace-sidebar-profile-avatar">
                    <CircleUserRound aria-hidden />
                </span>
                {!collapsed ? <span>{t("shell.guest")}</span> : null}
            </AuthLoginLink>
        );
    }

    const content = (
        <WorkspaceAccountCard
            onNavigate={() => setMenuOpen(false)}
            onWallet={() => {
                setMenuOpen(false);
                openWorkspaceWallet();
            }}
        />
    );

    return (
        <div className={cn("app-workspace-sidebar-account", collapsed && "is-collapsed")}>
            {!teamId ? <WorkspaceSidebarCheckin collapsed={collapsed} /> : null}
            {!teamId ? <WorkspaceSidebarStorageMeter collapsed={collapsed} /> : null}
            <div className={cn("app-workspace-sidebar-profile-row", collapsed && "is-collapsed")}>
                <Popover open={menuOpen} onOpenChange={setMenuOpen} trigger="click" placement="topLeft" arrow={false} rootClassName="workspace-account-popover" content={content}>
                    <button type="button" className={cn("app-workspace-sidebar-profile", collapsed && "is-collapsed")} aria-label={t("shell.openAccountMenu")} title={profileName}>
                        <UserGroupAvatarRing>
                            <UserAvatar user={user} className="app-workspace-sidebar-profile-avatar" />
                        </UserGroupAvatarRing>
                        {!collapsed ? (
                            <span className="app-workspace-sidebar-profile-copy">
                                <strong>{profileName}</strong>
                                <span>{profileMeta}</span>
                            </span>
                        ) : null}
                        {!collapsed ? <ChevronsUpDown className="app-workspace-sidebar-profile-toggle" aria-hidden /> : null}
                    </button>
                </Popover>
            </div>
        </div>
    );
}

function WorkspaceSwitcher({ collapsed, onNavigate, onExpand, onCollapse }: { collapsed: boolean; onNavigate: () => void; onExpand: () => void; onCollapse: () => void }) {
    const appearance = useAppearanceStore((state) => state.appearance);
    const { t } = useTranslation();
    const user = useUserStore((state) => state.user);
    const teamsEnabled = useUserStore((state) => state.features.teamsEnabled);
    // 内置品牌只显示完整字母 Logo；自定义 Logo 使用中性浅底承托。
    const mark = (
        <BrandLogoFrame
            className={cn("app-workspace-brand-mark grid shrink-0 place-items-center", !appearance.logoConfigured && "is-builtin")}
            logoClassName={appearance.logoConfigured ? "size-5 object-contain" : collapsed ? "h-3" : "h-6"}
            alt=""
            fallback={<span className="app-workspace-brand-glyph" aria-hidden />}
        />
    );
    return (
        <div className={cn("app-workspace-sidebar-brand-row relative shrink-0", collapsed && "is-collapsed")}>
            {user && teamsEnabled && !collapsed ? (
                <TeamSpaceSwitcher collapsed={false} onNavigate={onNavigate} />
            ) : (
                <Link to="/" onClick={onNavigate} className="app-workspace-sidebar-brand-button group" aria-label={t("shell.brandHome", { brand: appearance.brandName })}>
                    {mark}
                </Link>
            )}
            <button
                type="button"
                className="product-icon-button app-workspace-brand-toggle"
                aria-label={t(collapsed ? "shell.expandSidebarMenu" : "shell.collapseSidebar")}
                title={t(collapsed ? "shell.expandSidebarMenu" : "shell.collapseSidebar")}
                onClick={collapsed ? onExpand : onCollapse}
            >
                {collapsed ? <PanelLeftOpen className="size-4" strokeWidth={1.65} aria-hidden /> : <PanelLeftClose className="size-4" strokeWidth={1.65} aria-hidden />}
            </button>
        </div>
    );
}

function NavItem({
    item,
    activeId,
    onSelect,
    onOpenSearch,
    onLogout,
    level = 0,
    collapsed = false,
}: {
    item: WorkspaceNavItem;
    activeId: string;
    onSelect: (id: string) => void;
    onOpenSearch: () => void;
    onLogout: () => void;
    level?: number;
    collapsed?: boolean;
}) {
    const { t } = useTranslation();
    const isActive = activeId === item.id || (item.id === "settings" && activeId.startsWith("settings:"));
    const hasChildren = Boolean(item.children?.length);
    const [isOpen, setIsOpen] = useState(false);
    const reducedMotion = useReducedMotion();

    // 激活分支自动展开（如设置分区子项），保证当前位置可见。
    useEffect(() => {
        if (isActive && hasChildren) setIsOpen(true);
    }, [isActive, hasChildren]);

    const Icon = item.icon;
    const rowStyle = !collapsed && level ? ({ paddingLeft: `${level * 12 + 8}px` } as CSSProperties) : undefined;

    const collapsedTitle = item.collapsedTitle ?? (COLLAPSED_TITLE_KEYS[item.id] ? t(COLLAPSED_TITLE_KEYS[item.id]) : item.title.slice(0, 2));
    const rowContent = (
        <>
            <span className="app-workspace-nav-main flex min-w-0 items-center gap-2">
                {Icon ? (
                    <span className="app-workspace-nav-icon" aria-hidden>
                        <Icon className="size-4 shrink-0" strokeWidth={1.65} />
                    </span>
                ) : (
                    <span className="size-1.5 shrink-0 rounded-full bg-current opacity-40" aria-hidden />
                )}
                <span className="app-workspace-nav-title truncate">{collapsed ? collapsedTitle : item.title}</span>
            </span>
            <span className="app-workspace-nav-meta flex shrink-0 items-center gap-2">
                {!collapsed && item.studioBadge ? (
                    <span className="clear-studio-tool-badge" data-label={item.studioBadge}>
                        {item.studioBadge}
                    </span>
                ) : null}
                {item.shortcut ? <Kbd className="hidden group-hover:inline-flex">{item.shortcut}</Kbd> : null}
                {item.badge !== undefined ? <span className="flex min-w-5 items-center justify-center rounded-full bg-primary/10 px-2 py-0.5 text-[var(--fs-tiny)] font-medium tabular-nums text-primary">{item.badge}</span> : null}
                {hasChildren ? <ChevronRight className={cn("size-3.5 shrink-0 text-foreground/40 transition-transform duration-200", isOpen && "rotate-90")} strokeWidth={2} /> : null}
            </span>
        </>
    );

    const rowClassName = cn(
        "app-workspace-nav-link group relative isolate flex min-h-11 w-full items-center justify-between gap-2 rounded-[var(--r-md)] px-3 py-2 text-[var(--fs-body)] transition-[color,transform] duration-200 select-none",
        collapsed && "is-collapsed",
        isActive ? "is-active font-medium" : "text-foreground/62 hover:bg-surface-hover hover:text-foreground",
    );
    const activePill = isActive ? <motion.span layoutId="workspace-nav-active-pill" className="app-workspace-nav-active-pill" aria-hidden transition={reducedMotion ? { duration: 0 } : aceternityMotion.spring.dock} /> : null;

    const handleClick = () => {
        if (item.action === "search") {
            onOpenSearch();
            return;
        }
        if (item.action === "logout") {
            onLogout();
            return;
        }
        if (hasChildren) {
            setIsOpen((open) => !open);
            return;
        }
        if (item.to === "/" || item.to === "/create") trackSiteTrafficAction("open_create");
        if (item.to === "/ecommerce") trackSiteTrafficAction("open_ecommerce");
        onSelect(item.id);
    };

    // 局部 const：闭包内 TS 保留窄化，供 preload 回调使用。
    const linkTo = item.to;

    return (
        <div className="flex w-full flex-col">
            {linkTo ? (
                <Link
                    to={linkTo}
                    viewTransition
                    aria-current={isActive ? "page" : undefined}
                    className={rowClassName}
                    data-nav-id={item.id}
                    style={rowStyle}
                    aria-label={collapsed ? item.title : undefined}
                    title={collapsed ? item.title : undefined}
                    onClick={handleClick}
                    onFocus={() => preloadWorkspaceRoute(linkTo, "preview")}
                    onPointerDown={() => preloadWorkspaceRoute(linkTo)}
                    onPointerEnter={() => preloadWorkspaceRoute(linkTo, "preview")}
                >
                    {activePill}
                    {rowContent}
                </Link>
            ) : (
                <button
                    type="button"
                    className={rowClassName}
                    data-nav-id={item.id}
                    style={rowStyle}
                    aria-label={collapsed ? item.title : undefined}
                    title={collapsed ? item.title : undefined}
                    onClick={handleClick}
                    aria-expanded={hasChildren ? isOpen : undefined}
                >
                    {activePill}
                    {rowContent}
                </button>
            )}

            {hasChildren && !collapsed ? (
                <div className={cn("grid transition-[grid-template-rows,opacity] duration-200 ease-in-out", isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}>
                    <div className="relative flex min-h-0 flex-col gap-0.5 overflow-hidden pt-0.5">
                        {item.children!.map((child) => (
                            <NavItem key={child.id} item={child} activeId={activeId} onSelect={onSelect} onOpenSearch={onOpenSearch} onLogout={onLogout} level={level + 1} collapsed={false} />
                        ))}
                    </div>
                </div>
            ) : null}
        </div>
    );
}

function NavGroup({ group, activeId, onNavigate, onOpenSearch, onLogout, collapsed }: { group: WorkspaceNavGroup; activeId: string; onNavigate: () => void; onOpenSearch: () => void; onLogout: () => void; collapsed: boolean }) {
    const hasActive = group.items.some((item) => item.id === activeId || (item.id === "settings" && activeId.startsWith("settings:")));
    const [isOpen, setIsOpen] = useState(() => (group.defaultOpen !== undefined ? group.defaultOpen || hasActive : true));

    // 激活项所在分组自动展开，保证当前位置可见。
    useEffect(() => {
        if (hasActive) setIsOpen(true);
    }, [hasActive]);

    const content = (
        <div className="flex flex-col gap-0.5">
            {group.items.map((item) => (
                <NavItem key={item.id} item={item} activeId={activeId} onSelect={onNavigate} onOpenSearch={onOpenSearch} onLogout={onLogout} collapsed={collapsed} />
            ))}
        </div>
    );

    // 无标题分组（核心导航入口）常驻展示，不做折叠。
    if (!group.heading || collapsed) {
        return (
            <div className="app-workspace-nav-group flex shrink-0 flex-col" data-nav-group-heading={group.heading || ""}>
                {content}
            </div>
        );
    }

    return (
        <div className="app-workspace-nav-group flex shrink-0 flex-col" data-nav-group-heading={group.heading} data-open={isOpen ? "true" : "false"}>
            <button type="button" onClick={() => setIsOpen((open) => !open)} aria-expanded={isOpen} className="app-workspace-nav-group-toggle select-none">
                <span className="app-workspace-nav-group-label">{group.heading}</span>
                <span className="app-workspace-nav-group-meta">
                    {!isOpen ? <span className="app-workspace-nav-group-count">{group.items.length}</span> : null}
                    <ChevronRight className={cn("size-3.5 shrink-0 transition-transform duration-200", isOpen && "rotate-90")} strokeWidth={2} />
                </span>
            </button>
            {isOpen ? <div className="min-h-0 pt-0.5">{content}</div> : null}
        </div>
    );
}

// 菜单项 id 与实际路由不一定同名：/toolbox/image 和 /toolbox/video 共用 toolbox 前缀，
// 只取首段会让两者都匹配不到任何菜单项，侧栏因此没有高亮。
export function workspaceNavActiveId(pathname: string, section?: string | null) {
    const segments = pathname.split("/").filter(Boolean);
    if (segments[0] === "toolbox" && segments[1]) return `toolbox-${segments[1]}`;
    const slug = segments[0] || "home";
    if (slug === "create") return "home";
    if (slug === "studio") return "ecommerce-studio";
    return slug === "settings" && section ? `settings:${section}` : slug;
}

export function WorkspaceSidebarNav({ collapsed, onNavigate, onOpenSearch, onExpand, onCollapse }: { collapsed: boolean; onNavigate: () => void; onOpenSearch: () => void; onExpand: () => void; onCollapse: () => void }) {
    const { pathname } = useLocation();
    const [searchParams] = useSearchParams();
    const features = useUserStore((state) => state.features);
    const studio = useThemePack()?.id === "clear-studio";
    const user = useUserStore((state) => state.user);
    const { handleLogout } = useWorkspaceLogout();
    const { t, i18n } = useTranslation();
    const canUseSkills = useSkillLibraryAccess();
    const teamId = features.teamsEnabled ? teamIdFromPath(pathname) : undefined;
    const { data: parser } = useQuery({ ...mediaParseQuery, enabled: !!user && !teamIdFromPath(pathname) });
    const showParser = !!user && parser?.enabled === true;
    const personalNav = useMemo(() => buildNav(features, t, !user, canUseSkills, showParser), [features, t, i18n.language, user, canUseSkills, showParser]);
    const base = teamId ? `/teams/${encodeURIComponent(teamId)}` : "";
    const { groups, footer } = teamId
        ? {
              groups: [
                  {
                      items: [
                          ...[...personalNav.groups[0].items, ...personalNav.footer]
                              .filter((item) => item.id === "canvas" || item.id === "assets" || (features.creditsEnabled && item.id === "home"))
                              .map((item) => ({ ...item, to: `${base}${item.id === "home" ? "/create" : item.to}` })),
                          { id: "team-members", title: "成员与邀请", icon: UsersRound, to: `${base}/members` },
                          ...(features.creditsEnabled ? [{ id: "team-wallet", title: "团队积分", icon: Wallet, to: `${base}/wallet` }] : []),
                      ],
                  },
              ],
              footer: [],
          }
        : personalNav;
    const section = pathname.slice(base.length).split("/")[1];
    const activeId = teamId && (section === "members" || section === "wallet") ? `team-${section}` : pathname === "/teams" ? "teams" : workspaceNavActiveId(pathname.slice(base.length) || "/canvas", searchParams.get("section"));

    const scrollRef = useRef<HTMLDivElement>(null);
    const sectionsRef = useRef<HTMLDivElement>(null);
    const [scrollState, setScrollState] = useState({ hasTopFade: false, hasBottomFade: false });
    const handleScroll = () => {
        const element = scrollRef.current;
        if (!element) return;
        const { scrollTop, scrollHeight, clientHeight } = element;
        const next = {
            hasTopFade: scrollTop > 0,
            hasBottomFade: scrollTop + clientHeight < scrollHeight - 1,
        };
        setScrollState((previous) => (previous.hasTopFade === next.hasTopFade && previous.hasBottomFade === next.hasBottomFade ? previous : next));
    };
    useEffect(() => {
        handleScroll();
        if (typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(handleScroll);
        if (scrollRef.current) observer.observe(scrollRef.current);
        if (sectionsRef.current) observer.observe(sectionsRef.current);
        return () => observer.disconnect();
    }, []);

    return (
        <div className={cn("app-workspace-sidebar-nav flex h-full shrink-0 flex-col", collapsed && "is-collapsed")}>
            <WorkspaceSwitcher collapsed={collapsed} onNavigate={onNavigate} onExpand={onExpand} onCollapse={onCollapse} />

            <LayoutGroup id="workspace-sidebar-nav">
                <div
                    ref={scrollRef}
                    onScroll={handleScroll}
                    className={cn(
                        "app-workspace-sidebar-scroll-area flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-2.5 pb-3 pt-2",
                        collapsed && "is-collapsed",
                        scrollState.hasTopFade && "has-top-fade",
                        scrollState.hasBottomFade && "has-bottom-fade",
                    )}
                >
                    <div ref={sectionsRef} className="app-workspace-sidebar-sections">
                        <nav className="app-workspace-sidebar-navigation" aria-label={t("nav.sections.create")}>
                            {(studio && !teamId ? studioNavGroups(groups) : groups).map((group) => (
                                <NavGroup key={("heading" in group && group.heading) || group.items[0]?.id} group={group} activeId={activeId} onNavigate={onNavigate} onOpenSearch={onOpenSearch} onLogout={() => void handleLogout()} collapsed={collapsed} />
                            ))}
                        </nav>
                        {!collapsed && user && !teamId ? <WorkspaceSidebarHistory key={user.id} userId={user.id} onNavigate={onNavigate} /> : null}
                    </div>
                </div>
                <div className={cn("app-workspace-sidebar-footer shrink-0 px-2.5 pb-2.5 pt-2", collapsed && "is-collapsed")}>
                    {footer.length || features.welcomeEnabled ? (
                        <div className={cn("app-workspace-sidebar-dock-row flex items-center gap-1", collapsed && "is-collapsed flex-col")}>
                            {footer.length ? (
                                <nav className="app-workspace-sidebar-library min-w-0 flex-1" aria-label={t("nav.sidebar.assets")}>
                                    {footer.map((item) => (
                                        <NavItem key={item.id} item={item} activeId={activeId} onSelect={onNavigate} onOpenSearch={onOpenSearch} onLogout={() => void handleLogout()} collapsed={collapsed} />
                                    ))}
                                </nav>
                            ) : null}
                            {features.welcomeEnabled ? (
                                <a
                                    href="/welcome"
                                    aria-label={t("auth.backHome")}
                                    title={t("auth.backHome")}
                                    className={cn(
                                        "app-workspace-sidebar-home-btn inline-flex h-8.5 items-center justify-center gap-2 rounded-md px-2 text-xs text-foreground/55 hover:bg-surface-hover hover:text-foreground",
                                        !footer.length && !collapsed && "w-full justify-start px-3",
                                        collapsed && "is-collapsed w-12",
                                    )}
                                    onClick={onNavigate}
                                >
                                    <Home className="size-4 shrink-0" strokeWidth={1.7} />
                                    {!collapsed && !footer.length ? <span>{t("auth.backHome")}</span> : null}
                                </a>
                            ) : null}
                        </div>
                    ) : null}
                    <WorkspaceSidebarProfile collapsed={collapsed} user={user} />
                </div>
            </LayoutGroup>
        </div>
    );
}

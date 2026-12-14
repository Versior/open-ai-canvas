import { create } from "zustand";
import { AGENT_AVATAR_STATES, DEFAULT_CANVAS_APPEARANCE, type AgentAvatarState, type CanvasAppearance } from "@/lib/canvas/agent-appearance";
import { DEFAULT_UPDATE_ANNOUNCEMENT, normalizeUpdateAnnouncement } from "@/lib/update-announcement";

import type { PublicAppearance } from "@/services/api/appearance";
import { composeDocumentTitle } from "@/lib/document-title";
import { applySkinTheme, DEFAULT_CLASSIC_SKIN, normalizeSkinDefinition, type SkinDefinition } from "@/lib/skin-themes";
import { applyThemeBrandVariables, applyThemePackCanvas } from "@/themes/apply";
import { useDocumentTitleStore } from "@/stores/use-document-title-store";

let effectiveSkinResolver: ((appearance: PublicAppearance) => SkinDefinition) | null = null;

/** 由个人外观偏好模块单向注册皮肤解析器，避免 store 间循环依赖。 */
export function registerEffectiveSkinResolver(resolver: (appearance: PublicAppearance) => SkinDefinition) {
    effectiveSkinResolver = resolver;
}

export const DEFAULT_PUBLIC_APPEARANCE: PublicAppearance = {
    updates: DEFAULT_UPDATE_ANNOUNCEMENT,
    canvas: DEFAULT_CANVAS_APPEARANCE,
    schemaVersion: 12,
    brandName: "STAGE",
    brandSlug: "stage",
    authHeroTitle: "From idea,\nto final.",
    authHeroDescription: "",
    logoUrl: "/logo.svg",
    darkLogoUrl: "/logo.svg",
    logoFrameEnabled: true,
    authVideoUrl: "/brand/stage-film-v1.mp4",
    authVideoPosterUrl: "/brand/stage-film-v1.webp",
    authVideoAutoplay: true,
    skinId: "classic",
    activeSkin: DEFAULT_CLASSIC_SKIN,
    seoTitle: "STAGE",
    seoDescription: "STAGE，多模态 AI 创作与内容生产工作台。",
    seoKeywords: "",
    footerCopyright: `© ${new Date().getFullYear()} STAGE. All rights reserved.`,
    icpFilingEnabled: false,
    icpFilingNumber: "",
    redeemPurchaseUrl: "",
    logoConfigured: false,
    darkLogoConfigured: false,
    authVideoConfigured: false,
    authVideoPosterConfigured: false,
    configured: false,
    revision: "builtin",
};

export const SITE_HEAD_CACHE_KEY = "yingce:site_head_cache";
export const DEFAULT_RASTER_FAVICON_URL = "/favicon-32x32.png";
export const DEFAULT_WORDMARK_FAVICON_URL = "/wordmark.svg?v=stage-wordmark-20261108";

type CachedSiteHead = {
    brandName?: string;
    brandSlug?: string;
    seoTitle?: string;
    seoDescription?: string;
    logoUrl?: string;
    darkLogoUrl?: string;
    logoConfigured?: boolean;
    darkLogoConfigured?: boolean;
    logoFrameEnabled?: boolean;
    lightIcon?: string;
    darkIcon?: string;
    title?: string;
    revision?: string;
    skinId?: string;
    activeSkin?: SkinDefinition;
    lightCanvasBg?: string;
    darkCanvasBg?: string;
    canvas?: Partial<CanvasAppearance>;
    authHeroTitle?: string;
    authHeroDescription?: string;
    authVideoUrl?: string;
    authVideoPosterUrl?: string;
    authVideoConfigured?: boolean;
    authVideoPosterConfigured?: boolean;
    authVideoAutoplay?: boolean;
    footerCopyright?: string;
    icpFilingEnabled?: boolean;
    icpFilingNumber?: string;
};

type FaviconBadgeRefresher = (targetDocument: Document) => void;
let faviconBadgeRefresher: FaviconBadgeRefresher | null = null;
const ssrBaselineTitles = new WeakMap<Document, { revision: string; title: string }>();

export function registerFaviconBadgeRefresher(refresher: FaviconBadgeRefresher | null) {
    faviconBadgeRefresher = refresher;
}

function pickPublicCanvasCache(value: unknown): Partial<CanvasAppearance> | undefined {
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    const source = value as Record<string, unknown>;
    const next: Partial<CanvasAppearance> = {};
    if (typeof source.agentName === "string") next.agentName = source.agentName;
    if (typeof source.launcherLabel === "string") next.launcherLabel = source.launcherLabel;
    if (typeof source.panelTitle === "string") next.panelTitle = source.panelTitle;
    if (typeof source.welcomeTitle === "string") next.welcomeTitle = source.welcomeTitle;
    if (typeof source.welcomeDescription === "string") next.welcomeDescription = source.welcomeDescription;
    if (typeof source.inputPlaceholder === "string") next.inputPlaceholder = source.inputPlaceholder;
    if (source.avatarType === "orb" || source.avatarType === "live2d" || source.avatarType === "bundle") next.avatarType = source.avatarType;
    if (typeof source.live2dResourceId === "string") next.live2dResourceId = source.live2dResourceId;
    if (typeof source.live2dEntry === "string") next.live2dEntry = source.live2dEntry;
    if (typeof source.avatarBundleResourceId === "string") next.avatarBundleResourceId = source.avatarBundleResourceId;
    if (typeof source.avatarHeight === "number" && Number.isFinite(source.avatarHeight)) next.avatarHeight = source.avatarHeight;
    if (source.avatarClipStates && typeof source.avatarClipStates === "object" && !Array.isArray(source.avatarClipStates)) {
        const validStates = new Set<string>(AGENT_AVATAR_STATES.map((item) => item.id));
        const clipStates: Partial<Record<AgentAvatarState, string>> = {};
        for (const [state, clip] of Object.entries(source.avatarClipStates as Record<string, unknown>)) {
            if (validStates.has(state) && typeof clip === "string") {
                clipStates[state as AgentAvatarState] = clip;
            }
        }
        if (Object.keys(clipStates).length > 0) next.avatarClipStates = clipStates;
    }
    return Object.keys(next).length > 0 ? next : undefined;
}

export function readCachedPublicAppearance(): PublicAppearance {
    if (typeof localStorage === "undefined") return DEFAULT_PUBLIC_APPEARANCE;
    try {
        const raw = localStorage.getItem(SITE_HEAD_CACHE_KEY);
        if (!raw) return DEFAULT_PUBLIC_APPEARANCE;
        const parsed = JSON.parse(raw) as CachedSiteHead | null;
        if (!parsed || typeof parsed !== "object") return DEFAULT_PUBLIC_APPEARANCE;
        const cachedCanvas = pickPublicCanvasCache(parsed.canvas);
        return normalizePublicAppearance({
            brandName: parsed.brandName,
            brandSlug: parsed.brandSlug,
            seoTitle: parsed.seoTitle,
            seoDescription: parsed.seoDescription,
            logoUrl: parsed.logoUrl,
            darkLogoUrl: parsed.darkLogoUrl,
            logoConfigured: parsed.logoConfigured,
            darkLogoConfigured: parsed.darkLogoConfigured,
            logoFrameEnabled: parsed.logoFrameEnabled,
            skinId: parsed.skinId,
            activeSkin: parsed.activeSkin,
            canvas: cachedCanvas ? { ...DEFAULT_CANVAS_APPEARANCE, ...cachedCanvas } : undefined,
            authHeroTitle: parsed.authHeroTitle,
            authHeroDescription: parsed.authHeroDescription,
            authVideoUrl: parsed.authVideoUrl,
            authVideoPosterUrl: parsed.authVideoPosterUrl,
            authVideoConfigured: parsed.authVideoConfigured,
            authVideoPosterConfigured: parsed.authVideoPosterConfigured,
            authVideoAutoplay: parsed.authVideoAutoplay,
            footerCopyright: parsed.footerCopyright,
            icpFilingEnabled: parsed.icpFilingEnabled,
            icpFilingNumber: parsed.icpFilingNumber,
            revision: parsed.revision,
        });
    } catch {
        return DEFAULT_PUBLIC_APPEARANCE;
    }
}

function writeSiteHeadCache(appearance: PublicAppearance, effectiveSkin: SkinDefinition = appearance.activeSkin) {
    if (typeof localStorage === "undefined") return;
    try {
        const hasCustomLogo = Boolean(appearance.logoConfigured || appearance.darkLogoConfigured);
        const lightIcon = hasCustomLogo ? appearanceLogoURL(appearance, "light") : DEFAULT_WORDMARK_FAVICON_URL;
        const darkIcon = hasCustomLogo ? appearanceLogoURL(appearance, "dark") : DEFAULT_WORDMARK_FAVICON_URL;
        const cachedCanvas = pickPublicCanvasCache(appearance.canvas);
        const payload: CachedSiteHead = {
            brandName: appearance.brandName,
            brandSlug: appearance.brandSlug,
            seoTitle: appearance.seoTitle,
            seoDescription: appearance.seoDescription,
            logoUrl: appearance.logoUrl,
            darkLogoUrl: appearance.darkLogoUrl,
            logoConfigured: hasCustomLogo,
            darkLogoConfigured: appearance.darkLogoConfigured,
            logoFrameEnabled: appearance.logoFrameEnabled,
            lightIcon,
            darkIcon,
            title: appearance.seoTitle || appearance.brandName,
            revision: appearance.revision,
            skinId: appearance.skinId,
            activeSkin: appearance.activeSkin,
            ...(effectiveSkin.id !== "classic"
                ? {
                      lightCanvasBg: effectiveSkin.tokens.light.canvas,
                      darkCanvasBg: effectiveSkin.tokens.dark.canvas,
                  }
                : {}),
            ...(cachedCanvas ? { canvas: cachedCanvas } : {}),
            authHeroTitle: appearance.authHeroTitle,
            authHeroDescription: appearance.authHeroDescription,
            authVideoUrl: appearance.authVideoUrl,
            authVideoPosterUrl: appearance.authVideoPosterUrl,
            authVideoConfigured: appearance.authVideoConfigured,
            authVideoPosterConfigured: appearance.authVideoPosterConfigured,
            authVideoAutoplay: appearance.authVideoAutoplay,
            footerCopyright: appearance.footerCopyright,
            icpFilingEnabled: appearance.icpFilingEnabled,
            icpFilingNumber: appearance.icpFilingNumber,
        };
        localStorage.setItem(SITE_HEAD_CACHE_KEY, JSON.stringify(payload));
    } catch {
        // 隐私模式或存储受限时静默忽略首屏缓存写入。
    }
}

type AppearanceStore = {
    appearance: PublicAppearance;
    resolved: boolean;
    setAppearance: (appearance: PublicAppearance) => void;
};

export const useAppearanceStore = create<AppearanceStore>((set) => ({
    appearance: readCachedPublicAppearance(),
    resolved: false,
    setAppearance: (appearance) => set({ appearance, resolved: true }),
}));

export function hasStaleCacheAgainstSSR(targetDocument: Document | undefined = typeof document === "undefined" ? undefined : document) {
    if (!targetDocument || useAppearanceStore.getState().resolved) return false;
    const ssrRevision = targetDocument.querySelector<HTMLMetaElement>('meta[name="canvas-site-revision"]')?.getAttribute("content")?.trim() || "";
    return Boolean(ssrRevision) && ssrRevision !== useAppearanceStore.getState().appearance.revision;
}

function ssrBaselineSiteTitle(targetDocument: Document) {
    const ogTitle = targetDocument.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.getAttribute("content")?.trim();
    if (ogTitle) return ogTitle;
    const ssrRevision = targetDocument.querySelector<HTMLMetaElement>('meta[name="canvas-site-revision"]')?.getAttribute("content")?.trim() || "";
    const existing = ssrBaselineTitles.get(targetDocument);
    if (existing && existing.revision === ssrRevision) return existing.title;
    const current = targetDocument.title.trim();
    if (current) ssrBaselineTitles.set(targetDocument, { revision: ssrRevision, title: current });
    return current;
}

/** 标签页标题跟随站点标题配置，并保留当前页面和后台提醒。 */
function documentTitleFor(appearance: PublicAppearance) {
    const { pageTitle, attentionCount, attentionLabel } = useDocumentTitleStore.getState();
    return composeDocumentTitle({ pageTitle, brandName: appearance.brandName, seoTitle: appearance.seoTitle, attentionCount, attentionLabel });
}

// 页面名称或后台提醒变化时立即更新标签页标题；若 SSR 版本高于尚未解析的本地缓存，以服务端站点名为基线防止回退旧品牌。
useDocumentTitleStore.subscribe(() => {
    if (typeof document === "undefined") return;
    if (hasStaleCacheAgainstSSR(document)) {
        const baseline = ssrBaselineSiteTitle(document);
        if (!baseline) return;
        const { pageTitle, attentionCount, attentionLabel } = useDocumentTitleStore.getState();
        document.title = composeDocumentTitle({ pageTitle, brandName: baseline, seoTitle: baseline, attentionCount, attentionLabel });
        return;
    }
    document.title = documentTitleFor(useAppearanceStore.getState().appearance);
});

export function normalizePublicAppearance(value?: Partial<PublicAppearance> | null): PublicAppearance {
    const brandName = String(value?.brandName || "").trim();
    const brandSlug = normalizeBrandSlug(value?.brandSlug);
    const authHeroTitle = normalizeAppearanceCopy(value?.authHeroTitle, DEFAULT_PUBLIC_APPEARANCE.authHeroTitle);
    const authHeroDescription = normalizeAppearanceCopy(value?.authHeroDescription, DEFAULT_PUBLIC_APPEARANCE.authHeroDescription, true);
    const customVideo = Boolean(value?.authVideoConfigured);
    const customPoster = Boolean(value?.authVideoPosterConfigured);
    const logoUrl = safeAppearanceURL(value?.logoUrl, DEFAULT_PUBLIC_APPEARANCE.logoUrl);
    const darkLogoUrl = safeAppearanceURL(value?.darkLogoUrl, logoUrl);
    const resolvedBrandName = brandName || DEFAULT_PUBLIC_APPEARANCE.brandName;
    const seoTitle = normalizeAppearanceCopy(value?.seoTitle, resolvedBrandName);
    const seoDescription = normalizeAppearanceCopy(value?.seoDescription, `${resolvedBrandName}，多模态 AI 创作与内容生产工作台。`, true);
    const seoKeywords = normalizeAppearanceCopy(value?.seoKeywords, "", true);
    const footerCopyright = normalizeAppearanceCopy(value?.footerCopyright, `© ${new Date().getFullYear()} ${resolvedBrandName}. All rights reserved.`);
    const icpFilingNumber = normalizeAppearanceCopy(value?.icpFilingNumber, "", true);
    const redeemPurchaseUrl = typeof value?.redeemPurchaseUrl === "string" ? safeAppearanceURL(value.redeemPurchaseUrl, "") : "";
    return {
        ...DEFAULT_PUBLIC_APPEARANCE,
        ...value,
        schemaVersion: 12,
        updates: normalizeUpdateAnnouncement(value?.updates),
        canvas: { ...DEFAULT_CANVAS_APPEARANCE, ...value?.canvas },
        brandName: resolvedBrandName,
        brandSlug,
        authHeroTitle,
        authHeroDescription,
        logoUrl,
        darkLogoUrl,
        logoFrameEnabled: value?.logoFrameEnabled !== false,
        authVideoUrl: customVideo ? safeAppearanceURL(value?.authVideoUrl, DEFAULT_PUBLIC_APPEARANCE.authVideoUrl) : DEFAULT_PUBLIC_APPEARANCE.authVideoUrl,
        authVideoPosterUrl: customPoster ? safeAppearanceURL(value?.authVideoPosterUrl, "") : customVideo ? "" : DEFAULT_PUBLIC_APPEARANCE.authVideoPosterUrl,
        authVideoAutoplay: value?.authVideoAutoplay !== false,
        skinId: normalizeSkinDefinition(value?.activeSkin).id,
        activeSkin: normalizeSkinDefinition(value?.activeSkin),
        seoTitle,
        seoDescription,
        seoKeywords,
        footerCopyright,
        icpFilingEnabled: Boolean(value?.icpFilingEnabled && icpFilingNumber),
        icpFilingNumber,
        redeemPurchaseUrl,
        logoConfigured: Boolean(value?.logoConfigured || value?.darkLogoConfigured),
        darkLogoConfigured: Boolean(value?.darkLogoConfigured),
        authVideoConfigured: customVideo,
        authVideoPosterConfigured: customPoster,
        configured: Boolean(value?.configured),
        revision: String(value?.revision || DEFAULT_PUBLIC_APPEARANCE.revision),
    };
}

function normalizeAppearanceCopy(value: unknown, fallback: string, allowEmpty = false) {
    if (typeof value !== "string") return fallback;
    const normalized = value.replace(/\r\n?/g, "\n").trim();
    return normalized || (allowEmpty ? "" : fallback);
}

export function commitPublicAppearance(value?: Partial<PublicAppearance> | null) {
    const appearance = normalizePublicAppearance(value);
    const effectiveSkin = effectiveSkinResolver ? effectiveSkinResolver(appearance) : appearance.activeSkin;
    writeSiteHeadCache(appearance, effectiveSkin);
    applyThemePackCanvas(effectiveSkin.id);
    applyThemeBrandVariables(appearance.brandName);
    useAppearanceStore.getState().setAppearance(appearance);
    const mode = typeof document !== "undefined" && document.documentElement.classList.contains("dark") ? "dark" : "light";
    applySkinTheme(effectiveSkin, mode);
    if (typeof document !== "undefined") {
        document.documentElement.style.removeProperty("background-color");
    }
    applyAppearanceMetadata({ ...appearance, activeSkin: effectiveSkin });
    return appearance;
}

export function applyAppearanceMetadata(appearance: PublicAppearance, targetDocument: Document | undefined = typeof document === "undefined" ? undefined : document) {
    if (!targetDocument) return;
    targetDocument.title = documentTitleFor(appearance);
    setMeta(targetDocument, "name", "description", appearance.seoDescription);
    setMeta(targetDocument, "name", "keywords", appearance.seoKeywords);
    setMeta(targetDocument, "property", "og:title", appearance.seoTitle || appearance.brandName);
    setMeta(targetDocument, "property", "og:description", appearance.seoDescription);
    setMeta(targetDocument, "property", "og:site_name", appearance.brandName);
    setMeta(targetDocument, "property", "og:type", "website");
    setMeta(targetDocument, "name", "twitter:card", "summary");
    setMeta(targetDocument, "name", "twitter:title", appearance.seoTitle || appearance.brandName);
    setMeta(targetDocument, "name", "twitter:description", appearance.seoDescription);
    const mode = targetDocument.documentElement.classList.contains("dark") ? "dark" : "light";
    setMeta(targetDocument, "name", "theme-color", appearance.activeSkin.tokens[mode].canvas);
    let favicon = targetDocument.querySelector<HTMLLinkElement>('link[rel~="icon"]');
    if (!favicon) {
        favicon = targetDocument.createElement("link");
        favicon.rel = "icon";
        targetDocument.head.appendChild(favicon);
    }
    const hasAttentionBadge = Boolean(targetDocument.hidden) && useDocumentTitleStore.getState().attentionCount > 0;
    const previousHref = favicon.getAttribute("href") || "";
    const keepExistingBadge = hasAttentionBadge && previousHref.startsWith("data:image/");
    const baseFaviconHref = appearance.logoConfigured ? appearanceLogoURL(appearance, mode) : DEFAULT_WORDMARK_FAVICON_URL;
    if (!keepExistingBadge) {
        // Use a distinct, versioned URL so browser favicon caches cannot retain the old single-letter mark.
        favicon.href = appearance.logoConfigured ? appearanceLogoURL(appearance, mode) : DEFAULT_WORDMARK_FAVICON_URL;
    }
    // 后台配置的 Logo 可能是 PNG / WebP / SVG，服务端写的 type、sizes 不再适用，
    // 留着会让浏览器按错误的格式声明挑图。图标本身已由服务端按外观渲染。
    favicon.removeAttribute("type");
    favicon.removeAttribute("sizes");
    // 清理静态 HTML 中其余同级 rel="icon" 节点（如 favicon-16x16.png / favicon-32x32.png），
    // 防止浏览器优先选中残留的旧默认光栅图标。
    for (const extra of targetDocument.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')) {
        if (extra !== favicon) extra.remove();
    }
    const touchIcon = targetDocument.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
    if (touchIcon) touchIcon.href = baseFaviconHref;
    if (hasAttentionBadge) {
        faviconBadgeRefresher?.(targetDocument);
    }

    const location = targetDocument.defaultView?.location;
    if (location && (location.protocol === "http:" || location.protocol === "https:")) {
        let canonical = targetDocument.querySelector<HTMLLinkElement>('link[rel="canonical"]');
        if (!canonical) {
            canonical = targetDocument.createElement("link");
            canonical.rel = "canonical";
            targetDocument.head.appendChild(canonical);
        }
        canonical.href = `${location.origin}${location.pathname}`;
    }
}

function setMeta(targetDocument: Document, attribute: "name" | "property", key: string, content: string) {
    let element = targetDocument.querySelector<HTMLMetaElement>(`meta[${attribute}="${key}"]`);
    if (!content) {
        element?.remove();
        return;
    }
    if (!element) {
        element = targetDocument.createElement("meta");
        element.setAttribute(attribute, key);
        targetDocument.head.appendChild(element);
    }
    element.content = content;
}

export function appearanceLogoURL(appearance: PublicAppearance, theme: "light" | "dark") {
    return theme === "dark" ? appearance.darkLogoUrl || appearance.logoUrl : appearance.logoUrl || appearance.darkLogoUrl;
}

/** 解析用于光栅绘制（如标签页角标）的图标地址：未配置自定义 Logo 时使用正方形光栅图标避免横向字标拉扁。 */
export function resolvedFaviconURL(appearance: PublicAppearance, mode: "light" | "dark") {
    return appearance.logoConfigured || appearance.darkLogoConfigured ? appearanceLogoURL(appearance, mode) : DEFAULT_RASTER_FAVICON_URL;
}

export function brandStudioLabel(appearance: PublicAppearance) {
    if (appearance.brandName === DEFAULT_PUBLIC_APPEARANCE.brandName && appearance.brandSlug === DEFAULT_PUBLIC_APPEARANCE.brandSlug) return "STAGE";
    return appearance.brandSlug.replace(/-+/g, " ").toLocaleUpperCase();
}

function normalizeBrandSlug(value: unknown) {
    const candidate = String(value || "")
        .trim()
        .toLocaleLowerCase();
    return /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/.test(candidate) ? candidate : DEFAULT_PUBLIC_APPEARANCE.brandSlug;
}

function safeAppearanceURL(value: unknown, fallback: string) {
    const candidate = String(value || "").trim();
    if (!candidate) return fallback;
    if (candidate.startsWith("/") && !candidate.startsWith("//")) return candidate;
    try {
        const parsed = new URL(candidate);
        if (parsed.protocol === "https:") return parsed.toString();
    } catch {
        // Invalid or unsafe asset locations fall back to the bundled appearance.
    }
    return fallback;
}

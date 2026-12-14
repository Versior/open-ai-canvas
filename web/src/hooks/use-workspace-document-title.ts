import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";

import { usePageTitle } from "@/hooks/use-page-title";
import { dramaKeys } from "@/lib/drama/drama-query-keys";
import { workspacePageTitleKey } from "@/lib/workspace-page-title";
import { workspacePagePath } from "@/lib/workspace-routes";
import type { DramaSummary } from "@/services/api/drama";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";

const TEAM_FALLBACK_PAGE_LABELS: Record<string, string> = {
    teams: "公司与团队",
    members: "成员与邀请",
};

/**
 * 浏览器标签页显示当前页面：画布显示画布名（重命名后立即更新），短剧显示项目名，
 * 设置页显示分类名，其余页面显示导航名称。
 */
export function useWorkspaceDocumentTitle() {
    const { t } = useTranslation();
    const { pathname, search } = useLocation();
    const pagePath = workspacePagePath(pathname);
    const [slug, id] = pagePath.split("/").filter(Boolean);
    const canvasId = slug === "canvas" ? id || "" : "";
    const canvasTitle = useCanvasStore((state) => (canvasId ? state.projects.find((project) => project.id === canvasId)?.title?.trim() || "" : ""));
    const dramaProjectId = slug === "projects" && id && id !== "new" ? id : "";
    const dramaName = useCachedDramaProjectName(dramaProjectId);
    const titleKey = workspacePageTitleKey(pagePath);
    const pageLabel = titleKey ? t(titleKey) : TEAM_FALLBACK_PAGE_LABELS[slug ?? ""] || "";
    const section = slug === "settings" ? new URLSearchParams(search).get("section") : null;
    const sectionLabel = section ? t(`settings.sections.${section}.label`, { defaultValue: "" }) : "";
    const title = canvasId ? canvasTitle || pageLabel : dramaProjectId ? dramaName || pageLabel : sectionLabel ? `${sectionLabel} · ${pageLabel}` : pageLabel;

    usePageTitle(title);
}

/** 只读短剧制作台已加载的摘要缓存，不另发请求，也不改动制作台查询的配置。 */
function useCachedDramaProjectName(projectId: string) {
    const queryClient = useQueryClient();
    const subscribe = useCallback((onChange: () => void) => queryClient.getQueryCache().subscribe(onChange), [queryClient]);
    return useSyncExternalStore(subscribe, () => (projectId ? queryClient.getQueryData<DramaSummary>(dramaKeys.summary(projectId))?.project?.name?.trim() || "" : ""));
}

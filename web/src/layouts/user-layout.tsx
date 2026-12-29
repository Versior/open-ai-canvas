import { lazy, Suspense, useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { useLocation } from "react-router";
import { ConfigProvider } from "antd";

import { AppWorkspaceShell } from "@/components/layout/app-top-nav";
import { useAgentPanelDock } from "@/components/canvas/use-agent-panel-dock";
import { cn } from "@/lib/utils";
import { isSpatialWorkbenchPath, workspacePagePath } from "@/lib/workspace-routes";
import { getWorkspaceAntThemeConfig } from "@/lib/app-theme";
import { workspaceAgentPage } from "@/lib/agent-page-context";
import { useGlobalAgentStore } from "@/stores/use-global-agent-store";
import { useUserStore } from "@/stores/use-user-store";
import { useCanvasUiStore } from "@/stores/canvas/use-canvas-ui-store";
import { TeamInvitationCenter } from "@/components/layout/team-invitation-center";
import { TeamSpaceDirectoryHost } from "@/components/layout/team-space-directory";
import { AgentPageActivity } from "@/components/layout/agent-page-activity";
import { WorkspaceShortcutsModal } from "@/components/layout/workspace-shortcuts-modal";
import { getFeatureAvailability } from "@/services/api/auth";
import "@/styles/workspace-product.css";
import "@/styles/workspace-menus.css";

const workspaceTheme = getWorkspaceAntThemeConfig();
// 平台唯一的 Agent 面板按需加载，不拖慢首屏；画布编辑器只发布画布上下文，不再自己渲染面板。
const GlobalAgentPanel = lazy(() => import("@/components/canvas/canvas-cloud-agent-panel").then((module) => ({ default: module.CanvasCloudAgentPanel })));
const CanvasDeleteProjectsDialog = lazy(() => import("@/components/canvas/canvas-delete-projects-dialog").then((module) => ({ default: module.CanvasDeleteProjectsDialog })));

export default function UserLayout({ children }: { children: ReactNode }) {
    const { pathname, search, state: routeState } = useLocation();
    const adminWorkspace = pathname === "/admin" || pathname.startsWith("/admin/");
    const teamWorkspace = pathname.startsWith("/teams/");
    const spatialWorkbench = isSpatialWorkbenchPath(pathname);
    const canvasEditor = /^\/canvas\/[^/]+(?:\/|$)/.test(workspacePagePath(pathname));
    const productWorkspace = !adminWorkspace && !canvasEditor;
    const userId = useUserStore((state) => state.user?.id);
    const deleteDialogOpen = useCanvasUiStore((state) => state.deleteProjectIds.length > 0);
    const teamsEnabled = useUserStore((state) => state.features.teamsEnabled);
    useEffect(() => {
        if (!userId || adminWorkspace) return;
        let active = true;
        const refresh = async () => {
            if (document.visibilityState !== "visible") return;
            try {
                const { features } = await getFeatureAvailability();
                if (active && useUserStore.getState().user?.id === userId) useUserStore.getState().setFeatures(features);
            } catch (error) {
                if (active) console.warn("工作台功能开放状态刷新失败", error);
            }
        };
        document.addEventListener("visibilitychange", refresh);
        return () => {
            active = false;
            document.removeEventListener("visibilitychange", refresh);
        };
    }, [userId, adminWorkspace]);
    // 画布自己为停靠栏留位，外层工作区保持全宽，避免裁掉顶栏右侧的操作。
    const agentDock = useAgentPanelDock();
    const agentDocked = Boolean(userId) && !teamWorkspace && canvasEditor && agentDock.active;
    const creationWorkspace = pathname === "/" || pathname === "/create";
    const wasCanvasEditorRef = useRef(canvasEditor);
    useLayoutEffect(() => {
        if (teamWorkspace) useGlobalAgentStore.getState().reset();
    }, [teamWorkspace]);
    // 从画布编辑器回到创作首页时收起 Agent：画布里停靠在右侧的面板到首页会变成浮窗，挡住首页。
    // 只收起面板，对话和运行照常继续；在绘制前收起，首页不会先闪出浮窗。
    useLayoutEffect(() => {
        const leftCanvasEditor = wasCanvasEditorRef.current && !canvasEditor;
        wasCanvasEditorRef.current = canvasEditor;
        if (leftCanvasEditor && creationWorkspace && !routeState?.agentNavigation) useGlobalAgentStore.getState().closeAgent();
    }, [canvasEditor, creationWorkspace, routeState]);

    useLayoutEffect(() => {
        // Ant Design 浮层挂载在 body，必须用路由级标记隔离用户工作台与画布编辑器、运营后台。
        document.body.classList.toggle("app-user-overlays", !adminWorkspace);
        document.body.classList.toggle("app-spatial-overlays", spatialWorkbench);
        document.body.classList.toggle("app-product-overlays", productWorkspace);
        return () => {
            document.body.classList.remove("app-user-overlays");
            document.body.classList.remove("app-spatial-overlays");
            document.body.classList.remove("app-product-overlays");
        };
    }, [adminWorkspace, spatialWorkbench, productWorkspace]);

    // 所有登录页面共用同一个面板实例：跨路由不卸载，对话、运行和事件流都不中断。
    const globalAgent =
        userId && !teamWorkspace ? (
            <Suspense fallback={null}>
                <GlobalAgentPanel key={userId} />
            </Suspense>
        ) : null;
    const deleteDialog = deleteDialogOpen ? (
        <ConfigProvider theme={workspaceTheme}>
            <Suspense fallback={null}>
                <CanvasDeleteProjectsDialog />
            </Suspense>
        </ConfigProvider>
    ) : null;

    return (
        <>
            <ConfigProvider
                theme={productWorkspace ? workspaceTheme : undefined}
                select={productWorkspace ? { classNames: { popup: { root: "workspace-quiet-popup" } } } : undefined}
                dropdown={productWorkspace ? { classNames: { root: "workspace-quiet-popup" } } : undefined}
                popover={productWorkspace ? { classNames: { root: "workspace-quiet-popup" } } : undefined}
            >
                <div
                    className={cn("app-user-workspace h-dvh overflow-hidden text-foreground", spatialWorkbench && "app-spatial-workspace", productWorkspace && "app-product-workspace")}
                    style={agentDocked ? ({ "--agent-dock-width": `${agentDock.width}px` } as CSSProperties) : undefined}
                    data-agent-docked={agentDocked || undefined}
                >
                    <AppWorkspaceShell>{children}</AppWorkspaceShell>
                </div>
                {globalAgent}
                {userId && teamsEnabled ? (
                    <>
                        <TeamSpaceDirectoryHost key={`directory:${userId}`} userId={userId} />
                        <TeamInvitationCenter key={userId} />
                    </>
                ) : null}
                <WorkspaceShortcutsModal />
            </ConfigProvider>
            {deleteDialog}
        </>
    );
}

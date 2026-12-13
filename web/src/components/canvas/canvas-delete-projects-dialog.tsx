import { App, Button, Modal } from "antd";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { matchPath, useLocation, useNavigate } from "react-router";

import { removeCanvasDrawing } from "@/lib/canvas/canvas-drawing-storage";
import { workspacePagePath, workspacePath } from "@/lib/workspace-routes";
import { useAssetStore } from "@/stores/use-asset-store";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useCanvasUiStore } from "@/stores/canvas/use-canvas-ui-store";
import { deleteCanvasProjectsWithRemoteSync } from "@/services/user-data-sync";

export function CanvasDeleteProjectsDialog() {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const navigate = useNavigate();
    const location = useLocation();
    const pathnameRef = useRef(location.pathname);
    pathnameRef.current = location.pathname;
    const ids = useCanvasUiStore((state) => state.deleteProjectIds);
    const setDeleteIds = useCanvasUiStore((state) => state.setDeleteProjectIds);
    const removeSelectedIds = useCanvasUiStore((state) => state.removeSelectedProjectIds);
    const cleanupImages = useAssetStore((state) => state.cleanupImages);
    const [deleting, setDeleting] = useState(false);
    const deletingRef = useRef(false);
    const confirm = async () => {
        const targetIds = ids;
        if (deletingRef.current || !targetIds.length) return;
        deletingRef.current = true;
        setDeleting(true);
        try {
            const drawingTargets = targetIds.flatMap((id) => {
                const project = useCanvasStore.getState().openProject(id);
                return (project?.nodes || []).flatMap((node) => (node.type === "drawing" && node.metadata?.drawingId ? [{ projectId: id, drawingId: node.metadata.drawingId }] : []));
            });
            await deleteCanvasProjectsWithRemoteSync(targetIds);
            if (drawingTargets.length) {
                void Promise.all(drawingTargets.map(({ projectId, drawingId }) => removeCanvasDrawing(projectId, drawingId))).catch(() => message.warning(t("canvasPage.lifecycle.drawingCacheCleanupFailed")));
            }
            void cleanupImages();
            removeSelectedIds(targetIds);
            setDeleteIds([]);
            const activeProjectId = matchPath("/canvas/:projectId", workspacePagePath(pathnameRef.current))?.params.projectId;
            if (activeProjectId && targetIds.includes(activeProjectId)) navigate(workspacePath("/canvas"), { replace: true });
        } catch (error) {
            message.error(error instanceof Error ? t("canvasA.deleteProjects.failedWithReason", { reason: error.message }) : t("canvasA.deleteProjects.failed"));
        } finally {
            deletingRef.current = false;
            setDeleting(false);
        }
    };

    return (
        <Modal
            title={t("canvasA.deleteProjects.title")}
            open={ids.length > 0}
            centered
            onCancel={() => !deletingRef.current && setDeleteIds([])}
            footer={
                <>
                    <Button disabled={deleting} onClick={() => setDeleteIds([])}>
                        {t("common.cancel")}
                    </Button>
                    <Button danger type="primary" loading={deleting} onClick={() => void confirm()}>
                        {t("common.delete")}
                    </Button>
                </>
            }
        >
            <p className="text-sm text-stone-500">{t("canvasA.deleteProjects.body", { count: ids.length })}</p>
        </Modal>
    );
}

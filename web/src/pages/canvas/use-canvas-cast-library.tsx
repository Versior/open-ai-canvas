import { lazy, Suspense, useCallback, useLayoutEffect, useRef, useState } from "react";
import { App } from "antd";
import { CanvasPoseLibraryModal } from "@/components/canvas/canvas-pose-library-modal";
import type { InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import { canvasCastRequest, connectCanvasCast, type CastLibrary } from "@/lib/canvas/canvas-cast-library";
import { inheritCanvasNodeSize } from "@/lib/canvas/canvas-node-size";
import { assertCurrentUserSession, captureUserSession } from "@/lib/user-scope";
import { getResource, resourceFileUrl, resourceStorageKey } from "@/services/api/resources";
import type { AiConfig } from "@/stores/use-config-store";
import type { CanvasConnection, CanvasNodeData, Position } from "@/types/canvas";

const ModelPicker = lazy(() => import("@/pages/ecommerce-studio/studio-model-cast").then((m) => ({ default: m.StudioCastPicker })));
type Request = { library: CastLibrary; session: ReturnType<typeof captureUserSession>; position?: Position; target?: ReturnType<typeof canvasCastRequest> };
type Ref<T> = { current: T };

export function useCanvasCastLibrary({
    canvasId,
    scope,
    nodesRef,
    connectionsRef,
    viewportRef,
    config,
    createAssetPayloadNode,
    handleAssetsInsert,
    setNodes,
    setConnections,
}: {
    canvasId: string;
    scope: string;
    nodesRef: Ref<CanvasNodeData[]>;
    connectionsRef: Ref<CanvasConnection[]>;
    viewportRef: Ref<{ k: number }>;
    config: AiConfig;
    createAssetPayloadNode: (payload: InsertAssetPayload, center: Position) => Promise<CanvasNodeData>;
    handleAssetsInsert: (payloads: InsertAssetPayload[], position?: Position) => Promise<unknown>;
    setNodes: (nodes: CanvasNodeData[]) => void;
    setConnections: (edges: CanvasConnection[]) => void;
}) {
    const { message } = App.useApp();
    const [request, setRequest] = useState<Request>();
    const active = useRef<Request | undefined>(undefined);
    const show = useCallback((r?: Request) => {
        active.current = r;
        setRequest(r);
    }, []);
    useLayoutEffect(() => {
        show();
        return () => {
            active.current = undefined;
        };
    }, [scope, canvasId, show]);
    const openPose = useCallback((position?: Position) => show({ library: "pose", session: captureUserSession(), position }), [show]);
    const pick = useCallback(
        (node: CanvasNodeData, library: CastLibrary) => {
            try {
                const byId = new Map(nodesRef.current.map((n) => [n.id, n]));
                const inputs = connectionsRef.current
                    .filter((e) => e.toNodeId === node.id && e.relation !== "batch-output")
                    .map((e) => byId.get(e.fromNodeId))
                    .filter((item): item is CanvasNodeData => Boolean(item));
                show({ library, session: captureUserSession(), target: canvasCastRequest(node, library, inputs) });
            } catch (e) {
                message.error(e instanceof Error ? e.message : "无法打开图库");
            }
        },
        [connectionsRef, nodesRef, message, show],
    );
    const assertActive = (r: Request) => {
        assertCurrentUserSession(r.session);
        if (active.current !== r) throw Error("已离开原画布或关闭图库，未连接原图");
    };
    const insert = async (r: Request, payloads: InsertAssetPayload[]) => {
        assertActive(r);
        if (!r.target) return handleAssetsInsert(payloads, r.position);
        const created = await Promise.all(payloads.map((p) => createAssetPayloadNode(p, { x: 0, y: 0 })));
        assertActive(r);
        const images = created.map((n) => inheritCanvasNodeSize(n, nodesRef.current, { zoom: viewportRef.current.k, preserveRatio: true }));
        const next = connectCanvasCast(r.target, nodesRef.current, connectionsRef.current, images, config);
        setNodes(next.nodes);
        setConnections(next.connections);
    };
    const modal =
        request?.library === "model" ? (
            <Suspense fallback={null}>
                <ModelPicker
                    kind="figure"
                    kinds={["figure", "face"]}
                    onClose={() => show()}
                    onPick={async (_kind, photo) => {
                        assertActive(request);
                        if (!photo.resourceId) throw Error("未收到模特原图");
                        const resource = await getResource(photo.resourceId);
                        if (resource.id !== photo.resourceId || resource.userId !== request.session.userId || resource.kind !== "image" || resource.status !== "ready") throw Error("模特原图不可用，请重新选取");
                        await insert(request, [
                            { kind: "image", title: photo.name, dataUrl: resourceFileUrl(resource.id), storageKey: resourceStorageKey(resource.id), width: resource.width, height: resource.height, bytes: resource.size, mimeType: resource.mimeType },
                        ]);
                        if (active.current === request) show();
                    }}
                />
            </Suspense>
        ) : request ? (
            <CanvasPoseLibraryModal
                open
                maxSelection={request.target?.limit}
                connectToNode={!!request.target}
                onClose={() => {
                    if (active.current === request) show();
                }}
                onInsert={async (payloads) => {
                    try {
                        await insert(request, payloads);
                    } catch (e) {
                        if (request.target) message.error(e instanceof Error ? e.message : "姿势原图连接失败");
                        throw e;
                    }
                }}
            />
        ) : null;
    return { openPose, pick, modal };
}

import React, { useState } from "react";
import type { CSSProperties, MouseEvent as ReactMouseEvent } from "react";
import { useTranslation } from "react-i18next";

import { CANVAS_CONNECTION_STROKE_WIDTH, canvasThemes } from "@/lib/canvas-theme";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { storyboardHandleY } from "@/lib/canvas/canvas-panel-layout.mjs";
import { batchReferenceHandleY } from "@/lib/canvas/canvas-batch-table";
import { batchCellAnchor, parseBatchCellHandle, type BatchScroll } from "@/lib/canvas/canvas-batch-references";
import type { CanvasConnection, CanvasNodeData, ConnectionHandle, Position } from "@/types/canvas";
import { useCanvasVisualNode } from "./canvas-node-resize-motion";

export const ConnectionPath = React.memo(
    function ConnectionPath({
        connection,
        from: sourceFrom,
        to: sourceTo,
        fromScrollTop = 0,
        toScrollTop = 0,
        fromBatchScroll,
        toBatchScroll,
        active,
        visualMode = "full",
        onSelect,
        onContextMenu,
    }: {
        connection: CanvasConnection;
        from: CanvasNodeData;
        to: CanvasNodeData;
        fromScrollTop?: number;
        toScrollTop?: number;
        fromBatchScroll?: BatchScroll;
        toBatchScroll?: BatchScroll;
        active: boolean;
        visualMode?: "full" | "hover-only";
        onSelect: (connectionId: string) => void;
        onContextMenu?: (event: ReactMouseEvent<SVGPathElement>, connectionId: string) => void;
    }) {
        const { t } = useTranslation();
        const theme = canvasThemes[useActiveTheme()];
        const from = useCanvasVisualNode(sourceFrom);
        const to = useCanvasVisualNode(sourceTo);
        const [hovered, setHovered] = useState(false);
        const { pathD, startX, startY, endX, endY } = canvasConnectionPath(connection, from, to, fromScrollTop, toScrollTop, fromBatchScroll, toBatchScroll);
        const targetCell = batchCellAnchor(to, connection.toHandleId, toBatchScroll);
        const emphasized = active || hovered;
        const showVisual = visualMode === "full" || hovered;
        if (!pathD) return null;

        return (
            <g>
                {targetCell ? <title>{targetCell.clipped ? t("canvasA.connections.clippedHint", { label: targetCell.label }) : targetCell.label}</title> : null}
                <path
                    data-connection-id={connection.id}
                    d={pathD}
                    stroke="transparent"
                    strokeWidth="16"
                    vectorEffect="non-scaling-stroke"
                    fill="none"
                    style={{ cursor: "pointer", pointerEvents: "stroke" }}
                    onMouseEnter={() => setHovered(true)}
                    onMouseLeave={() => setHovered(false)}
                    onClick={(event) => {
                        event.stopPropagation();
                        onSelect(connection.id);
                    }}
                    onContextMenu={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        onContextMenu?.(event, connection.id);
                    }}
                />
                {showVisual || emphasized ? (
                    <g data-canvas-connection-visual style={{ pointerEvents: "none" }}>
                        {targetCell?.clipped && emphasized ? (
                            <text x={endX + 8} y={endY - 8} fill={theme.node.text} fontSize={12}>
                                {t("canvasA.connections.scrollToView", { label: targetCell.label })}
                            </text>
                        ) : null}
                        {showVisual ? (
                            <>
                                <path d={pathD} stroke={theme.connection.stroke} strokeWidth={CANVAS_CONNECTION_STROKE_WIDTH} vectorEffect="non-scaling-stroke" strokeOpacity={0.8} fill="none" strokeLinecap="round" strokeLinejoin="round" />
                                <circle cx={startX} cy={startY} r={2.5} fill={emphasized ? theme.connection.beam : theme.connection.stroke} fillOpacity={0.8} vectorEffect="non-scaling-stroke" />
                                <circle cx={endX} cy={endY} r={2.5} fill={emphasized ? theme.connection.beam : theme.connection.stroke} fillOpacity={0.8} vectorEffect="non-scaling-stroke" />
                            </>
                        ) : null}
                        {emphasized ? <CanvasConnectionBeam pathD={pathD} color={theme.connection.beam} /> : null}
                    </g>
                ) : null}
            </g>
        );
    },
    (previous, next) =>
        previous.connection === next.connection &&
        previous.from === next.from &&
        previous.to === next.to &&
        previous.active === next.active &&
        previous.visualMode === next.visualMode &&
        previous.fromScrollTop === next.fromScrollTop &&
        previous.toScrollTop === next.toScrollTop &&
        previous.fromBatchScroll?.top === next.fromBatchScroll?.top &&
        previous.fromBatchScroll?.left === next.fromBatchScroll?.left &&
        previous.fromBatchScroll?.headerHeight === next.fromBatchScroll?.headerHeight &&
        previous.toBatchScroll?.top === next.toBatchScroll?.top &&
        previous.toBatchScroll?.left === next.toBatchScroll?.left &&
        previous.toBatchScroll?.headerHeight === next.toBatchScroll?.headerHeight &&
        previous.onSelect === next.onSelect &&
        previous.onContextMenu === next.onContextMenu,
);

const BEAM_LAYERS = [0.35, 0.6, 0.9, 1.2, CANVAS_CONNECTION_STROKE_WIDTH, 1.65, 1.9, 2.1].map((width, index) => ({
    length: 36 - index * 4,
    offset: -index * 4,
    width,
    opacity: 0.14 + index * 0.07,
}));

export function CanvasConnectionBeam({ pathD, color }: { pathD: string; color: string }) {
    // 前缘对齐，靠近头部的短层逐渐加宽、加深，形成圆头细尾的水滴轮廓。
    // 各层都沿原曲线行进，转弯时尾部自然贴线，底线宽度不受影响。
    // 统一周期为路径的三分之一，循环无跳帧；动画由 CSS 驱动，不逐帧更新 React。
    return (
        <g data-connection-beam aria-hidden="true" style={{ pointerEvents: "none" }}>
            {BEAM_LAYERS.map(({ length, offset, width, opacity }) => (
                <path
                    key={length}
                    className="canvas-connection-comet"
                    d={pathD}
                    pathLength={300}
                    stroke={color}
                    strokeWidth={width}
                    strokeOpacity={opacity}
                    strokeDasharray={`${length} ${100 - length}`}
                    strokeDashoffset={offset}
                    strokeLinecap="round"
                    fill="none"
                    style={{ "--canvas-beam-offset": `${offset}px`, strokeWidth: `calc(${width}px / var(--canvas-committed-scale, 1))` } as CSSProperties}
                />
            ))}
        </g>
    );
}

export function canvasConnectionPath(connection: CanvasConnection, from: CanvasNodeData, to: CanvasNodeData, fromScrollTop = 0, toScrollTop = 0, fromBatchScroll?: BatchScroll, toBatchScroll?: BatchScroll) {
    // 折叠背板作为端点代理时，原句柄对应的批量表不在视野内，直接连到代理背板边中点而不丢线。
    const fromProxied = from.id !== connection.fromNodeId;
    const toProxied = to.id !== connection.toNodeId;
    const fromCell = fromProxied ? undefined : batchCellAnchor(from, connection.fromHandleId, fromBatchScroll);
    const toCell = toProxied ? undefined : batchCellAnchor(to, connection.toHandleId, toBatchScroll);
    if ((!fromProxied && parseBatchCellHandle(connection.fromHandleId) && !fromCell) || (!toProxied && parseBatchCellHandle(connection.toHandleId) && !toCell)) return { pathD: "", startX: 0, startY: 0, endX: 0, endY: 0 };
    const startX = fromCell?.x ?? from.position.x + from.width;
    const startY = fromCell?.y ?? connectionHandleY(from, fromProxied ? undefined : connection.fromHandleId, fromScrollTop);
    const endX = toCell?.x ?? to.position.x;
    const endY = toCell?.y ?? connectionHandleY(to, toProxied ? undefined : connection.toHandleId, toScrollTop);
    const controlOffset = connectionCurveControlOffset(startX, endX);
    return { pathD: `M ${startX} ${startY} C ${startX + controlOffset} ${startY}, ${endX - controlOffset} ${endY}, ${endX} ${endY}`, startX, startY, endX, endY };
}

function connectionCurveControlOffset(startX: number, endX: number) {
    const distance = Math.abs(endX - startX);
    const direction = endX < startX ? -1 : 1;
    return direction * Math.max(distance * 0.5, 50);
}

export function activeConnectionPath(node: CanvasNodeData | undefined, handle: ConnectionHandle, mouseWorld: Position, nodeScrollTop = 0, nodeBatchScroll?: BatchScroll) {
    if (!node) return "";
    const nodeCell = batchCellAnchor(node, handle.handleId, nodeBatchScroll);
    if (parseBatchCellHandle(handle.handleId) && !nodeCell) return "";
    const startX = handle.handleType === "source" ? (nodeCell?.x ?? node.position.x + node.width) : mouseWorld.x;
    const startY = handle.handleType === "source" ? (nodeCell?.y ?? connectionHandleY(node, handle.handleId, nodeScrollTop)) : mouseWorld.y;
    const endX = handle.handleType === "source" ? mouseWorld.x : (nodeCell?.x ?? node.position.x);
    const endY = handle.handleType === "source" ? mouseWorld.y : (nodeCell?.y ?? connectionHandleY(node, handle.handleId, nodeScrollTop));
    // 悬停目标由卡片反馈；松手前的自由端始终跟随指针。
    const controlOffset = connectionCurveControlOffset(startX, endX);
    return `M ${startX} ${startY} C ${startX + controlOffset} ${startY}, ${endX - controlOffset} ${endY}, ${endX} ${endY}`;
}

/**
 * 连线在节点上的接入 Y。
 *
 * 单端口的一侧（左右各一个出入口，除分镜脚本外都是）**永远取边的正中**：
 * 之前按鼠标落点比例取 Y，多条线接同一个端口就会沿着边散开，视觉上像节点有很多端口。
 * 真正的多端口只存在于分镜脚本的 `row:` 句柄；普通节点始终连接到边缘
 * 垂直中心，避免同一个节点因鼠标落点产生漂移的“伪端口”。
 */
export function connectionHandleY(node: CanvasNodeData, handleId?: string, scrollTop = 0) {
    return batchReferenceHandleY(node, handleId) ?? storyboardHandleY(node, handleId, scrollTop) ?? node.position.y + node.height / 2;
}

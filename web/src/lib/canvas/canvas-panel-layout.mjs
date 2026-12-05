/** @typedef {import('../../types/canvas').CanvasNodeData} CanvasNode */
/** @typedef {{width: number, height: number}} Size */
export const CHARACTER_CARD_SIZE = { width: 264, height: 352 };
export const PREVIS_NODE_SIZE = { width: 520, height: 340 };
export const STORYBOARD_SIZE = { width: 920, height: 360 };

/** @param {CanvasNode} node @param {Size} [functionBase] */
export function canvasPanelBase(node, functionBase) {
    if (node.type === "script") return STORYBOARD_SIZE;
    if (node.metadata?.previsSceneId) return PREVIS_NODE_SIZE;
    const m = node.metadata;
    if (node.type === "text" && m?.workflowKind === "character" && (m.characterAssetId || m.officialAssetId || m.sharedCharacter)) return CHARACTER_CARD_SIZE;
    return functionBase;
}

/** @param {number} width @param {number} height @param {Size} base */
export function canvasFunctionScale(width, height, base, creationZoom = 1, minFloor = 1) {
    const x = width / base.width;
    return Math.max(Math.min(minFloor, 1 / creationZoom), Math.min(x, Math.sqrt(x * (height / base.height))));
}

/** @param {CanvasNode} node @param {Size} base */
export function canvasPanelScale(node, base) {
    const isFixedPanel = node.type === "script" || Boolean(node.metadata?.previsSceneId) || (node.type === "text" && node.metadata?.workflowKind === "character");
    const scale = canvasFunctionScale(node.width, node.height, base, node.metadata?.creationZoom, isFixedPanel ? 1 : 0.42);
    // 横向拉宽分镜时，表头、输入区和至少一行镜头仍须能放下。
    return node.type === "script" ? Math.min(scale, node.height / storyboardMinNodeHeight(node.metadata?.storyboardComposerHeight)) : scale;
}

/** @param {CanvasNode} node */
export function batchTableContentScale(node) {
    const zoom = node.metadata?.creationZoom ?? 1;
    return Number.isFinite(zoom) && zoom > 0 ? 1 / zoom : 1;
}

export const STORYBOARD_ROW_HEIGHT = 48;
export const STORYBOARD_HEADER_HEIGHT = 40 + 36 + 36;
export const STORYBOARD_COMPOSER_MIN_HEIGHT = 104;
const ADD_ROW_HEIGHT = 36;
const composerSize = (height = STORYBOARD_COMPOSER_MIN_HEIGHT) => Math.min(180, Math.max(STORYBOARD_COMPOSER_MIN_HEIGHT, height));

/** @param {number} rowCount */
export function storyboardNodeHeight(rowCount, composerHeight = STORYBOARD_COMPOSER_MIN_HEIGHT) {
    return STORYBOARD_HEADER_HEIGHT + Math.min(4, Math.max(1, rowCount)) * STORYBOARD_ROW_HEIGHT + ADD_ROW_HEIGHT + composerSize(composerHeight);
}

export function storyboardMinNodeHeight(composerHeight = STORYBOARD_COMPOSER_MIN_HEIGHT) {
    return storyboardNodeHeight(1, composerHeight);
}

/** 表格高度、DOM scrollTop 和面板按钮都使用内容坐标，只有画布连线使用世界坐标。 @param {CanvasNode} node */
export function storyboardLayout(node) {
    const scale = canvasPanelScale(node, STORYBOARD_SIZE);
    const height = node.height / scale;
    const composerHeight = composerSize(node.metadata?.storyboardComposerHeight);
    return { scale, height, composerHeight, tableHeight: height - STORYBOARD_HEADER_HEIGHT - ADD_ROW_HEIGHT - composerHeight };
}

/** @param {number} index */
export function storyboardRowTop(index, scrollTop = 0) {
    return STORYBOARD_HEADER_HEIGHT + (index + 0.5) * STORYBOARD_ROW_HEIGHT - scrollTop;
}

/** @param {CanvasNode} node @param {number} worldY */
export function storyboardHandleAtY(node, worldY, scrollTop = 0) {
    if (node.type !== "script") return;
    const { scale, height, composerHeight, tableHeight } = storyboardLayout(node);
    const y = (worldY - node.position.y) / scale;
    if (y >= height - composerHeight && y <= height) return "storyboard:context";
    const offset = y - STORYBOARD_HEADER_HEIGHT;
    if (offset < 0 || offset >= tableHeight) return;
    const row = node.metadata?.storyboard?.rows[Math.floor((offset + scrollTop) / STORYBOARD_ROW_HEIGHT)];
    return row ? `row:${row.id}` : undefined;
}

/** @param {CanvasNode} node @param {string} [handleId] */
export function storyboardHandleY(node, handleId, scrollTop = 0) {
    if (node.type !== "script" || !handleId) return;
    const { scale, height, composerHeight, tableHeight } = storyboardLayout(node);
    if (handleId === "storyboard:context") return node.position.y + node.height - (composerHeight / 2) * scale;
    if (!handleId.startsWith("row:")) return;
    const index = node.metadata?.storyboard?.rows.findIndex((row) => row.id === handleId.slice(4)) ?? -1;
    if (index < 0) return;
    const top = Math.max(STORYBOARD_HEADER_HEIGHT + 4, Math.min(STORYBOARD_HEADER_HEIGHT + tableHeight - 4, storyboardRowTop(index, scrollTop)));
    return node.position.y + top * scale;
}

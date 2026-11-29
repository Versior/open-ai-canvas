/** @param {number | undefined} value @returns {value is number} */
const dimension = (value) => Number.isSafeInteger(value) && value > 0;

/** Direct edits get a result placeholder beside the original; fit the returned image without moving that corner. @param {string | undefined} edit */
export function keepsImageEditOrigin(edit) {
    return ["image-edit", "remove-background", "mask", "region", "region-strict", "region-crop", "region-reference", "annotation", "text"].includes(edit);
}

/**
 * 原件元数据按对使用。预览可以显示，但不能用预览像素填补缺失的原件宽或高。
 * @param {{naturalWidth: number, naturalHeight: number}} decoded
 * @param {import('../../services/api/resources').ResourceAccessVariant | undefined} actualVariant
 * @param {{width?: number, height?: number}} [original]
 */
export function canvasOriginalDimensions(decoded, actualVariant, original) {
    if (dimension(original?.width) && dimension(original?.height)) return { width: original.width, height: original.height };
    if (actualVariant === "original" && dimension(decoded.naturalWidth) && dimension(decoded.naturalHeight)) return { width: decoded.naturalWidth, height: decoded.naturalHeight };
}

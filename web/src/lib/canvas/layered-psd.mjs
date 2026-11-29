import { writePsd } from "ag-psd";
import { checkPsdSize } from "./layered-psd-plan.mjs";

/** @param {import('ag-psd').PixelData} composite
 * @param {Array<{name: string, left: number, top: number, visible: boolean, imageData: import('ag-psd').PixelData}>} layers Bottom to top, in document pixel coordinates.
 */
export function encodeLayeredPsd(composite, layers) {
    const { width, height } = composite;
    checkPsdSize(width, height, layers.length);
    const validRaster = (r) => r?.width === width && r.height === height && r.data instanceof Uint8ClampedArray && r.data.length === width * height * 4;
    if (!validRaster(composite)) throw Error("PSD 合成预览尺寸无效");
    let backplates = 0;
    const children = layers.map(({ name, left, top, visible, imageData }) => {
        if (!validRaster(imageData) || !Number.isSafeInteger(left) || !Number.isSafeInteger(top) || !name.trim() || typeof visible !== "boolean") throw Error("PSD 图层尺寸、位置或名称无效");
        let clear = 0,
            nonempty = false;
        for (let i = 3; i < imageData.data.length; i += 4) {
            if (imageData.data[i] === 0) clear++;
            else nonempty = true;
        }
        if (!nonempty) throw Error(`「${name}」是空图层`);
        if (clear < Math.ceil(width * height * 0.001) && ++backplates > 1) throw Error("存在多张没有有效透明背景的整图，请重新提取对象图层");
        return { name, left, top, hidden: !visible, imageData };
    });
    return writePsd({ width, height, imageData: composite, children }, { noBackground: true });
}

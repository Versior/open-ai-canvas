import { assertPixelSize } from "./image-operation-plan";

export const PRODUCT_SCENES = [
    { id: "white", label: "棚拍白", top: [255, 255, 255], bottom: [255, 255, 255] },
    { id: "mist", label: "雾蓝", top: [240, 247, 252], bottom: [164, 191, 210] },
    { id: "sand", label: "暖砂", top: [255, 245, 227], bottom: [215, 181, 151] },
] as const;
export type ProductSceneId = (typeof PRODUCT_SCENES)[number]["id"];

export function productScenes(ids: readonly string[]) {
    if (!Array.isArray(ids) || ids.some((id) => !PRODUCT_SCENES.some((scene) => scene.id === id))) throw new Error("存在未支持的商品背景，请重新选择");
    return PRODUCT_SCENES.filter((scene) => ids.includes(scene.id));
}

export function assertProductSceneSize(width: number, height: number) {
    assertPixelSize({ width, height });
    if (width * height > 8_388_608 || Math.max(width, height) > 8192) throw new Error("本地换景限 838 万像素、单边 8192 像素以内；不会缩小原件交付");
}

/** 只认原图已有的透明外缘，不猜测白底、不把商品内部的透明孔当作背景。 */
export function assertProductCutout(data: Uint8ClampedArray, width: number, height: number) {
    assertProductSceneSize(width, height);
    if (data.length !== width * height * 4) throw new Error("商品像素与尺寸不匹配");
    let clearEdge = false;
    for (let x = 0; x < width && !clearEdge; x++) clearEdge = data[x * 4 + 3] === 0 || data[((height - 1) * width + x) * 4 + 3] === 0;
    for (let y = 1; y < height - 1 && !clearEdge; y++) clearEdge = data[y * width * 4 + 3] === 0 || data[((y + 1) * width - 1) * 4 + 3] === 0;
    if (!clearEdge) throw new Error("未检测到透明外缘。请接入已抠好的透明底商品图，不会猜测背景或重绘商品。");
    for (let i = 3; i < data.length; i += 4) if (data[i] !== 0) return;
    throw new Error("图片完全透明，没有可保留的商品");
}

/** 输入已通过透明底校验。保持商品坐标与不透明 RGB；半透明材质按原 alpha 与新底混合。 */
export function renderProductScene(source: Uint8ClampedArray, width: number, height: number, scene: (typeof PRODUCT_SCENES)[number]) {
    const out = source.slice();
    for (let y = 0; y < height; y++) {
        const t = height > 1 ? y / (height - 1) : 0;
        const bg = scene.top.map((a, c) => Math.round(a + (scene.bottom[c] - a) * t));
        for (let i = y * width * 4, end = i + width * 4; i < end; i += 4) {
            const a = source[i + 3];
            if (a === 255) continue;
            for (let c = 0; c < 3; c++) out[i + c] = a ? Math.round((source[i + c] * a + bg[c] * (255 - a)) / 255) : bg[c];
            out[i + 3] = 255;
        }
    }
    return out;
}

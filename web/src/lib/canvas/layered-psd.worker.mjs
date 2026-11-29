import { checkPsdSize } from "./layered-psd-plan.mjs";
import { encodeLayeredPsd } from "./layered-psd.mjs";

self.onmessage = async ({ data: { width, height, layers } }) => {
    try {
        checkPsdSize(width, height, layers.length);
        const canvas = () => new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
        const composite = canvas(),
            single = canvas();
        if (!composite || !single) throw Error("浏览器不支持 PSD 图层导出");
        const children = [];
        for (const { blob, left, top, name, visible } of layers) {
            const bitmap = await createImageBitmap(blob);
            try {
                if (bitmap.width !== width || bitmap.height !== height) throw Error(`「${name}」不匹配图层组画幅，未导出`);
                single.clearRect(0, 0, width, height);
                single.drawImage(bitmap, 0, 0);
                children.push({ left, top, name, visible, imageData: single.getImageData(0, 0, width, height) });
                if (visible) composite.drawImage(bitmap, left, top);
            } finally {
                bitmap.close();
            }
        }
        const buffer = encodeLayeredPsd(composite.getImageData(0, 0, width, height), children);
        self.postMessage({ buffer }, [buffer]);
    } catch (cause) {
        self.postMessage({ error: cause instanceof Error ? cause.message : "PSD 导出失败" });
    }
};

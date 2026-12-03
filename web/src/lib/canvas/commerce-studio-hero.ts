import { STUDIO_TYPE_STACK, wrapStudioText } from "@/lib/ecommerce-studio/typeset";
import { checkRasterSize } from "./commerce-studio-raster";

export async function renderStudioHeroPng(photo: Blob, copy: string) {
    const text = copy.trim();
    if (!text || Array.from(text).length > 60) throw new Error("主图需要 1–60 字已核实的卖点");
    // 粘贴的换行保留词间距，成品按实际画幅重新断行。
    const typesetText = text.replace(/\s+/gu, " ");
    const bitmap = await createImageBitmap(photo);
    try {
        const { width, height } = bitmap;
        checkRasterSize(width, height);
        const canvas = document.createElement("canvas");
        Object.assign(canvas, { width, height });
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("无法打开主图排版画布");

        const insetX = Math.max(2, Math.ceil(width * 0.07));
        const insetY = Math.max(2, Math.ceil(height * 0.045));
        const textWidth = width - insetX * 2;
        const maxPanelHeight = Math.floor(height * 0.4);
        for (let fontSize = Math.min(112, Math.floor(width * 0.07), Math.floor(height * 0.07)); fontSize >= 6; fontSize--) {
            ctx.font = `600 ${fontSize}px ${STUDIO_TYPE_STACK}`;
            const measure = (value: string) => ctx.measureText(value);
            const lines = wrapStudioText(typesetText, textWidth, (value) => measure(value).width);
            const glyphBounds = lines.map(measure);
            const ascent = Math.max(0, ...glyphBounds.map((metrics) => metrics.actualBoundingBoxAscent));
            const descent = Math.max(0, ...glyphBounds.map((metrics) => metrics.actualBoundingBoxDescent));
            const lineHeight = Math.ceil(Math.max(ascent + descent, fontSize) * 1.3);
            const panelHeight = insetY * 2 + (lines.length - 1) * lineHeight + Math.ceil(ascent + descent);
            if (panelHeight > maxPanelHeight || glyphBounds.some((metrics) => metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight > textWidth)) continue;

            const photoHeight = height - panelHeight;
            const scale = Math.min(1, photoHeight / height);
            ctx.fillStyle = "#edeae4";
            ctx.fillRect(0, 0, width, photoHeight);
            ctx.imageSmoothingQuality = "high";
            ctx.drawImage(bitmap, (width - width * scale) / 2, 0, width * scale, photoHeight);
            ctx.fillStyle = "#f8f6f1";
            ctx.fillRect(0, photoHeight, width, panelHeight);
            ctx.fillStyle = "#202625";
            ctx.textBaseline = "alphabetic";
            lines.forEach((line, index) => ctx.fillText(line, insetX + glyphBounds[index].actualBoundingBoxLeft, photoHeight + insetY + ascent + index * lineHeight));
            const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((png) => (png ? resolve(png) : reject(new Error("无法导出主图 PNG"))), "image/png"));
            return { blob, width, height };
        }
        throw new Error("当前画幅无法完整排下卖点，请选更大的生成尺寸");
    } finally {
        bitmap.close();
    }
}

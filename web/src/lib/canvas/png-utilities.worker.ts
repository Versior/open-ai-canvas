import { originalRaster } from "./object-transfer-raster";
import { exportDetailSlices, exportPrintColorPlates, prepareProductPNG, printAlphaPlatePNG, printDensity300PNG, productColorSwatches, renderRegionColorPNG, swatchSVG, trimTransparentPNG, whiteEdgeReport } from "./png-utilities";
import type { PngUtility } from "@/services/canvas-png-utility";

self.onmessage = async ({ data: { source, operation } }: MessageEvent<{ source: Blob; operation: PngUtility }>) => {
    try {
        if (operation.kind === "white-edge") {
            const { size, data } = await originalRaster(source, operation.size, 12_000_000);
            self.postMessage({ report: whiteEdgeReport(size, data) });
            return;
        }
        let blob: Blob;
        switch (operation.kind) {
            case "trim":
                blob = await trimTransparentPNG(source);
                break;
            case "alpha-plate":
                blob = await printAlphaPlatePNG(source);
                break;
            case "color-plates":
                blob = await exportPrintColorPlates(source);
                break;
            case "density-300":
                blob = await printDensity300PNG(source, operation.size);
                break;
            case "detail-slices":
                blob = await exportDetailSlices(source, operation.size, operation.platform);
                break;
            case "recolor":
                blob = await renderRegionColorPNG(source, operation.size, operation.regions, operation.color);
                break;
            case "tile-proof":
            case "flatten-white":
            case "square-white":
            case "mirror-print":
                blob = await prepareProductPNG(source, operation.kind, operation.size);
                break;
            case "palette":
                blob = new Blob([swatchSVG(productColorSwatches((await originalRaster(source, operation.size)).data))], { type: "image/svg+xml" });
                break;
        }
        self.postMessage({ blob });
    } catch (err) {
        self.postMessage({ error: err instanceof Error ? err.message : "读取原件失败" });
    }
};

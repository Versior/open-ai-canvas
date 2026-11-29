import type { ImageRequestSpec } from "@/lib/canvas/canvas-batch-image-model";

export function ImageRequestSizeSummary({ wire, transparent }: { wire: ImageRequestSpec["wire"]; transparent?: boolean }) {
    return (
        <output aria-live="polite" className="flex flex-wrap items-baseline gap-x-2 text-sm tabular-nums">
            <span className="text-muted-foreground">{wire?.parameter === "aspect_ratio" ? "请求画幅" : "请求尺寸"}</span>
            <strong>{!wire ? "由模型决定" : wire.parameter === "size" ? `${wire.value.replace("x", " × ")} px` : wire.value}</strong>
            {transparent && <span className="text-muted-foreground">· 透明 PNG</span>}
        </output>
    );
}

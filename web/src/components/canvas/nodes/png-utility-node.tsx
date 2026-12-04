import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "antd";
import { Contrast, Crop, FlipHorizontal2, Grid2X2, Layers2, PaintBucket, Rows3, Ruler, ScanLine, Square, SwatchBook } from "lucide-react";
import { NODE_DEFAULT_SIZE } from "@/constant/canvas";
import { isFashionOriginal } from "@/lib/canvas/fashion-batch";
import { detailSliceLayout } from "@/lib/canvas/detail-slices";
import { ECOMMERCE_SLICE_SPECS } from "@/lib/ecommerce/ecommerce-slice";
import { productSquareSide, PRODUCT_SQUARE_TOO_LARGE, type PixelSize } from "@/lib/canvas/image-operation-plan";
import type { WhiteEdgeReport } from "@/lib/canvas/png-utilities";
import { assertCurrentUserSession, captureUserSession, getActiveUserScope } from "@/lib/user-scope";
import { runPngUtility } from "@/services/canvas-png-utility";
import { CanvasNodeType, isPngUtilityNode, type CanvasNodeData } from "@/types/canvas";
import { useCanvasNodeActions } from "../canvas-node-action-context";
import { useNodeInputs } from "../canvas-node-graph-context";
import { CanvasFileDownload } from "./canvas-file-download";
import { FunctionCard, FunctionSource } from "./function-card";

const utilities = {
    [CanvasNodeType.TrimTransparent]: { icon: Crop, kind: "trim", detail: "裁去全透明外边，保留半透明像素和内部镂空。", input: "8 位静态 PNG", action: "下载裁边 PNG", file: "裁边.png" },
    [CanvasNodeType.ProductPalette]: { icon: SwatchBook, kind: "palette", detail: "提取最多六种主色，透明像素不参与取色。", input: "静态 PNG 或 JPEG", action: "下载色卡 SVG", file: "色卡.svg" },
    [CanvasNodeType.ProductWhiteCheck]: { icon: ScanLine, kind: "white-edge", detail: "只检查四周边缘，不代表整张图是白底。", input: "静态 PNG 或 JPEG · 最多 1200 万像素" },
    [CanvasNodeType.ProductWhiteMatte]: { icon: PaintBucket, kind: "flatten-white", detail: "透明部分铺白，保留原尺寸；不抠掉实色背景。", input: "静态 PNG 或 JPEG · 最多 1200 万像素", action: "下载白底 PNG", file: "白底.png" },
    [CanvasNodeType.ProductSquare]: { icon: Square, kind: "square-white", detail: "补白到正方形，不裁商品，不缩放。", input: "静态 PNG 或 JPEG", action: "下载方版 PNG", file: "方版.png" },
    [CanvasNodeType.DetailSlices]: { icon: Rows3, kind: "detail-slices", detail: "将排好的长图按原宽切开，从上到下编号。", input: "静态 PNG 或 JPEG · 最多 1200 万像素" },
    [CanvasNodeType.PrintTileProof]: { icon: Grid2X2, kind: "tile-proof", detail: "按原像素重复 2 × 2，预览接缝，不自动消缝。", input: "静态 PNG 或 JPEG · 最多 300 万像素", action: "下载平铺 PNG", file: "平铺.png" },
    [CanvasNodeType.PrintMirror]: { icon: FlipHorizontal2, kind: "mirror-print", detail: "左右翻转图稿，保留原尺寸和透明底。", input: "静态 PNG 或 JPEG · 最多 1200 万像素", action: "下载镜像 PNG", file: "镜像.png" },
    [CanvasNodeType.PrintAlphaPlate]: { icon: Contrast, kind: "alpha-plate", detail: "透明区为黑，实色为白；半透明保留为灰阶。", input: "带透明度的静态 PNG · 最多 1200 万像素", action: "下载灰度 PNG", file: "透明度版.png" },
    [CanvasNodeType.PrintColorPlates]: { icon: Layers2, kind: "color-plates", detail: "每种实色一张灰度版，按 RGB 色号命名。", input: "透明底 PNG · 最多 8 色、400 万像素", action: "下载分版 ZIP", file: "实色分版.zip" },
    [CanvasNodeType.PrintDensity300]: { icon: Ruler, kind: "density-300", detail: "按 300 PPI 标记印刷尺寸，不放大像素。", input: "8 位静态 PNG · 最多 1200 万像素", action: "下载 300 PPI PNG", file: "300ppi.png" },
} as const;

function WhiteEdgeCheckCard({ title, detail, specInput, input, storageKey, size, readOnly }: { title: string; detail: string; specInput: string; input?: CanvasNodeData; storageKey?: string; size?: PixelSize; readOnly: boolean }) {
    const active = useRef<AbortController | null>(null);
    const [report, setReport] = useState<WhiteEdgeReport>();
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    useLayoutEffect(() => () => active.current?.abort(), []);

    async function check() {
        if (!storageKey || active.current) return;
        const controller = new AbortController();
        active.current = controller;
        setBusy(true);
        setError("");
        setReport(undefined);
        try {
            const session = captureUserSession();
            const result = await runPngUtility(storageKey, { kind: "white-edge", size }, controller.signal);
            controller.signal.throwIfAborted();
            assertCurrentUserSession(session);
            setReport(result);
        } catch (cause) {
            if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "无法检查这张原件");
        } finally {
            if (!controller.signal.aborted) {
                active.current = null;
                setBusy(false);
            }
        }
    }

    return (
        <FunctionCard
            icon={ScanLine}
            title={title}
            detail={readOnly ? "只读预览" : detail}
            badge="本地检查"
            badgeTone="local"
            readOnly={readOnly}
            actions={
                !readOnly && (
                    <>
                        <span role="status">{report ? (report.white === report.total ? "四边均为纯白" : "四边并非全纯白") : storageKey ? "就绪，点击检查" : "等待原图"}</span>
                        <Button type="primary" loading={busy} disabled={!storageKey} onClick={() => void check()}>
                            {report ? "重新检查" : "检查四边"}
                        </Button>
                    </>
                )
            }
        >
            {readOnly ? (
                <p className="text-xs text-muted-foreground">只展示节点，不读取原件。</p>
            ) : (
                <>
                    <FunctionSource label="待检原图" input={storageKey ? input : undefined} alt="输入原图" empty="连接一张商品原图" meta={size ? `${size.width} × ${size.height}` : undefined} />
                    <p className="text-[11.5px] text-muted-foreground">{specInput}</p>
                    {report && (
                        <div className="canvas-function-well" role="status">
                            <strong className="text-xs">{report.white === report.total ? "四边均为纯白" : "四边并非全纯白"}</strong>
                            <p className="mt-1 text-[11.5px] text-muted-foreground">共 {report.total} 个边缘像素；近白指不透明且各通道均 ≥ 245 的非纯白像素。</p>
                            <dl className="canvas-edge-counts">
                                {(
                                    [
                                        ["纯白", report.white],
                                        ["近白", report.nearWhite],
                                        ["非白", report.nonWhite],
                                        ["含透明度", report.nonOpaque],
                                    ] as const
                                ).map(([label, count]) => (
                                    <div key={label}>
                                        <dt>{label}</dt>
                                        <dd>{count}</dd>
                                    </div>
                                ))}
                            </dl>
                        </div>
                    )}
                    {error && (
                        <p role="alert" className="text-xs text-destructive">
                            {error}
                        </p>
                    )}
                </>
            )}
        </FunctionCard>
    );
}

export function PngUtilityNodeContent({ node, contentReadOnly }: { node: CanvasNodeData; contentReadOnly?: boolean }) {
    const { updateMetadata } = useCanvasNodeActions();
    const inputs = useNodeInputs(node.id);
    const input = inputs.length === 1 && isFashionOriginal(inputs[0]) ? inputs[0] : undefined;
    if (!isPngUtilityNode(node.type)) return null;
    const spec = utilities[node.type],
        title = NODE_DEFAULT_SIZE[node.type].title;
    const key = input?.metadata?.storageKey,
        width = input?.metadata?.naturalWidth,
        height = input?.metadata?.naturalHeight;
    const size = width && height ? { width, height } : undefined;
    const square = spec.kind === "square-white" && size ? productSquareSide(size) : undefined;
    const tooLarge = spec.kind === "square-white" && !!size && !square;
    const platform = node.metadata?.detailSlicePlatform ?? "generic";
    const slices = spec.kind === "detail-slices" && size ? detailSliceLayout(size, platform) : undefined;
    const identity = JSON.stringify([getActiveUserScope(), key, input?.id, size, node.type, platform]);
    const readOnly = !updateMetadata || !!contentReadOnly || !!node.metadata?.locked;

    if (spec.kind === "white-edge") {
        return <WhiteEdgeCheckCard key={identity} title={title} detail={spec.detail} specInput={spec.input} input={input} storageKey={key} size={size} readOnly={readOnly} />;
    }

    const sizeMeta = size ? `${size.width} × ${size.height}${spec.kind === "tile-proof" ? ` → ${size.width * 2} × ${size.height * 2}` : ""}${square !== undefined ? ` → ${square} × ${square}` : ""}` : undefined;
    const emptyPrompt = spec.kind === "detail-slices" ? "连接已排好的详情长图" : spec.kind === "trim" || spec.kind === "alpha-plate" || spec.kind === "color-plates" ? "连接一张透明 PNG" : "连接一张商品原图";

    return (
        <FunctionCard
            icon={spec.icon}
            title={title}
            detail={readOnly ? "只读预览" : spec.detail}
            badge="本地像素"
            badgeTone="local"
            readOnly={readOnly}
            actions={
                !readOnly &&
                (spec.kind === "detail-slices" ? (
                    <>
                        <span role="status">{slices?.issue ?? (slices ? `${slices.pieces.length} 张 PNG · 原宽 ${size!.width} px` : key ? "缺少原图尺寸" : "等待长图")}</span>
                        <CanvasFileDownload
                            primary
                            key={identity}
                            label="下载切片 ZIP"
                            filename={`${input?.title || title}-切片.zip`}
                            disabled={!key || !slices || !!slices.issue}
                            makeFile={(signal) => runPngUtility(key!, { kind: "detail-slices", size: size!, platform }, signal)}
                        />
                    </>
                ) : (
                    <>
                        <span role="status">{tooLarge ? PRODUCT_SQUARE_TOO_LARGE : key ? "就绪，本地无损导出" : "等待原图"}</span>
                        <CanvasFileDownload primary key={identity} disabled={!key || tooLarge} label={spec.action} filename={`${input?.title || title}-${spec.file}`} makeFile={(signal) => runPngUtility(key!, { kind: spec.kind, size }, signal)} />
                    </>
                ))
            }
        >
            {readOnly ? (
                <p className="text-xs text-muted-foreground">只展示节点，不读取原件。</p>
            ) : (
                <>
                    <FunctionSource label="输入原图" input={key ? input : undefined} alt="输入原图" empty={emptyPrompt} meta={sizeMeta} />
                    <p className="text-[11.5px] text-muted-foreground">{spec.input}</p>
                    {spec.kind === "density-300" && size && (
                        <p role="status" className="canvas-function-well text-xs font-medium">
                            印刷尺寸约 {((size.width * 25.4) / 300).toFixed(1)} × {((size.height * 25.4) / 300).toFixed(1)} mm（300 PPI）
                        </p>
                    )}
                    {spec.kind === "detail-slices" && (
                        <label className="grid gap-1.5 text-xs font-medium text-muted-foreground" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                            <span>切片规格</span>
                            <select
                                value={platform}
                                onChange={(e) => {
                                    const next = ECOMMERCE_SLICE_SPECS.find((s) => s.id === e.target.value);
                                    if (next) updateMetadata(node.id, { detailSlicePlatform: next.id });
                                }}
                            >
                                {ECOMMERCE_SLICE_SPECS.map((s) => (
                                    <option key={s.id} value={s.id}>
                                        {s.name} · 单张 ≤ {s.maxSliceHeight} px
                                    </option>
                                ))}
                            </select>
                        </label>
                    )}
                </>
            )}
        </FunctionCard>
    );
}

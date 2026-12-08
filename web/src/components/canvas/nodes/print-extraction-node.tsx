import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "antd";
import { Images, ScanLine } from "lucide-react";
import { CachedResourceImage } from "@/components/cached-resource-image";
import { FunctionCard } from "./function-card";
import { ImageCropDialog } from "@/components/image-crop-dialog";
import { createClientUUID } from "@/lib/client-id";
import { rasterBlobSource } from "@/lib/image-raster";
import { downloadName } from "@/lib/media-package";
import { getActiveUserScope } from "@/lib/user-scope";
import { extractPrintPNG, FULL_PRINT_CROP, printExtractionSignature, printSourceKey, type PrintExtractionSettings } from "@/lib/canvas/print-extraction";
import { isFashionOriginal } from "@/lib/canvas/fashion-batch";
import { resourceFileUrl, resourceStorageKey, uploadResourceFile } from "@/services/api/resources";
import { resolveProcessableImageSource } from "@/services/canvas-original-image";
import { downloadBrowserMedia, startBrowserDownload } from "@/services/browser-download";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import { useCanvasNodeActions } from "../canvas-node-action-context";
import { useNodeInputs } from "../canvas-node-graph-context";

type Item = { node: CanvasNodeData; contentReadOnly?: boolean; executionControl?: ReactNode };
type Preview = ReturnType<typeof rasterBlobSource> & Awaited<ReturnType<typeof extractPrintPNG>> & { uploadId: string };

export function PrintExtractionNodeContent({ node, contentReadOnly, executionControl }: Item) {
    const inputs = useNodeInputs(node.id);
    const input = inputs.length === 1 && isFashionOriginal(inputs[0]) ? inputs[0] : undefined;
    const { updateMetadata } = useCanvasNodeActions();
    const { content, storageKey } = input?.metadata || {};
    const source = useMemo(() => printSourceKey(input?.id || "", storageKey, content), [input?.id, storageKey, content]);
    const draft = node.metadata?.printExtraction;
    const settings = draft && draft.source === source ? draft : { source, crop: FULL_PRINT_CROP, tolerance: 24 };
    const edgesOnly = settings.edgesOnly !== false;
    const signature = printExtractionSignature(settings);
    const readOnly = Boolean(contentReadOnly || node.metadata?.locked || !updateMetadata);
    const [busy, setBusy] = useState(false);
    const change = (patch: Partial<PrintExtractionSettings>) => {
        if (!readOnly && !busy) updateMetadata?.(node.id, { printExtraction: { ...settings, ...patch } });
    };
    return (
        <PrintWork key={`${getActiveUserScope()}:${source}:${readOnly}`} node={node} input={input} settings={settings} signature={signature} readOnly={readOnly} onBusyChange={setBusy} onChange={change} executionControl={executionControl}>
            <label className="canvas-function-consent" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
                <input type="checkbox" aria-label="仅移除连通布底" checked={edgesOnly} disabled={!source || readOnly || busy} onChange={(e) => change({ edgesOnly: e.target.checked })} />
                <span>
                    <strong className="block font-medium text-foreground">仅移除连通布底</strong>
                    <span className="text-muted-foreground">{edgesOnly ? "保留被轮廓围住的同色文字与印花。" : "将移除所有匹配的不透明颜色，包括封闭图案内的同色部分。"}</span>
                </span>
            </label>
            <label className="studio-range" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
                <span>底色容差</span>
                <input type="range" aria-label="底色容差" min={0} max={64} step={1} value={settings.tolerance} disabled={!source || readOnly || busy} onChange={(e) => change({ tolerance: e.currentTarget.valueAsNumber })} />
                <output>{settings.tolerance}</output>
            </label>
        </PrintWork>
    );
}

function PrintWork({
    node,
    input,
    settings,
    signature,
    readOnly,
    onBusyChange,
    onChange,
    children,
    executionControl,
}: Item & { input?: CanvasNodeData; settings: PrintExtractionSettings; signature: string; readOnly: boolean; onBusyChange: (busy: boolean) => void; onChange: (patch: Partial<PrintExtractionSettings>) => void; children: ReactNode }) {
    const { updateMetadata, placePrintResult } = useCanvasNodeActions();
    const active = useRef<AbortController | null>(null);
    const [busy, setBusy] = useState("");
    const [error, setError] = useState("");
    const [original, setOriginal] = useState<Awaited<ReturnType<typeof resolveProcessableImageSource>> | null>(null);
    const [preview, setPreview] = useState<Preview | null>(null);
    useEffect(() => {
        onBusyChange(Boolean(busy));
        return () => onBusyChange(false);
    }, [busy, onBusyChange]);
    // 改容差或选区时清除旧预览与任务，不重挂滑杆，否则拖动会在第一步丢失焦点。
    useLayoutEffect(() => {
        setPreview(null);
        setOriginal(null);
        setBusy("");
        setError("");
        return () => {
            active.current?.abort();
            active.current = null;
        };
    }, [signature]);
    useEffect(() => () => original?.release(), [original]);
    useEffect(() => () => preview?.release(), [preview]);
    // 换图或调整参数后不把旧成品当成本轮。上次明确保存的 PNG 仍可单独取回。
    const stored = node.metadata?.storageKey;
    const current = !!stored && node.metadata?.printExtractionResult === signature;
    const filename = `${downloadName(node.title)}.png`;

    async function run(label: string, action: (signal: AbortSignal) => Promise<void>) {
        if (active.current) return;
        const controller = new AbortController();
        active.current = controller;
        setBusy(label);
        setError("");
        try {
            await action(controller.signal);
        } catch (cause) {
            if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "印花处理失败");
        } finally {
            if (!controller.signal.aborted) {
                active.current = null;
                setBusy("");
            }
        }
    }
    function selectCrop() {
        if (!input || readOnly) return;
        void run("读取原图", async (signal) => {
            const handle = await resolveProcessableImageSource(input);
            if (signal.aborted) handle.release();
            else setOriginal(handle);
        });
    }
    function extract() {
        if (!input || readOnly) return;
        void run("提取中", async (signal) => {
            const handle = await resolveProcessableImageSource(input);
            try {
                signal.throwIfAborted();
                const result = await extractPrintPNG(handle.url, settings, signal);
                if (!signal.aborted) setPreview({ ...result, ...rasterBlobSource(result.blob), uploadId: createClientUUID() });
            } finally {
                handle.release();
            }
        });
    }
    function save() {
        if (!preview || !updateMetadata || readOnly) return;
        void run("保存中", async (signal) => {
            const { width, height, blob } = preview;
            const result = await uploadResourceFile(blob, "image", { fileName: filename, width, height, idempotencyKey: preview.uploadId }, undefined, { expectedScope: getActiveUserScope(), signal });
            signal.throwIfAborted();
            if (!result?.id) throw new Error("未收到成品资源编号，PNG 未保存到节点");
            updateMetadata(node.id, {
                printExtraction: settings,
                printExtractionResult: signature,
                storageKey: resourceStorageKey(result.id),
                content: resourceFileUrl(result.id),
                mimeType: "image/png",
                bytes: blob.size,
                naturalWidth: width,
                naturalHeight: height,
            });
        });
    }
    const dimensions = preview || (current ? { width: node.metadata?.naturalWidth, height: node.metadata?.naturalHeight } : null);
    const ready = !!preview || current;
    return (
        <FunctionCard
            tool={node.type}
            title="印花提取"
            detail="去除单色布底，导出透明 PNG"
            badge="本地去背"
            badgeTone="local"
            readOnly={readOnly}
            actions={
                (!readOnly || ready || stored) && (
                    <>
                        {!readOnly && (
                            <>
                                <Button size="small" icon={<ScanLine aria-hidden className="size-3.5" />} disabled={!settings.source || !!busy} onClick={selectCrop}>
                                    选择区域
                                </Button>
                                <Button size="small" type={ready ? "default" : "primary"} disabled={!settings.source || !!busy} onClick={extract}>
                                    提取预览
                                </Button>
                                {preview && !current && (
                                    <Button size="small" disabled={!!busy} onClick={save}>
                                        保存到节点
                                    </Button>
                                )}
                                {current && placePrintResult && (
                                    <Button size="small" icon={<Images aria-hidden className="size-3.5" />} disabled={!!busy} onClick={() => void run("定位结果图", async () => placePrintResult(node.id, stored))}>
                                        使用结果图
                                    </Button>
                                )}
                            </>
                        )}
                        {(ready || stored) && (
                            <Button
                                size="small"
                                type={ready ? "primary" : "default"}
                                disabled={!!busy}
                                onClick={() => (preview ? startBrowserDownload(preview.url, filename) : void run("准备下载", (signal) => downloadBrowserMedia({ fileName: filename, storageKey: stored, signal })))}
                            >
                                {ready ? "下载 PNG" : "下载上次 PNG"}
                            </Button>
                        )}
                    </>
                )
            }
        >
            {executionControl}
            <figure className="canvas-function-print">
                <div className="canvas-function-print-preview">
                    {preview ? (
                        <img src={preview.url} alt="透明印花预览" className="absolute size-full object-contain" draggable={false} />
                    ) : current ? (
                        <CachedResourceImage eager storageKey={stored} alt="已保存的印花" className="absolute size-full object-contain" draggable={false} />
                    ) : settings.source && input ? (
                        <CachedResourceImage storageKey={input.metadata?.storageKey} src={input.metadata?.previewContent || input.metadata?.content} variant="thumbnail" alt="印花输入图" className="absolute size-full object-contain" draggable={false} />
                    ) : (
                        <p>连接印花原图</p>
                    )}
                </div>
                <figcaption role="status">
                    {busy ||
                        (dimensions
                            ? `${dimensions.width} × ${dimensions.height} px · ${current ? "已保存到节点" : "预览未保存"}`
                            : settings.source
                              ? `${input?.title || "原图"} · ${settings.crop.width === 1 && settings.crop.height === 1 ? "整图" : "自定义选区"}`
                              : "等待原图")}
                </figcaption>
            </figure>
            {children}
            {error && (
                <p role="alert" className="text-xs text-destructive">
                    {error}
                </p>
            )}
            {original && (
                <ImageCropDialog
                    open
                    title="选择印花区域"
                    confirmText="应用选区"
                    initialCrop={settings.crop}
                    dataUrl={original.url}
                    onClose={() => setOriginal(null)}
                    onConfirm={(crop) => {
                        onChange({ crop });
                        setOriginal(null);
                    }}
                />
            )}
        </FunctionCard>
    );
}

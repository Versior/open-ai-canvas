import { useEffect, useId, useMemo, useRef, useState, type PointerEvent, type WheelEvent } from "react";
import { Download, ImagePlus, Minus, Plus, Scan } from "lucide-react";
import { packagingPath, packagingDxf, packagingSvg, downloadPackaging, embeddedPackagingResources } from "@/lib/packaging/delivery";
import type { PackagingArtwork, PackagingDocument, PackagingLayout } from "@/lib/packaging/types";
import { resourceFileUrl } from "@/services/api/resources";
import { artworkBounds, artworkEditorBounds, artworkHandles, movePackagingArtwork, resizePackagingArtwork, rotatePackagingArtwork, type ArtworkHandle } from "@/lib/packaging/artwork";
import { packagingPanelBounds } from "@/lib/packaging/production";
import { packagingLayerMarkup } from "@/lib/packaging/layers";
import { packagingSafeArea } from "@/lib/packaging/design";
import { packagingPreflight } from "@/lib/packaging/preflight";
import { measurePackagingText } from "@/lib/packaging/typography";
import { captureUserSession, assertCurrentUserSession } from "@/lib/user-scope";

type Props = {
    document: PackagingDocument;
    layout: PackagingLayout;
    selected: string;
    onSelect: (id: string) => void;
    onArtwork: (id: string, change: Partial<PackagingArtwork>) => void;
    selectedArtwork?: string;
    onSelectArtwork?: (id: string) => void;
    onInteractionStart?: () => void;
    onInteractionCancel?: () => void;
    onInteractionEnd?: () => void;
    onUpload: (file: File) => void;
    name: string;
    resources: Map<string, Blob>;
    onError: (message: string) => void;
    onViewChange?: (view: Partial<PackagingDocument["view"]>) => void;
    readOnly?: boolean;
    busy?: boolean;
    resourceUrl?: (id: string) => string;
};

function invertibleScreenCTM(element: SVGSVGElement | null): DOMMatrix | null {
    const ctm = element?.getScreenCTM();
    if (!ctm) return null;
    const determinant = ctm.a * ctm.d - ctm.b * ctm.c;
    if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12) return null;
    return ctm;
}

export function PackagingDieline(props: Props) {
    const clipPrefix = useId().replace(/[^a-zA-Z0-9_-]/g, "");
    const [zoom, setZoom] = useState(1);
    const [layers, setLayers] = useState({ cut: true, crease: true, bleed: true, names: true, process: false, safe: false });
    const [focused, setFocused] = useState(false);
    const [snap, setSnap] = useState(true);
    const [preview, setPreview] = useState<{ layer: PackagingArtwork; guides: { axis: "x" | "y"; value: number }[] } | null>(null);
    const file = useRef<HTMLInputElement>(null);
    const svg = useRef<SVGSVGElement>(null);
    const [size, setSize] = useState({ width: 500, height: 500 });
    useEffect(() => {
        const node = svg.current;
        if (!node) return;
        const observer = new ResizeObserver(([entry]) => {
            if (!entry) return;
            setSize({ width: Math.max(1, entry.contentRect.width), height: Math.max(1, entry.contentRect.height) });
        });
        observer.observe(node);
        return () => observer.disconnect();
    }, []);
    const drag = useRef<{ art: PackagingArtwork; start: [number, number]; bounds: PackagingLayout["bounds"]; action: "move" | "rotate" | ArtworkHandle; pointerId: number; change?: Partial<PackagingArtwork> }>(null);
    const artworks = preview ? props.document.artworks.map((art) => (art === drag.current?.art ? preview.layer : art)) : props.document.artworks;
    const selectedArt = artworks.find((a) => a.id === props.selectedArtwork);
    const focusedPanel = props.layout.panels.find((p) => p.id === (selectedArt?.panelId || props.selected));
    const naturalBounds = focused && focusedPanel ? packagingPanelBounds(focusedPanel.points) : focused && selectedArt ? artworkBounds(selectedArt) : artworkEditorBounds(props.layout, props.document.artworks);
    const b = drag.current?.bounds ?? naturalBounds;
    const safe = useMemo(() => packagingSafeArea(props.layout), [props.layout]);
    const pad = focused ? 8 : 25;
    const unitsPerPixel = () => {
        const ctm = invertibleScreenCTM(svg.current);
        const scale = ctm ? Math.hypot(ctm.a, ctm.b) : 0;
        if (!Number.isFinite(scale) || scale < 1e-12) return Math.max((b.width + pad * 2) / size.width, (b.height + pad * 2) / size.height);
        return 1 / scale;
    };
    const handleSize = Math.max((b.width + pad * 2) / size.width, (b.height + pad * 2) / size.height) * 10;
    const pointer = (clientX: number, clientY: number) => {
        const ctm = invertibleScreenCTM(svg.current);
        if (!ctm) return null;
        return new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    };
    const start = (e: PointerEvent<SVGElement>, art: PackagingArtwork, action: "move" | "rotate" | ArtworkHandle) => {
        if (e.button !== 0 || drag.current) return;
        e.stopPropagation();
        props.onSelectArtwork?.(art.id);
        if (props.readOnly || art.locked) return;
        e.preventDefault();
        const p = pointer(e.clientX, e.clientY);
        if (!p) return;
        props.onInteractionStart?.();
        drag.current = { art, start: [p.x, p.y], bounds: naturalBounds, action, pointerId: e.pointerId };
        svg.current?.focus();
        svg.current?.setPointerCapture(e.pointerId);
    };
    const end = (commit: boolean) => {
        const gesture = drag.current;
        if (!gesture) return;
        drag.current = null;
        setPreview(null);
        if (commit && gesture.change && props.document.artworks.includes(gesture.art)) props.onArtwork(gesture.art.id, gesture.change);
        if (!commit) props.onInteractionCancel?.();
        props.onInteractionEnd?.();
    };
    const exportSvg = async () => {
        const session = captureUserSession();
        await document.fonts.ready;
        const errors = packagingPreflight(props.document, props.layout, new Map(), measurePackagingText).issues.filter((issue) => issue.severity === "error" && issue.code !== "resource_missing");
        if (errors.length) throw new Error(errors.map((issue) => issue.message).join("；"));
        const images = await embeddedPackagingResources(props.document, props.resources);
        assertCurrentUserSession(session);
        downloadPackaging(new Blob([packagingSvg(props.document, props.layout, images, true, measurePackagingText)], { type: "image/svg+xml" }), props.name, "svg");
    };
    return (
        <section className="pkg-dieline">
            <header>
                <div>
                    <strong>包装刀版</strong>
                    <span>
                        {props.layout.bounds.width.toFixed(1)} × {props.layout.bounds.height.toFixed(1)} mm · {props.layout.parts.length} 部件
                    </span>
                </div>
                <div className="pkg-toolbar">
                    <button
                        type="button"
                        aria-pressed={focused}
                        disabled={!focusedPanel && !selectedArt && !focused}
                        onClick={() => {
                            setFocused((value) => !value);
                            setZoom(1);
                        }}
                    >
                        {focused ? "完整刀版" : "放大当前面"}
                    </button>
                    <button
                        type="button"
                        className="pkg-icon"
                        title="适配完整图稿"
                        aria-label="适配完整图稿"
                        onClick={() => {
                            setFocused(false);
                            setZoom(1);
                        }}
                    >
                        <Scan size={15} />
                    </button>
                    <button type="button" className="pkg-icon" title="缩小刀版" aria-label="缩小刀版" onClick={() => setZoom((v) => Math.max(0.5, v / 1.2))}>
                        <Minus size={15} />
                    </button>
                    <span className="pkg-zoom-readout" aria-label="当前缩放比例">
                        {Math.round(zoom * 100)}%
                    </span>
                    <button type="button" className="pkg-icon" title="放大刀版" aria-label="放大刀版" onClick={() => setZoom((v) => Math.min(4, v * 1.2))}>
                        <Plus size={15} />
                    </button>
                </div>
            </header>
            <div
                className="pkg-paper-scroll"
                onWheel={(event: WheelEvent<HTMLDivElement>) => {
                    if (!event.ctrlKey && !event.metaKey) return;
                    event.preventDefault();
                    setZoom((v) => Math.min(4, Math.max(0.5, event.deltaY < 0 ? v * 1.12 : v / 1.12)));
                }}
            >
                <svg
                    ref={svg}
                    className="pkg-paper"
                    style={{ width: `${zoom * 100}%`, minWidth: `${zoom * 100}%`, height: `${zoom * 100}%`, minHeight: `${zoom * 100}%` }}
                    viewBox={`${b.x - pad} ${b.y - pad} ${b.width + pad * 2} ${b.height + pad * 2}`}
                    role="img"
                    aria-label="包装刀版预览"
                    tabIndex={0}
                    onPointerDown={(e) => {
                        if (e.target === e.currentTarget) props.onSelectArtwork?.("");
                    }}
                    onKeyDown={(e) => {
                        if (props.readOnly) return;
                        if (e.key === "Escape") {
                            e.stopPropagation();
                            end(false);
                            props.onSelectArtwork?.("");
                            return;
                        }
                        if (!selectedArt || selectedArt.locked || drag.current || e.metaKey || e.ctrlKey) return;
                        const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
                        if (!direction) return;
                        e.preventDefault();
                        const step = e.altKey ? 0.1 : e.shiftKey ? 10 : 1;
                        props.onArtwork(selectedArt.id, { x: selectedArt.x + direction[0] * step, y: selectedArt.y + direction[1] * step });
                    }}
                    onKeyUp={(e) => {
                        if (e.key.startsWith("Arrow")) props.onInteractionEnd?.();
                    }}
                    onPointerMove={(e) => {
                        if (!drag.current || drag.current.pointerId !== e.pointerId) return;
                        const p = pointer(e.clientX, e.clientY);
                        if (!p) return;
                        const { art, start, action } = drag.current;
                        let change: Partial<PackagingArtwork>;
                        let guides: { axis: "x" | "y"; value: number }[] = [];
                        if (action === "move") {
                            const panel = props.layout.panels.find((v) => v.id === art.panelId);
                            const move = movePackagingArtwork(art, [p.x - start[0], p.y - start[1]], panel ? packagingPanelBounds(panel.points) : props.layout.bounds, unitsPerPixel() * 6, snap && !e.altKey);
                            change = { x: move.x, y: move.y };
                            guides = move.guides;
                        } else {
                            change = action === "rotate" ? rotatePackagingArtwork(art, start, [p.x, p.y], e.shiftKey) : resizePackagingArtwork(art, action, [p.x - start[0], p.y - start[1]], !e.altKey);
                        }
                        drag.current.change = change;
                        setPreview({ layer: { ...art, ...change }, guides });
                    }}
                    onPointerUp={(e) => {
                        if (drag.current?.pointerId !== e.pointerId) return;
                        end(true);
                        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
                    }}
                    onPointerCancel={(e) => {
                        if (drag.current?.pointerId === e.pointerId) end(false);
                    }}
                    onLostPointerCapture={(e) => {
                        if (drag.current?.pointerId === e.pointerId) end(false);
                    }}
                >
                    <defs>
                        <clipPath id={`${clipPrefix}-focus`}>
                            <rect x={b.x - pad} y={b.y - pad} width={b.width + pad * 2} height={b.height + pad * 2} />
                        </clipPath>
                        <clipPath id={`${clipPrefix}-structure`}>
                            <path d={props.layout.cuts.map((p) => packagingPath(p)).join(" ")} clipRule="evenodd" />
                        </clipPath>
                        {props.layout.panels.map((panel) => (
                            <clipPath key={panel.id} id={`${clipPrefix}-${panel.id}`}>
                                <path d={[panel.points, ...panel.holes].map((p) => packagingPath(p)).join(" ")} clipRule="evenodd" />
                            </clipPath>
                        ))}
                    </defs>
                    <g clipPath={focused ? `url(#${clipPrefix}-focus)` : undefined}>
                        {props.layout.panels.map((panel) => (
                            <path
                                key={panel.id}
                                className={props.selected === panel.id ? "is-selected" : ""}
                                d={[panel.points, ...panel.holes].map((p) => packagingPath(p)).join(" ")}
                                fillRule="evenodd"
                                fill={props.selected === panel.id ? "#dbe6bd" : "#fbfaf7"}
                                stroke="#e2ded7"
                                strokeWidth={0.2}
                                onClick={() => {
                                    props.onSelectArtwork?.("");
                                    props.onSelect(props.selected === panel.id ? "" : panel.id);
                                }}
                            >
                                <title>{panel.name}</title>
                            </path>
                        ))}
                        {artworks
                            .filter((a) => a.visible !== false && (a.role === "artwork" || layers.process || a.id === props.selectedArtwork))
                            .map((art) => (
                                <g key={art.id} clipPath={`url(#${clipPrefix}-${art.panelId || "structure"})`}>
                                    <g
                                        opacity={art.opacity}
                                        transform={`rotate(${art.rotation} ${art.x + art.width / 2} ${art.y + art.height / 2})`}
                                        className={`pkg-art-image ${art.role !== "artwork" ? "is-mask" : ""}`}
                                        onClick={(e) => e.stopPropagation()}
                                        onPointerDown={(e) => start(e, art, "move")}
                                        dangerouslySetInnerHTML={{
                                            __html: packagingLayerMarkup(
                                                art,
                                                art.content ? "" : (props.resourceUrl || resourceFileUrl)(art.resourceId),
                                                art.role === "artwork" ? undefined : art.role === "foil" ? "#d9b465" : art.role === "silver" ? "#c6cbd6" : "#849f91",
                                            ),
                                        }}
                                    />
                                </g>
                            ))}
                        {layers.cut ? (
                            <g stroke="#ce4f60" strokeWidth={0.4} fill="none" pointerEvents="none">
                                {props.layout.cuts.map((p, i) => (
                                    <path key={i} d={packagingPath(p)} />
                                ))}
                            </g>
                        ) : null}
                        {layers.crease ? (
                            <g stroke="#4677c6" strokeWidth={0.35} strokeDasharray="2 1.3" fill="none" pointerEvents="none">
                                {props.layout.creases.map((p, i) => (
                                    <path key={i} d={packagingPath(p, false)} />
                                ))}
                            </g>
                        ) : null}
                        {layers.bleed ? (
                            <g stroke="#739c58" strokeWidth={0.25} fill="none" pointerEvents="none">
                                {props.layout.bleed.map((p, i) => (
                                    <path key={i} d={packagingPath(p)} />
                                ))}
                            </g>
                        ) : null}
                        {layers.names
                            ? props.layout.panels.map((panel) => (
                                  <text
                                      key={panel.id}
                                      x={panel.points.reduce((s, p) => s + p[0], 0) / panel.points.length}
                                      y={panel.points.reduce((s, p) => s + p[1], 0) / panel.points.length}
                                      fontSize={Math.max(3, Math.min(5, props.document.parameters.length / 25))}
                                      textAnchor="middle"
                                      fill="#776e61"
                                      pointerEvents="none"
                                  >
                                      {panel.name}
                                  </text>
                              ))
                            : null}
                        {layers.safe ? (
                            <g className="pkg-safe-outline" fill="none" strokeWidth={0.4} strokeDasharray="1.5 1" pointerEvents="none">
                                <path d={safe.map((points) => packagingPath(points)).join(" ")} />
                            </g>
                        ) : null}
                        {preview?.guides.map((guide) => (
                            <line
                                key={guide.axis}
                                className="pkg-art-guide"
                                pointerEvents="none"
                                x1={guide.axis === "x" ? guide.value : b.x}
                                x2={guide.axis === "x" ? guide.value : b.x + b.width}
                                y1={guide.axis === "y" ? guide.value : b.y}
                                y2={guide.axis === "y" ? guide.value : b.y + b.height}
                            />
                        ))}
                        {selectedArt && !selectedArt.locked && selectedArt.visible !== false && !props.readOnly ? (
                            <g className="pkg-art-transform" transform={`translate(${selectedArt.x + selectedArt.width / 2} ${selectedArt.y + selectedArt.height / 2}) rotate(${selectedArt.rotation})`}>
                                <rect x={-selectedArt.width / 2} y={-selectedArt.height / 2} width={selectedArt.width} height={selectedArt.height} fill="none" pointerEvents="none" />
                                <line x1={0} x2={0} y1={-selectedArt.height / 2} y2={-selectedArt.height / 2 - handleSize * 3} pointerEvents="none" />
                                {artworkHandles.map((handle) => (
                                    <rect
                                        key={handle.join()}
                                        aria-label={`缩放图稿 ${handle.join(",")}`}
                                        x={(handle[0] * selectedArt.width) / 2 - handleSize / 2}
                                        y={(handle[1] * selectedArt.height) / 2 - handleSize / 2}
                                        width={handleSize}
                                        height={handleSize}
                                        onPointerDown={(e) => start(e, selectedArt, handle)}
                                    />
                                ))}
                                <circle aria-label="旋转图稿" cx={0} cy={-selectedArt.height / 2 - handleSize * 3} r={handleSize * 0.65} onPointerDown={(e) => start(e, selectedArt, "rotate")} />
                            </g>
                        ) : null}
                        {props.document.view.dimensions
                            ? props.layout.dimensions.map((v, i) => (
                                  <g key={i} stroke="#79736a" strokeWidth={0.3}>
                                      <path d={packagingPath([v.a, v.b], false)} fill="none" />
                                      <text x={(v.a[0] + v.b[0]) / 2} y={(v.a[1] + v.b[1]) / 2 - 3} fontSize={4} fill="#555" stroke="none" textAnchor="middle">
                                          {v.label}
                                      </text>
                                  </g>
                              ))
                            : null}
                    </g>
                </svg>
            </div>
            <div className="pkg-dieline-footer">
                <div className="pkg-layer-switches">
                    {(
                        [
                            ["cut", "切线"],
                            ["crease", "折线"],
                            ["bleed", "出血"],
                            ["names", "面名"],
                            ["process", "工艺"],
                            ["safe", "安全区"],
                        ] as const
                    ).map(([key, label]) => (
                        <label key={key}>
                            <input type="checkbox" checked={layers[key]} onChange={(e) => setLayers((v) => ({ ...v, [key]: e.target.checked }))} />
                            {label}
                        </label>
                    ))}
                    {props.onViewChange ? (
                        <label>
                            <input type="checkbox" checked={Boolean(props.document.view.dimensions)} onChange={(e) => props.onViewChange!({ dimensions: e.target.checked })} />
                            尺寸线
                        </label>
                    ) : null}
                </div>
                {!props.readOnly ? (
                    <div className="pkg-art-help">
                        <label>
                            <input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} />
                            毫米／面板吸附
                        </label>
                        <span>{selectedArt ? `${selectedArt.name} · ${artworkBounds(selectedArt).width.toFixed(1)} × ${artworkBounds(selectedArt).height.toFixed(1)} mm` : "点击图稿拖拽排版 · Ctrl+滚轮缩放"}</span>
                    </div>
                ) : null}
                <div className="pkg-toolbar">
                    {!props.readOnly ? (
                        <button type="button" disabled={props.busy} onClick={() => file.current?.click()}>
                            <ImagePlus size={15} />
                            {props.selected ? "给当前面贴图" : "导入整版设计"}
                        </button>
                    ) : null}
                    <button
                        type="button"
                        data-requires-login
                        onClick={() => {
                            void exportSvg().catch((e: Error) => props.onError(e.message));
                        }}
                    >
                        <Download size={15} />
                        SVG
                    </button>
                    <button type="button" data-requires-login onClick={() => downloadPackaging(new Blob([packagingDxf(props.layout)], { type: "application/dxf" }), props.name, "dxf")}>
                        DXF
                    </button>
                </div>
            </div>
            <input
                ref={file}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                hidden
                disabled={props.busy}
                onChange={(e) => {
                    if (!props.busy && e.target.files?.[0]) props.onUpload(e.target.files[0]);
                    e.target.value = "";
                }}
            />
        </section>
    );
}

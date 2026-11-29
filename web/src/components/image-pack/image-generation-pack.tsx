import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { PackImage } from "./image-pack-scene";
import { useImagePackCycle } from "./use-image-pack-cycle.mjs";
import "./image-pack-reveal.css";

const ImagePackReveal = lazy(() => import("./image-pack-reveal"));
const RESULT_IMAGES = "[data-image-pack-result] img, img[data-image-pack-result]";

/** 只为本次挂载亲眼看到生成完成的图片开包；图片加载和任务状态各自负责就绪。 */
export function ImageGenerationPack({
    pending,
    succeeded,
    resultKey,
    taskId,
    resultUnavailable = false,
    disabled = false,
    label = "正在生成图片",
    pendingActions,
    className = "",
    style,
    children,
}: {
    pending: boolean;
    succeeded: boolean;
    resultKey?: string;
    taskId?: string;
    resultUnavailable?: boolean;
    disabled?: boolean;
    label?: ReactNode;
    pendingActions?: ReactNode;
    className?: string;
    style?: CSSProperties;
    children: ReactNode | ((active: boolean) => ReactNode);
}) {
    const { active, awaitingResult, currentResult, complete } = useImagePackCycle({ pending, succeeded, resultKey, taskId, disabled, resultUnavailable });
    const [reveal, setReveal] = useState<{ images: PackImage[]; results: HTMLDivElement; key?: string } | null>(null);
    const [fadeResult, setFadeResult] = useState(false);
    const [anchor, setAnchor] = useState<HTMLSpanElement | null>(null);
    const resultsRef = useRef<HTMLDivElement>(null);
    const stage = useRef<HTMLDivElement>(null);
    const waitingSize = useRef<{ width: number; height: number }>(undefined);
    const pendingUI = useRef<{ label: ReactNode; actions: ReactNode } | null>(null);
    useLayoutEffect(() => {
        if (pending && active) {
            waitingSize.current = { width: stage.current!.offsetWidth, height: stage.current!.offsetHeight };
            pendingUI.current = { label, actions: pendingActions };
        } else if (!active || awaitingResult) pendingUI.current = null;
    });
    const waitingLabel = pending ? label : pendingUI.current?.label;
    const waitingActions = pending ? pendingActions : pendingUI.current?.actions;
    if (pending && fadeResult) setFadeResult(false);
    if (reveal && (!awaitingResult || !currentResult || reveal.key !== resultKey)) setReveal(null);
    const revealWithoutScene = useCallback(() => {
        setFadeResult(true);
        complete();
    }, [complete]);
    const prepare = useCallback(() => {
        const results = resultsRef.current;
        if (!awaitingResult || !currentResult || !results) return;
        const elements = Array.from(results.querySelectorAll<HTMLImageElement>(RESULT_IMAGES));
        if (elements.length > 8) return complete();
        if (!elements.length || elements.some((image) => image.dataset.canvasImageReady === "false" || !image.complete || !image.naturalWidth)) return;
        const next = elements.map((image, index) => ({ url: image.currentSrc || image.src, label: image.alt || `作品 ${index + 1}` }));
        setReveal((current) =>
            current?.key === resultKey && current?.results === results && current.images.length === next.length && current.images.every((image, index) => image.url === next[index].url) ? current : { images: next, results, key: resultKey },
        );
    }, [awaitingResult, complete, currentResult, resultKey]);
    useEffect(() => {
        if (!awaitingResult) return;
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || stage.current?.closest(".no-motion")) {
            complete();
            return;
        }
        const bounds = stage.current!.getBoundingClientRect();
        if (bounds.bottom < 0 || bounds.top > window.innerHeight || bounds.right < 0 || bounds.left > window.innerWidth) {
            complete();
            return;
        }
        prepare();
    }, [awaitingResult, children, prepare, complete]);
    return (
        <div ref={stage} className={`image-pack-slot ${className}`} style={style} data-active={active || undefined} data-fade-result={fadeResult || undefined}>
            <div
                ref={resultsRef}
                className="image-pack-slot-body"
                inert={active || undefined}
                onLoadCapture={awaitingResult ? prepare : undefined}
                onErrorCapture={
                    awaitingResult && currentResult
                        ? (event) => {
                              const image = event.target;
                              if (image instanceof Element && image.matches(RESULT_IMAGES) && image.getAttribute("data-canvas-image-ready") !== "false" && event.currentTarget.contains(image)) complete();
                          }
                        : undefined
                }
            >
                {typeof children === "function" ? children(active) : children}
            </div>
            {active ? (
                <>
                    <div className="image-pack-slot-waiting" style={awaitingResult ? waitingSize.current : undefined}>
                        <div className="image-pack-slot-waiting-content">
                            <span ref={setAnchor} className="image-generation-packet" aria-hidden />
                            <div className="image-pack-slot-label" role={awaitingResult || typeof waitingLabel === "string" ? "status" : undefined}>
                                {awaitingResult ? "图片已生成，正在准备…" : waitingLabel}
                            </div>
                        </div>
                    </div>
                    {!awaitingResult && waitingActions ? (
                        <div className="image-pack-slot-actions" data-canvas-no-zoom>
                            {waitingActions}
                        </div>
                    ) : null}
                    {awaitingResult && reveal && anchor ? (
                        <Suspense fallback={null}>
                            <ImagePackReveal images={reveal.images} anchor={anchor} results={reveal.results} onComplete={complete} onFallback={revealWithoutScene} />
                        </Suspense>
                    ) : null}
                </>
            ) : null}
        </div>
    );
}

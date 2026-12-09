import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { useTranslation } from "react-i18next";
import { useAppearanceStore } from "@/stores/use-appearance-store";
import { cn } from "@/lib/utils";
import "./brand-film.css";

/** 品牌影片作为循环背景展示；读取失败时提供重试。 */
export function BrandFilm({ className, controls = false }: { className?: string; controls?: boolean | "compact" }) {
    const appearance = useAppearanceStore((state) => state.appearance);
    const reducedMotion = useReducedMotion();
    const { t } = useTranslation();
    const ref = useRef<HTMLVideoElement>(null);
    const [failed, setFailed] = useState(false);
    const autoplay = appearance.authVideoAutoplay && !reducedMotion;
    const compact = controls === "compact";
    const [needsPlay, setNeedsPlay] = useState(!autoplay || compact);

    useEffect(() => {
        setFailed(Boolean(ref.current?.error));
        setNeedsPlay(!autoplay || compact);
    }, [appearance.authVideoUrl, autoplay, compact]);

    useEffect(() => {
        const video = ref.current;
        if (!video) return;
        const start = () =>
            void video.play().catch((error: DOMException) => {
                if (video.error) setFailed(true);
                if (error.name === "NotAllowedError") setNeedsPlay(true);
            });
        let resumeOnReturn = autoplay;
        if (autoplay && !document.hidden) start();
        else video.pause();
        const update = () => {
            if (document.hidden) {
                resumeOnReturn = controls ? !video.paused : autoplay;
                video.pause();
            } else if (resumeOnReturn) start();
        };
        document.addEventListener("visibilitychange", update);
        return () => document.removeEventListener("visibilitychange", update);
    }, [autoplay, appearance.authVideoUrl, controls]);

    if (!appearance.authVideoUrl) return null;
    const play = () => {
        if (ref.current?.error) ref.current.load();
        setFailed(false);
        void ref.current?.play().catch((error: DOMException) => {
            if (ref.current?.error) setFailed(true);
            if (error.name === "NotAllowedError") setNeedsPlay(true);
        });
    };

    return (
        <div className={cn("brand-film", className)}>
            <video
                ref={ref}
                src={appearance.authVideoUrl}
                poster={appearance.authVideoPosterUrl || undefined}
                autoPlay={autoplay}
                muted
                loop
                playsInline
                controls={controls === true}
                preload={autoplay || !appearance.authVideoPosterUrl ? "metadata" : "none"}
                aria-label={t("auth.brandFilm", { brand: appearance.brandName })}
                onLoadedMetadata={(event) => {
                    // iOS 没有 poster 时，显式定位首帧才能显示静止的视频画面。
                    if (!appearance.authVideoPosterUrl && event.currentTarget.paused) event.currentTarget.currentTime = 0.001;
                }}
                onPlaying={() => setNeedsPlay(false)}
                onPause={() => setNeedsPlay(true)}
                onError={() => setFailed(true)}
            />
            {compact && !failed ? (
                <button type="button" className="brand-film-toggle" aria-label={t(needsPlay ? "auth.playVideo" : "account.welcome.pause")} onClick={needsPlay ? play : () => ref.current?.pause()}>
                    {needsPlay ? <Play size={17} aria-hidden="true" /> : <Pause size={17} aria-hidden="true" />}
                </button>
            ) : null}
            {failed || (!controls && needsPlay) ? (
                <div className="brand-film-status">
                    {failed ? <span role="alert">{t("auth.videoLoadFailed")}</span> : null}
                    <button type="button" onClick={play}>
                        {t(failed ? "common.retry" : "auth.playVideo")}
                    </button>
                </div>
            ) : null}
        </div>
    );
}

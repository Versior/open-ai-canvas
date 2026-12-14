import { ArrowDown, ArrowUpRight, ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import { BrandFilm } from "@/components/brand/brand-film";
import { BrandWordmark } from "@/components/brand/brand-logo";
import { usePageTitle } from "@/hooks/use-page-title";
import { brandStudioLabel, useAppearanceStore } from "@/stores/use-appearance-store";
import { extendedWorkshops, showcases, stageBeats } from "./story";
import "./welcome.css";

const MIIT_FILING_URL = "https://beian.miit.gov.cn/";

export default function WelcomePage() {
    const { t } = useTranslation();
    const appearance = useAppearanceStore((state) => state.appearance);
    const { brandName, footerCopyright, icpFilingEnabled, icpFilingNumber } = appearance;
    usePageTitle("");

    return (
        <div className="welcome-page">
            <a className="welcome-skip" href="#workbench">
                {t("account.welcome.skip")}
            </a>

            <header className="welcome-header">
                <div className="welcome-frame welcome-header-inner">
                    <a className="welcome-brand" href="/welcome" aria-label={t("shell.brandHome", { brand: brandName })}>
                        <BrandWordmark theme="dark" builtinClassName="welcome-brand-wordmark" />
                    </a>
                    <nav aria-label={t("account.welcome.nav")}>
                        <a href="#workbench">{t("account.welcome.navWorkbench")}</a>
                        <a href="#capabilities">延展片场</a>
                        <a href="#workflow">登场流程</a>
                        <a className="welcome-nav-login" href="/login?next=%2Fcreate">
                            {t("auth.login.submit")}
                        </a>
                    </nav>
                </div>
            </header>

            <main>
                <section className="welcome-hero" aria-labelledby="welcome-title">
                    <BrandFilm className="welcome-home-film" controls="compact" />
                    <div className="welcome-hero-copy welcome-frame">
                        <div className="welcome-hero-lockup">
                            <p className="welcome-stage-cue" aria-hidden="true">
                                <span className="welcome-cue-dot" />
                                <span>{`${brandStudioLabel(appearance)} · VISUAL THEATER`}</span>
                            </p>
                            <h1 id="welcome-title">{t("account.welcome.hero.headline")}</h1>
                            <p className="welcome-hero-subtitle">
                                {t("account.welcome.chapters.opening.subtitle")} {t("account.welcome.chapters.opening.description")}
                            </p>
                            <div className="welcome-hero-actions">
                                <a className="welcome-action" href="/create">
                                    <span>{t("account.welcome.start")}</span>
                                    <ArrowUpRight className="welcome-action-arrow" size={17} aria-hidden="true" />
                                </a>
                                <a className="welcome-action-secondary" href="#workbench">
                                    <span>步入舞台</span>
                                    <ArrowDown size={15} aria-hidden="true" />
                                </a>
                            </div>
                        </div>
                        <div className="welcome-light-thread" aria-hidden="true" />
                    </div>
                </section>

                <section id="workbench" className="welcome-stage-section welcome-workbench" tabIndex={-1} aria-labelledby="welcome-workbench-title">
                    <div className="welcome-spotlight-cone" aria-hidden="true" />
                    <div className="welcome-dust-field" aria-hidden="true" />

                    <div className="welcome-frame welcome-stage-inner">
                        <div className="welcome-centered-head">
                            <p className="welcome-eyebrow">
                                <span className="welcome-cue-dot" aria-hidden="true" />
                                <span>CENTER STAGE</span>
                            </p>
                            <h2 id="welcome-workbench-title" className="welcome-workbench-heading">
                                {t("account.welcome.workbenchTitle")}
                            </h2>
                            <p className="welcome-centered-desc">一束聚光灯照亮三座核心创作舞台，让每一种视觉构想悬浮成型。</p>
                        </div>

                        <div className="welcome-stage-floor-wrap">
                            <ul className="welcome-cards" role="list">
                                {showcases.map((item) => (
                                    <li key={item.href} className={`welcome-card-slot is-${item.position}`}>
                                        <a className="welcome-card" href={item.href}>
                                            <div className="welcome-card-media">
                                                <img src={item.image} alt="" loading="lazy" decoding="async" />
                                                <span className="welcome-card-sheen" aria-hidden="true" />
                                                <span className="welcome-card-index" aria-hidden="true">
                                                    {item.index}
                                                </span>
                                            </div>
                                            <div className="welcome-card-overlay">
                                                <div className="welcome-card-text">
                                                    <h3>{t(item.name)}</h3>
                                                    <p>{t(item.detail)}</p>
                                                </div>
                                                <span className="welcome-card-arrow-wrap" aria-hidden="true">
                                                    <ArrowUpRight className="welcome-card-arrow" size={16} />
                                                </span>
                                            </div>
                                        </a>
                                    </li>
                                ))}
                            </ul>

                            <div className="welcome-stage-rings" aria-hidden="true">
                                <span className="welcome-orbit-pool" />
                                <span className="welcome-orbit-ring is-inner" />
                                <span className="welcome-orbit-ring is-outer" />
                            </div>
                        </div>
                    </div>
                </section>

                <section id="capabilities" className="welcome-stage-section welcome-orbit-gallery" aria-labelledby="welcome-capabilities-title">
                    <div className="welcome-frame welcome-stage-inner">
                        <div className="welcome-centered-head">
                            <p className="welcome-eyebrow">
                                <span className="welcome-cue-dot is-ivory" aria-hidden="true" />
                                <span>ORBITAL FRAMES</span>
                            </p>
                            <h2 id="welcome-capabilities-title" className="welcome-section-title">
                                光环之外，延展全维片场
                            </h2>
                            <p className="welcome-centered-desc">无限节点画布、短剧分镜与 3D 包装打样环绕同一束光源，随时无缝切换。</p>
                        </div>

                        <div className="welcome-arc-wrap">
                            <div className="welcome-arc-line" aria-hidden="true" />
                            <ul className="welcome-orbital-grid" role="list">
                                {extendedWorkshops.map((item, idx) => {
                                    const title = "nameKey" in item ? t(item.nameKey) : item.fallbackName;
                                    const detail = "detailKey" in item ? t(item.detailKey) : item.fallbackDetail;
                                    return (
                                        <li key={item.href} className={`welcome-orbital-slot is-pos-${idx}`}>
                                            <a className="welcome-orbital-card" href={item.href}>
                                                <div className="welcome-orbital-media">
                                                    <img src={item.image} alt="" loading="lazy" decoding="async" />
                                                    <span className="welcome-card-sheen" aria-hidden="true" />
                                                    <span className="welcome-orbital-index" aria-hidden="true">
                                                        {item.index}
                                                    </span>
                                                </div>
                                                <div className="welcome-orbital-body">
                                                    <div className="welcome-orbital-title-row">
                                                        <h3>{title}</h3>
                                                        <ArrowUpRight className="welcome-card-arrow" size={15} aria-hidden="true" />
                                                    </div>
                                                    <p>{detail}</p>
                                                </div>
                                            </a>
                                        </li>
                                    );
                                })}
                            </ul>
                        </div>
                    </div>
                </section>

                <section id="workflow" className="welcome-stage-section welcome-beats-section" aria-labelledby="welcome-workflow-title">
                    <div className="welcome-frame welcome-stage-inner">
                        <div className="welcome-centered-head">
                            <p className="welcome-eyebrow">
                                <span className="welcome-cue-dot" aria-hidden="true" />
                                <span>LIGHT SEQUENCE</span>
                            </p>
                            <h2 id="welcome-workflow-title" className="welcome-section-title">
                                一束光落下的三个瞬间
                            </h2>
                        </div>

                        <div className="welcome-horizon-wrap">
                            <div className="welcome-horizon-line" aria-hidden="true" />
                            <ol className="welcome-beats">
                                {stageBeats.map((beat, idx) => (
                                    <li key={beat.index} className={`welcome-beat is-intensity-${idx + 1}`}>
                                        <div className="welcome-beat-beam" aria-hidden="true" />
                                        <span className={`welcome-beat-node ${idx === 2 ? "is-lit" : ""}`} aria-hidden="true" />
                                        <p className="welcome-beat-kicker">
                                            <span>{beat.index}</span>
                                            <span className="welcome-beat-sep" aria-hidden="true" />
                                            <span>{beat.cue}</span>
                                        </p>
                                        <h3>{t(beat.titleKey)}</h3>
                                        <p className="welcome-beat-desc">{beat.description}</p>
                                    </li>
                                ))}
                            </ol>
                        </div>
                    </div>
                </section>
            </main>

            <footer className="welcome-footer" aria-label={t("account.layout.footer.label")}>
                <div className="welcome-footer-glow" aria-hidden="true" />
                <div className="welcome-frame welcome-footer-inner">
                    <div className="welcome-footer-brand">
                        <BrandWordmark theme="dark" builtinClassName="welcome-footer-wordmark" />
                        <span className="welcome-footer-sep" aria-hidden="true" />
                        <span>{t("account.welcome.footer")}</span>
                    </div>
                    <div className="welcome-footer-copy" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px 14px" }}>
                        <span>{footerCopyright}</span>
                        {icpFilingEnabled && icpFilingNumber ? (
                            <>
                                <span className="welcome-footer-sep" aria-hidden="true" />
                                <a href={MIIT_FILING_URL} target="_blank" rel="noopener noreferrer" aria-label={t("account.layout.footer.icpLink", { number: icpFilingNumber })} style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
                                    <span>{icpFilingNumber}</span>
                                    <ExternalLink size={12} aria-hidden="true" />
                                </a>
                            </>
                        ) : null}
                    </div>
                </div>
            </footer>
        </div>
    );
}

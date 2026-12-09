import { ArrowUpRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { BrandFilm } from "@/components/brand/brand-film";
import { BrandWordmark } from "@/components/brand/brand-logo";
import { useAppearanceStore } from "@/stores/use-appearance-store";
import { showcases } from "./story";
import "./welcome.css";

export default function WelcomePage() {
    const { t } = useTranslation();
    const { brandName, footerCopyright } = useAppearanceStore((state) => state.appearance);

    return (
        <div className="welcome-page">
            <a className="welcome-skip" href="#workbench">
                {t("account.welcome.skip")}
            </a>
            <header className="welcome-header welcome-frame">
                <a className="welcome-brand" href="/welcome" aria-label={t("shell.brandHome", { brand: brandName })}>
                    <BrandWordmark theme="dark" builtinClassName="welcome-brand-wordmark" />
                </a>
                <nav aria-label={t("account.welcome.nav")}>
                    <a href="#workbench">{t("account.welcome.navWorkbench")}</a>
                    <a href="/login?next=%2Fcreate">{t("auth.login.submit")}</a>
                </nav>
            </header>
            <main>
                <section className="welcome-hero" aria-labelledby="welcome-title">
                    <div className="welcome-hero-copy welcome-frame">
                        <div className="welcome-hero-lockup">
                            <h1 id="welcome-title">{t("account.welcome.hero.headline")}</h1>
                            <div className="welcome-hero-actions">
                                <a className="welcome-action" href="/create">
                                    {t("account.welcome.start")} <ArrowUpRight size={17} aria-hidden="true" />
                                </a>
                            </div>
                        </div>
                    </div>
                    <BrandFilm className="welcome-home-film" controls="compact" />
                </section>

                <section id="workbench" className="welcome-workbench welcome-frame" tabIndex={-1} aria-labelledby="welcome-workbench-title">
                    <h2 id="welcome-workbench-title" className="welcome-workbench-heading">
                        {t("account.welcome.workbenchTitle")}
                    </h2>
                    <ul className="welcome-cards" role="list">
                        {showcases.map((item) => (
                            <li key={item.href}>
                                <a className="welcome-card" href={item.href}>
                                    <div className="welcome-card-preview">
                                        <img src={item.image} alt="" loading="lazy" decoding="async" />
                                    </div>
                                    <div className="welcome-card-body">
                                        <div>
                                            <h3>{t(item.name)}</h3>
                                            <p>{t(item.detail)}</p>
                                        </div>
                                        <ArrowUpRight className="welcome-card-arrow" size={17} aria-hidden="true" />
                                    </div>
                                </a>
                            </li>
                        ))}
                    </ul>
                </section>
            </main>
            <footer className="welcome-footer welcome-frame">{footerCopyright}</footer>
        </div>
    );
}

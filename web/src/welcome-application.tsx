import { StrictMode, useEffect, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { i18n, i18nReady, translate } from "@/i18n";
import { applySkinTheme } from "@/lib/skin-themes";
import WelcomePage from "@/pages/welcome";
import { refreshPublicAppearance } from "@/services/appearance-bootstrap";
import { getWelcomeAvailability } from "@/services/api/welcome";
import { installSiteTrafficCollector } from "@/services/site-traffic";
import { applyAppearanceMetadata, useAppearanceStore } from "@/stores/use-appearance-store";
import { useLocaleStore } from "@/stores/use-locale-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { applyThemeBrandVariables } from "@/themes/apply";

function WelcomeApplication() {
    const appearance = useAppearanceStore((state) => state.appearance);
    const resolved = useAppearanceStore((state) => state.resolved);
    const theme = useThemeStore((state) => state.theme);
    const locale = useLocaleStore((state) => state.locale);

    useLayoutEffect(() => {
        document.documentElement.lang = locale;
    }, [locale]);

    useLayoutEffect(() => {
        document.documentElement.classList.toggle("dark", theme === "dark");
        document.documentElement.style.colorScheme = theme;
        if (!resolved) return;
        applyThemeBrandVariables(appearance.brandName);
        applySkinTheme(appearance.activeSkin, theme);
        applyAppearanceMetadata(appearance);
    }, [appearance, resolved, theme]);

    useEffect(() => {
        const refresh = () => {
            if (document.visibilityState === "visible") void refreshPublicAppearance();
        };
        window.addEventListener("focus", refresh);
        document.addEventListener("visibilitychange", refresh);
        return () => {
            window.removeEventListener("focus", refresh);
            document.removeEventListener("visibilitychange", refresh);
        };
    }, []);

    return (
        <I18nextProvider i18n={i18n}>
            <WelcomePage />
        </I18nextProvider>
    );
}

let disposeTraffic: (() => void) | undefined;
let disposed = false;
if (import.meta.hot)
    import.meta.hot.dispose(() => {
        disposed = true;
        disposeTraffic?.();
    });

async function renderWelcome() {
    try {
        const [{ welcomeEnabled }] = await Promise.all([getWelcomeAvailability(), i18nReady]);
        if (disposed) return;
        if (welcomeEnabled !== true) {
            window.location.replace("/");
            return;
        }
        createRoot(document.getElementById("root")!).render(
            <StrictMode>
                <WelcomeApplication />
            </StrictMode>,
        );
        disposeTraffic = installSiteTrafficCollector();
    } catch (error) {
        if (disposed) return;
        console.error("Welcome page initialization failed", error);
        createRoot(document.getElementById("root")!).render(
            <main role="alert">
                <p>{translate("account.welcome.openFailed")}</p>
                <button onClick={() => window.location.reload()}>{translate("common.retry")}</button>
                <a href="/">{translate("auth.backHome")}</a>
            </main>,
        );
    }
}

void renderWelcome();

import { afterEach, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { canvasAppearanceForPreset, resolveCanvasAppearance, switchCanvasAppearanceTheme, updateCustomCanvasAppearance } from "../src/lib/canvas/canvas-appearance";
import { useThemeStore } from "../src/stores/use-theme-store";
import { useActiveTheme } from "../src/stores/canvas/use-canvas-theme-store";

const workspaceBefore = useThemeStore.getState().theme;
afterEach(() => {
    useThemeStore.setState({ theme: workspaceBefore });
});

describe("canvas theme ownership", () => {
    test("explicit light and dark keep their own semantic backgrounds", async () => {
        const css = await Bun.file(new URL("../src/styles/globals.css", import.meta.url)).text();
        expect(css.match(/--background:\s*(#[a-f0-9]+);/i)?.[1].toUpperCase()).toBe("#FFFFFF");
        expect(css).toContain("--user-page-bg: var(--background)");
        expect(css).not.toContain("--workspace-canvas: #f4f4f5");
        expect(css).toContain("--background: #0f0f11");
        expect(css).toContain("--user-page-bg: #151517");
    });

    test("the workspace and the unscoped first render default to dark", () => {
        expect(useThemeStore.getInitialState().theme).toBe("dark");
        function Probe() {
            return useActiveTheme();
        }
        expect(renderToStaticMarkup(createElement(Probe))).toBe("dark");
        useThemeStore.getState().setTheme("light");
        useThemeStore.getState().setTheme("invalid" as "light");
        expect(useThemeStore.getState().theme).toBe("light");
    });

    test("entering with the opposite tone restores its fine tuning without editing the project", () => {
        const dark = updateCustomCanvasAppearance(canvasAppearanceForPreset("slate"), { backgroundColor: "#253043", gridOpacity: 45 }, "dark");
        const saved = canvasAppearanceForPreset("mint", dark);
        const before = structuredClone(saved);
        const shown = switchCanvasAppearanceTheme(saved, "dark");
        expect(resolveCanvasAppearance(shown, "dark")).toEqual(resolveCanvasAppearance(dark, "dark"));
        expect(switchCanvasAppearanceTheme(saved, "light")).toBe(saved);
        expect(saved).toEqual(before);
    });
});

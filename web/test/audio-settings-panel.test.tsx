import { describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { AudioSettingsPanel } from "../src/components/audio-settings-panel";
import { buildNodeConfig } from "../src/components/canvas/canvas-node-prompt-config";
import { canvasThemes } from "../src/lib/canvas-theme";
import { createModelChannel, defaultConfig } from "../src/stores/use-config-store";
import { DEFAULT_PUBLIC_APPEARANCE, useAppearanceStore } from "../src/stores/use-appearance-store";
import { readNodeGenerationSpec, specFromConfig, synchronizeGenerationSpec } from "../src/lib/canvas/generation-contract";
import { CanvasNodeType, type CanvasNodeData } from "../src/types/canvas";
import { canvasAudioSource } from "../src/lib/audio-generation";

const theme = Object.values(canvasThemes)[0];
const config = {
    ...defaultConfig,
    interfaceType: "doubao-streaming-tts",
    model: "seed-audio-1.0",
    audioModel: "seed-audio-1.0",
    channels: [createModelChannel({ id: "doubao", models: ["seed-audio-1.0"], interfaceType: "doubao-streaming-tts" })],
    audioVoice: "",
    audioSpeed: "",
};

describe("canvas audio settings", () => {
    test("stale voice bindings remain recoverable without crashing", () => {
        const html = renderToStaticMarkup(
            <AudioSettingsPanel
                config={{ ...config, audioMode: "unified_edit", audioVoiceBindings: [{ characterNodeId: "c", audioNodeId: "removed" }] }}
                referenceAudioLabels={["音频1"]}
                references={[
                    { id: "c", nodeId: "c", kind: "character", title: "角色", label: "角色1", active: true },
                    { id: "a", nodeId: "a", kind: "audio", title: "声音", label: "音频1", active: true },
                ]}
                onBindingsChange={() => {}}
                theme={theme}
                onConfigChange={() => {}}
            />,
        );
        expect(html).toContain("引用已失效");
        expect(html).not.toContain("试听 removed");
    });
    test("summarizes the effective mode and reference voice source", () => {
        expect(canvasAudioSource({ ...config, audioMode: "auto" }, ["音频1"]).label).toBe("参考音色：音频1");
        expect(canvasAudioSource({ ...config, audioMode: "unified_edit" }, ["音频1", "音频2"]).label).toBe("参考音色：2 段");
        expect(canvasAudioSource({ ...config, audioMode: "tts" }, ["音频1"]).label).toBe("文本朗读");
        expect(canvasAudioSource({ ...config, audioMode: "unified_edit" }, []).label).toBe("配音待选音色");
    });
    test("reference voice mode explains the source and hides unused voice and speed inputs", () => {
        const html = renderToStaticMarkup(<AudioSettingsPanel config={{ ...config, audioMode: "unified_edit" }} referenceAudioLabels={["音频1"]} theme={theme} onConfigChange={() => {}} />);
        expect(html).toContain("当前使用参考音色");
        expect(html).toContain("音频1");
        expect(html).not.toContain('aria-label="豆包音色 ID"');
        expect(html).not.toContain('aria-label="自定义语速"');
        expect(html).toContain('aria-label="音频格式"');
    });
    test("renders Doubao voice input and prompt guidance without unsupported controls", () => {
        const html = renderToStaticMarkup(<AudioSettingsPanel config={config} theme={theme} onConfigChange={() => {}} />);
        expect(html).toContain('aria-label="豆包音色 ID"');
        expect(html).toContain("豆包提示词写法");
        expect(html).toContain("@Audio1");
        expect(html).toContain("1x 为正常语速");
        expect(html).not.toContain('aria-label="声音指令"');
    });

    test("follows configured appearance brandName in prompt guidance", async () => {
        const dom = new Window({ url: "http://localhost/" });
        const globals = new Map<string, PropertyDescriptor | undefined>();
        for (const [key, value] of Object.entries({
            window: dom,
            document: dom.document,
            navigator: dom.navigator,
            HTMLElement: dom.HTMLElement,
            Element: dom.Element,
            Node: dom.Node,
            SVGElement: dom.SVGElement,
            Event: dom.Event,
            MutationObserver: dom.MutationObserver,
            ResizeObserver: dom.ResizeObserver,
            getComputedStyle: dom.getComputedStyle.bind(dom),
            matchMedia: () => ({ matches: false, media: "", onchange: null, addListener: () => undefined, removeListener: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false }),
            IS_REACT_ACT_ENVIRONMENT: true,
        })) {
            globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
            Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
        }
        const previous = useAppearanceStore.getState().appearance;
        const host = dom.document.createElement("div");
        dom.document.body.appendChild(host);
        const root = createRoot(host);
        useAppearanceStore.setState({ appearance: { ...DEFAULT_PUBLIC_APPEARANCE, brandName: "ACME" } });
        try {
            await act(async () => {
                root.render(<AudioSettingsPanel config={config} theme={theme} onConfigChange={() => {}} />);
            });
            expect(host.textContent).toContain("欢迎来到 ACME 工作台");
            expect(host.textContent).not.toContain("欢迎来到 STAGE 工作台");

            const evoLinkConfig = {
                ...config,
                interfaceType: "evolink-seed-audio" as const,
                channels: [createModelChannel({ id: "evolink", models: ["seed-audio-1.0"], interfaceType: "evolink-seed-audio" })],
            };
            await act(async () => {
                root.render(<AudioSettingsPanel config={evoLinkConfig} theme={theme} onConfigChange={() => {}} />);
            });
            expect(host.textContent).toContain("未写时ACME会自动补上");
            expect(host.textContent).not.toContain("影策");
        } finally {
            await act(async () => {
                root.unmount();
            });
            host.remove();
            useAppearanceStore.setState({ appearance: previous });
            dom.happyDOM.abort();
            for (const [key, descriptor] of globals) {
                if (descriptor) Object.defineProperty(globalThis, key, descriptor);
                else Reflect.deleteProperty(globalThis, key);
            }
        }
    });

    test("keeps explicit empty node voice instead of inheriting global voice", () => {
        const global = { ...config, audioVoice: "global-speaker" };
        const node = { id: "audio", type: CanvasNodeType.Audio, metadata: { audioVoice: "" } } as CanvasNodeData;
        expect(buildNodeConfig(global, node, "audio", { capability: "audio" }).audioVoice).toBe("");
        expect(buildNodeConfig(global, { ...node, metadata: {} }, "audio", { capability: "audio" }).audioVoice).toBe("global-speaker");
        const edited = synchronizeGenerationSpec({ ...node, metadata: { audioVoice: "old-speaker" } }, { audioVoice: "" });
        expect(readNodeGenerationSpec(edited)?.options.audioVoice).toBe("");
        expect(buildNodeConfig(global, edited, "audio", { capability: "audio" }).audioVoice).toBe("");
        expect(specFromConfig("audio", "你好", config).options.audioVoice).toBe("");
    });
});

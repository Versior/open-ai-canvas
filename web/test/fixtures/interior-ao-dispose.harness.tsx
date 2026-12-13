import { expect, mock, test } from "bun:test";
import { Window } from "happy-dom";

const dom = new Window({ url: "http://localhost/" });
for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    HTMLElement: dom.HTMLElement,
    Element: dom.Element,
    Node: dom.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
})) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}

const disposed: string[] = [];
let failAtOutputPass = false;

const threeActual = await import("three");
mock.module("three", () => ({
    ...threeActual,
    WebGLRenderTarget: class MockWebGLRenderTarget {
        dispose() {
            disposed.push("WebGLRenderTarget");
        }
    },
}));

mock.module("three/examples/jsm/postprocessing/EffectComposer.js", () => ({
    EffectComposer: class MockEffectComposer {
        addPass() {}
        setSize() {}
        render() {}
        dispose() {
            disposed.push("EffectComposer");
        }
    },
}));

mock.module("three/examples/jsm/postprocessing/RenderPass.js", () => ({
    RenderPass: class MockRenderPass {
        dispose() {
            disposed.push("RenderPass");
        }
    },
}));

mock.module("three/examples/jsm/postprocessing/GTAOPass.js", () => ({
    GTAOPass: class MockGTAOPass {
        blendIntensity = 0;
        updateGtaoMaterial() {}
        updatePdMaterial() {}
        setSceneClipBox() {}
        dispose() {
            disposed.push("GTAOPass");
        }
    },
}));

mock.module("three/examples/jsm/postprocessing/OutputPass.js", () => ({
    OutputPass: class MockOutputPass {
        constructor() {
            if (failAtOutputPass) throw new Error("half float unsupported");
        }
        dispose() {
            disposed.push("OutputPass");
        }
    },
}));

const fakeGl = {
    getPixelRatio: () => 2,
    render: () => {},
};
const fakeScene = {};
const fakeCamera = {};
const fakeState = {
    gl: fakeGl,
    scene: fakeScene,
    camera: fakeCamera,
    size: { width: 800, height: 600 },
};

mock.module("@react-three/fiber", () => ({
    Canvas: () => null,
    useThree: <T,>(selector: (state: typeof fakeState) => T) => selector(fakeState),
    useFrame: () => {},
}));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AmbientOcclusion } = await import("@/pages/interior/interior-scene-viewer");

test("disposes RenderPass, GTAOPass, OutputPass, EffectComposer, and WebGLRenderTarget on cleanup and catch", async () => {
    const container = dom.document.createElement("div");
    dom.document.body.appendChild(container);
    const root = createRoot(container);

    // 1. 正常启用与清理：所有 5 类 GPU 对象都必须 dispose。
    disposed.length = 0;
    failAtOutputPass = false;
    await act(async () => {
        root.render(<AmbientOcclusion enabled={true} />);
    });
    expect(disposed).toEqual([]);

    await act(async () => {
        root.render(<AmbientOcclusion enabled={false} />);
    });
    expect(disposed.sort()).toEqual(["EffectComposer", "GTAOPass", "OutputPass", "RenderPass", "WebGLRenderTarget"]);

    // 2. 初始化中途抛错（OutputPass 构造失败）：catch 路径必须清理已创建的全部 4 类 GPU 对象。
    disposed.length = 0;
    failAtOutputPass = true;
    await act(async () => {
        root.render(<AmbientOcclusion enabled={true} />);
    });
    expect(disposed.sort()).toEqual(["EffectComposer", "GTAOPass", "RenderPass", "WebGLRenderTarget"]);

    await act(async () => {
        root.unmount();
    });
    await dom.happyDOM.close();
});

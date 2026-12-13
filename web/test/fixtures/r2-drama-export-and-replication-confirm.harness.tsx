import { afterAll, afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import type { VideoTeardownAnalysis } from "@/lib/canvas/video-teardown";
import type { VideoTeardownBundle } from "@/services/api/video-replication";

const dom = new Window({ url: "http://localhost/video-replication" });
for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    localStorage: dom.localStorage,
    HTMLElement: dom.HTMLElement,
    HTMLBodyElement: dom.HTMLBodyElement,
    HTMLHtmlElement: dom.HTMLHtmlElement,
    HTMLAnchorElement: dom.HTMLAnchorElement,
    Element: dom.Element,
    Node: dom.Node,
    SVGElement: dom.SVGElement,
    ShadowRoot: dom.ShadowRoot,
    Event: dom.Event,
    MouseEvent: dom.MouseEvent,
    KeyboardEvent: dom.KeyboardEvent,
    MutationObserver: dom.MutationObserver,
    ResizeObserver: dom.ResizeObserver,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
    cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
})) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}

const { act, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MemoryRouter } = await import("react-router");
const { App, ConfigProvider } = await import("antd");
const { setActiveUserScope } = await import("@/lib/user-scope");
const { defaultConfig } = await import("@/stores/use-config-store");
const dramaExport = await import("@/services/drama-export");
const { RemakeJianyingModal } = await import("@/pages/video-replication/remake/remake-jianying");
const { ReplicationPlan } = await import("@/pages/video-replication/replication-plan");
const { defaultReplicaPlan } = await import("@/lib/canvas/video-replica-plan");
const { referenceFixture } = await import("./reference-replication-data");

const originalFetch = globalThis.fetch;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
    setActiveUserScope("export-user");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
});

afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    document.querySelectorAll("iframe").forEach((frame) => frame.remove());
    globalThis.fetch = originalFetch;
    mock.restore();
});

afterAll(() => dom.happyDOM.abort());

function buildExportableJob() {
    const job = referenceFixture("structure");
    job.title = "测试复刻成片";
    job.shots = job.shots.map((shot) => ({ ...shot, treatment: "keep" as const }));
    return job;
}

test("exportTimelineJianyingDraft uses fetch POST with credentials, surfaces JSON error, and downloads Blob on 2xx without iframes", async () => {
    const requests: Array<{ input: RequestInfo | URL; init?: RequestInit }> = [];
    globalThis.fetch = (async (input, init) => {
        requests.push({ input, init });
        return new Response(JSON.stringify({ code: 400, msg: "时间线引用的素材不可用，可能已被删除" }), {
            status: 400,
            headers: { "Content-Type": "application/json" },
        });
    }) as typeof fetch;

    const reported: string[] = [];
    await expect(dramaExport.exportTimelineJianyingDraft({ tracks: [], clips: [] }, { draftRoot: "/Users/editor/Drafts", name: "样片" }, (text) => reported.push(text))).rejects.toThrow("时间线引用的素材不可用，可能已被删除");
    expect(reported).toEqual(["时间线引用的素材不可用，可能已被删除"]);
    expect(document.querySelectorAll("iframe")).toHaveLength(0);
    expect(requests).toHaveLength(1);
    expect(requests[0].init?.method).toBe("POST");
    expect(requests[0].init?.credentials).toBe("include");
    expect(new Headers(requests[0].init?.headers).get("X-Canvas-Expected-User")).toBe("export-user");

    const createdUrls: string[] = [];
    const revokedUrls: string[] = [];
    const clicks: Array<{ href: string; download: string }> = [];
    spyOn(URL, "createObjectURL").mockImplementation(() => {
        const value = "blob:timeline-draft-zip";
        createdUrls.push(value);
        return value;
    });
    spyOn(URL, "revokeObjectURL").mockImplementation((value) => {
        revokedUrls.push(String(value));
    });
    spyOn(dom.HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
        clicks.push({ href: this.href, download: this.download });
    });
    const scheduled: Array<() => void> = [];
    spyOn(window, "setTimeout").mockImplementation(((handler: TimerHandler) => {
        if (typeof handler === "function") scheduled.push(handler as () => void);
        return 1;
    }) as typeof window.setTimeout);

    globalThis.fetch = (async () =>
        new Response(new Blob(["zip-binary-content"], { type: "application/zip" }), {
            status: 200,
            headers: {
                "Content-Type": "application/zip",
                "Content-Disposition": "attachment; filename*=utf-8''%E6%B5%8B%E8%AF%95%E8%8D%89%E7%A8%BF.zip",
            },
        })) as typeof fetch;

    await dramaExport.exportTimelineJianyingDraft({ tracks: [], clips: [] }, { draftRoot: "/Users/editor/Drafts", name: "测试草稿" });
    expect(createdUrls).toEqual(["blob:timeline-draft-zip"]);
    expect(clicks).toEqual([{ href: "blob:timeline-draft-zip", download: "测试草稿.zip" }]);
    expect(document.querySelectorAll("iframe")).toHaveLength(0);
    for (const run of scheduled) run();
    expect(revokedUrls).toEqual(["blob:timeline-draft-zip"]);
});

test("RemakeJianyingModal keeps modal open and shows error on failure, and closes only after 2xx download", async () => {
    dramaExport.saveJianyingDraftRoot("/Users/editor/Drafts");
    const job = buildExportableJob();
    let closes = 0;

    globalThis.fetch = (async () =>
        new Response(JSON.stringify({ code: 422, msg: "草稿目录校验未通过" }), {
            status: 422,
            headers: { "Content-Type": "application/json" },
        })) as typeof fetch;

    await act(async () => {
        root.render(
            <ConfigProvider theme={{ token: { motion: false } }}>
                <App>
                    <RemakeJianyingModal
                        job={job}
                        onClose={() => {
                            closes += 1;
                        }}
                    />
                </App>
            </ConfigProvider>,
        );
    });

    const okButton = () => [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.replace(/\s/g, "") === "导出草稿");
    expect(okButton()).toBeDefined();
    await act(async () => {
        okButton()!.click();
    });
    expect(closes).toBe(0);
    expect(document.body.textContent).toContain("草稿目录校验未通过");

    spyOn(URL, "createObjectURL").mockReturnValue("blob:ok-draft");
    spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    spyOn(dom.HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    globalThis.fetch = (async () =>
        new Response(new Blob(["zip"], { type: "application/zip" }), {
            status: 200,
            headers: { "Content-Type": "application/zip" },
        })) as typeof fetch;

    await act(async () => {
        okButton()!.click();
    });
    expect(closes).toBe(1);
    expect(document.querySelectorAll("iframe")).toHaveLength(0);
});

test("hidden archive form export cleans up all iframes on error events without swallowing errors", () => {
    spyOn(dom.HTMLFormElement.prototype, "submit").mockImplementation(() => {});
    const errors: string[] = [];
    dramaExport.exportDramaAssetPackage("project", { episodeIds: ["ep-1"], media: true, prompts: true }, (text) => errors.push(text));
    const iframes = [...document.querySelectorAll<HTMLIFrameElement>("iframe")];
    expect(iframes).toHaveLength(2);
    const responseFrame = iframes[1];
    responseFrame.dispatchEvent(new Event("error"));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("导出请求失败");
    expect(document.querySelectorAll("iframe")).toHaveLength(0);
});

test("ReplicationPlan requires Popconfirm confirmation before deleting a rewritten script version", async () => {
    const bundle: VideoTeardownBundle = {
        version: 1,
        source: { resourceId: "src-1", durationMs: 6000, width: 720, height: 1280, hasAudio: true },
        shots: [
            {
                index: 1,
                startMs: 0,
                endMs: 6000,
                boundary: "cut",
                keyframeTimeMs: 1000,
                keyframeResourceId: "frame-1",
                keyframeWidth: 720,
                keyframeHeight: 1280,
            },
        ],
        grids: [],
        transcript: { source: "none", segments: [] },
        warnings: [],
    };
    const analysis: VideoTeardownAnalysis & { model: string } = {
        model: "fixture::text",
        title: "测试拆解",
        summary: null,
        rows: [
            {
                shotNumber: 1,
                dialogueSource: "asr",
                productRole: "hero_real",
                plotDescription: "展示商品",
                dialogue: "原台词",
                onScreenText: "",
                product: "测试商品",
                keyColors: "白色",
                shotSize: "近景",
                camera: "平视",
                motion: "固定",
                lightingAndAtmosphere: "柔光",
                emotion: "平稳",
                audioEffects: "",
                production: "实拍",
                productionConfidence: "高",
                imageGenerationPrompt: "商品近景",
                videoMotionPrompt: "缓慢推近",
                continuityOut: "",
                people: "none",
                brandText: "",
            },
        ],
    };
    const initialPlan = defaultReplicaPlan(bundle, analysis);
    initialPlan.activeScriptId = "script-1";
    initialPlan.scripts = [
        {
            id: "script-1",
            angle: "痛点直击版",
            hook: "三秒抓住注意力",
            lines: [{ shotNumber: 1, dialogue: "新台词一", onScreenText: "" }],
            model: "fixture::text",
            createdAt: "2026-01-01T00:00:00Z",
        },
        {
            id: "script-2",
            angle: "场景种草版",
            hook: "真实日常开箱",
            lines: [{ shotNumber: 1, dialogue: "新台词二", onScreenText: "" }],
            model: "fixture::text",
            createdAt: "2026-01-01T00:00:01Z",
        },
    ];

    let latestPlan = initialPlan;
    function PlanHarness() {
        const [plan, setPlan] = useState(initialPlan);
        latestPlan = plan;
        return (
            <MemoryRouter>
                <ConfigProvider theme={{ token: { motion: false } }}>
                    <App>
                        <ReplicationPlan
                            bundle={bundle}
                            analysis={analysis}
                            plan={plan}
                            update={(change) => setPlan((current) => change(current))}
                            save={{ status: "saved" }}
                            flush={async () => true}
                            config={defaultConfig}
                            model=""
                            onModelChange={() => {}}
                            opening={false}
                            onOpenCanvas={async () => null}
                            onNext={() => {}}
                        />
                    </App>
                </ConfigProvider>
            </MemoryRouter>
        );
    }

    await act(async () => root.render(<PlanHarness />));

    const trashButton = host.querySelector<HTMLButtonElement>('button[aria-label="删除版本「痛点直击版」"]');
    expect(trashButton).not.toBeNull();

    // 点垃圾桶只弹出 Popconfirm，不能直接删除。
    await act(async () => {
        trashButton!.click();
    });
    expect(latestPlan.scripts.map((item) => item.id)).toEqual(["script-1", "script-2"]);
    const popconfirm = document.querySelector(".ant-popconfirm");
    expect(popconfirm).not.toBeNull();
    expect(popconfirm?.textContent).toContain("删除版本「痛点直击版」");

    // 点击取消保留版本。
    const cancelButton = [...popconfirm!.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.replace(/\s/g, "") === "取消");
    expect(cancelButton).toBeDefined();
    await act(async () => {
        cancelButton!.click();
    });
    expect(latestPlan.scripts.map((item) => item.id)).toEqual(["script-1", "script-2"]);

    // 再次点击并确认 danger 删除按钮后，版本被删除且 activeScriptId 清空。
    await act(async () => {
        trashButton!.click();
    });
    const activePopconfirm = [...document.querySelectorAll(".ant-popconfirm")].find((node) => !node.closest(".ant-popover-hidden"));
    const confirmButton = [...activePopconfirm!.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.replace(/\s/g, "") === "删除");
    expect(confirmButton).toBeDefined();
    expect(confirmButton?.className).toContain("ant-btn-dangerous");
    await act(async () => {
        confirmButton!.click();
    });
    expect(latestPlan.scripts.map((item) => item.id)).toEqual(["script-2"]);
    expect(latestPlan.activeScriptId).toBe("");
});

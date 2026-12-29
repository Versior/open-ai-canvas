import { afterAll, afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import type { ReactNode } from "react";

const dom = new Window({ url: "http://localhost/admin/" });
for (const key of [
    "document",
    "navigator",
    "localStorage",
    "sessionStorage",
    "HTMLElement",
    "HTMLBodyElement",
    "HTMLHtmlElement",
    "HTMLInputElement",
    "HTMLButtonElement",
    "HTMLTextAreaElement",
    "Element",
    "Node",
    "SVGElement",
    "ShadowRoot",
    "Event",
    "CustomEvent",
    "MouseEvent",
    "ResizeObserver",
    "MutationObserver",
] as const) {
    Object.defineProperty(globalThis, key, { configurable: true, value: dom[key] });
}
Object.assign(globalThis, {
    window: dom,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
    cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
});
mock.module("file-saver", () => ({ saveAs() {} }));
mock.module("@/pages/admin/components/admin-shell", () => ({
    AdminPageFrame: ({ actions, children }: { actions: ReactNode; children: ReactNode }) => (
        <main>
            {actions}
            {children}
        </main>
    ),
}));
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MemoryRouter } = await import("react-router");
const { App, ConfigProvider } = await import("antd");
const { AdminProvider } = await import("@/pages/admin/admin-context");
const { default: LogsPage } = await import("@/pages/admin/logs/logs-page");
const { default: PaymentsPage } = await import("@/pages/admin/payments/payments-page");
const { AllChannelModelsPanel } = await import("@/pages/admin/channels/all-channel-models-panel");
const { batchModel } = await import("./channel-model-batch-edit.fixtures");
const { apiClient } = await import("@/services/api/request");

let host: HTMLElement;
let root: ReturnType<typeof createRoot>;
const requests: { url: string; params: Record<string, string> }[] = [];
let finishSync: () => void;
let delayNextOrders: Promise<void> | undefined;
beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    requests.length = 0;
    delayNextOrders = undefined;
    spyOn(apiClient, "request").mockImplementation((async ({ url, params }) => {
        requests.push({ url: url!, params });
        const reply = (data: unknown) => ({ data: { code: 0, data, msg: "ok" }, status: 200, headers: {} });
        switch (url) {
            case "/admin/references":
                return reply({ users: [], channels: [] });
            case "/admin/users":
                return reply({ users: [] });
            case "/plugins/catalog":
                return reply({ providers: [] });
            case "/admin/channel-models":
                return reply({ models: ["文本组", "图片组", ""].map((displayName, index) => ({ ...batchModel({ id: "m" + index, modelKey: "model-" + index, displayName }), channelName: "示例渠道", channelEnabled: true })) });
            case "/admin/api-logs":
                return reply({ logs: [{ id: "log-a", durationMs: 125, capability: "video", status: "succeeded", createdAt: "2024-03-03T12:00:00Z" }], total: 1 });
            case "/admin/api-logs-export.csv":
                return { data: new Blob(["csv"]), status: 200, headers: {} };
            case "/admin/payments/providers":
                return reply({ providers: [] });
            case "/admin/payments/products":
                return reply({ products: [] });
            case "/admin/payments/settings":
                return reply({ settings: { defaultCurrency: "CNY" } });
            case "/admin/payments/reconciliations":
                return reply({ runs: [], total: 0, page: 1, pageSize: 30 });
            case "/admin/payments/orders/order-a/query":
                await new Promise<void>((resolve) => {
                    finishSync = resolve;
                });
                return reply({ order: { id: "order-a", status: "credited" } });
            case "/admin/payments/orders": {
                if (params.keyword) throw new Error("订单查询中断");
                const delay = delayNextOrders;
                delayNextOrders = undefined;
                if (delay) await delay;
                const productName = delay ? "过期的翻页结果" : params.page === 2 ? "第二页订单" : "旧订单商品";
                return reply({
                    orders: [{ id: "order-a", productName, merchantOrderNo: "order-a", status: "pending", providerId: "payment", amountFen: 100, currency: "CNY", creditsMicrocredits: 1000000 }],
                    total: 31,
                    page: params.page,
                    pageSize: params.pageSize,
                });
            }
            default:
                throw new Error("Unexpected request " + url);
        }
    }) as typeof apiClient.request);
});
afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    mock.restore();
});
afterAll(() => dom.happyDOM.abort());

async function mount(path: string, page: ReactNode) {
    await act(async () =>
        root.render(
            <MemoryRouter initialEntries={[path]}>
                <ConfigProvider theme={{ token: { motion: false } }}>
                    <App>
                        <AdminProvider>{page}</AdminProvider>
                    </App>
                </ConfigProvider>
            </MemoryRouter>,
        ),
    );
}

function button(text: string) {
    return Array.from(host.querySelectorAll("button")).find((item) => item.textContent?.replaceAll(" ", "") === text)!;
}

test("跨渠道模型分组限定全选范围，切到未分类清空选择", async () => {
    await mount("/admin/channels", <AllChannelModelsPanel channels={[]} health={new Map()} healthLoading={false} onChanged={async () => {}} onOpenChannel={() => {}} />);
    await act(async () => button("文本组(1)").click());
    await act(async () => host.querySelector<HTMLInputElement>('thead input[type="checkbox"]')!.click());
    expect(host.querySelector(".admin-batch-bar")?.textContent).toContain("已选择 1 项");
    expect(host.querySelector("tbody tr[data-row-key]")?.getAttribute("data-row-key")).toBe("m0");
    await act(async () => button("未分类(1)").click());
    expect(host.querySelector(".admin-batch-bar")).toBeNull();
    expect(host.querySelector("tbody tr[data-row-key]")?.getAttribute("data-row-key")).toBe("m2");
});

test("导出已选历史请求时保留查询日期", async () => {
    await mount("/admin/logs?from=2024-03-01&to=2024-03-10", <LogsPage />);
    await act(async () => host.querySelector<HTMLInputElement>('tbody input[type="checkbox"]')!.click());
    await act(async () => button("导出已选").click());
    expect(requests.find((item) => item.url.endsWith("export.csv"))?.params).toMatchObject({ ids: "log-a", from: "2024-03-01", to: "2024-03-10" });
});

test("订单筛选失败后移除旧记录，刷新继续使用新条件", async () => {
    await mount("/admin/payments?tab=orders", <PaymentsPage />);
    expect(host.textContent).toContain("旧订单商品");
    await act(async () => button("同步状态").click());
    const input = host.querySelector<HTMLInputElement>('input[placeholder*="订单号"]')!;
    await act(async () => {
        Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(input, "new-order");
        input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
        await Bun.sleep(350);
    });
    expect(host.textContent).not.toContain("旧订单商品");
    await act(async () => button("刷新").click());
    await act(async () => finishSync());
    expect(requests.filter((item) => item.url.endsWith("/orders")).map((item) => item.params.keyword)).toEqual([undefined, "new-order", "new-order", "new-order"]);
    expect(host.textContent).not.toContain("旧订单商品");
});

test("查单在翻页请求中途完成时刷新目标页，迟到的列表响应不能覆盖新结果", async () => {
    await mount("/admin/payments?tab=orders", <PaymentsPage />);
    await act(async () => button("同步状态").click());
    let finishPage!: () => void;
    delayNextOrders = new Promise<void>((resolve) => {
        finishPage = resolve;
    });
    await act(async () => button("2").click());
    await act(async () => finishSync());
    await act(async () => finishPage());
    expect(requests.filter((item) => item.url.endsWith("/orders")).map((item) => item.params.page)).toEqual([1, 2, 2]);
    expect(host.textContent).toContain("第二页订单");
    expect(host.textContent).not.toContain("过期的翻页结果");
});

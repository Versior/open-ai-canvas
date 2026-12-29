import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";

const dom = new Window({ url: "http://localhost/admin/interior" });
for (const key of ["document", "navigator", "HTMLElement", "HTMLAnchorElement", "HTMLInputElement", "Element", "SVGElement", "ShadowRoot", "Node", "MutationObserver", "ResizeObserver", "Event", "MouseEvent", "localStorage"] as const) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: dom[key] });
}
Object.assign(globalThis, { window: dom, getComputedStyle: dom.getComputedStyle.bind(dom), IS_REACT_ACT_ENVIRONMENT: true });
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { App } = await import("antd");
const { InteriorSettingsPanel } = await import("@/pages/admin/interior/interior-settings-panel");
const { apiClient } = await import("@/services/api/request");
afterAll(() => dom.happyDOM.abort());

test("保存与读取互斥，校验两项限额，显示服务端保存结果", async () => {
    const settings = { defaultSurface: "pro", allowSurfaceSwitch: false, maxStylesPerRun: 3, maxCountPerStyle: 2 };
    const saved = Promise.withResolvers<void>();
    const reload = Promise.withResolvers<void>();
    let reads = 0;
    const updates: unknown[] = [];
    apiClient.defaults.adapter = async (config) => {
        if (config.url !== "/admin/interior/settings") throw new Error("意外请求");
        if (config.method === "put") {
            updates.push(JSON.parse(config.data));
            await saved.promise;
        } else if (++reads > 1) await reload.promise;
        const data = config.method === "put" ? { ...settings, maxStylesPerRun: 2 } : settings;
        return { status: 200, statusText: "OK", headers: {}, config, data: { code: 0, data } };
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const submit = async () =>
        act(async () => {
            host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        });
    const type = async (input: HTMLInputElement, value: string) =>
        act(async () => {
            Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(input, value);
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
    try {
        await act(async () =>
            root.render(
                <App>
                    <InteriorSettingsPanel />
                </App>,
            ),
        );
        const fields = host.querySelectorAll<HTMLInputElement>('input[role="spinbutton"]');
        expect([...fields].map((item) => item.value)).toEqual(["3", "2"]);
        const read = host.querySelector<HTMLButtonElement>(".itd-admin-form-actions button")!;
        const save = host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
        await act(async () => read.click());
        expect(save.disabled).toBe(true);
        expect(fields[0].disabled).toBe(true);
        await submit();
        expect(updates).toHaveLength(0);
        await act(async () => reload.resolve());
        await type(fields[0], "");
        await type(fields[1], "1.5");
        await submit();
        expect(updates).toHaveLength(0);
        expect(host.querySelectorAll(".ant-form-item-has-error")).toHaveLength(2);
        await type(fields[0], "4");
        await type(fields[1], "1");
        await submit();
        expect(read.disabled).toBe(true);
        expect(fields[1].disabled).toBe(true);
        await submit();
        expect(updates).toEqual([{ ...settings, maxStylesPerRun: 4, maxCountPerStyle: 1 }]);
        await act(async () => saved.resolve());
        expect([...fields].map((item) => item.value)).toEqual(["2", "2"]);
        expect(save.disabled).toBe(false);
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
});

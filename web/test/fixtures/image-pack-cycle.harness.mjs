import assert from "node:assert/strict";
import { afterAll, afterEach, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { useImagePackCycle } from "../../src/components/image-pack/use-image-pack-cycle.mjs";

const dom = new Window();
Object.assign(globalThis, { window: dom, document: dom.document, IS_REACT_ACT_ENVIRONMENT: true });
const { createRoot } = await import("react-dom/client");
afterAll(() => dom.happyDOM.abort());

const cleanups = [];
afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) await cleanup();
});

function mount() {
    const root = createRoot(document.createElement("div"));
    let current;
    function Slot(props) {
        current = useImagePackCycle(props);
        return null;
    }
    cleanups.push(() => act(() => root.unmount()));
    return async (pending, resultKey, taskId, overrides) => {
        await act(() => root.render(createElement(Slot, { pending, succeeded: !pending, resultKey, taskId, ...overrides })));
        return current;
    };
}

test("概览开始生成后放大，或中途关闭再开动效，同一单都不再延迟图片尺寸", async () => {
    const render = mount();
    assert.equal((await render(true, "old", "A", { disabled: true })).active, false);
    assert.equal((await render(true, "old", "A")).active, false);
    assert.equal((await render(false, "new", "A")).active, false);
    assert.equal((await render(true, "new", "B")).active, true);
    assert.equal((await render(true, "new", "B", { disabled: true })).active, false);
    assert.equal((await render(false, "next", "B")).active, false);
});

test("成功回执先到时等待新图；补发任务 ID 不换单，旧图报错不撤罩；完成后不重播", async () => {
    const render = mount();
    assert.equal((await render(false, "old", "history")).active, false);
    await render(true, "old", undefined);
    await render(true, "new", "A");
    const early = await render(false, "old", "A", { resultUnavailable: true });
    assert.equal(early.awaitingResult, true);
    assert.equal(early.currentResult, false);
    const ready = await render(false, "new", "A");
    assert.equal(ready.currentResult, true);
    await act(() => {
        ready.complete();
        ready.complete();
    });
    assert.equal((await render(false, "new", "A")).active, false);
    assert.equal((await render(false, "new", "A", { disabled: true })).active, false);
    assert.equal((await render(false, "new", "A")).active, false);
    assert.equal((await mount()(false, "new", "A")).active, false);
});

test("更换任务隔离旧回执、旧动效回调和旧错误，当前新图失败才撤罩", async () => {
    const render = mount();
    const old = await render(true, "source", "A");
    await render(true, "source", "B");
    await act(() => old.complete());
    const stale = await render(false, "old-output", "A", { resultUnavailable: true });
    assert.equal(stale.currentResult, false);
    assert.equal(stale.awaitingResult, false);
    assert.equal((await render(false, "new-output", "B")).currentResult, true);
    assert.equal((await render(false, "new-output", "B", { resultUnavailable: true })).active, false);
    assert.equal((await render(false, "new-output", "B")).active, false);
});

test("A 的失败终态不结束 B 的生成态，也不启动成功倒计时；B 的失败才撤罩", async () => {
    const render = mount();
    const timers = spyOn(window, "setTimeout");
    cleanups.push(() => timers.mockRestore());
    await render(true, "source", "A");
    const b = await render(true, "source", "B");
    const stale = await render(false, "source", "A", { succeeded: false });
    assert.equal(stale.active, true);
    assert.equal(stale.awaitingResult, false);
    assert.equal((await render(true, "source", "B")).complete, b.complete);
    assert.equal(timers.mock.calls.length, 0);
    assert.equal((await render(false, "source", "B", { succeeded: false })).active, false);
});

test("15 秒只限制成功回执后的展示等待，不限生成时长，不改任务或迟到的结果", async () => {
    const render = mount();
    let deadline;
    const set = spyOn(window, "setTimeout").mockImplementation((callback, delay) => {
        assert.equal(delay, 15_000);
        deadline = callback;
        return 29;
    });
    const clear = spyOn(window, "clearTimeout").mockImplementation(() => {});
    cleanups.push(
        () => set.mockRestore(),
        () => clear.mockRestore(),
    );
    assert.equal((await render(true, "old", "A")).active, true);
    assert.equal(set.mock.calls.length, 0);
    assert.equal((await render(false, "old", "A")).awaitingResult, true);
    await render(false, "new", "A");
    assert.equal(set.mock.calls.length, 1);
    await act(() => deadline());
    assert.ok(clear.mock.calls.some(([id]) => id === 29));
    assert.equal((await render(false, "late", "A")).active, false);
    await render(true, "late", "B");
    assert.equal((await render(false, "late", "B", { succeeded: false })).active, false);
    assert.equal(set.mock.calls.length, 1);
});

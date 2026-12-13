import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import localforage from "localforage";

import { setActiveUserScope } from "@/lib/user-scope";
import { flushAssetStorePersistence, useAssetStore, type Asset, type NewAsset } from "@/stores/use-asset-store";

const originalGet = localforage.getItem;
const originalSet = localforage.setItem;
const originalRemove = localforage.removeItem;
let originalWindow: PropertyDescriptor | undefined;

const makeNewTextAsset = (title: string, content = "测试正文"): NewAsset => ({
    kind: "text",
    title,
    coverUrl: "",
    tags: [],
    data: { content },
});

const makeAsset = (id: string, title = id): Asset => ({
    id,
    kind: "text",
    title,
    coverUrl: "",
    tags: [],
    createdAt: "2026-12-13T00:00:00.000Z",
    updatedAt: "2026-12-13T00:00:00.000Z",
    data: { content: `content:${id}` },
});

function expectAssetsByIdInSync() {
    const { assets, assetsById } = useAssetStore.getState();
    const expectedIds = assets.map((asset) => asset.id).sort();
    expect(Object.keys(assetsById).sort()).toEqual(expectedIds);
    for (const asset of assets) {
        expect(assetsById[asset.id]).toBe(asset);
    }
}

beforeEach(async () => {
    originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    const storage = new Map<string, string>();
    const indexed = new Map<string, unknown>();
    localforage.getItem = (async (key: string) => indexed.get(key) ?? null) as typeof localforage.getItem;
    localforage.setItem = (async (key: string, value: unknown) => {
        indexed.set(key, value);
        return value;
    }) as typeof localforage.setItem;
    localforage.removeItem = async (key: string) => {
        indexed.delete(key);
    };
    Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: {
            setTimeout: globalThis.setTimeout,
            clearTimeout: globalThis.clearTimeout,
            localStorage: {
                getItem: (key: string) => storage.get(key) ?? null,
                setItem: (key: string, value: string) => storage.set(key, value),
                removeItem: (key: string) => storage.delete(key),
            },
        },
    });
    setActiveUserScope("index-user-a");
    useAssetStore.setState({ assets: [], hydrated: true });
    await flushAssetStorePersistence();
});

afterEach(async () => {
    try {
        useAssetStore.setState({ assets: [], hydrated: false });
        await flushAssetStorePersistence();
        setActiveUserScope("");
    } finally {
        localforage.getItem = originalGet;
        localforage.setItem = originalSet;
        localforage.removeItem = originalRemove;
        if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
        else delete (globalThis as { window?: unknown }).window;
    }
});

describe("useAssetStore assetsById 索引一致性", () => {
    test("新增、批量新增、更新、删除与整表替换始终保持 assetsById 与 assets 严格同步", async () => {
        expectAssetsByIdInSync();

        const firstId = useAssetStore.getState().addAsset(makeNewTextAsset("首条素材"));
        expect(useAssetStore.getState().assetsById[firstId]?.title).toBe("首条素材");
        expectAssetsByIdInSync();

        useAssetStore.getState().addAssets([
            { ...makeNewTextAsset("批量A"), id: "batch-a" },
            { ...makeNewTextAsset("批量B"), id: "batch-b" },
        ]);
        expect(useAssetStore.getState().assetsById["batch-a"]?.title).toBe("批量A");
        expect(useAssetStore.getState().assetsById["batch-b"]?.title).toBe("批量B");
        expectAssetsByIdInSync();

        useAssetStore.getState().updateAsset("batch-a", { title: "批量A-已修改" });
        expect(useAssetStore.getState().assetsById["batch-a"]?.title).toBe("批量A-已修改");
        expectAssetsByIdInSync();

        await useAssetStore.getState().removeAsset(firstId);
        expect(useAssetStore.getState().assetsById[firstId]).toBeUndefined();
        expectAssetsByIdInSync();

        await useAssetStore.getState().removeAssets(["batch-a", "batch-b"]);
        expect(useAssetStore.getState().assets).toEqual([]);
        expect(useAssetStore.getState().assetsById).toEqual({});
        expectAssetsByIdInSync();

        useAssetStore.getState().replaceAssets([makeAsset("rep-1", "替换1"), makeAsset("rep-2", "替换2")]);
        expect(useAssetStore.getState().assetsById["rep-1"]?.title).toBe("替换1");
        expect(useAssetStore.getState().assetsById["rep-2"]?.title).toBe("替换2");
        expectAssetsByIdInSync();
    });

    test("外部直接 setState 重置或更新 assets 时同步刷新 assetsById", () => {
        useAssetStore.setState({ assets: [makeAsset("ext-1", "外部1"), makeAsset("ext-2", "外部2")] });
        expect(useAssetStore.getState().assetsById["ext-1"]?.title).toBe("外部1");
        expectAssetsByIdInSync();

        useAssetStore.setState((state) => ({
            assets: state.assets.filter((item) => item.id !== "ext-1"),
        }));
        expect(useAssetStore.getState().assetsById["ext-1"]).toBeUndefined();
        expect(useAssetStore.getState().assetsById["ext-2"]?.title).toBe("外部2");
        expectAssetsByIdInSync();

        useAssetStore.setState({ assets: [], hydrated: false });
        expect(useAssetStore.getState().assetsById).toEqual({});
        expectAssetsByIdInSync();
    });

    test("切换账号并 rehydrate 时 assetsById 按新旧作用域准确清空与恢复", async () => {
        setActiveUserScope("index-user-a");
        useAssetStore.getState().replaceAssets([makeAsset("user-a-1", "账号A素材")]);
        await flushAssetStorePersistence();
        expect(useAssetStore.getState().assetsById["user-a-1"]?.title).toBe("账号A素材");
        expectAssetsByIdInSync();

        // 模拟登出/切账号清空状态后切到账号 B
        setActiveUserScope("index-user-b");
        useAssetStore.setState({ assets: [], hydrated: false });
        await useAssetStore.persist.rehydrate();
        expect(useAssetStore.getState().assets).toEqual([]);
        expect(useAssetStore.getState().assetsById).toEqual({});
        expectAssetsByIdInSync();

        useAssetStore.getState().replaceAssets([makeAsset("user-b-1", "账号B素材")]);
        await flushAssetStorePersistence();
        expect(useAssetStore.getState().assetsById["user-b-1"]?.title).toBe("账号B素材");
        expect(useAssetStore.getState().assetsById["user-a-1"]).toBeUndefined();
        expectAssetsByIdInSync();

        // 切回账号 A 并从持久化恢复
        setActiveUserScope("index-user-a");
        useAssetStore.setState({ assets: [], hydrated: false });
        await useAssetStore.persist.rehydrate();
        expect(useAssetStore.getState().assets.map((item) => item.id)).toEqual(["user-a-1"]);
        expect(useAssetStore.getState().assetsById["user-a-1"]?.title).toBe("账号A素材");
        expect(useAssetStore.getState().assetsById["user-b-1"]).toBeUndefined();
        expectAssetsByIdInSync();
    });
});

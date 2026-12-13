import { describe, expect, test } from "bun:test";
import { createEagleAssetSource } from "@/lib/plugins/builtin/eagle-runtime";
import { http } from "@/services/api/request";

describe("Eagle runtime folder cache and force refresh", () => {
    test("listFolders caches by default, refreshes when force=true, and deduplicates concurrent same-signal list", async () => {
        const originalGet = http.get;
        let libraryCalls = 0;
        let currentFolders = [{ id: "f1", name: "初始目录" }];
        http.get = (async <T>(url: string) => {
            if (url === "/plugins/eagle/library") {
                libraryCalls += 1;
                return { library: { applicationVersion: "4.0", libraryName: "Test", folders: currentFolders } } as T;
            }
            if (url === "/plugins/eagle/items") {
                return {
                    items: [
                        {
                            id: "item-1",
                            name: "海报",
                            size: 1024,
                            extension: "png",
                            tags: [],
                            folderIds: [currentFolders[currentFolders.length - 1].id],
                            url: "",
                            annotation: "",
                            modificationTime: 0,
                            deleted: false,
                        },
                    ],
                } as T;
            }
            throw new Error(`unexpected url: ${url}`);
        }) as typeof http.get;

        try {
            let enabled = true;
            const source = createEagleAssetSource("http://127.0.0.1:41595", () => {
                if (!enabled) throw new Error("Eagle 插件未启用");
            });

            const firstController = new AbortController();
            const [folders1, items1] = await Promise.all([source.listFolders(firstController.signal, false), source.list!({ signal: firstController.signal })]);
            expect(libraryCalls).toBe(1);
            expect(folders1.map((folder) => folder.name)).toEqual(["初始目录"]);
            expect(items1[0].folderPath).toEqual(["初始目录"]);

            // 默认走缓存，不重复请求目录树。
            currentFolders = [
                { id: "f1", name: "初始目录" },
                { id: "f2", name: "新增目录" },
            ];
            const cachedFolders = await source.listFolders(new AbortController().signal, false);
            expect(libraryCalls).toBe(1);
            expect(cachedFolders.map((folder) => folder.name)).toEqual(["初始目录"]);

            // 刷新按钮传 force=true 时强制重拉目录树，并发的 list 共享本次最新目录树。
            const refreshController = new AbortController();
            const [folders2, items2] = await Promise.all([source.listFolders(refreshController.signal, true), source.list!({ signal: refreshController.signal })]);
            expect(libraryCalls).toBe(2);
            expect(folders2.map((folder) => folder.name)).toEqual(["初始目录", "新增目录"]);
            expect(items2[0].folderPath).toEqual(["新增目录"]);

            enabled = false;
            await expect(source.listFolders(undefined, true)).rejects.toThrow("Eagle 插件未启用");
        } finally {
            http.get = originalGet;
        }
    });
});

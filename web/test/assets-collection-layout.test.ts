import { describe, expect, test } from "bun:test";
import { zhCN as libraryZh } from "../src/i18n/messages/areas/library/zh-CN";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { moduleGroupSource } from "./helpers/module-group-source";

describe("asset library browsing layout", () => {
    test("separates media tabs and search from the compact folder rail", () => {
        const page = moduleGroupSource("pages/assets/index.tsx");
        const css = readFileSync(resolve(import.meta.dir, "../src/pages/assets/assets-library.css"), "utf8");
        expect(page).toContain('className="assets-collection-layout"');
        expect(page).toContain('aria-label={t("library.assets.page.myFolders")}');
        expect(page).toContain('className="assets-kind-tabs"');
        expect(page).toContain('title={t("library.assets.page.kindFilter")}');
        expect(page).toContain('aria-label={t("library.assets.batch.category")}');
        expect(page).toContain('t("library.assets.page.myFolders")');
        expect(libraryZh.assets.page).toMatchObject({ kindFilter: "素材类型", myFolders: "我的文件夹" });
        expect(libraryZh.assets.batch.category).toBe("业务分类");
        expect(JSON.stringify(libraryZh)).not.toContain("全部自定义分类");
        expect(css).toMatch(/\.assets-collection-layout\s*\{[^}]*grid-template-columns:\s*216px minmax\(0, 1fr\)/s);
        expect(css).toMatch(/\.assets-kind-tabs \.collection-filter-options\s*\{[^}]*flex-direction:\s*row[^}]*overflow-x:\s*auto/s);
        expect(page.match(/<AssetStorageUsage\b/g)?.length).toBe(1);
        expect(page.match(/<CollectionToolbar\b/g)?.length).toBe(1);
    });
});

describe("wallet history pagination", () => {
    test("pins ledger pagination to the history panel footer", () => {
        const modal = readFileSync(resolve(import.meta.dir, "../src/components/layout/workspace-wallet-modal.tsx"), "utf8");
        const css = readFileSync(resolve(import.meta.dir, "../src/styles/globals.css"), "utf8");
        expect(modal).toContain("workspace-wallet-history-scroll");
        expect(modal).toContain("workspace-wallet-pagination");
        expect(modal).not.toContain("wallet.total > 20");
        expect(css).toMatch(/\.workspace-wallet-content\.is-history\s*\{[^}]*overflow:\s*hidden/s);
        expect(css).toMatch(/\.workspace-wallet-pagination\s*\{[^}]*margin-top:\s*auto/s);
    });
});

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("interior admin model selection uses the shared image model picker", () => {
    const source = read("../src/pages/admin/interior/interior-model-select.tsx");
    expect(source).toContain("<ModelPicker");
    expect(source).toContain('capability="image"');
    expect(source).toContain("已保存模型不可用");
});

test("interior overview keeps the dashboard focused on operational data", () => {
    const source = read("../src/pages/admin/interior/interior-overview-panel.tsx");
    expect(source).not.toContain("室内知识库</h2>");
    expect(source).not.toContain("BookOpen");
});

test("ecommerce admin does not repeat page and tab descriptions", () => {
    const page = read("../src/pages/admin/settings/ecommerce-settings-page.tsx");
    const dossier = read("../src/pages/admin/settings/ecommerce-dossier-panel.tsx");
    expect(page).not.toContain("商品档案与出图策划指令");
    expect(page).not.toContain("ecm-intro");
    expect(dossier).not.toContain("AdminStatusBadge");
});

test("interior settings no longer configures a global generation model", () => {
    const source = read("../src/pages/admin/interior/interior-settings-panel.tsx");
    expect(source).not.toContain("全局默认出图模型");
    expect(source).not.toContain("InteriorModelSelect");
    expect(source).not.toContain("defaultModel");
});

test("admin image capability editor declares presets while the user picker owns custom size input", () => {
    const editor = read("../src/components/image-size-presets-editor.tsx");
    const picker = read("../src/components/image-size-picker.tsx");
    expect(editor).not.toContain('aria-haspopup="dialog"');
    expect(editor).not.toContain("自定义尺寸");
    expect(picker).toContain("自定义比例或尺寸");
    expect(picker).toContain("validateImageSize");
});

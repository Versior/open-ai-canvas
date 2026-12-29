import { readFileSync } from "node:fs";
import { expect, test } from "bun:test";
import { searchAdminNavigation } from "../src/pages/admin/lib/navigation-search";

const entries = [
    { path: "/admin/email-logs", label: "邮件记录", group: "运营监控", keywords: "发送 验证码" },
    { path: "/admin/settings/email", label: "邮件服务", group: "系统设置", keywords: "SMTP 邮箱" },
    { path: "/admin/channels", label: "渠道与模型", group: "模型与渠道", keywords: "API Key 定价" },
];

test("后台搜索支持名称、分类、路由及多关键词，不区分英文大小写", () => {
    expect(searchAdminNavigation(entries, "邮件")).toHaveLength(2);
    expect(searchAdminNavigation(entries, "系统 SMTP")).toEqual([entries[1]]);
    expect(searchAdminNavigation(entries, "ｓｍｔｐ")).toEqual([entries[1]]);
    expect(searchAdminNavigation(entries, "api key")).toEqual([entries[2]]);
    expect(searchAdminNavigation(entries, "/admin/channels")).toEqual([entries[2]]);
    expect(searchAdminNavigation(entries, "不存在")).toEqual([]);
    expect(searchAdminNavigation(entries, "  ")).toEqual(entries);
});

test("精确页面名优先，搜索不引入调用方未提供的入口", () => {
    expect(searchAdminNavigation([...entries, { path: "/admin/other", label: "邮件", group: "其他" }], "邮件")[0].path).toBe("/admin/other");
    expect(searchAdminNavigation(entries.slice(0, 1), "SMTP")).toEqual([]);
});

test("搜索覆盖收敛后的侧栏中心与子页签，每个搜索入口都对应已注册后台路由", () => {
    const shell = readFileSync(new URL("../src/pages/admin/components/admin-shell.tsx", import.meta.url), "utf8");
    const router = readFileSync(new URL("../src/router.tsx", import.meta.url), "utf8");
    const menu = shell.slice(shell.indexOf("const adminNavigation:"), shell.indexOf("function isAdminNavigationPath"));
    const paths = Array.from(new Set([...menu.matchAll(/path: "([^"]+)"/g)].map((match) => match[1])));
    const hubPaths = [...menu.matchAll(/path: "([^"]+)"[^{}]*?shortLabel:/g)].map((match) => match[1]);
    const studioPaths = new Set(["/admin/settings/ecommerce", "/admin/settings/studio-models", "/admin/video-replication", "/admin/lut-library", "/admin/settings/agent-styles", "/admin/interior", "/admin/packaging"]);
    expect(new Set(hubPaths).size).toBe(hubPaths.length);
    for (const path of studioPaths) expect(hubPaths).toContain(path);
    expect(hubPaths.filter((path) => !studioPaths.has(path)).length).toBeLessThanOrEqual(20);
    expect(paths.length).toBeGreaterThan(30);
    for (const path of paths) {
        if (path !== "/admin") expect(router).toContain(`path: "${path.slice("/admin/".length)}"`);
    }
    expect(shell).toContain("buildAdminSearchEntries(features)");
    expect(shell).toContain("<AdminGlobalSearch entries={searchEntries} />");
});

test("合并上游搜索后，二开工作台与智能体样式仍可按功能查找", () => {
    const shell = readFileSync(new URL("../src/pages/admin/components/admin-shell.tsx", import.meta.url), "utf8");
    const menu = shell.slice(shell.indexOf("const adminNavigation:"), shell.indexOf("function isAdminNavigationPath"));
    const actualEntries = [...menu.matchAll(/\{ path: "([^"]+)", keywords: "([^"]+)", label: "([^"]+)"/g)].map((match) => ({
        path: match[1],
        keywords: match[2],
        label: match[3],
        group: "",
    }));
    for (const [query, path] of [
        ["导演 策划", "/admin/video-replication"],
        ["商品档案 套图", "/admin/settings/ecommerce"],
        ["模特库", "/admin/settings/studio-models"],
        ["宠物 皮肤", "/admin/settings/agent-styles"],
    ]) {
        expect(searchAdminNavigation(actualEntries, query).map((entry) => entry.path)).toContain(path);
    }
});

test("创作后台按产品分成独立一级分组", () => {
    const shell = readFileSync(new URL("../src/pages/admin/components/admin-shell.tsx", import.meta.url), "utf8");
    const group = (key: string, nextKey: string) => shell.slice(shell.indexOf(`key: "${key}"`), shell.indexOf(`key: "${nextKey}"`));
    const ecommerce = group("ecommerce-studio", "video-creation");
    const video = group("video-creation", "agent-styles");
    const agentStyles = group("agent-styles", "interior");
    expect(ecommerce).toContain('label: "电商生图台"');
    expect(ecommerce).toContain('path: "/admin/settings/ecommerce"');
    expect(ecommerce).toContain('path: "/admin/settings/studio-models"');
    expect(video).toContain('label: "视频创作"');
    expect(video).toContain('path: "/admin/video-replication"');
    expect(agentStyles).toContain('label: "智能体样式"');
    expect(agentStyles).toContain('path: "/admin/settings/agent-styles"');
});

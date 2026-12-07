import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

test("创作主页「创意制作」不含硬编码旧品牌名与多余分类标签，包含 8 种过程舞台、有效路由与全部真实高清配图", () => {
    const source = readFileSync(resolve(import.meta.dir, "../src/pages/create/creation-creative-hub.tsx"), "utf8");
    const css = readFileSync(resolve(import.meta.dir, "../src/pages/create/creation-creative-hub.css"), "utf8");
    const createPage = readFileSync(resolve(import.meta.dir, "../src/pages/create/index.tsx"), "utf8");

    expect(createPage).toContain("<CreationCreativeHub");
    expect(createPage).not.toContain("<InspirationHall");
    expect(source).not.toContain("影策");
    expect(css).not.toContain("影策");
    expect(source).not.toContain("cch-filters");

    for (const route of ["/studio", "/video-replication", "/studio?tool=fashion", "/projects", "/canvas", "/packaging", "/interior"]) {
        expect(source).toContain(`to: "${route}"`);
    }
    for (const kind of ["detail-flow", "video-remake", "fashion-tryon", "drama-script", "canvas-nodes", "packaging-craft", "interior-split", "prompt-cinema"]) {
        expect(source).toContain(`kind: "${kind}"`);
    }

    const imagePaths = [...new Set([...source.matchAll(/"(\/images\/create-showcase\/[^"]+\.webp)"/g)].map((m) => m[1]))];
    expect(imagePaths.length).toBeGreaterThanOrEqual(16);
    for (const rel of imagePaths) {
        const abs = resolve(import.meta.dir, "../public", rel.slice(1));
        expect(existsSync(abs)).toBe(true);
    }
});

import { expect, test } from "bun:test";
import { resolve } from "node:path";

// Keep HappyDOM globals and spyOn state isolated inside a dedicated child process.
test("技能页详情竞态、建分类防重入与工作台保存锁定在独立 DOM 中通过全部用例", () => {
    const result = Bun.spawnSync([process.execPath, "test", "--timeout", "15000", "./test/fixtures/skills-page-workbench-guards.harness.tsx"], { cwd: resolve(import.meta.dir, ".."), timeout: 60000 });
    const output = new TextDecoder().decode(result.stdout) + new TextDecoder().decode(result.stderr);
    expect(result.exitCode, output).toBe(0);
});

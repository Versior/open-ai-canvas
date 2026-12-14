import { expect, test } from "bun:test";
import { resolve } from "node:path";

// Keep HappyDOM globals and personal appearance store state isolated in a child process.
test("站点首屏防闪烁缓存、SSR 契约、个人皮肤与角标在独立 DOM 中通过全部用例", () => {
    const result = Bun.spawnSync([process.execPath, "test", "--timeout", "15000", "./test/fixtures/site-head-boot.harness.ts"], { cwd: resolve(import.meta.dir, ".."), timeout: 60000 });
    const output = new TextDecoder().decode(result.stdout) + new TextDecoder().decode(result.stderr);
    expect(result.exitCode, output).toBe(0);
});

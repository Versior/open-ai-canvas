import { expect, test } from "bun:test";
import { resolve } from "node:path";

// Keep HappyDOM globals and spyOn state isolated inside a dedicated child process.
test("任务中心并发守卫、恢复保存与轮询清理在独立 DOM 中通过全部用例", () => {
    const result = Bun.spawnSync([process.execPath, "test", "--timeout", "15000", "./test/fixtures/tasks-page-concurrency.harness.tsx"], { cwd: resolve(import.meta.dir, ".."), timeout: 60000 });
    const output = new TextDecoder().decode(result.stdout) + new TextDecoder().decode(result.stderr);
    expect(result.exitCode, output).toBe(0);
});

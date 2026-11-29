import { expect, test } from "bun:test";
import { resolve } from "node:path";

test("图片拆包动效在隔离 DOM 中保留任务边界与超时行为", () => {
    const result = Bun.spawnSync([process.execPath, "test", "./test/fixtures/image-pack-cycle.harness.mjs"], { cwd: resolve(import.meta.dir, ".."), timeout: 20000 });
    const output = new TextDecoder().decode(result.stdout) + new TextDecoder().decode(result.stderr);
    expect(result.exitCode, output).toBe(0);
});

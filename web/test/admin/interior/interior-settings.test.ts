import { expect, test } from "bun:test";
import { resolve } from "node:path";

test("室内后台设置的加载、限额校验与保存互斥", () => {
    const result = Bun.spawnSync([process.execPath, "test", "./test/fixtures/admin/interior/interior-settings.harness.tsx"], { cwd: resolve(import.meta.dir, "../../.."), timeout: 20000 });
    const output = new TextDecoder().decode(result.stdout) + new TextDecoder().decode(result.stderr);
    expect(result.exitCode, output).toBe(0);
    expect(output).toContain("0 fail");
}, 25000);

import { expect, test } from "bun:test";
import { resolve } from "node:path";

test("后台日志导出和支付订单重试使用当前筛选条件", () => {
    const result = Bun.spawnSync([process.execPath, "test", "--timeout", "15000", "./test/fixtures/admin-list-scope.harness.tsx"], { cwd: resolve(import.meta.dir, ".."), timeout: 30000 });
    expect(result.exitCode, result.stdout.toString() + result.stderr.toString()).toBe(0);
}, 35000);

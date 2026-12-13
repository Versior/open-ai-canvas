import { expect, test } from "bun:test";
import { resolve } from "node:path";

test("uncertain attempts after network drops do not exhaust global concurrency slots for other studio products", () => {
    const result = Bun.spawnSync([process.execPath, "test", "./test/fixtures/r2-studio-uncertain-concurrency.harness.tsx"], {
        cwd: resolve(import.meta.dir, ".."),
        timeout: 60000,
    });
    const output = new TextDecoder().decode(result.stdout) + new TextDecoder().decode(result.stderr);
    expect(result.exitCode, output).toBe(0);
    expect(output).toContain("0 fail");
}, 60000);

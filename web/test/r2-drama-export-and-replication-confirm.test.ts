import { expect, test } from "bun:test";
import { resolve } from "node:path";

test("timeline Jianying export reports backend errors without iframe leaks and script delete requires confirmation", () => {
    const result = Bun.spawnSync([process.execPath, "test", "./test/fixtures/r2-drama-export-and-replication-confirm.harness.tsx"], {
        cwd: resolve(import.meta.dir, ".."),
        timeout: 60000,
    });
    const output = new TextDecoder().decode(result.stdout) + new TextDecoder().decode(result.stderr);
    expect(result.exitCode, output).toBe(0);
    expect(output).toContain("0 fail");
}, 60000);

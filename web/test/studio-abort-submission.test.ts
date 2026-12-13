import { expect, test } from "bun:test";
import { resolve } from "node:path";

test("studio runner aborts in-flight submissions on product delete and cancelGroup without reviving running", () => {
    const result = Bun.spawnSync([process.execPath, "test", "./test/fixtures/studio-abort-submission.harness.tsx"], {
        cwd: resolve(import.meta.dir, ".."),
        timeout: 60000,
    });
    const output = new TextDecoder().decode(result.stdout) + new TextDecoder().decode(result.stderr);
    expect(result.exitCode, output).toBe(0);
    expect(output).toContain("0 fail");
}, 60000);

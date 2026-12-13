import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";

test("AmbientOcclusion disposes all GPU resources including RenderPass on unmount and partial init failure", () => {
    const result = spawnSync(process.execPath, ["test", "./test/fixtures/interior-ao-dispose.harness.tsx"], {
        cwd: import.meta.dir + "/..",
        encoding: "utf8",
        timeout: 30000,
    });
    expect(result.status, result.stdout + result.stderr).toBe(0);
}, 35000);

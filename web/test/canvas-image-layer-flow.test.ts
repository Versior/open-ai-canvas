import { expect, test } from "bun:test";
import { resolve } from "node:path";

test("拆层的预览上传、原单取回经过真实画布入口和 HTTP 边界", () => {
    const run = Bun.spawnSync([process.execPath, "test", "./test/fixtures/canvas-image-layer-flow.harness.tsx"], { cwd: resolve(import.meta.dir, ".."), timeout: 30_000 });
    const output = new TextDecoder().decode(run.stdout) + new TextDecoder().decode(run.stderr);
    expect(run.exitCode, output).toBe(0);
    expect(output).toContain("2 pass");
}, 35_000);

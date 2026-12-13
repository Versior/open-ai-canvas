import { expect, test } from "bun:test";
import { resolve } from "node:path";

test("/create undoable clear toast invalidates on new input, mode switch, and account switch", () => {
    const result = Bun.spawnSync([process.execPath, "test", "./test/fixtures/r2-create-composer-undo.harness.tsx"], {
        cwd: resolve(import.meta.dir, ".."),
        timeout: 60000,
    });
    const output = new TextDecoder().decode(result.stdout) + new TextDecoder().decode(result.stderr);
    expect(result.exitCode, output).toBe(0);
    expect(output).toContain("0 fail");
}, 60000);

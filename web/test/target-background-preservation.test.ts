import { describe, expect, test } from "bun:test";
import { encode } from "fast-png";
import { detectTransparentBackgroundBlob, resolvePairedBackgroundPreservation, syncTransparentImageParameters } from "../src/lib/canvas/target-background-preservation";

function makePngBlob(rgba: number[], width: number, height: number) {
    const bytes = encode({ width, height, channels: 4, depth: 8, data: new Uint8Array(rgba) });
    return new Blob([bytes], { type: "image/png" });
}

describe("target background preservation for paired transfer / try-on", () => {
    test("enables transparentBackground and preserves alpha when target is transparent PNG and model supports it", () => {
        const plan = resolvePairedBackgroundPreservation({
            targetHasTransparentBackground: true,
            modelSupportsTransparent: true,
            explicitTransparentSetting: "false",
            basePrompt: "万物迁移基础提示词",
        });
        expect(plan.transparentBackground).toBe("true");
        expect(plan.flattenTargetToWhite).toBe(false);
        expect(plan.prompt).toContain("透明背景");
        expect(plan.prompt).toContain("严禁填充黑色");
    });

    test("flattens transparent target to white instead of collapsing to black when model lacks transparent support", () => {
        const plan = resolvePairedBackgroundPreservation({
            targetHasTransparentBackground: true,
            modelSupportsTransparent: false,
            explicitTransparentSetting: "false",
            basePrompt: "万物迁移基础提示词",
        });
        expect(plan.transparentBackground).toBe("false");
        expect(plan.flattenTargetToWhite).toBe(true);
        expect(plan.prompt).toContain("纯白背景");
        expect(plan.prompt).toContain("严禁变成黑色背景");
    });

    test("keeps opaque scene targets untouched", () => {
        const plan = resolvePairedBackgroundPreservation({
            targetHasTransparentBackground: false,
            modelSupportsTransparent: true,
            explicitTransparentSetting: "false",
            basePrompt: "万物迁移基础提示词",
        });
        expect(plan.transparentBackground).toBe("false");
        expect(plan.flattenTargetToWhite).toBe(false);
        expect(plan.prompt).toBe("万物迁移基础提示词");
    });

    test("syncs transparentBackground inside imageParameters only when key exists", () => {
        expect(syncTransparentImageParameters("{}", "true")).toBe("{}");
        expect(syncTransparentImageParameters('{"quality":"high","transparentBackground":false}', "true")).toBe('{"quality":"high","transparentBackground":true}');
        expect(syncTransparentImageParameters('{"quality":"high","transparentBackground":true}', "false")).toBe('{"quality":"high","transparentBackground":false}');
    });

    test("detects real exterior-transparent PNG vs opaque PNG", async () => {
        // 4x4: outer border transparent (0,0,0,0), inner 2x2 opaque subject
        const transparentPixels: number[] = [];
        const opaquePixels: number[] = [];
        for (let y = 0; y < 4; y++) {
            for (let x = 0; x < 4; x++) {
                const inside = x >= 1 && x <= 2 && y >= 1 && y <= 2;
                transparentPixels.push(inside ? 200 : 0, inside ? 100 : 0, inside ? 80 : 0, inside ? 255 : 0);
                opaquePixels.push(240, 240, 240, 255);
            }
        }
        expect(await detectTransparentBackgroundBlob(makePngBlob(transparentPixels, 4, 4))).toBe(true);
        expect(await detectTransparentBackgroundBlob(makePngBlob(opaquePixels, 4, 4))).toBe(false);
    });
});

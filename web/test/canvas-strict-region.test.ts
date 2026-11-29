import { expect, test } from "bun:test";
import { buildRegionEditPrompt, localEditCrop, regionsInCrop, missingRegionReferences, regionEditIssue, strictCropFrame, suggestedCropFrame, syncRegionPrompt } from "@/lib/canvas/image-region-edit";
import { defaultImageCapabilityConfig } from "@/lib/model-capabilities";

test("只标出区域可以留作草稿，不能编译成生成指令", () => {
    const region = { index: 1, x: 3, y: 3, width: 6, height: 4 };
    const regions = [region, { ...region, index: 12 }];
    const compile = (prompt: string) => buildRegionEditPrompt({ prompt, regions, size: { width: 20, height: 20 }, mask: true, annotatedReference: false });
    const markers = syncRegionPrompt("", [], regions);
    expect(markers).toContain("@区域12");
    for (const prompt of ["", markers, " @区域1\u00a0\n@区域12\u200b"]) expect(() => compile(prompt)).toThrow(/写下修改要求/);
    expect(compile(`${markers}裤子换深蓝色`)).toContain("裤子换深蓝色");
    expect(compile("#2450A0")).toContain("#2450A0");
});

test("严格裁片只展示当前协议、档位能发出的像素；比例和画质不是像素承诺", () => {
    const profile = defaultImageCapabilityConfig("openai-image", "fixture");
    profile.size = {
        parameter: "aspect_ratio",
        default: "1:1",
        values: ["1:1"],
        allowCustom: false,
        presets: [
            { ratio: "1:1", tier: "1k", size: "1024x1024", width: 1024, height: 1024 },
            { ratio: "1:1", tier: "2k", size: "2048x2048", width: 2048, height: 2048 },
        ],
    };
    profile.resolution = { supported: true, default: "1k", values: ["1k", "2k", "4k"] };
    const frame = (size: string, resolution: string, protocol = "openai-image") => strictCropFrame(profile, protocol, { size, imageResolution: resolution, quality: "high" });
    expect(frame("1:1", "2k")).toEqual({ width: 2048, height: 2048 });
    expect(frame("1:1", "auto")).toEqual({ width: 1024, height: 1024 });
    for (const size of ["4:3", "auto", "", "4096x4096", "1x0"]) expect(frame(size, "1k")).toBeUndefined();
    expect(frame("1:1", "4k")).toBeUndefined();
    expect(frame("1:1", "2k", "gemini-image")).toBeUndefined();
    const current = { size: "auto", quality: "high", imageResolution: "2k" };
    expect(suggestedCropFrame(profile, "openai-image", current)).toEqual({ size: "1:1", width: 2048, height: 2048 });
    expect(current).toEqual({ size: "auto", quality: "high", imageResolution: "2k" });
    expect(suggestedCropFrame(profile, "openai-image", { ...current, size: "1:1" })).toBeUndefined();
    expect(suggestedCropFrame(profile, "openai-image", { ...current, imageResolution: "4k" })).toBeUndefined();
    expect(suggestedCropFrame(profile, "gemini-image", current)).toBeUndefined();
    profile.parameters = [{ name: "size", label: "尺寸", type: "string", encoding: "ratio", enabled: true }];
    expect(frame("1024x1024", "1k")).toBeUndefined();
    profile.parameters[0].encoding = "pixels";
    expect(frame("1120x896", "1k")).toEqual({ width: 1120, height: 896 });
    profile.parameters[0].enabled = false;
    expect(frame("1:1", "2k")).toBeUndefined();
});

test("大图局改：只发送裤子裁片，保护框裁到片内，原图草稿坐标不变", () => {
    const size = { width: 4000, height: 3000 };
    const boxes = [
        { index: 1, x: 1300, y: 1100, width: 1608, height: 1673 },
        { index: 2, x: 1230, y: 1050, width: 110, height: 130, protect: true },
        { index: 3, x: 300, y: 300, width: 200, height: 180, protect: true },
    ];
    const crop = localEditCrop(size, boxes)!;
    expect(crop).toEqual({ x: 1268, y: 1068, width: 1672, height: 1737 });
    expect(regionsInCrop(crop, boxes)).toEqual([
        { ...boxes[0], x: 32, y: 32 },
        { ...boxes[1], x: 0, y: 0, width: 72, height: 112 },
    ]);
    expect(boxes[0].x).toBe(1300);
    const refs = { maxImages: 1, maskSupported: true, strictRegionVerified: true };
    expect(regionEditIssue("strict", refs, size, { localEdit: true, crop })).toBe("");
    expect(regionEditIssue("strict", { ...refs, strictRegionVerified: false }, size, { localEdit: true, crop })).toMatch(/实测/);
    expect(regionEditIssue("strict", refs, { width: 5000, height: 3000 }, { localEdit: true, crop })).toMatch(/1200 万/);
    expect(regionEditIssue("strict", refs, size, { localEdit: true, crop: { x: 0, y: 0, width: 3900, height: 2800 } })).toMatch(/裁片/);
    expect(localEditCrop(size, [{ ...boxes[0], x: 0, y: 0, width: size.width, height: size.height }])).toBeUndefined();
});

test("strict edits cannot silently downgrade to a reference redraw", () => {
    const png = { width: 1024, height: 1536 };
    const ordinary = { maxImages: 1, maskSupported: true };
    expect(regionEditIssue("strict", ordinary, png)).toContain("实测");
    expect(regionEditIssue("reference", ordinary, png)).toBe("");
    const verified = { ...ordinary, strictRegionVerified: true };
    const crop = { x: 100, y: 150, width: 240, height: 550 };
    expect(regionEditIssue("strict", verified, png)).toContain("框选");
    expect(regionEditIssue("strict", verified, png, { crop })).toBe("");
    // The image toolbar must never send the entire original either.
    expect(regionEditIssue("strict", verified, { width: 4000, height: 3000 }, { crop })).toBe("");
    expect(regionEditIssue("strict", verified, { width: 5000, height: 4000 })).toContain("像素");
    expect(regionEditIssue("reference", { maxImages: 0, maskSupported: false }, png)).not.toBe("");
});

test("手部保护框不是修改目标，不产生 @ 引用，也不能带入参考重绘", () => {
    const pants = { index: 1, x: 20, y: 23, width: 22, height: 22 };
    const hand = { index: 2, x: 24, y: 27, width: 6, height: 7, protect: true as const };
    const regions = [hand, pants];
    expect(syncRegionPrompt("@区域1 换为条纹裤", [pants], regions)).toBe("@区域1 换为条纹裤");
    expect(missingRegionReferences("@区域1 @区域2", regions)).toEqual([2]);
    const size = { width: 64, height: 48 };
    const refs = { maxImages: 2, maskSupported: true, strictRegionVerified: true };
    expect(regionEditIssue("reference", refs, size, { hasProtection: true })).toContain("保护区");
    expect(regionEditIssue("strict", refs, size, { hasProtection: true, crop: localEditCrop(size, regions) })).toBe("");
    const prompt = buildRegionEditPrompt({ prompt: "@区域1 换裤子", regions, size, mask: true, annotatedReference: false });
    expect(prompt).toContain("保护区2");
    expect(prompt).not.toContain("区域2：");
    expect(prompt).not.toContain("透明部分与全部框选区域一致");
});

import { expect, test } from "bun:test";
import { isSubmissionRejectedWithoutTask } from "@/lib/submission-errors";
import { normalizeRemakeJob, REMAKE_VERSION, type RemakeJob, type RemakeShot } from "@/lib/remake/job";
import { parseRemakeDialogue } from "@/lib/remake/prompts";
import { setReferenceReplicationMode } from "@/lib/remake/reference-replication";
import { ApiError } from "@/services/api/request";

function sampleShot(index: number, startMs: number, endMs: number): RemakeShot {
    return {
        index,
        startMs,
        endMs,
        keyframeResourceId: `kf-${index}`,
        plot: "展示商品",
        motion: "平稳推进",
        camera: "中景",
        shotSize: "medium",
        originalDialogue: "原片台词",
        onScreenText: "",
        risks: ["product"],
        speaker: false,
        recommended: "replace",
        treatment: "replace",
        dialogue: "",
    };
}

function sampleJob(): RemakeJob {
    return {
        version: REMAKE_VERSION,
        id: "remake-hardening-1",
        title: "测试作品",
        createdAt: "2026-12-13T00:00:00Z",
        updatedAt: "2026-12-13T00:00:00Z",
        status: "succeeded",
        source: { teardownId: "td-1", resourceId: "src-1", durationMs: 6000, width: 720, height: 1280, hasAudio: true },
        sourceSummary: {},
        product: { name: "轻奢手链", sellingPoints: "足金材质", images: [{ id: "p1", resourceId: "img-1", name: "正面" }] },
        people: "original",
        models: [],
        backgrounds: [],
        audio: "original",
        language: "zh",
        voice: { model: "", voice: "", speed: "1" },
        voiceLines: [{ shotIndex: 1, text: "旧配音", status: "succeeded", attempt: 1, resourceId: "aud-1" }],
        subtitles: { burn: false },
        music: { mode: "none", volume: 0.3 },
        ratio: "9:16",
        resolution: "720p",
        model: "m-video",
        note: "",
        shots: [sampleShot(1, 0, 3000), sampleShot(2, 3000, 6000)],
        units: [
            {
                key: "u1",
                shotIndexes: [1],
                treatment: "replace",
                startMs: 0,
                endMs: 3000,
                clipStartMs: 0,
                clipEndMs: 3000,
                status: "succeeded",
                attempt: 1,
                takes: [],
                chosen: 0,
            },
        ],
    };
}

test("isSubmissionRejectedWithoutTask 区分确定性未建任务 4xx 与结果未知的网络/5xx 错误", () => {
    expect(isSubmissionRejectedWithoutTask(new ApiError("参数错误", { status: 400 }))).toBe(true);
    expect(isSubmissionRejectedWithoutTask(new ApiError("未配置价格", { status: 422 }))).toBe(true);
    expect(isSubmissionRejectedWithoutTask(new ApiError("余额不足", { status: 402 }))).toBe(true);
    expect(isSubmissionRejectedWithoutTask(new ApiError("频控未建任务", { status: 429, details: { taskCreated: false } }))).toBe(true);

    // 结果未知的异常（含普通 Error 网络丢响应包装）不得解锁冻结快照，以维持幂等查询恢复
    expect(isSubmissionRejectedWithoutTask(new Error("network lost"))).toBe(false);
    expect(isSubmissionRejectedWithoutTask(new ApiError("请求超时", { status: 408 }))).toBe(false);
    expect(isSubmissionRejectedWithoutTask(new ApiError("幂等键冲突", { status: 409, code: 40901 }))).toBe(false);
    expect(isSubmissionRejectedWithoutTask(new ApiError("限流", { status: 429 }))).toBe(false);
    expect(isSubmissionRejectedWithoutTask(new ApiError("服务端异常", { status: 502 }))).toBe(false);
    expect(isSubmissionRejectedWithoutTask(new ApiError("网络断开"))).toBe(false);
    expect(isSubmissionRejectedWithoutTask(new TypeError("Failed to fetch"))).toBe(false);
    expect(isSubmissionRejectedWithoutTask(new DOMException("已取消", "AbortError"))).toBe(false);
});

test("满配 11 张参考图（4 商品 + 3 模特 + 3 背景 + 1 定妆图）可通过 unit.input 校验", () => {
    const job = sampleJob();
    job.units[0].input = {
        model: "m-video",
        ratio: "9:16",
        resolution: "720p",
        seconds: 5,
        audio: "model",
        prompt: "测试镜头提示词",
        imageResourceIds: Array.from({ length: 11 }, (_, idx) => `res-img-${idx + 1}`),
        audioResourceId: "res-voice-1",
        audioDurationMs: 3200,
    };
    const normalized = normalizeRemakeJob(job);
    expect(normalized).toBeDefined();
    expect(normalized!.units[0].input?.imageResourceIds).toHaveLength(11);
    expect(normalized!.units[0].input?.audioResourceId).toBe("res-voice-1");
});

test("英文含空格台词在解析与生成预算校验口径完全一致", () => {
    const shots = [{ index: 1, startMs: 0, endMs: 3000 }];
    // 3s 英文预算 42 字符（含空格）；下面文本去空格 38 字符，含空格 46 字符，必须被解析器拒绝而非放入后阻断保存
    const overWithSpaces = JSON.stringify({ lines: [{ shotNumber: 1, dialogue: "This gold heart chain shines bright every day!" }] });
    expect(() => parseRemakeDialogue(overWithSpaces, shots, "en")).toThrow();

    const withinBudget = JSON.stringify({ lines: [{ shotNumber: 1, dialogue: "This gold heart chain shines every day." }] });
    expect(parseRemakeDialogue(withinBudget, shots, "en").get(1)).toBe("This gold heart chain shines every day.");
});

test("参考复刻切换到结构/风格模式时清空旧单元/配音/片段，并重置不可用的 original 人物与原声", () => {
    const job = sampleJob();
    job.clips = { key: "clip-1", signature: "sig-1", items: [{ unitKey: "u1", resourceId: "clip-res-1", startMs: 0, endMs: 3000 }] };
    const next = setReferenceReplicationMode(job, "structure", job.shots);
    expect(next.units).toEqual([]);
    expect(next.voiceLines).toEqual([]);
    expect(next.clips).toBeUndefined();
    expect(next.people).toBe("model");
    expect(next.audio).toBe("rewrite");
});

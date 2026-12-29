import dayjs from "dayjs";

import { taskBillingDisplay } from "@/lib/generation-task-billing";
import { formatTaskLog, type GenerationTask, type TaskLog } from "@/services/api/task-center";

function asRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function booleanLabel(value: unknown) {
    if (value === true || value === "true") return "开启";
    if (value === false || value === "false") return "关闭";
}

// 功能图和普通节点共用参数区，只展示明确允许的字段，避免带出提示词和素材地址。
export function canvasTaskParameters(inputJson?: string) {
    const rows: Array<{ label: string; value: string }> = [];
    if (!inputJson) return rows;
    let input: Record<string, unknown>;
    try {
        input = asRecord(JSON.parse(inputJson));
    } catch {
        return rows;
    }
    const config = asRecord(input.config);
    const add = (label: string, value: unknown, suffix = "") => {
        if (typeof value === "number" || (typeof value === "string" && value.trim())) rows.push({ label, value: String(value) + suffix });
    };
    add("尺寸 / 比例", config.size);
    add("分辨率", config.vquality || config.quality);
    add("秒数", config.videoSeconds, " 秒");
    add("生成数量", config.count);
    add("生成声音", booleanLabel(config.videoGenerateAudio));
    add("水印", booleanLabel(config.videoWatermark));
    add("音色", config.audioVoice);
    add("音频格式", config.audioFormat);
    add("音频速度", config.audioSpeed);
    addReference("图片", input.referenceImages);
    addReference("视频", input.referenceVideos);
    addReference("音频", input.referenceAudios);
    return rows;

    function addReference(kind: string, items: unknown) {
        if (!Array.isArray(items) || !items.length) return;
        const names = items.map((item) => asRecord(item).name).filter((name): name is string => typeof name === "string" && !!name.trim() && !/^(https?:|data:|blob:)/i.test(name.trim()));
        const suffix = names.length ? `（${names.slice(0, 3).join("、")}${names.length > 3 ? "…" : ""}）` : "";
        add(`引用${kind}`, `${items.length} 个${kind}${suffix}`);
    }
}

export function canvasBillingInfo(billing: GenerationTask["billing"], loading = false, unavailable = false) {
    if (!billing) return { amount: loading ? "查询中…" : "—", note: loading ? "" : unavailable ? "暂未获取到账单" : "暂无计费记录" };
    if (billing.status === "settled" && !Number.isFinite(billing.chargedMicrocredits)) return { amount: "—", note: "已结算，金额暂缺" };
    const display = taskBillingDisplay(billing);
    if (display.tone === "settled") return { amount: `${display.amount} 积分`, note: display.refundNote ? `已结算 · ${display.refundNote} 积分` : "已结算" };
    if (display.tone === "refunded") return { amount: "0 积分", note: `已退回 ${display.amount} 积分` };
    return { amount: display.tone === "uncertain" ? "待核对" : "待结算", note: `已冻结 ${display.amount} 积分` };
}

function validTime(value?: string) {
    return value && Date.parse(value) > 0 ? value : undefined;
}

export function canvasTaskTime(value?: string, reference?: string) {
    if (!validTime(value)) return "—";
    const date = dayjs(value);
    return date.format(validTime(reference) && date.isSame(reference, "day") ? "HH:mm:ss" : "YYYY-MM-DD HH:mm:ss");
}

export function canvasTaskTiming(task: GenerationTask) {
    const active = task.status === "running" || task.status === "queued";
    const started = validTime(task.startedAt);
    const until = active ? undefined : validTime(task.completedAt);
    const from = started || validTime(task.createdAt);
    return {
        label: started ? "执行耗时" : task.status === "queued" ? "已等待" : "总耗时",
        from: active || (from && until && Date.parse(until) >= Date.parse(from)) ? from : undefined,
        until,
        started: started && canvasTaskTime(started, task.createdAt),
        ended: until && canvasTaskTime(until, task.createdAt),
    };
}

const stages: Record<string, string> = {
    queued: "已进入队列",
    submitting: "正在提交",
    submitted: "已提交",
    generating: "正在生成",
    processing: "正在处理",
    submission_unknown: "提交结果待确认",
    completed: "已完成",
    succeeded: "已完成",
    failed: "处理失败",
    cancelled: "已取消",
};

export function canvasLogRows(logs: TaskLog[], createdAt: string) {
    const rows: Array<Pick<TaskLog, "id" | "createdAt" | "level"> & { time: string; message: string }> = [];
    for (const log of logs) {
        const time = canvasTaskTime(log.createdAt, createdAt);
        const previous = rows.at(-1);
        const message = log.message || stages[log.stage] || { info: "任务状态更新", warn: "任务需要关注", error: "处理失败" }[log.level];
        // 一次保存失败会同时写入具体原因和通用失败事件。只折合这对记录，复制时仍保留完整日志。
        if (previous && time !== "—" && previous.time === time && previous.level === log.level) {
            if (previous.message === "任务结果保存失败" && message === "后台任务处理失败") continue;
            if (previous.message === "任务已进入队列" && message === "后端任务开始处理") {
                previous.message = "已进入队列，开始处理";
                continue;
            }
        }
        rows.push({ id: log.id, createdAt: log.createdAt, time, level: log.level, message });
    }
    return rows;
}

export function supportLogText(task: GenerationTask, title: string, billing: ReturnType<typeof canvasBillingInfo> | undefined, logs: TaskLog[]) {
    return [
        `任务 ID ${task.id}`,
        `任务状态 ${title}`,
        `触发时间 ${canvasTaskTime(task.createdAt)}`,
        task.startedAt && `开始执行 ${canvasTaskTime(task.startedAt)}`,
        task.completedAt && `结束时间 ${canvasTaskTime(task.completedAt)}`,
        billing && `实际扣款 ${billing.amount} ${billing.note}`,
        ...logs.map((log) => `[${canvasTaskTime(log.createdAt)}] ${log.level.toUpperCase()} ${formatTaskLog(log)}`),
    ]
        .filter(Boolean)
        .join("\n");
}

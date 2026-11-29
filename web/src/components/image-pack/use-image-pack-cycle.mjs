import { useCallback, useEffect, useState } from "react";

/** @param {{pending: boolean, succeeded: boolean, resultKey?: string, taskId?: string, disabled?: boolean, resultUnavailable?: boolean}} props */
export function useImagePackCycle({ pending, succeeded, resultKey, taskId, disabled = false, resultUnavailable = false }) {
    const [cycle, setCycle] = useState(() => ({ pending, taskId, startKey: resultKey, armed: pending && !disabled, serial: 0 }));
    const differentTask = Boolean(taskId && cycle.taskId && taskId !== cycle.taskId);
    const staleReceipt = !pending && differentTask;
    const generating = staleReceipt ? cycle.pending : pending;
    const starting = pending && (!cycle.pending || differentTask);
    const currentResult = !staleReceipt && (resultKey === undefined || (resultKey !== cycle.startKey && (!cycle.taskId || taskId === cycle.taskId)));
    const stop = disabled || (!pending && !staleReceipt && (!succeeded || (currentResult && resultUnavailable)));
    if (starting) {
        setCycle({ pending, taskId, startKey: resultKey, armed: !disabled, serial: cycle.serial + 1 });
    } else if (cycle.pending !== generating || (pending && taskId && !cycle.taskId) || (stop && cycle.armed)) {
        // 提交后的首个任务 ID 是补签，不是重启；同一单一旦跳过，不在放大画布时补播。
        setCycle({ ...cycle, pending: generating, taskId: cycle.taskId || taskId, armed: cycle.armed && !stop });
    }

    const complete = useCallback(() => {
        setCycle((live) => (live.serial === cycle.serial && live.armed ? { ...live, armed: false } : live));
    }, [cycle.serial]);
    const active = cycle.armed && !stop;
    const awaitingResult = active && !generating;
    useEffect(() => {
        if (!awaitingResult) return;
        // 只限成功回执后的装饰遮罩，不中断生成、图片下载或任务恢复。
        const timer = window.setTimeout(complete, 15_000);
        return () => window.clearTimeout(timer);
    }, [awaitingResult, complete]);
    return { active, awaitingResult, currentResult, complete };
}

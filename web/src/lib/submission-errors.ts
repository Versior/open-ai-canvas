import { ApiError } from "@/services/api/request";

/**
 * 判断任务在尚未拿到 taskId 的提交阶段是否收到服务端明确 4xx 拒单且未创建后端付费任务。
 * - 仅对 HTTP 4xx ApiError（排除 408 超时、40901 幂等冲突、以及未显式标明 taskCreated:false 的 429）返回 true；
 * - 普通 Error（例如底层网络断开/超时包装）、TypeError、5xx、408、40901 一律返回 false，
 *   保留冻结快照以维持幂等查询恢复，绝不重复扣费。
 */
export function isSubmissionRejectedWithoutTask(error: unknown): boolean {
    if (!(error instanceof ApiError)) return false;
    if (error.status === undefined || error.status < 400 || error.status >= 500 || error.status === 408 || error.code === 40901) return false;
    return error.status !== 429 || error.details?.taskCreated === false;
}

import { createClientUUID } from "@/lib/client-id";
import { assertCurrentUserSession, captureUserSession, scopedLocalStorage } from "@/lib/user-scope";
import { apiBaseURL } from "@/services/api/request";
import type { JianyingDraftOptions } from "@/services/api/drama-export";

// 短剧整集与资产包由后端校验后流式返回大体积 ZIP，用隐藏表单提交到 iframe 交给浏览器下载管理器；
// 复刻时间线草稿体积可控，使用 fetch 明确校验 HTTP 状态与错误信封再以 Blob 触发下载。

const JIANYING_ROOT_KEY = "yingce.drama.jianyingDraftRoot";
const ARCHIVE_FRAME_TTL_MS = 2 * 60_000;

function archiveEndpoint(path: string) {
    return `${String(apiBaseURL).replace(/\/+$/, "")}${path}`;
}

function archiveFileName(disposition: string | null, fallback: string) {
    if (disposition) {
        const extended = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/i.exec(disposition);
        if (extended?.[1]) {
            try {
                const decoded = decodeURIComponent(extended[1].trim());
                if (decoded) return decoded;
            } catch {
                // 回退到普通 filename 参数或默认文件名
            }
        }
        const quoted = /filename\s*=\s*"([^"]+)"/i.exec(disposition);
        if (quoted?.[1]?.trim()) return quoted[1].trim();
        const plain = /filename\s*=\s*([^;\s]+)/i.exec(disposition);
        if (plain?.[1]?.trim()) return plain[1].trim();
    }
    const base = fallback.trim().replace(/[\\/:*?"<>|]+/g, "_") || "STAGE复刻草稿";
    return base.endsWith(".zip") ? base : `${base}.zip`;
}

async function readArchiveError(response: Response): Promise<string> {
    const raw = (await response.text().catch(() => "")).trim();
    if (raw) {
        try {
            const payload = JSON.parse(raw) as { code?: unknown; msg?: unknown; error?: unknown; message?: unknown };
            const text = [payload.msg, payload.error, payload.message].find((value): value is string => typeof value === "string" && value.trim().length > 0);
            if (text) return text.trim();
        } catch {
            // 非 JSON 错误体走状态码兜底
        }
    }
    return response.ok ? "没有收到 ZIP 附件，请重新检查后重试" : `导出失败（HTTP ${response.status}），请重试`;
}

function triggerBlobDownload(blob: Blob, fileName: string) {
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = fileName;
    link.hidden = true;
    document.body.append(link);
    try {
        link.click();
    } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    }
}

function submitArchiveForm(path: string, fields: Array<[string, string]>, onError: (message: string) => void) {
    const frame = document.createElement("iframe");
    frame.name = `drama-export-${createClientUUID()}`;
    if (path.includes("/asset-package")) frame.srcdoc = "<!doctype html><html><head></head><body></body></html>";
    frame.hidden = true;
    frame.title = "短剧导出下载";
    const originPreserving = path.includes("/asset-package");
    const responseFrame = originPreserving ? document.createElement("iframe") : frame;
    if (originPreserving) {
        responseFrame.name = `drama-export-response-${createClientUUID()}`;
        responseFrame.hidden = true;
    }
    const timerWindow = frame.ownerDocument.defaultView ?? window;
    let cleanupTimer: number | undefined;
    const cleanupFrames = () => {
        if (cleanupTimer !== undefined) {
            timerWindow.clearTimeout(cleanupTimer);
            cleanupTimer = undefined;
        }
        responseFrame.onload = null;
        responseFrame.onerror = null;
        frame.remove();
        if (responseFrame !== frame) responseFrame.remove();
    };
    document.body.append(frame);
    if (responseFrame !== frame) document.body.append(responseFrame);
    // 挂入 DOM 之后再监听 load/error，避开空白 iframe 初始化触发的空载事件。
    responseFrame.onerror = () => {
        onError("导出请求失败，请检查网络或浏览器下载列表后重试");
        cleanupFrames();
    };
    responseFrame.onload = () => {
        try {
            const raw = responseFrame.contentDocument?.body?.textContent;
            if (!raw) return;
            let failure: { code?: number; msg?: string };
            try {
                failure = JSON.parse(raw);
            } catch {
                onError("下载收到无法识别的响应，请检查浏览器下载列表后重试");
                cleanupFrames();
                return;
            }
            onError(failure.code ? failure.msg || "导出失败，请重试" : "没有收到 ZIP 附件，请重新检查后重试");
            cleanupFrames();
        } catch {
            onError("导出响应无法读取，请检查浏览器下载列表后重试");
            cleanupFrames();
        }
    };
    const downloadDocument = originPreserving ? frame.contentDocument : null;
    if (downloadDocument) {
        const referrer = downloadDocument.createElement("meta");
        referrer.name = "referrer";
        referrer.content = "strict-origin";
        downloadDocument.head.append(referrer);
    }
    const form = (downloadDocument || document).createElement("form");
    form.method = "post";
    const action = archiveEndpoint(path);
    form.action = action;
    form.setAttribute("action", action);
    if (originPreserving && !form.action) Object.defineProperty(form, "action", { configurable: true, value: new URL(action, document.baseURI).href });
    form.hidden = true;
    if (originPreserving) form.target = responseFrame.name;
    if (!originPreserving) form.target = frame.name;
    for (const [name, value] of fields) {
        const input = (downloadDocument || document).createElement("input");
        input.type = "hidden";
        input.name = name;
        input.value = value;
        form.append(input);
    }
    (downloadDocument?.body || document.body).append(form);
    try {
        form.submit();
    } catch (error) {
        cleanupFrames();
        throw error;
    } finally {
        form.remove();
    }
    cleanupTimer = timerWindow.setTimeout(cleanupFrames, ARCHIVE_FRAME_TTL_MS);
    // 关闭弹窗只停止回调，不能同步移除仍在传输附件的 iframe；由超时兜底回收 DOM。
    return {
        stopObserving: () => {
            responseFrame.onload = null;
            responseFrame.onerror = null;
        },
    };
}

export function exportDramaJianyingDraft(projectId: string, episodeId: string, options: JianyingDraftOptions & { revision: string; allowIncomplete: boolean; allowStale: boolean }, onError: (message: string) => void) {
    return submitArchiveForm(
        `/dramas/${encodeURIComponent(projectId)}/episodes/${encodeURIComponent(episodeId)}/jianying-draft`,
        [
            ["draftRoot", options.draftRoot.trim()],
            ["captions", options.captions ? "1" : "0"],
            ["revision", options.revision],
            ["allowIncomplete", options.allowIncomplete ? "1" : "0"],
            ["allowStale", options.allowStale ? "1" : "0"],
        ],
        onError,
    );
}

/** 把一份时间线快照（与时间线渲染同结构）导出成剪映草稿；复刻工作台用。 */
export async function exportTimelineJianyingDraft(timeline: object, options: { draftRoot: string; name: string; signal?: AbortSignal }, onError?: (message: string) => void): Promise<void> {
    const session = captureUserSession();
    const controller = new AbortController();
    const abortRequest = () => controller.abort();
    if (session.signal.aborted || options.signal?.aborted) {
        controller.abort();
    } else {
        session.signal.addEventListener("abort", abortRequest, { once: true });
        options.signal?.addEventListener("abort", abortRequest, { once: true });
    }
    const body = new URLSearchParams([
        ["draftRoot", options.draftRoot.trim()],
        ["name", options.name.trim()],
        ["timeline", JSON.stringify(timeline)],
    ]);
    try {
        const response = await fetch(archiveEndpoint("/timeline/jianying-draft"), {
            method: "POST",
            credentials: "include",
            headers: { "X-Canvas-Expected-User": session.userId },
            body,
            signal: controller.signal,
        });
        assertCurrentUserSession(session);
        const contentType = (response.headers.get("content-type") || "").toLowerCase();
        if (!response.ok || contentType.includes("application/json")) {
            throw new Error(await readArchiveError(response));
        }
        const blob = await response.blob();
        assertCurrentUserSession(session);
        if (!blob.size) throw new Error("没有收到 ZIP 附件，请重新检查后重试");
        triggerBlobDownload(blob, archiveFileName(response.headers.get("content-disposition"), options.name));
    } catch (error) {
        if (options.signal?.aborted) throw error;
        const message = error instanceof Error && error.message ? error.message : "导出失败，请重试";
        onError?.(message);
        throw error instanceof Error ? error : new Error(message);
    } finally {
        session.signal.removeEventListener("abort", abortRequest);
        options.signal?.removeEventListener("abort", abortRequest);
    }
}

export function exportDramaAssetPackage(projectId: string, options: { episodeIds: string[]; media: boolean; prompts: boolean }, onError: (message: string) => void) {
    submitArchiveForm(`/dramas/${encodeURIComponent(projectId)}/asset-package`, [...options.episodeIds.map((id): [string, string] => ["episodeId", id]), ["media", options.media ? "1" : "0"], ["prompts", options.prompts ? "1" : "0"]], onError);
}

/** 剪映草稿目录是本机路径，只作为当前账号的界面偏好保存在本地。 */
export function savedJianyingDraftRoot() {
    try {
        return scopedLocalStorage.getItem(JIANYING_ROOT_KEY) || "";
    } catch {
        return "";
    }
}

export function saveJianyingDraftRoot(value: string) {
    try {
        scopedLocalStorage.setItem(JIANYING_ROOT_KEY, value.trim());
    } catch {
        /* 偏好写入失败不影响本次导出。 */
    }
}

/** 剪映专业版默认草稿目录模板；用户名无法从浏览器读取，需要用户替换。 */
export function defaultJianyingDraftRoot(platform: "windows" | "macos" = /windows/i.test(navigator.userAgent) ? "windows" : "macos") {
    return platform === "windows" ? "C:\\Users\\你的用户名\\AppData\\Local\\JianyingPro\\User Data\\Projects\\com.lveditor.draft" : "/Users/你的用户名/Movies/JianyingPro/User Data/Projects/com.lveditor.draft";
}

/** 即时提示与后端规则同步；服务端仍会重做权威校验。 */
export function jianyingDraftRootProblem(value: string) {
    const root = value.trim();
    if (!root) return "请填写剪映草稿目录";
    if (root.includes("你的用户名")) return "请把路径里的「你的用户名」换成电脑上的实际用户名";
    if ([...root].length > 400 || /[\p{Cc}"]/u.test(root)) return "剪映草稿目录包含无效字符";
    const windows = /^[A-Za-z]:[\\/]/.test(root);
    const unc = root.startsWith("\\\\") || root.startsWith("//");
    if (!windows && !unc && !root.startsWith("/")) return "需要绝对路径，例如 /Users/name/Movies/… 或 C:\\Users\\name\\…";
    const canonical = windows || unc ? root.replaceAll("\\", "/") : root;
    if (windows || unc) {
        const body = windows ? canonical.slice(3) : canonical.slice(2);
        if (/[:*?<>|]/.test(body)) return "Windows 草稿目录包含无效字符";
        const parts = body.replace(/\/+$/, "").split("/");
        if (unc && parts.length < 3) return "请填写共享目录下的草稿文件夹，不能使用共享根目录";
        if (parts.some((part) => !part || /[. ]$/.test(part) || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(part))) return "Windows 草稿目录包含无效的文件夹名称";
    }
    if (canonical.split("/").some((part) => part === "." || part === "..")) return "剪映草稿目录不能包含 . 或 .. 路径段";
    const trimmed = canonical.replace(/\/+$/, "");
    if (!trimmed || (windows && trimmed.length <= 2)) return "剪映草稿目录不能是磁盘根目录";
    return "";
}

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { App, Button, Input, Progress } from "antd";
import { CloudDownload, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cancelAgentPetRemoteImport, getAgentPetRemoteImport, startAgentPetRemoteImport } from "@/services/api/agent-pets";
import { AdminCallout } from "../../ui/controls";
import { AdminModal } from "../../ui/overlays";

export function AgentPetRemoteDialog({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
    const { message } = App.useApp();
    const client = useQueryClient();
    const [url, setUrl] = useState<string>();
    const [busy, setBusy] = useState(false);
    const syncedRef = useRef(false);
    const initialImportedRef = useRef<number | null>(null);

    const query = useQuery({
        queryKey: ["admin", "agent-pet-remote"],
        queryFn: getAgentPetRemoteImport,
        refetchInterval: (q) => (q.state.data?.status === "running" ? 1500 : false),
    });

    const state = query.data;
    const running = state?.status === "running";

    useEffect(() => {
        if (!state) return;
        if (initialImportedRef.current === null) {
            initialImportedRef.current = state.report.imported;
        } else if (state.report.imported !== initialImportedRef.current) {
            syncedRef.current = true;
        }
    }, [state]);

    const act = async (stop: boolean) => {
        setBusy(true);
        try {
            const next = stop ? await cancelAgentPetRemoteImport() : await startAgentPetRemoteImport(url ?? state?.manifestUrl ?? "");
            client.setQueryData(["admin", "agent-pet-remote"], next);
            syncedRef.current = true;
        } catch (error) {
            message.error(error instanceof Error ? error.message : "形象同步失败");
        } finally {
            setBusy(false);
        }
    };

    const handleClose = () => {
        if (syncedRef.current) onChanged();
        onClose();
    };

    return (
        <AdminModal
            open
            title="远程同步智能体形象"
            width={600}
            footer={
                <div className="flex justify-end gap-2">
                    <Button onClick={handleClose}>{running ? "后台继续" : "关闭"}</Button>
                    <Button
                        type={running ? "default" : "primary"}
                        icon={running ? <Square className="size-3.5" /> : <CloudDownload className="size-3.5" />}
                        loading={busy}
                        disabled={!state || Boolean(query.error)}
                        onClick={() => void act(Boolean(running))}
                    >
                        {running ? "停止同步" : "保存来源并同步"}
                    </Button>
                </div>
            }
            onCancel={handleClose}
        >
            <div className="space-y-4">
                <p className="text-xs leading-5 text-foreground/60">从远端清单拉取形象图集并落盘至本服务器，按图集摘要自动跳过已有项。留空提交将恢复默认远端来源。</p>
                <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-foreground/80">远端清单地址（manifest.json）</span>
                    <Input aria-label="远端清单地址" placeholder="留空则使用默认清单地址" value={url ?? state?.manifestUrl ?? ""} disabled={running || busy} onChange={(event) => setUrl(event.target.value)} />
                </label>
                {query.error ? <AdminCallout tone="error">{query.error instanceof Error ? query.error.message : "读取同步状态失败"}</AdminCallout> : null}
                {state && state.status !== "idle" ? (
                    <section className="rounded-lg border border-foreground/10 p-3 space-y-2" aria-live="polite">
                        <div className="flex items-center justify-between text-xs">
                            <strong>{{ running: "正在同步", done: "同步完成", failed: "同步存在失败", cancelled: "已停止同步" }[state.status]}</strong>
                            <span className="tabular-nums text-foreground/55">
                                {state.report.done} / {state.report.total}
                            </span>
                        </div>
                        <Progress size="small" percent={state.report.total ? Math.floor((state.report.done / state.report.total) * 100) : 0} status={state.status === "failed" ? "exception" : running ? "active" : "normal"} />
                        <p className="text-xs text-foreground/60">
                            新增 {state.report.imported} · 跳过 {state.report.skipped} · 失败 {state.report.failed}
                        </p>
                        {state.error ? <AdminCallout tone="error">{state.error}</AdminCallout> : null}
                        {state.report.failures.length ? (
                            <details className="text-xs">
                                <summary className="cursor-pointer text-foreground/70">查看 {state.report.failures.length} 条失败详情</summary>
                                <ul className="mt-2 max-h-40 list-disc space-y-1 overflow-y-auto pl-4 text-foreground/60">
                                    {state.report.failures.map((item, index) => (
                                        <li key={index}>
                                            {item.name}：{item.error}
                                        </li>
                                    ))}
                                </ul>
                            </details>
                        ) : null}
                    </section>
                ) : null}
            </div>
        </AdminModal>
    );
}

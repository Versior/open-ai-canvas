import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "antd";
import { Download } from "lucide-react";
import { downloadName } from "@/lib/media-package";
import { assertCurrentUserSession, captureUserSession } from "@/lib/user-scope";

/** 调用方用输入版本作 key，断线、换图、改规格或卸载时不下载过期产物。 */
export function CanvasFileDownload({ filename, label, disabled, makeFile, primary }: { filename: string; label: string; disabled: boolean; makeFile: (signal: AbortSignal) => Promise<Blob>; primary?: boolean }) {
    const active = useRef<AbortController | null>(null);
    const [busy, setBusy] = useState(false),
        [error, setError] = useState("");
    useLayoutEffect(() => () => active.current?.abort(), []);
    async function download() {
        if (disabled || active.current) return;
        const controller = new AbortController();
        active.current = controller;
        setBusy(true);
        setError("");
        try {
            const session = captureUserSession();
            const signal = AbortSignal.any([controller.signal, session.signal]);
            const [file, { saveAs }] = await Promise.all([makeFile(signal), import("file-saver")]);
            signal.throwIfAborted();
            assertCurrentUserSession(session);
            saveAs(file, downloadName(filename));
        } catch (cause) {
            if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "导出失败");
        } finally {
            if (active.current === controller) active.current = null;
            if (!controller.signal.aborted) setBusy(false);
        }
    }
    return (
        <>
            <Button type={primary ? "primary" : "default"} size={primary ? "middle" : "small"} loading={busy} icon={<Download className="size-3.5" />} disabled={disabled} onClick={() => void download()}>
                {label}
            </Button>
            {error && (
                <p role="alert" className="basis-full text-destructive">
                    {error}
                </p>
            )}
        </>
    );
}

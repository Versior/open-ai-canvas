import { useEffect, useState, type ReactNode } from "react";
import { AppModal } from "@/components/ui/product/app-modal";
import { resolveProcessableImageSource } from "@/services/canvas-original-image";
import type { CanvasNodeData } from "@/types/canvas";

/** Load only while the editor is open. Never substitute a display thumbnail for the original. */
export function CanvasOriginalImageDialog({ node, title, onClose, children }: { node: CanvasNodeData; title: string; onClose: () => void; children: (url: string) => ReactNode }) {
    const storageKey = node.metadata?.storageKey;
    const content = storageKey ? undefined : node.metadata?.content;
    const [result, setResult] = useState<{ url?: string; error?: string }>({});
    useEffect(() => {
        let closed = false;
        let release: (() => void) | undefined;
        void resolveProcessableImageSource({ metadata: { storageKey, content } }).then(
            (handle) => {
                if (closed) return handle.release();
                release = handle.release;
                setResult({ url: handle.url });
            },
            (cause) => {
                if (!closed) setResult({ error: cause instanceof Error ? cause.message : "原件读取失败" });
            },
        );
        return () => {
            closed = true;
            release?.();
        };
    }, [storageKey, content]);
    return result.url ? (
        children(result.url)
    ) : (
        <AppModal open centered title={title} footer={null} onCancel={onClose}>
            <p role={result.error ? "alert" : "status"}>{result.error || "正在读取原件…"}</p>
        </AppModal>
    );
}

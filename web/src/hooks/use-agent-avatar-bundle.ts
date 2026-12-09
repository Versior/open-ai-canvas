import { useEffect, useState } from "react";
import { isAgentAvatarBundleManifest, type AgentAvatarBundleManifest, type CanvasAppearance } from "@/lib/canvas/agent-appearance";
import { agentAvatarBundleFileURL } from "@/services/api/appearance";
import { useAppearanceStore } from "@/stores/use-appearance-store";

export function useAgentAvatarBundle(appearance: CanvasAppearance, enabled: boolean) {
    const revision = useAppearanceStore((state) => state.appearance.revision);
    const resourceId = appearance.avatarBundleResourceId;
    const scope = appearance.avatarAssetScope ?? "public";
    const fileUrl = (file: string) => (resourceId ? agentAvatarBundleFileURL(resourceId, file, scope, revision) : `/doll/${encodeURIComponent(file)}`);
    const url = fileUrl("avatar.json");
    const [result, setResult] = useState<{ url: string; manifest: AgentAvatarBundleManifest | null } | null>(null);
    useEffect(() => {
        if (!enabled) {
            setResult(null);
            return;
        }
        const controller = new AbortController();
        void (async () => {
            try {
                const response = await fetch(url, { credentials: "include", signal: controller.signal });
                if (!response.ok) throw new Error(`无法读取 Agent 动画包（HTTP ${response.status}）`);
                const manifest: unknown = await response.json();
                if (!isAgentAvatarBundleManifest(manifest)) throw new Error("avatar.json 格式无效");
                if (!controller.signal.aborted) setResult({ url, manifest });
            } catch {
                if (!controller.signal.aborted) setResult({ url, manifest: null });
            }
        })();
        return () => controller.abort();
    }, [enabled, url]);
    const current = enabled && result?.url === url ? result : null;
    return { url, fileUrl, manifest: current?.manifest ?? null, loading: enabled && !current };
}

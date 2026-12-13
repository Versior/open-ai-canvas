import { useEffect, useState } from "react";
import { isAgentAvatarBundleManifest, type AgentAvatarBundleManifest, type CanvasAppearance } from "@/lib/canvas/agent-appearance";
import { agentAvatarBundleFileURL } from "@/services/api/appearance";
import { useAppearanceStore } from "@/stores/use-appearance-store";

const avatarManifestCache = new Map<string, Promise<AgentAvatarBundleManifest>>();

/** 共享缓存同一地址的 Agent 动画包清单，避免跨路由重挂载反复拉取并产生 ERR_ABORTED 噪音。 */
export function fetchAgentAvatarManifest(url: string): Promise<AgentAvatarBundleManifest> {
    const cached = avatarManifestCache.get(url);
    if (cached) return cached;
    const request = fetch(url, { credentials: "include" })
        .then(async (response) => {
            if (!response.ok) throw new Error(`无法读取 Agent 动画包（HTTP ${response.status}）`);
            const manifest: unknown = await response.json();
            if (!isAgentAvatarBundleManifest(manifest)) throw new Error("avatar.json 格式无效");
            return manifest;
        })
        .catch((error: unknown) => {
            avatarManifestCache.delete(url);
            throw error;
        });
    avatarManifestCache.set(url, request);
    return request;
}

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
        let active = true;
        void fetchAgentAvatarManifest(url)
            .then((manifest) => {
                if (active) setResult({ url, manifest });
            })
            .catch(() => {
                if (active) setResult({ url, manifest: null });
            });
        return () => {
            active = false;
        };
    }, [enabled, url]);
    const current = enabled && result?.url === url ? result : null;
    return { url, fileUrl, manifest: current?.manifest ?? null, loading: enabled && !current };
}

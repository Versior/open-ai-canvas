import { useEffect, useState } from "react";
import { isAgentAvatarBundleManifest, type AgentAvatarBundleManifest, type CanvasAppearance } from "@/lib/canvas/agent-appearance";
import { getActiveUserScope, subscribeUserSessionInvalidation } from "@/lib/user-scope";
import { agentAvatarBundleFileURL } from "@/services/api/appearance";
import { useAppearanceStore } from "@/stores/use-appearance-store";
import { useUserStore } from "@/stores/use-user-store";

const avatarManifestCache = new Map<string, Promise<AgentAvatarBundleManifest>>();
let avatarManifestCacheScope = "";

subscribeUserSessionInvalidation(() => {
    avatarManifestCache.clear();
    avatarManifestCacheScope = "";
});

/** 共享缓存同一用户作用域与地址的 Agent 动画包清单，避免跨路由重挂载反复拉取并产生 ERR_ABORTED 噪音。 */
export function fetchAgentAvatarManifest(url: string): Promise<AgentAvatarBundleManifest> {
    const scope = getActiveUserScope();
    if (avatarManifestCacheScope && avatarManifestCacheScope !== scope) {
        avatarManifestCache.clear();
    }
    avatarManifestCacheScope = scope;
    const cacheKey = `${scope}:${url}`;
    const cached = avatarManifestCache.get(cacheKey);
    if (cached) return cached;
    const request = fetch(url, { credentials: "include" })
        .then(async (response) => {
            if (!response.ok) throw new Error(`无法读取 Agent 动画包（HTTP ${response.status}）`);
            const manifest: unknown = await response.json();
            if (!isAgentAvatarBundleManifest(manifest)) throw new Error("avatar.json 格式无效");
            if (getActiveUserScope() !== scope && avatarManifestCache.get(cacheKey) === request) {
                avatarManifestCache.delete(cacheKey);
            }
            return manifest;
        })
        .catch((error: unknown) => {
            if (avatarManifestCache.get(cacheKey) === request) avatarManifestCache.delete(cacheKey);
            throw error;
        });
    avatarManifestCache.set(cacheKey, request);
    return request;
}

export function useAgentAvatarBundle(appearance: CanvasAppearance, enabled: boolean) {
    const revision = useAppearanceStore((state) => state.appearance.revision);
    const userId = useUserStore((state) => state.user?.id || null);
    const userScope = getActiveUserScope();
    const resourceId = appearance.avatarBundleResourceId;
    const scope = appearance.avatarAssetScope ?? "public";
    const fileUrl = (file: string) => (resourceId ? agentAvatarBundleFileURL(resourceId, file, scope, revision) : `/doll/${encodeURIComponent(file)}`);
    const url = fileUrl("avatar.json");
    const resultKey = `${userScope}:${userId ?? ""}:${url}`;
    const [result, setResult] = useState<{ key: string; manifest: AgentAvatarBundleManifest | null } | null>(null);
    useEffect(() => {
        if (!enabled) {
            setResult(null);
            return;
        }
        let active = true;
        void fetchAgentAvatarManifest(url)
            .then((manifest) => {
                if (active && getActiveUserScope() === userScope) setResult({ key: resultKey, manifest });
            })
            .catch(() => {
                if (active && getActiveUserScope() === userScope) setResult({ key: resultKey, manifest: null });
            });
        return () => {
            active = false;
        };
    }, [enabled, resultKey, url, userScope]);
    const current = enabled && result?.key === resultKey ? result : null;
    return { url, fileUrl, manifest: current?.manifest ?? null, loading: enabled && !current };
}

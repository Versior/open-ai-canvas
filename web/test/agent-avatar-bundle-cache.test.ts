import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { fetchAgentAvatarManifest } from "../src/hooks/use-agent-avatar-bundle";
import { getActiveUserScope, setActiveUserScope } from "../src/lib/user-scope";

const SCOPE_KEY = "yingce:active-user-scope";
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const originalFetch = globalThis.fetch;

let browser: EventTarget & { localStorage: Storage };

function makeManifest(clipFile: string) {
    return {
        version: 1 as const,
        width: 512,
        height: 512,
        clips: { idle: clipFile },
    };
}

function switchOtherTab(scope: string) {
    browser.localStorage.setItem(SCOPE_KEY, scope);
    browser.dispatchEvent(Object.assign(new Event("storage"), { key: SCOPE_KEY, newValue: scope }));
}

beforeEach(() => {
    const values = new Map<string, string>();
    browser = Object.assign(new EventTarget(), {
        localStorage: {
            getItem: (key: string) => values.get(key) ?? null,
            setItem: (key: string, value: string) => void values.set(key, value),
            removeItem: (key: string) => void values.delete(key),
            clear: () => values.clear(),
            key: (index: number) => [...values.keys()][index] ?? null,
            get length() {
                return values.size;
            },
        },
    });
    Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
    setActiveUserScope("user-a");
});

afterEach(() => {
    globalThis.fetch = originalFetch;
    setActiveUserScope("guest");
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
    getActiveUserScope();
});

describe("avatarManifestCache user scope isolation", () => {
    test("reuses cache within the same user scope and isolates manifests across account switches", async () => {
        let calls = 0;
        globalThis.fetch = (async () => {
            calls += 1;
            const clip = getActiveUserScope() === "user-a" ? "user_a_idle.mp4" : "user_b_idle.mp4";
            return new Response(JSON.stringify(makeManifest(clip)), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            });
        }) as typeof fetch;

        const url = "/api/resources/private-bundle/file/avatar.json";
        const firstA = await fetchAgentAvatarManifest(url);
        const secondA = await fetchAgentAvatarManifest(url);
        expect(firstA.clips.idle).toBe("user_a_idle.mp4");
        expect(secondA).toBe(firstA);
        expect(calls).toBe(1);

        setActiveUserScope("user-b");
        const firstB = await fetchAgentAvatarManifest(url);
        expect(firstB.clips.idle).toBe("user_b_idle.mp4");
        expect(calls).toBe(2);

        // 切回 user-a 时旧缓存已被清理，不会残留上一会话的私有清单。
        setActiveUserScope("user-a");
        const refetchedA = await fetchAgentAvatarManifest(url);
        expect(refetchedA.clips.idle).toBe("user_a_idle.mp4");
        expect(calls).toBe(3);
    });

    test("clears cached manifests immediately when cross-tab session invalidation fires", async () => {
        let calls = 0;
        globalThis.fetch = (async () => {
            calls += 1;
            return new Response(JSON.stringify(makeManifest(`v${calls}.mp4`)), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            });
        }) as typeof fetch;

        const url = "/doll/avatar.json";
        const before = await fetchAgentAvatarManifest(url);
        expect(before.clips.idle).toBe("v1.mp4");
        expect(calls).toBe(1);

        switchOtherTab("user-b");

        const after = await fetchAgentAvatarManifest(url);
        expect(after.clips.idle).toBe("v2.mp4");
        expect(calls).toBe(2);
    });

    test("evicts failed requests from cache so subsequent calls retry cleanly", async () => {
        let calls = 0;
        globalThis.fetch = (async () => {
            calls += 1;
            if (calls === 1) return new Response("forbidden", { status: 403 });
            return new Response(JSON.stringify(makeManifest("recovered.mp4")), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            });
        }) as typeof fetch;

        const url = "/api/resources/retry-bundle/file/avatar.json";
        await expect(fetchAgentAvatarManifest(url)).rejects.toThrow("HTTP 403");
        const recovered = await fetchAgentAvatarManifest(url);
        expect(recovered.clips.idle).toBe("recovered.mp4");
        expect(calls).toBe(2);
    });
});

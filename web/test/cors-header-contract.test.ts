import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const WEB_ROOT = resolve(import.meta.dir, "..");
const SERVICES_DIR = resolve(WEB_ROOT, "src/services");
const BACKEND_MAIN_GO = resolve(WEB_ROOT, "../backend/cmd/server/main.go");

function walkTsFiles(dir: string): string[] {
    const files: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const fullPath = join(dir, entry.name);
        if (entry.isDirectory()) {
            files.push(...walkTsFiles(fullPath));
        } else if (entry.isFile() && entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) {
            files.push(fullPath);
        }
    }
    return files.sort();
}

function stripComments(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

/**
 * 仅提取客户端主动写入的 X-Canvas-* 请求头：
 * - Headers/AxiosHeaders `.set("X-Canvas-...", ...)`
 * - 请求头对象字面量键 `"X-Canvas-...": ...`
 * - 请求头字典下标赋值 `["X-Canvas-..."] = ...`
 * 自动排除 `.get(...)`、`.has(...)`、`.delete(...)` 及响应头读取。
 */
function extractOutgoingCanvasHeaders(source: string): string[] {
    const cleaned = stripComments(source);
    const patterns = [/\.set\(\s*["'](X-Canvas-[A-Za-z0-9-]+)["']\s*,/gi, /["'](X-Canvas-[A-Za-z0-9-]+)["']\s*:/gi, /\[\s*["'](X-Canvas-[A-Za-z0-9-]+)["']\s*\]\s*=/gi];
    const headers = new Set<string>();
    for (const pattern of patterns) {
        for (const match of cleaned.matchAll(pattern)) {
            if (match[1]) headers.add(match[1]);
        }
    }
    return [...headers];
}

function parseBackendCorsAllowedHeaders(mainGoSource: string): string[] {
    const match = mainGoSource.match(/const\s+corsAllowedHeaders\s*=\s*"([^"]+)"/);
    if (!match?.[1]) {
        throw new Error(`未在 ${BACKEND_MAIN_GO} 中找到 const corsAllowedHeaders 定义`);
    }
    return match[1]
        .split(",")
        .map((header) => header.trim())
        .filter(Boolean);
}

describe("前后端自定义 X-Canvas-* 请求头 CORS 契约", () => {
    test("提取器准确识别发出的请求头并忽略响应头读取与旧凭据检查", () => {
        const sample = `
            // "X-Canvas-Comment-Only": "ignored"
            const req = { headers: { "X-Canvas-Scene": "image" } };
            headers.set("X-Canvas-Upstream-URL", url);
            config.headers["X-Canvas-Trace-ID"] = traceId;
            if (headers.has("x-canvas-agent-token")) throw new Error("rejected");
            const resp = response.headers.get("X-Canvas-Response-Only");
            headers.delete("X-Canvas-Deleted-Only");
        `;
        expect(extractOutgoingCanvasHeaders(sample).sort()).toEqual(["X-Canvas-Scene", "X-Canvas-Trace-ID", "X-Canvas-Upstream-URL"]);
    });

    test("web/src/services 中发出的全部 X-Canvas-* 请求头均在后端 corsAllowedHeaders 白名单内", () => {
        const mainGoSource = readFileSync(BACKEND_MAIN_GO, "utf8");
        const allowedHeaders = parseBackendCorsAllowedHeaders(mainGoSource);
        const allowedLower = new Set(allowedHeaders.map((header) => header.toLowerCase()));

        const serviceFiles = walkTsFiles(SERVICES_DIR);
        expect(serviceFiles.length).toBeGreaterThan(0);

        const outgoingByHeader = new Map<string, { canonical: string; files: string[] }>();
        for (const filePath of serviceFiles) {
            const source = readFileSync(filePath, "utf8");
            for (const header of extractOutgoingCanvasHeaders(source)) {
                const key = header.toLowerCase();
                const relPath = relative(WEB_ROOT, filePath);
                const existing = outgoingByHeader.get(key);
                if (existing) existing.files.push(relPath);
                else outgoingByHeader.set(key, { canonical: header, files: [relPath] });
            }
        }

        expect(outgoingByHeader.size).toBeGreaterThan(0);

        const missing = [...outgoingByHeader.entries()].filter(([key]) => !allowedLower.has(key)).map(([, info]) => `${info.canonical} (from: ${info.files.join(", ")})`);

        expect(missing).toEqual([]);
    });
});

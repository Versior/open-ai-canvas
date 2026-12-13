import { describe, expect, test } from "bun:test";

import { sha256Hex, sha256HexFallback } from "../src/lib/sha256";

const VECTORS: Array<{ label: string; input: string; expected: string }> = [
    {
        label: "empty string",
        input: "",
        expected: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    },
    {
        label: "abc",
        input: "abc",
        expected: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    },
    {
        label: "448-bit boundary (56 bytes)",
        input: "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq",
        expected: "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    },
    {
        label: "multi-block 112 bytes",
        input: "abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu",
        expected: "cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1",
    },
];

describe("sha256Hex", () => {
    test("pure TypeScript fallback matches NIST FIPS 180-4 test vectors", () => {
        for (const vector of VECTORS) {
            expect(sha256HexFallback(vector.input)).toBe(vector.expected);
        }
    });

    test("Web Crypto and pure fallback agree across edge lengths, UTF-8, ArrayBuffer, and Uint8Array views", async () => {
        const samples: Array<string | Uint8Array | ArrayBuffer> = [
            "",
            "abc",
            "a".repeat(55),
            "a".repeat(56),
            "a".repeat(63),
            "a".repeat(64),
            "a".repeat(65),
            "影策画布非安全上下文 SHA-256 兼容性测试 🚀".repeat(17),
            new TextEncoder().encode("prefix:sliced-payload:suffix").subarray(7, 21),
            new TextEncoder().encode("array-buffer-sample").buffer,
        ];

        for (const sample of samples) {
            const nativeDigest = await sha256Hex(sample);
            const fallbackDigest = sha256HexFallback(sample);
            expect(fallbackDigest).toBe(nativeDigest);
            expect(fallbackDigest).toMatch(/^[a-f0-9]{64}$/);
        }
    });

    test("sha256Hex automatically falls back when crypto.subtle is unavailable", async () => {
        const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
        try {
            Object.defineProperty(globalThis, "crypto", {
                configurable: true,
                value: {},
            });
            expect(await sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
            expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        } finally {
            if (originalCrypto) Object.defineProperty(globalThis, "crypto", originalCrypto);
        }
    });
});

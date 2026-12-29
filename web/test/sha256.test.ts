import { createHash } from "node:crypto";
import { afterEach, describe, expect, test } from "bun:test";

import { sha256Hex } from "../src/lib/sha256";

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

const secureCrypto = globalThis.crypto;

afterEach(() => {
    globalThis.crypto = secureCrypto;
});

describe("sha256Hex", () => {
    test("没有 crypto.subtle 时与标准 SHA-256 逐字节一致", async () => {
        globalThis.crypto = {} as Crypto;
        for (const vector of VECTORS) expect(await sha256Hex(vector.input)).toBe(vector.expected);
        expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        // 0–200 覆盖 55/56/64/119/120 等补位与分块边界。
        for (let length = 0; length <= 200; length += 1) {
            const text = "a".repeat(length);
            expect(await sha256Hex(text)).toBe(createHash("sha256").update(text).digest("hex"));
        }
        const chinese = "materialize:任务\0重试:0".repeat(20);
        expect(await sha256Hex(chinese)).toBe(createHash("sha256").update(chinese).digest("hex"));
    });

    test("二进制数据按实际视图范围计算摘要", async () => {
        const bytes = new TextEncoder().encode("prefix:sliced-payload:suffix");
        for (const sample of [bytes.subarray(7, 21), bytes.buffer]) {
            const expected = createHash("sha256").update(new Uint8Array(sample)).digest("hex");
            globalThis.crypto = secureCrypto;
            expect(await sha256Hex(sample)).toBe(expected);
            globalThis.crypto = {} as Crypto;
            expect(await sha256Hex(sample)).toBe(expected);
        }
    });

    test("安全上下文继续使用 Web Crypto，结果相同", async () => {
        expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    });
});

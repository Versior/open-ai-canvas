function toBytes(input: Uint8Array | ArrayBuffer | string): Uint8Array {
    if (typeof input === "string") return new TextEncoder().encode(input);
    if (input instanceof Uint8Array) return input;
    return new Uint8Array(input);
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
    if (bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
        return bytes.buffer;
    }
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return copy.buffer;
}

/** 保留与后端一致的 SHA-256 格式；局域网 HTTP 页面没有 Web Crypto。 */
export async function sha256Hex(input: Uint8Array | ArrayBuffer | string): Promise<string> {
    const bytes = toBytes(input);
    const subtle = globalThis.crypto?.subtle;
    const digest = subtle ? new Uint8Array(await subtle.digest("SHA-256", toArrayBuffer(bytes))) : (await import("@noble/hashes/sha2")).sha256(bytes);
    return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

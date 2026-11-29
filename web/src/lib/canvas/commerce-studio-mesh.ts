import { pngBytes, type StudioRaster } from "./commerce-studio-raster";

/** Closed, textured relief of the alpha silhouette, not a learned reconstruction of unseen surfaces. glTF uses metres. */
export function garmentGLB(image: StudioRaster, depthMm: number) {
    if (!Number.isFinite(depthMm) || depthMm < 1 || depthMm > 40) throw Error("厚度须为 1–40 毫米");
    const { width: w, height: h, data } = image,
        step = Math.max(1, Math.ceil(Math.max(w, h) / 96)),
        cols = Math.ceil(w / step),
        rows = Math.ceil(h / step);
    const mask = new Uint8Array(cols * rows);
    let cells = 0;
    for (let j = 0; j < rows; j++)
        for (let i = 0; i < cols; i++) {
            const x = Math.min(w - 1, Math.floor((i + 0.5) * step)),
                y = Math.min(h - 1, Math.floor((j + 0.5) * step));
            if (data[(y * w + x) * 4 + 3] >= 128) {
                mask[j * cols + i] = 1;
                cells++;
            }
        }
    if (!cells || cells === mask.length) throw Error("未取得有效前景轮廓，请换用透明底原图");
    const pos: number[] = [],
        uv: number[] = [],
        indices: number[] = [],
        vertices = new Map<number, number>(),
        half = depthMm / 2000,
        ratio = h / w;
    const min = [Infinity, Infinity, -half],
        max = [-Infinity, -Infinity, half];
    function vertex(i: number, j: number, front: boolean) {
        const key = (j * (cols + 1) + i) * 2 + Number(front);
        const existing = vertices.get(key);
        if (existing !== undefined) return existing;
        const u = Math.min(i * step, w) / w,
            v = Math.min(j * step, h) / h,
            x = u - 0.5,
            y = (0.5 - v) * ratio,
            id = uv.length / 2;
        pos.push(x, y, front ? half : -half);
        uv.push(u, v);
        vertices.set(key, id);
        min[0] = Math.min(min[0], x);
        min[1] = Math.min(min[1], y);
        max[0] = Math.max(max[0], x);
        max[1] = Math.max(max[1], y);
        return id;
    }
    const face = (a: number, b: number, c: number, d: number) => indices.push(a, b, c, a, c, d);
    for (let y = 0; y < rows; y++)
        for (let x = 0; x < cols; x++)
            if (mask[y * cols + x]) {
                const corners = [
                        [x, y],
                        [x, y + 1],
                        [x + 1, y + 1],
                        [x + 1, y],
                    ],
                    a = corners.map(([i, j]) => vertex(i, j, true)),
                    b = corners.map(([i, j]) => vertex(i, j, false));
                face(a[0], a[1], a[2], a[3]);
                face(b[3], b[2], b[1], b[0]);
                const side = [x === 0 || !mask[y * cols + x - 1], y + 1 === rows || !mask[(y + 1) * cols + x], x + 1 === cols || !mask[y * cols + x + 1], y === 0 || !mask[(y - 1) * cols + x]];
                side.forEach((edge, i) => {
                    if (edge) {
                        const k = (i + 1) % 4;
                        face(b[i], b[k], a[k], a[i]);
                    }
                });
            }
    const chunks = [new Uint8Array(Float32Array.from(pos).buffer), new Uint8Array(Float32Array.from(uv).buffer), new Uint8Array(Uint32Array.from(indices).buffer), pngBytes(image)];
    const align = (n: number) => Math.ceil(n / 4) * 4;
    let bytes = 0;
    const bufferViews = chunks.map((chunk, i) => {
        const view = { buffer: 0, byteOffset: bytes, byteLength: chunk.length, ...(i < 3 ? { target: i === 2 ? 34963 : 34962 } : {}) };
        bytes += align(chunk.length);
        return view;
    });
    const document = {
        asset: { version: "2.0", generator: "Yingce silhouette relief" },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ mesh: 0 }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }] }],
        buffers: [{ byteLength: bytes }],
        bufferViews,
        accessors: [
            { bufferView: 0, componentType: 5126, type: "VEC3", count: pos.length / 3, min, max },
            { bufferView: 1, componentType: 5126, type: "VEC2", count: uv.length / 2 },
            { bufferView: 2, componentType: 5125, type: "SCALAR", count: indices.length },
        ],
        images: [{ bufferView: 3, mimeType: "image/png" }],
        textures: [{ source: 0 }],
        materials: [{ doubleSided: true, alphaMode: "MASK", alphaCutoff: 0.4, pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.9 } }],
    };
    const json = new TextEncoder().encode(JSON.stringify(document)),
        len = align(json.length),
        out = new Uint8Array(28 + len + bytes),
        v = new DataView(out.buffer);
    [0x46546c67, 2, out.length, len, 0x4e4f534a].forEach((s, i) => v.setUint32(i * 4, s, true));
    out.fill(32, 20, 20 + len);
    out.set(json, 20);
    v.setUint32(20 + len, bytes, true);
    v.setUint32(24 + len, 0x004e4942, true);
    chunks.forEach((chunk, i) => out.set(chunk, 28 + len + bufferViews[i].byteOffset));
    return new Blob([out.buffer], { type: "model/gltf-binary" });
}

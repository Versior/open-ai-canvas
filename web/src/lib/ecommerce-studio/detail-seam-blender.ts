/**
 * 详情页长卷 SIGGRAPH 级多频段拉普拉斯金字塔无缝融合引擎（纯内存 Float32Array 运算，无 DOM 依赖）。
 *
 * 解决普通 Alpha 交叉淡入永远存在的「宽了起鬼影、窄了出折痕」两难问题：
 * 1. 自动裁除 AI 生图顶底 1-3px 孤立黑线/白边；
 * 2. 梯度能量扫描精确定位上下屏文字与前景主体边界，确定内容安全溶图深度并保护文字笔画；
 * 3. 超宽双向低频光照/色温连续化（高达 20% 屏高的 C2 五次平滑渐进，零裁切消除全局白平衡/明暗差）；
 * 4. 4 层 Burt-Adelson 拉普拉斯金字塔多频段融合（Multi-Band Laplacian Pyramid Blending）：
 *    - 极低频光照与底色：跨全重叠带最宽平滑过渡，彻底消除任何色阶折痕；
 *    - 中低频阴影与布褶：中跨度柔和过渡，消融局部背景差异；
 *    - 高频细节与颗粒：窄跨度敏捷切换，彻底消灭普通溶图的半透明重影与发糊感；
 * 5. 严格零侵蚀铁律：文字/前景主体紧贴边缘（safePair < 12）时禁止重叠，仅做高梯度保护的纯背景对齐。
 */

export type StudioPixelSurface = {
    pixels: Uint8ClampedArray;
    width: number;
    height: number;
};

export type StudioSeamBlendMode = "micro" | "harmonize" | "multiband";

export type StudioSeamBlendReport = {
    mode: StudioSeamBlendMode;
    meanDelta: number;
    maxDelta: number;
    trimmedUpper: number;
    trimmedLower: number;
    overlapRows: number;
    bridgeRows: number;
};

export type StudioSeamBlendResult = {
    upper: StudioPixelSurface;
    lower: StudioPixelSurface;
    report: StudioSeamBlendReport;
};

type FloatPlane = {
    data: Float32Array;
    width: number;
    height: number;
};

function clampByte(value: number) {
    return value <= 0 ? 0 : value >= 255 ? 255 : Math.round(value);
}

/** C2 连续五次平滑函数（起止一阶与二阶导数均为 0），避免过渡起止处产生马赫带假边界。 */
export function smootherstep(t: number) {
    const x = t <= 0 ? 0 : t >= 1 ? 1 : t;
    return x * x * x * (x * (x * 6 - 15) + 10);
}

function rowPairMeanDiff(pixels: Uint8ClampedArray, width: number, rowA: number, rowB: number) {
    const stride = width * 4;
    const baseA = rowA * stride;
    const baseB = rowB * stride;
    const margin = Math.min(Math.floor(width * 0.04), Math.max(0, Math.floor((width - 4) / 2)));
    const start = margin;
    const end = width - margin;
    let sum = 0;
    let count = 0;
    for (let x = start; x < end; x++) {
        const offset = x * 4;
        sum += Math.abs(pixels[baseA + offset] - pixels[baseB + offset]) + Math.abs(pixels[baseA + offset + 1] - pixels[baseB + offset + 1]) + Math.abs(pixels[baseA + offset + 2] - pixels[baseB + offset + 2]);
        count += 3;
    }
    return count > 0 ? sum / count : 0;
}

/** 检出 AI 图像最顶/最底 1-3px 的孤立杂边（黑线/白边/压缩色偏），避免拼接时出现细横线。 */
export function detectSeamTrimRows(pixels: Uint8ClampedArray, width: number, height: number, side: "top" | "bottom"): number {
    if (width < 16 || height < 24) return 0;
    const maxTrim = 3;
    const rowAt = (depth: number) => (side === "top" ? depth : height - 1 - depth);
    const innerDiff = rowPairMeanDiff(pixels, width, rowAt(maxTrim), rowAt(maxTrim + 1));
    if (innerDiff > 10) return 0;
    let trim = 0;
    for (let depth = maxTrim - 1; depth >= 0; depth--) {
        const diffToInner = rowPairMeanDiff(pixels, width, rowAt(depth), rowAt(depth + 1));
        if (diffToInner > Math.max(14, innerDiff * 3.5)) {
            trim = depth + 1;
            break;
        }
    }
    return trim;
}

function cropVertical(surface: StudioPixelSurface, top: number, bottom: number): StudioPixelSurface {
    const nextHeight = Math.max(1, surface.height - top - bottom);
    if (top === 0 && bottom === 0) return surface;
    const stride = surface.width * 4;
    const sliced = surface.pixels.slice(top * stride, (top + nextHeight) * stride);
    return { pixels: sliced, width: surface.width, height: nextHeight };
}

/** 逐像素梯度强度（0..255+），用于识别文字笔画与锐利商品边缘。 */
function pixelGradient(pixels: Uint8ClampedArray, width: number, height: number, x: number, y: number) {
    const stride = width * 4;
    const xL = x > 0 ? x - 1 : x;
    const xR = x + 1 < width ? x + 1 : x;
    const yU = y > 0 ? y - 1 : y;
    const yD = y + 1 < height ? y + 1 : y;
    const left = y * stride + xL * 4;
    const right = y * stride + xR * 4;
    const up = yU * stride + x * 4;
    const down = yD * stride + x * 4;
    let maxGrad = 0;
    for (let c = 0; c < 3; c++) {
        const gx = Math.abs(pixels[right + c] - pixels[left + c]);
        const gy = Math.abs(pixels[down + c] - pixels[up + c]);
        const g = gx + gy;
        if (g > maxGrad) maxGrad = g;
    }
    return maxGrad;
}

/**
 * 从接缝边向内扫描，精准识别真正不可重叠的「高对比度文字笔画 / 极锐利硬边图形」边界，
 * 避免把自然摄影背景（皮肤光影、布料柔焦、景深墙面）误判为文字而导致溶图退化为 0。
 *
 * 判定依据：汉字/清晰图标笔画在同一水平行内具备「极高梯度 (grad > 92)」且「水平黑白/明暗高频交替翻转」特征；
 * 柔和的真实摄影背景虽有中等梯度，但不会密集出现高对比度笔画翻转。
 */
export function measureSeamSafetyDepth(pixels: Uint8ClampedArray, width: number, height: number, side: "top" | "bottom", maxDepth: number): number {
    const limit = Math.min(maxDepth, Math.floor(height * 0.18));
    if (limit <= 4 || width < 16) return Math.max(0, limit);
    const margin = Math.max(2, Math.floor(width * 0.04));
    const usableWidth = Math.max(1, width - margin * 2);
    const stride = width * 4;
    let textStreak = 0;
    for (let depth = 0; depth < limit; depth++) {
        const y = side === "top" ? depth : height - 1 - depth;
        const rowBase = y * stride;
        let strokePixels = 0;
        let transitions = 0;
        let prevSign = 0;
        for (let x = margin; x < width - margin; x++) {
            const g = pixelGradient(pixels, width, height, x, y);
            if (g > 92) strokePixels++;
            if (x > margin) {
                const currOff = rowBase + x * 4;
                const prevOff = rowBase + (x - 1) * 4;
                const currLuma = pixels[currOff] + pixels[currOff + 1] + pixels[currOff + 2];
                const prevLuma = pixels[prevOff] + pixels[prevOff + 1] + pixels[prevOff + 2];
                const diff = currLuma - prevLuma;
                if (Math.abs(diff) > 90) {
                    const sign = diff > 0 ? 1 : -1;
                    if (prevSign !== 0 && sign !== prevSign) transitions++;
                    prevSign = sign;
                }
            }
        }
        const strokeRatio = strokePixels / usableWidth;
        const transitionRatio = transitions / usableWidth;
        // 真正命中文字笔画或极锐利细密图标（高对比笔画占比高，或高频明暗交替密集）
        if (strokeRatio > 0.055 || (strokeRatio > 0.025 && transitionRatio > 0.02)) {
            textStreak++;
            if (textStreak >= 2) {
                return Math.max(0, depth - 3);
            }
        } else {
            textStreak = 0;
        }
    }
    return limit;
}

/** 对每一列采样接缝边缘数行的加权 RGB，并做两次 1D 盒式平滑（近似高斯）得到顺滑横向色彩剖面。 */
export function sampleEdgeColorProfile(pixels: Uint8ClampedArray, width: number, height: number, side: "top" | "bottom", sampleRows: number): Float32Array {
    const rows = Math.max(1, Math.min(sampleRows, height));
    const stride = width * 4;
    const raw = new Float32Array(width * 3);
    let weightSum = 0;
    for (let d = 0; d < rows; d++) weightSum += rows - d;
    for (let x = 0; x < width; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let d = 0; d < rows; d++) {
            const y = side === "top" ? d : height - 1 - d;
            const offset = y * stride + x * 4;
            const w = rows - d;
            r += pixels[offset] * w;
            g += pixels[offset + 1] * w;
            b += pixels[offset + 2] * w;
        }
        const out = x * 3;
        raw[out] = r / weightSum;
        raw[out + 1] = g / weightSum;
        raw[out + 2] = b / weightSum;
    }

    const radius = Math.max(4, Math.min(64, Math.round(width * 0.06)));
    return smoothProfile1D(smoothProfile1D(raw, width, radius), width, radius);
}

function smoothProfile1D(source: Float32Array, width: number, radius: number): Float32Array {
    if (width <= 2 || radius <= 0) return source.slice();
    const out = new Float32Array(width * 3);
    for (let c = 0; c < 3; c++) {
        const prefix = new Float64Array(width + 1);
        for (let x = 0; x < width; x++) prefix[x + 1] = prefix[x] + source[x * 3 + c];
        for (let x = 0; x < width; x++) {
            const left = Math.max(0, x - radius);
            const right = Math.min(width - 1, x + radius);
            out[x * 3 + c] = (prefix[right + 1] - prefix[left]) / (right - left + 1);
        }
    }
    return out;
}

function measureProfileDifference(profA: Float32Array, profB: Float32Array, width: number) {
    const deltas = new Float32Array(width);
    let sum = 0;
    for (let x = 0; x < width; x++) {
        const base = x * 3;
        const d = (Math.abs(profA[base] - profB[base]) + Math.abs(profA[base + 1] - profB[base + 1]) + Math.abs(profA[base + 2] - profB[base + 2])) / 3;
        deltas[x] = d;
        sum += d;
    }
    const sorted = Array.from(deltas).sort((a, b) => a - b);
    const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
    return { meanDelta: width > 0 ? sum / width : 0, maxDelta: p95 };
}

/** 逐像素保护系数：平坦背景 0（完全参与平滑对齐），高梯度文字/边缘趋近 1（不被染偏）。 */
function contentProtection(pixels: Uint8ClampedArray, width: number, height: number, x: number, y: number, depthFromSeam: number) {
    const grad = pixelGradient(pixels, width, height, x, y);
    if (grad <= 24) return 0;
    const normalized = Math.min(1, (grad - 24) / 64);
    if (depthFromSeam < 2) return normalized * 0.65;
    return normalized * 0.92;
}

function applyBidirectionalColorRamp(upper: StudioPixelSurface, lower: StudioPixelSurface, profA: Float32Array, profB: Float32Array, rampA: number, rampB: number, strength = 1) {
    const width = upper.width;
    const stride = width * 4;
    const upperCopy = upper.pixels.slice();
    const lowerCopy = lower.pixels.slice();

    for (let d = 0; d < rampA; d++) {
        const y = upper.height - 1 - d;
        const weight = smootherstep(1 - d / rampA) * strength;
        for (let x = 0; x < width; x++) {
            const offset = y * stride + x * 4;
            if (upperCopy[offset + 3] < 250) continue;
            const protect = contentProtection(upperCopy, width, upper.height, x, y, d);
            const factor = weight * (1 - protect);
            const pBase = x * 3;
            for (let c = 0; c < 3; c++) {
                const shift = 0.5 * (profB[pBase + c] - profA[pBase + c]);
                upper.pixels[offset + c] = clampByte(upperCopy[offset + c] + shift * factor);
            }
        }
    }

    for (let d = 0; d < rampB; d++) {
        const y = d;
        const weight = smootherstep(1 - d / rampB) * strength;
        for (let x = 0; x < width; x++) {
            const offset = y * stride + x * 4;
            if (lowerCopy[offset + 3] < 250) continue;
            const protect = contentProtection(lowerCopy, width, lower.height, x, y, d);
            const factor = weight * (1 - protect);
            const pBase = x * 3;
            for (let c = 0; c < 3; c++) {
                const shift = 0.5 * (profA[pBase + c] - profB[pBase + c]);
                lower.pixels[offset + c] = clampByte(lowerCopy[offset + c] + shift * factor);
            }
        }
    }
}

/** 5-tap Burt-Adelson 高斯可分离卷积（[1, 4, 6, 4, 1] / 16）并 2x 下采样。 */
function pyrDown(plane: FloatPlane): FloatPlane {
    const { data, width, height } = plane;
    const temp = new Float32Array(width * height * 3);
    for (let y = 0; y < height; y++) {
        const rowOffset = y * width;
        for (let x = 0; x < width; x++) {
            const x0 = x >= 2 ? x - 2 : 0;
            const x1 = x >= 1 ? x - 1 : 0;
            const x2 = x;
            const x3 = x + 1 < width ? x + 1 : width - 1;
            const x4 = x + 2 < width ? x + 2 : width - 1;
            const dst = (rowOffset + x) * 3;
            const i0 = (rowOffset + x0) * 3;
            const i1 = (rowOffset + x1) * 3;
            const i2 = (rowOffset + x2) * 3;
            const i3 = (rowOffset + x3) * 3;
            const i4 = (rowOffset + x4) * 3;
            for (let c = 0; c < 3; c++) {
                temp[dst + c] = (data[i0 + c] + 4 * data[i1 + c] + 6 * data[i2 + c] + 4 * data[i3 + c] + data[i4 + c]) * 0.0625;
            }
        }
    }
    const nextW = Math.max(1, Math.ceil(width / 2));
    const nextH = Math.max(1, Math.ceil(height / 2));
    const out = new Float32Array(nextW * nextH * 3);
    for (let dy = 0; dy < nextH; dy++) {
        const y = Math.min(height - 1, dy * 2);
        const y0 = y >= 2 ? y - 2 : 0;
        const y1 = y >= 1 ? y - 1 : 0;
        const y2 = y;
        const y3 = y + 1 < height ? y + 1 : height - 1;
        const y4 = y + 2 < height ? y + 2 : height - 1;
        for (let dx = 0; dx < nextW; dx++) {
            const x = Math.min(width - 1, dx * 2);
            const dst = (dy * nextW + dx) * 3;
            const i0 = (y0 * width + x) * 3;
            const i1 = (y1 * width + x) * 3;
            const i2 = (y2 * width + x) * 3;
            const i3 = (y3 * width + x) * 3;
            const i4 = (y4 * width + x) * 3;
            for (let c = 0; c < 3; c++) {
                out[dst + c] = (temp[i0 + c] + 4 * temp[i1 + c] + 6 * temp[i2 + c] + 4 * temp[i3 + c] + temp[i4 + c]) * 0.0625;
            }
        }
    }
    return { data: out, width: nextW, height: nextH };
}

/** 双线性上采样回目标尺寸，保证与拉普拉斯差分精确互逆（纯色区域零亮度漂移）。 */
function pyrUp(plane: FloatPlane, targetWidth: number, targetHeight: number): FloatPlane {
    const { data, width, height } = plane;
    const out = new Float32Array(targetWidth * targetHeight * 3);
    const scaleX = width > 1 && targetWidth > 1 ? (width - 1) / (targetWidth - 1) : 0;
    const scaleY = height > 1 && targetHeight > 1 ? (height - 1) / (targetHeight - 1) : 0;
    for (let y = 0; y < targetHeight; y++) {
        const sy = y * scaleY;
        const y0 = Math.floor(sy);
        const y1 = Math.min(height - 1, y0 + 1);
        const fy = sy - y0;
        for (let x = 0; x < targetWidth; x++) {
            const sx = x * scaleX;
            const x0 = Math.floor(sx);
            const x1 = Math.min(width - 1, x0 + 1);
            const fx = sx - x0;
            const i00 = (y0 * width + x0) * 3;
            const i10 = (y0 * width + x1) * 3;
            const i01 = (y1 * width + x0) * 3;
            const i11 = (y1 * width + x1) * 3;
            const dst = (y * targetWidth + x) * 3;
            const w00 = (1 - fx) * (1 - fy);
            const w10 = fx * (1 - fy);
            const w01 = (1 - fx) * fy;
            const w11 = fx * fy;
            for (let c = 0; c < 3; c++) {
                out[dst + c] = data[i00 + c] * w00 + data[i10 + c] * w10 + data[i01 + c] * w01 + data[i11 + c] * w11;
            }
        }
    }
    return { data: out, width: targetWidth, height: targetHeight };
}

function extractBandPlane(surface: StudioPixelSurface, startRow: number, rows: number): FloatPlane {
    const width = surface.width;
    const stride = width * 4;
    const data = new Float32Array(width * rows * 3);
    for (let row = 0; row < rows; row++) {
        const srcRow = (startRow + row) * stride;
        const dstRow = row * width * 3;
        for (let x = 0; x < width; x++) {
            const s = srcRow + x * 4;
            const d = dstRow + x * 3;
            data[d] = surface.pixels[s];
            data[d + 1] = surface.pixels[s + 1];
            data[d + 2] = surface.pixels[s + 2];
        }
    }
    return { data, width, height: rows };
}

function buildLaplacianPyramid(plane: FloatPlane, levels: number): FloatPlane[] {
    const gaussians: FloatPlane[] = [plane];
    for (let level = 1; level < levels; level++) {
        const prev = gaussians[level - 1];
        if (prev.width <= 4 || prev.height <= 4) break;
        gaussians.push(pyrDown(prev));
    }
    const laplacians: FloatPlane[] = [];
    for (let level = 0; level < gaussians.length - 1; level++) {
        const current = gaussians[level];
        const expanded = pyrUp(gaussians[level + 1], current.width, current.height);
        const diff = new Float32Array(current.data.length);
        for (let i = 0; i < diff.length; i++) diff[i] = current.data[i] - expanded.data[i];
        laplacians.push({ data: diff, width: current.width, height: current.height });
    }
    // 顶层保存最低频高斯残差
    laplacians.push(gaussians[gaussians.length - 1]);
    return laplacians;
}

/**
 * 4 层拉普拉斯多频段金字塔融合（Burt & Adelson Multi-Band Blending）：
 * - 低频光照与底色采用 100% 宽度五次平滑过渡 → 零色阶分界线、零折痕；
 * - 高频纹理与细节仅在中心窄带内敏捷切换 → 零半透明鬼影、零发糊。
 */
export function applyMultiBandPyramidBlend(upper: StudioPixelSurface, lower: StudioPixelSurface, overlapRows: number): { upper: StudioPixelSurface; lower: StudioPixelSurface } {
    if (overlapRows < 6 || overlapRows >= upper.height || overlapRows >= lower.height) return { upper, lower };
    const width = upper.width;
    const startUpperRow = upper.height - overlapRows;

    const bandA = extractBandPlane(upper, startUpperRow, overlapRows);
    const bandB = extractBandPlane(lower, 0, overlapRows);
    const maxLevels = overlapRows >= 32 ? 4 : overlapRows >= 16 ? 3 : 2;
    const pyrA = buildLaplacianPyramid(bandA, maxLevels);
    const pyrB = buildLaplacianPyramid(bandB, maxLevels);
    const depth = Math.min(pyrA.length, pyrB.length);

    // 频段越低（level 越大），过渡带越宽；频段越高（level = 0），切换越敏捷以消除高频重影。
    const blendedPyr: FloatPlane[] = [];
    for (let level = 0; level < depth; level++) {
        const a = pyrA[level];
        const b = pyrB[level];
        const out = new Float32Array(a.data.length);
        const isBase = level === depth - 1;
        // 各频段过渡窗口占比：L0(高频)=0.22, L1=0.48, L2=0.76, Base(极低频)=1.0
        const span = isBase ? 1.0 : Math.min(1.0, 0.22 + (level / Math.max(1, depth - 1)) * 0.78);
        const half = span * 0.5;
        for (let y = 0; y < a.height; y++) {
            const norm = (y + 0.5) / a.height;
            const localT = (norm - (0.5 - half)) / Math.max(1e-4, span);
            const t = smootherstep(localT);
            const rowOffset = y * a.width * 3;
            const rowEnd = rowOffset + a.width * 3;
            for (let i = rowOffset; i < rowEnd; i++) {
                out[i] = a.data[i] * (1 - t) + b.data[i] * t;
            }
        }
        blendedPyr.push({ data: out, width: a.width, height: a.height });
    }

    // 自顶向下重构无缝过渡带
    let reconstructed = blendedPyr[depth - 1];
    for (let level = depth - 2; level >= 0; level--) {
        const detail = blendedPyr[level];
        const expanded = pyrUp(reconstructed, detail.width, detail.height);
        const merged = new Float32Array(detail.data.length);
        for (let i = 0; i < merged.length; i++) merged[i] = expanded.data[i] + detail.data[i];
        reconstructed = { data: merged, width: detail.width, height: detail.height };
    }

    const stride = width * 4;
    const nextUpper = upper.pixels.slice();
    for (let row = 0; row < overlapRows; row++) {
        const uBase = (startUpperRow + row) * stride;
        const lBase = row * stride;
        const rBase = row * width * 3;
        const alphaT = smootherstep((row + 0.5) / overlapRows);
        for (let x = 0; x < width; x++) {
            const off = x * 4;
            const src = rBase + x * 3;
            const bayer = (((x & 1) << 1) | (row & 1)) * 0.25 - 0.375;
            nextUpper[uBase + off] = clampByte(reconstructed.data[src] + bayer);
            nextUpper[uBase + off + 1] = clampByte(reconstructed.data[src + 1] + bayer);
            nextUpper[uBase + off + 2] = clampByte(reconstructed.data[src + 2] + bayer);
            nextUpper[uBase + off + 3] = clampByte(upper.pixels[uBase + off + 3] * (1 - alphaT) + lower.pixels[lBase + off + 3] * alphaT);
        }
    }

    return {
        upper: { pixels: nextUpper, width, height: upper.height },
        lower: cropVertical(lower, overlapRows, 0),
    };
}

/**
 * 全卷全局微白平衡统一引擎（Global Scroll Color-Grading Cohesion）：
 * 消除多屏长卷「第1屏偏暖奶白 → 第2屏微偏冷灰 → 第3屏又回暖」的整体色温波浪感。
 * 只对低饱和浅色背景底布施加克制补偿（限幅 ±10 RGB），严格跳过高饱和商品本体、人脸肤色与深色文字。
 */
function sampleCleanLightBackground(surface: StudioPixelSurface): [number, number, number] | undefined {
    const { pixels, width, height } = surface;
    const stride = width * 4;
    const stepX = Math.max(1, Math.floor(width / 48));
    const stepY = Math.max(1, Math.floor(height / 48));
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let count = 0;
    for (let y = 0; y < height; y += stepY) {
        const edgeRow = y < height * 0.2 || y >= height * 0.8;
        for (let x = 0; x < width; x += stepX) {
            const edgeCol = x < width * 0.18 || x >= width * 0.82;
            if (!edgeRow && !edgeCol) continue;
            const off = y * stride + x * 4;
            if (pixels[off + 3] < 250) continue;
            const r = pixels[off];
            const g = pixels[off + 1];
            const b = pixels[off + 2];
            const maxC = Math.max(r, g, b);
            const minC = Math.min(r, g, b);
            const luma = (r + g + b) / 3;
            // 仅采集高明度、低饱和的真实浅色背景底布，排除商品、肤色与暗背景
            if (luma >= 185 && maxC - minC <= 28) {
                sumR += r;
                sumG += g;
                sumB += b;
                count++;
            }
        }
    }
    if (count < 16) return undefined;
    return [sumR / count, sumG / count, sumB / count];
}

export function harmonizeStudioScrollSurfaces(surfaces: StudioPixelSurface[]): StudioPixelSurface[] {
    if (surfaces.length < 2) return surfaces;
    const tones = surfaces.map(sampleCleanLightBackground);
    const valid = tones.map((tone, index) => (tone ? { tone, weight: index === 0 ? 1.4 : 1 } : undefined)).filter((item): item is { tone: [number, number, number]; weight: number } => Boolean(item));
    if (valid.length < 2) return surfaces;

    const totalWeight = valid.reduce((sum, item) => sum + item.weight, 0);
    const master: [number, number, number] = [0, 1, 2].map((c) => valid.reduce((sum, item) => sum + item.tone[c] * item.weight, 0) / totalWeight) as [number, number, number];

    return surfaces.map((surface, index) => {
        const tone = tones[index];
        if (!tone) return surface;
        const delta = [0, 1, 2].map((c) => Math.max(-10, Math.min(10, (master[c] - tone[c]) * 0.72)));
        if (Math.max(Math.abs(delta[0]), Math.abs(delta[1]), Math.abs(delta[2])) < 1.2) return surface;

        const next = surface.pixels.slice();
        const { width, height } = surface;
        const stride = width * 4;
        for (let y = 0; y < height; y++) {
            const rowBase = y * stride;
            for (let x = 0; x < width; x++) {
                const off = rowBase + x * 4;
                if (next[off + 3] < 250) continue;
                const r = next[off];
                const g = next[off + 1];
                const b = next[off + 2];
                const maxC = Math.max(r, g, b);
                const minC = Math.min(r, g, b);
                const sat = maxC - minC;
                const luma = (r + g + b) / 3;
                // 仅作用于浅色低饱和背景区，高饱和金色商品/肤色/深色文字权重平滑归零
                if (luma <= 165 || sat >= 42) continue;
                const lumaW = smootherstep((luma - 165) / 40);
                const satW = 1 - smootherstep((sat - 16) / 26);
                const weight = lumaW * satW;
                if (weight <= 0.01) continue;
                next[off] = clampByte(r + delta[0] * weight);
                next[off + 1] = clampByte(g + delta[1] * weight);
                next[off + 2] = clampByte(b + delta[2] * weight);
            }
        }
        return { pixels: next, width, height };
    });
}

/**
 * 对相邻两屏（已统一至同一宽度）执行多频段拉普拉斯金字塔无缝融合。
 * 返回处理后的新上屏与新下屏像素表面，以及融合诊断报告。
 */
export function blendStudioDetailSeamPixels(upperInput: StudioPixelSurface, lowerInput: StudioPixelSurface): StudioSeamBlendResult {
    if (upperInput.width !== lowerInput.width || upperInput.width < 16 || upperInput.height < 16 || lowerInput.height < 16) {
        return {
            upper: { ...upperInput, pixels: upperInput.pixels.slice() },
            lower: { ...lowerInput, pixels: lowerInput.pixels.slice() },
            report: { mode: "micro", meanDelta: 0, maxDelta: 0, trimmedUpper: 0, trimmedLower: 0, overlapRows: 0, bridgeRows: 0 },
        };
    }

    const trimmedUpper = detectSeamTrimRows(upperInput.pixels, upperInput.width, upperInput.height, "bottom");
    const trimmedLower = detectSeamTrimRows(lowerInput.pixels, lowerInput.width, lowerInput.height, "top");

    let upper = cropVertical({ ...upperInput, pixels: upperInput.pixels.slice() }, 0, trimmedUpper);
    let lower = cropVertical({ ...lowerInput, pixels: lowerInput.pixels.slice() }, trimmedLower, 0);

    const maxScanA = Math.min(180, Math.floor(upper.height * 0.18));
    const maxScanB = Math.min(180, Math.floor(lower.height * 0.18));
    const safeBottom = measureSeamSafetyDepth(upper.pixels, upper.width, upper.height, "bottom", maxScanA);
    const safeTop = measureSeamSafetyDepth(lower.pixels, lower.width, lower.height, "top", maxScanB);

    const sampleA = Math.max(2, Math.min(8, safeBottom || 4));
    const sampleB = Math.max(2, Math.min(8, safeTop || 4));
    const profA = sampleEdgeColorProfile(upper.pixels, upper.width, upper.height, "bottom", sampleA);
    const profB = sampleEdgeColorProfile(lower.pixels, lower.width, lower.height, "top", sampleB);
    const { meanDelta, maxDelta } = measureProfileDifference(profA, profB, upper.width);

    if (meanDelta <= 3.5 && maxDelta <= 10) {
        const rampA = Math.max(8, Math.min(24, safeBottom || 12, Math.floor(upper.height / 4)));
        const rampB = Math.max(8, Math.min(24, safeTop || 12, Math.floor(lower.height / 4)));
        applyBidirectionalColorRamp(upper, lower, profA, profB, rampA, rampB);
        return {
            upper,
            lower,
            report: { mode: "micro", meanDelta, maxDelta, trimmedUpper, trimmedLower, overlapRows: 0, bridgeRows: 0 },
        };
    }

    const safePair = Math.min(safeBottom, safeTop);
    const maxOverlapCap = Math.min(Math.floor(upper.height * 0.11), Math.floor(lower.height * 0.11));

    if (meanDelta <= 48) {
        // 先做超宽（最高 20% 屏高）零裁切低频光照与白平衡连续化，把两屏整体色温融成同一画布。
        const rampA = Math.max(28, Math.min(Math.round(upper.height * 0.2), Math.max(28, safeBottom), Math.floor(upper.height / 4)));
        const rampB = Math.max(28, Math.min(Math.round(lower.height * 0.2), Math.max(28, safeTop), Math.floor(lower.height / 4)));
        applyBidirectionalColorRamp(upper, lower, profA, profB, rampA, rampB);

        let overlapRows = 0;
        if (safePair >= 16) {
            // 多频段金字塔溶图：低频宽过渡消折痕、高频窄切换零鬼影；色差越大过渡带越充裕。
            const targetOverlap = meanDelta > 24 ? 64 : 36;
            const ratio = meanDelta > 24 ? 0.62 : 0.45;
            overlapRows = Math.min(targetOverlap, Math.floor(safePair * ratio), maxOverlapCap);
            if (overlapRows >= 8) {
                const blended = applyMultiBandPyramidBlend(upper, lower, overlapRows);
                upper = blended.upper;
                lower = blended.lower;
            } else {
                overlapRows = 0;
            }
        }

        return {
            upper,
            lower,
            report: { mode: "harmonize", meanDelta, maxDelta, trimmedUpper, trimmedLower, overlapRows, bridgeRows: 0 },
        };
    }

    // 高反差跨景别（如浅色棚拍直接接满幅深色实景）：
    // 先做大跨度温和低频预过渡（保护高梯度文字/主体），再在严格安全区内执行 4 层多频段拉普拉斯金字塔融合。
    const rampA = Math.max(24, Math.min(Math.round(upper.height * 0.18), Math.max(24, safeBottom), Math.floor(upper.height / 4)));
    const rampB = Math.max(24, Math.min(Math.round(lower.height * 0.18), Math.max(24, safeTop), Math.floor(lower.height / 4)));
    applyBidirectionalColorRamp(upper, lower, profA, profB, rampA, rampB, safePair < 12 ? 0.48 : 0.42);

    if (safePair < 12) {
        return {
            upper,
            lower,
            report: { mode: "multiband", meanDelta, maxDelta, trimmedUpper, trimmedLower, overlapRows: 0, bridgeRows: 0 },
        };
    }

    const desiredOverlap = Math.max(40, Math.min(96, Math.round(upper.width * 0.1)));
    const overlapRows = Math.min(desiredOverlap, Math.floor(safePair * 0.84), maxOverlapCap);
    if (overlapRows < 8) {
        return {
            upper,
            lower,
            report: { mode: "multiband", meanDelta, maxDelta, trimmedUpper, trimmedLower, overlapRows: 0, bridgeRows: 0 },
        };
    }
    const blended = applyMultiBandPyramidBlend(upper, lower, overlapRows);

    return {
        upper: blended.upper,
        lower: blended.lower,
        report: { mode: "multiband", meanDelta, maxDelta, trimmedUpper, trimmedLower, overlapRows, bridgeRows: 0 },
    };
}

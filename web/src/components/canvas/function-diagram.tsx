import type { ReactNode } from "react";
import { useId } from "react";
import { isStudioType } from "@/lib/canvas/commerce-studio";
import { studioIcons } from "./studio-icons";
import { CanvasNodeType, type CanvasNodeTypeId } from "@/types/canvas";

// 图版只解释操作；不读项目素材，也不代表生成结果。
const panel = "var(--plate-paper)",
    ink = "var(--plate-ink)",
    wash = "var(--plate-wash)",
    accent = "var(--plate-accent)";
const shirt = "M13 1 6 4 0 12l6 5 4-5v18h22V12l4 5 6-5-6-8-7-3q-8 8-16 0Z";
const bloom = "M0-9Q4-11 4-4 11-6 9-1 8 2 4 3 9 9 4 10 1 10 0 5-4 12-7 8-9 6-5 2-12 2-10-3-8-6-3-4-4-10 0-9Z";
const pouch = (
    <>
        <path d="M1 10 3 29q9 3 19 0l2-19ZM6 10V8a6.5 6.5 0 0 1 13 0v2" />
        <path d="M6 14v9m13-9v9" opacity=".4" />
    </>
);

function Portrait({ x, y, angle = 0, dark = false }: { x: number; y: number; angle?: number; dark?: boolean }) {
    return (
        <g transform={`translate(${x} ${y}) rotate(${angle} 12 15)`}>
            <rect width="24" height="31" rx="2" fill={dark ? accent : panel} />
            <path d="M2 28q1-9 10-9t10 9" fill={dark ? panel : wash} />
            <path d="M7 12q0-7 5-7t5 7v2q-2 8-7 3Z" fill={panel} />
            <path d="M6.5 12Q5 2 13 4q6 1 5 9l-3-6q-2 4-8.5 5" fill={ink} />
        </g>
    );
}
function Pose({ x, lean = false }: { x: number; lean?: boolean }) {
    return (
        <g transform={`translate(${x} 6)`}>
            <circle cx="9" cy="4" r="3.3" fill={ink} />
            <path d={lean ? "M6 12 0 17m11-7 5-6 3 3M8 22l-4 10-4 2m10-12 5 7 6 1" : "M6 12 2 18l3 4m6-11 4 8 4 2M8 22l-3 12m6-12 3 12"} strokeWidth="2.8" />
            <path d="M6 10q3-2 6 0l2 12H5Z" fill={accent} />
        </g>
    );
}
const diagrams: Partial<Record<CanvasNodeType, ReactNode>> = {
    [CanvasNodeType.ProductDetailPage]: (
        <>
            <path d="m30 5 23-2 3 36-23 2Z" fill={wash} />
            <g transform="rotate(-7 34 24)" className="diagram-detail">
                <rect x="19" y="5" width="26" height="36" rx="2" fill={panel} />
                <path d="M23 10h12m-12 3h6" />
                <path d="M23 17h18v12H23Z" fill={accent} />
                <path d="m23 28 6-6 4 3 4-5 4 6" />
                <path d="M23 33h16m-16 3h10" />
            </g>
        </>
    ),
    [CanvasNodeType.ObjectTransfer]: (
        <>
            <rect x="3" y="5" width="30" height="30" rx="3" fill={panel} />
            <g transform="translate(10 9) scale(.65)" fill={wash}>
                {pouch}
            </g>
            <g className="diagram-detail">
                <rect x="39" y="14" width="32" height="26" rx="3" fill={accent} />
                <g transform="translate(47 17) scale(.66)" fill={panel}>
                    {pouch}
                </g>
            </g>
            <path d="M29 8q12-7 20 2m-1-5 2 6-6 1" />
        </>
    ),
    [CanvasNodeType.ProductVariation]: (
        <>
            <g transform="translate(5 8) rotate(-9 12 15)" fill={wash}>
                {pouch}
            </g>
            <g transform="translate(26 7)" fill={panel}>
                {pouch}
            </g>
            <g className="diagram-detail">
                <g transform="translate(46 10) rotate(9 12 15)" fill={accent}>
                    {pouch}
                </g>
            </g>
        </>
    ),
    [CanvasNodeType.PoseVariation]: (
        <>
            <path d="M8 41h57" strokeDasharray="2 4" opacity=".5" />
            <Pose x={13} />
            <path d="m33 16 4 3-4 3" />
            <g className="diagram-detail">
                <Pose x={47} lean />
            </g>
        </>
    ),
    [CanvasNodeType.MultiModel]: (
        <>
            <Portrait x={5} y={8} angle={-12} />
            <Portrait x={46} y={8} angle={12} />
            <g className="diagram-detail">
                <Portrait x={26} y={5} dark />
            </g>
        </>
    ),
    [CanvasNodeType.ActionVariation]: (
        <>
            <path d="M3 6h70v33H3Z" fill={panel} />
            <path d="M4 9h68M4 36h68" strokeDasharray="3 4" strokeWidth="2" />
            <path d="M25 11v22m24-22v22" />
            <g transform="translate(2 7) scale(.7)">
                <Pose x={7} />
                <Pose x={39} lean />
                <g className="diagram-detail">
                    <Pose x={74} />
                </g>
            </g>
        </>
    ),
    [CanvasNodeType.ModelTryOn]: (
        <>
            <Portrait x={11} y={6} angle={-9} />
            <g className="diagram-detail" transform="translate(30 12)">
                <path d={shirt} transform="scale(.84)" fill={accent} />
                <path d="m11 3 6 5 5-5m-5 5v16" />
            </g>
        </>
    ),
    [CanvasNodeType.SkuDelivery]: (
        <>
            <rect x="5" y="8" width="27" height="29" rx="2" fill={wash} />
            <rect x="18" y="5" width="23" height="34" rx="2" fill={panel} />
            <g className="diagram-detail">
                <rect x="33" y="14" width="36" height="24" rx="2" fill={accent} />
                <path d="m38 32 7-8 6 4 5-6 8 10Z" fill={panel} />
                <circle cx="43" cy="20" r="2" fill={panel} />
            </g>
        </>
    ),
};

function FabricPlate({ print }: { print: boolean }) {
    const id = useId(),
        thread = `url(#${id})`;
    return (
        <svg className="function-diagram fabric-plate" data-function-art={print ? CanvasNodeType.PrintExtraction : CanvasNodeType.LocalEdit} viewBox="0 0 180 68" preserveAspectRatio="xMidYMid slice" fill="none" aria-hidden="true" focusable="false">
            <defs>
                <pattern id={id} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform={`rotate(${print ? 8 : -32})`}>
                    <path d="M0 .5h4M1.5 0v4" stroke={print ? ink : panel} strokeWidth=".55" opacity={print ? ".20" : ".17"} />
                </pattern>
            </defs>
            {print ? (
                <>
                    <path d="M0 0h180v68H0Z" fill="var(--plate-linen)" />
                    <path d="M0 0h180v68H0Z" fill={thread} />
                    <g transform="translate(78 44) rotate(-16)" fill="var(--plate-print)">
                        <path d="M0 9C-5-5-5-20 0-37c5-11 14-12 17-4 3 10-6 26-17 50Zm1-1C4-9 22-28 36-29c11 1 9 10 3 16C29-3 16 2 1 8Z" />
                        <path d="M0 8C15-4 35-8 48-5c10 3 9 13-4 16C29 14 14 10 0 8Zm0 0c17-2 30 5 36 14 6 9-1 16-11 11C14 26 4 16 0 8Zm-1 0C-12 2-26-9-26-22c0-7 7-10 13-4C-5-18-1-4-1 8Z" />
                        <path d="M-34 44Q-16 22 2 6" stroke="var(--plate-print)" strokeWidth="4" />
                    </g>
                    <path d="M4 56Q44 36 76 53t58 9" stroke={ink} opacity=".12" strokeWidth="2" />
                    <g className="diagram-detail" transform="translate(140 8) rotate(12 14 12)">
                        <rect x="0" y="0" width="27" height="23" fill={panel} stroke="var(--plate-print)" strokeDasharray="2 2" />
                        <path d={bloom} transform="translate(13 12) scale(.77)" fill="var(--plate-print)" />
                    </g>
                </>
            ) : (
                <>
                    <path d="M0 0h180v68H0Z" fill="var(--plate-stage)" />
                    <path d="M-5 47 65-5m78 78 42-49" stroke={ink} strokeWidth="6" opacity=".5" />
                    <g transform="rotate(-13 85 32)">
                        <path d="M30-10h96v47q0 10-10 15L79 68 41 49q-8-4-8-12Z" fill="var(--plate-denim)" stroke={ink} strokeWidth="2.6" />
                        <path d="m38-4 3 38q0 7 7 11l31 15 33-14q7-3 8-11l2-41M34 8l90 1" stroke="var(--plate-seam)" strokeWidth="1.3" strokeDasharray="2 .9" />
                        <path d="m35 11 90 1M39 0l79 1" stroke={ink} strokeWidth="2" />
                        <circle cx="41" cy="5" r="2" fill="var(--plate-seam)" />
                    </g>
                    <path d="M0 0h180v68H0Z" fill={thread} />
                    <g className="diagram-detail" stroke={accent}>
                        <rect x="78" y="15" width="50" height="33" fill={accent} fillOpacity=".12" strokeDasharray="2 2" />
                        <path d="M75 21v-9h9m38 0h9v9m0 21v9h-9m-38 0h-9v-9" stroke={panel} strokeWidth="1.8" />
                    </g>
                </>
            )}
        </svg>
    );
}

export function FunctionDiagram({ type }: { type: CanvasNodeTypeId }) {
    if (type !== "product-variation" && type !== "print-extraction" && isStudioType(type)) {
        const Icon = studioIcons[type];
        return (
            <svg className="function-diagram" data-function-art={type} viewBox="0 0 76 46" fill="none" aria-hidden="true" focusable="false">
                <rect x="16" y="8" width="34" height="29" rx="3" fill={wash} stroke={ink} transform="rotate(-9 33 22)" />
                <rect x="25" y="7" width="34" height="30" rx="3" fill={panel} stroke={ink} />
                <g className="diagram-detail">
                    <Icon x="31" y="11" width="22" height="22" stroke={ink} strokeWidth="1.6" />
                </g>
            </svg>
        );
    }
    if (type === CanvasNodeType.LocalEdit || type === CanvasNodeType.PrintExtraction) return <FabricPlate print={type === CanvasNodeType.PrintExtraction} />;
    const art = diagrams[type as CanvasNodeType];
    return art ? (
        <svg className="function-diagram" data-function-art={type} viewBox="0 0 76 46" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true" focusable="false">
            {art}
        </svg>
    ) : null;
}

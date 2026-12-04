import type { ReactNode } from "react";
import { Image as ImageIcon, Link2, Sparkles, type LucideIcon } from "lucide-react";
import { CachedResourceImage } from "@/components/cached-resource-image";
import { getNodeDefinition } from "@/lib/canvas/node-registry";
import type { CanvasNodeData, CanvasNodeTypeId } from "@/types/canvas";

type FunctionCardBadgeTone = "ai" | "local" | "neutral";

/** 功能节点统一工作台卡片外壳：负责顶部身份栏、滚动内容区和固定底部执行栏。 */
export function FunctionCard({
    icon: Icon,
    tool,
    title,
    detail,
    badge,
    badgeTone = "neutral",
    children,
    actions,
    readOnly,
}: ({ icon: LucideIcon; tool?: never } | { icon?: never; tool: CanvasNodeTypeId }) & {
    title: string;
    detail: string;
    badge?: string;
    badgeTone?: FunctionCardBadgeTone;
    children: ReactNode;
    actions?: ReactNode;
    readOnly?: boolean;
}) {
    const definition = tool ? getNodeDefinition(tool) : undefined;
    const resolvedBadge = badge ?? (readOnly ? "只读预览" : definition?.paletteGroup);
    const resolvedTone: FunctionCardBadgeTone = readOnly && !badge ? "neutral" : badgeTone;

    return (
        <section aria-label={`${title}${readOnly ? "只读预览" : "工作区"}`} data-tool={tool} className="canvas-function-card">
            <header className="canvas-function-header">
                <span className="canvas-function-icon" aria-hidden>
                    {Icon ? <Icon /> : (definition?.icon ?? <Sparkles />)}
                </span>
                <div className="canvas-function-heading">
                    <div className="canvas-function-title-row">
                        <h2 title={title}>{title}</h2>
                        {resolvedBadge ? <span className={`canvas-function-badge is-${resolvedTone}`}>{resolvedBadge}</span> : null}
                    </div>
                    <p title={detail}>{detail}</p>
                </div>
            </header>
            <div className="canvas-function-body" tabIndex={0} aria-label={`${title}内容`} role="group" data-canvas-wheel-scroll>
                {children}
            </div>
            {actions && (
                <footer className="canvas-function-footer" role="group" aria-label={`${title}操作`} data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
                    {actions}
                </footer>
            )}
        </section>
    );
}

/** 统一素材卡槽：清晰区分已接入原件与等候连线空位，自动显示原图分辨率与状态指示灯。 */
export function FunctionSource({ label, input, empty, alt, badge, meta, children }: { label: string; input?: CanvasNodeData; empty?: string; alt: string; badge?: string; meta?: string; children?: ReactNode }) {
    const connected = Boolean(input?.metadata?.storageKey || input?.metadata?.content);
    const dimensions = meta ?? (input?.metadata?.naturalWidth && input.metadata.naturalHeight ? `${input.metadata.naturalWidth} × ${input.metadata.naturalHeight}` : undefined);

    return (
        <div className="canvas-function-source" data-connected={connected}>
            <span className="canvas-function-thumbnail">
                {input?.metadata?.storageKey || input?.metadata?.content ? (
                    <CachedResourceImage storageKey={input.metadata.storageKey} src={input.metadata.content} variant="thumbnail" alt={alt} className="size-full object-contain" draggable={false} />
                ) : (
                    <ImageIcon aria-hidden />
                )}
            </span>
            <div className="canvas-function-source-main">
                <div className="canvas-function-source-meta">
                    <span className="canvas-function-label">
                        <i className="canvas-function-dot" aria-hidden />
                        {label}
                    </span>
                    {badge ? <span className="canvas-function-source-tag">{badge}</span> : null}
                    {dimensions ? <span className="canvas-function-source-dim">{dimensions}</span> : null}
                </div>
                {children ?? (
                    <p className={`canvas-function-source-title truncate ${connected ? "" : "is-empty"}`} title={input?.title || empty}>
                        {input?.title || empty}
                    </p>
                )}
            </div>
        </div>
    );
}

export function FunctionOriginalPicker({
    originals,
    inputs = [],
    label = "从画布连接原图",
    disabled,
    onConnect,
}: {
    originals: readonly CanvasNodeData[];
    inputs?: readonly CanvasNodeData[];
    label?: string;
    disabled?: boolean;
    onConnect: (sourceId: string) => void;
}) {
    const linked = new Set(inputs.map((node) => node.metadata?.storageKey));
    const options = originals.filter((node) => !linked.has(node.metadata?.storageKey));
    return (
        <label className="canvas-function-connect" data-canvas-no-zoom onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()}>
            <Link2 aria-hidden className="size-4 shrink-0" />
            <select aria-label={label} value="" disabled={disabled || !options.length} onChange={(event) => event.target.value && onConnect(event.target.value)}>
                <option value="">选择画布原图</option>
                {options.map((source) => (
                    <option key={source.id} value={source.id}>
                        {source.title}
                    </option>
                ))}
            </select>
        </label>
    );
}

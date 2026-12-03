import type { ReactNode } from "react";
import { Image as ImageIcon, Link2, type LucideIcon } from "lucide-react";
import { CachedResourceImage } from "@/components/cached-resource-image";
import type { CanvasNodeData, CanvasNodeTypeId } from "@/types/canvas";
import { FunctionDiagram } from "../function-diagram";

/** 只负责节点内的阅读顺序。外部标题、拖角、连线和画布缩放仍由 CanvasNode 负责。 */
export function FunctionCard({
    icon: Icon,
    tool,
    title,
    detail,
    children,
    actions,
    readOnly,
}: ({ icon: LucideIcon; tool?: never } | { icon?: never; tool: CanvasNodeTypeId }) & { title: string; detail: string; children: ReactNode; actions?: ReactNode; readOnly?: boolean }) {
    return (
        <section aria-label={`${title}${readOnly ? "只读预览" : "工作区"}`} data-tool={tool} className="canvas-function-card">
            <header>
                {Icon && (
                    <span className="canvas-function-icon">
                        <Icon aria-hidden />
                    </span>
                )}
                <div className="min-w-0">
                    <h2>{title}</h2>
                    <p>{detail}</p>
                </div>
                {tool && <FunctionDiagram type={tool} />}
            </header>
            <div className="canvas-function-body" tabIndex={0} aria-label={`${title}内容`} role="group" data-canvas-wheel-scroll>
                {children}
            </div>
            {actions && (
                <footer role="group" aria-label={`${title}操作`} data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                    {actions}
                </footer>
            )}
        </section>
    );
}

/** 素材角色始终可见；选中的原件和等候连线的空位占用相同空间。 */
export function FunctionSource({ label, input, empty, alt, children }: { label: string; input?: CanvasNodeData; empty?: string; alt: string; children?: ReactNode }) {
    return (
        <div className="canvas-function-source">
            <span className="canvas-function-thumbnail">
                {input?.metadata?.storageKey ? <CachedResourceImage storageKey={input.metadata.storageKey} src={input.metadata.content} variant="thumbnail" alt={alt} className="size-full object-contain" draggable={false} /> : <ImageIcon aria-hidden />}
            </span>
            <div className="min-w-0 flex-1">
                <span className="canvas-function-label">{label}</span>
                {children ?? (
                    <p className="truncate" title={input?.title}>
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

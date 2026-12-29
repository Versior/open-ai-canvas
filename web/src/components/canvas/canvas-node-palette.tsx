import { useEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type PointerEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { GripVertical, Layers2, Plus, Search } from "lucide-react";
import type { CanvasCreateCommand } from "./canvas-create-menu";
import { getNodeDefinition } from "@/lib/canvas/node-registry";
import { isStudioType, studioTools } from "@/lib/canvas/commerce-studio";
import { scopedLocalStorage } from "@/lib/user-scope";
import type { CanvasNodeTypeId, Position } from "@/types/canvas";

export type CanvasPaletteProps = {
    commands: CanvasCreateCommand[];
    viewport: RefObject<HTMLDivElement | null>;
    onCreate: (type: CanvasNodeTypeId, client?: Position) => boolean;
    disabled: boolean;
};

const groups = ["全部", "最近", "基础", "主体与图层", "图片精修", "电商", "模特", "交付", "插件"] as const;
const recentKey = "canvas-palette-recent-v1";
const recentLimit = 8;

function readRecent(): string[] {
    try {
        const ids: unknown = JSON.parse(scopedLocalStorage.getItem(recentKey) || "[]");
        return Array.isArray(ids) ? [...new Set(ids.filter((id): id is string => typeof id === "string"))].slice(0, recentLimit) : [];
    } catch {
        return [];
    }
}

const EXTRA_FUNCTION_HINTS: Record<string, string> = {
    "product-detail-page": "AI 分析商品并策划多屏详情页长图",
    "object-transfer": "将来源图物件自然融合到目标底图",
    "local-edit": "框选局部区域精准改图或换色",
    "pose-variation": "固定模特，按姿势图批量生成多姿势",
    "action-variation": "固定人物，按动作序列生成多关键帧",
    "model-try-on": "保留人物，精准替换指定服装",
    "multi-model": "同款服装批量给多位模特上身展示",
    "sku-delivery": "按电商平台规范校验并批量打包交付",
    "color-grade": "色调、亮度、对比度与风格精调",
    "png-utility": "透明背景裁切、留白与规格整理",
    "print-vector": "印花图案矢量化导出高清 SVG",
};

/** Only actual, enabled node commands can be dragged. Pickers and uploads are actions, not drafts. */
export function useCanvasNodePalette({ commands, viewport, onCreate, disabled }: CanvasPaletteProps) {
    const [recent, setRecent] = useState(readRecent);
    const [notice, setNotice] = useState("");
    const ghost = useRef<HTMLDivElement>(null);
    const pointer = useRef<{ id: number; target: HTMLButtonElement; x: number; y: number; dragging: boolean } | null>(null);
    const skipClick = useRef(false);
    const frame = useRef(0);
    const available = useMemo(
        () =>
            commands.flatMap((c) => {
                if (c.section !== "node" && c.section !== "workflow") return [];
                const def = getNodeDefinition(c.id);
                if (def && !def.showInCreateMenu) return [];
                const tool = isStudioType(c.id) ? studioTools[c.id] : undefined;
                const libraryName = tool && "searchAlias" in tool ? tool.searchAlias : undefined;
                const summary = tool?.detail || EXTRA_FUNCTION_HINTS[c.id] || "";
                return [{ ...c, label: libraryName || c.label, alias: libraryName ? c.label : undefined, summary, group: def?.plugin ? "插件" : def?.paletteGroup || "基础", draggable: !!def }];
            }),
        [commands],
    );

    function finish() {
        const active = pointer.current;
        if (active && active.target.hasPointerCapture(active.id)) active.target.releasePointerCapture(active.id);
        pointer.current = null;
        cancelAnimationFrame(frame.current);
        if (ghost.current) ghost.current.hidden = true;
    }
    useEffect(() => {
        function cancel() {
            if (pointer.current) skipClick.current = true;
            finish();
        }
        function onKey(event: KeyboardEvent) {
            if (event.key === "Escape" && pointer.current) {
                event.preventDefault();
                event.stopPropagation();
                cancel();
            }
        }
        window.addEventListener("blur", cancel);
        window.addEventListener("keydown", onKey, true);
        return () => {
            cancel();
            window.removeEventListener("blur", cancel);
            window.removeEventListener("keydown", onKey, true);
        };
    }, [disabled]);

    function droppable(x: number, y: number) {
        const el = document.elementFromPoint(x, y);
        return !disabled && el && viewport.current?.contains(el) && !el.closest("[data-canvas-no-zoom],button,input,textarea,[contenteditable=true],[role=dialog],[role=menu]");
    }
    function move(event: PointerEvent, label: string) {
        const p = pointer.current;
        const { clientX: x, clientY: y } = event;
        if (!p || event.pointerId !== p.id || (!p.dragging && Math.hypot(x - p.x, y - p.y) < 6)) return;
        p.dragging = skipClick.current = true;
        cancelAnimationFrame(frame.current);
        frame.current = requestAnimationFrame(() => {
            const el = ghost.current;
            if (!el) return;
            el.hidden = false;
            el.textContent = label;
            el.dataset.valid = String(Boolean(droppable(x, y)));
            el.style.transform = `translate3d(${x + 14}px,${y + 14}px,0)`;
        });
    }
    function insert(command: CanvasCreateCommand, client?: Position) {
        if (disabled || !onCreate(command.id, client)) return;
        const ids = [command.id, ...recent.filter((id) => id !== command.id)].slice(0, recentLimit);
        setRecent(ids);
        try {
            scopedLocalStorage.setItem(recentKey, JSON.stringify(ids));
        } catch {
            setNotice(`已添加${command.label}节点；浏览器未能保存最近使用记录`);
            return;
        }
        setNotice(`已添加${command.label}节点`);
    }

    function buttonProps(command: CanvasCreateCommand): ButtonHTMLAttributes<HTMLButtonElement> {
        const cancel = (e: PointerEvent<HTMLButtonElement>) => {
            if (pointer.current?.id !== e.pointerId) return;
            skipClick.current = true;
            finish();
        };
        return {
            type: "button",
            disabled,
            "aria-label": `添加${command.label}节点`,
            onClick: (e) => {
                if (!e.detail || !skipClick.current) insert(command);
            },
            onPointerDown: (e) => {
                if (!e.isPrimary || e.button !== 0 || pointer.current) return;
                skipClick.current = false;
                // Touch uses native vertical scrolling and single-tap insertion.
                if (e.pointerType === "touch") return;
                pointer.current = { id: e.pointerId, target: e.currentTarget, x: e.clientX, y: e.clientY, dragging: false };
                e.currentTarget.setPointerCapture(e.pointerId);
            },
            onPointerMove: (e) => move(e, command.label),
            onPointerUp: (e) => {
                const p = pointer.current;
                if (!p || e.pointerId !== p.id) return;
                finish();
                if (p.dragging && droppable(e.clientX, e.clientY)) insert(command, { x: e.clientX, y: e.clientY });
            },
            onLostPointerCapture: cancel,
            onPointerCancel: cancel,
        };
    }
    const feedback = (
        <>
            <span className="sr-only" role="status">
                {notice}
            </span>
            {typeof document !== "undefined" && createPortal(<div ref={ghost} className="canvas-palette-ghost" hidden aria-hidden />, document.body)}
        </>
    );
    return { available, recent, disabled, buttonProps, feedback };
}

type Palette = ReturnType<typeof useCanvasNodePalette>;

export function CanvasNodePalette({ available: all, recent, disabled, buttonProps, functionsOnly = false }: Palette & { functionsOnly?: boolean }) {
    const available = all.filter((command) => Boolean(getNodeDefinition(command.id)?.paletteGroup) === functionsOnly);
    const [query, setQuery] = useState("");
    const [group, setGroup] = useState<(typeof groups)[number]>("全部");
    const term = query.trim().toLowerCase();
    const items =
        group === "最近" ? recent.flatMap((id) => available.filter((c) => c.id === id)) : available.filter((c) => (group === "全部" || c.group === group) && `${c.label} ${c.alias || ""} ${c.id} ${c.badge || ""} ${c.group}`.toLowerCase().includes(term));
    const grouped = functionsOnly && group === "全部" && !term;
    const sections = grouped ? groups.map((name) => ({ name, entries: items.filter((c) => c.group === name) })).filter((s) => s.entries.length) : [{ name: "", entries: items }];

    return (
        <section className="canvas-node-palette flex min-h-0 flex-1 flex-col" aria-label={functionsOnly ? "选择功能节点" : "创建节点"} data-functions={functionsOnly || undefined}>
            <header className="canvas-palette-heading">
                {functionsOnly && <Layers2 className="canvas-library-mark" aria-hidden />}
                <h2>{functionsOnly ? "功能节点" : "创建节点"}</h2>
                {functionsOnly && <span>{available.length} 项工具</span>}
            </header>
            <label className="canvas-palette-search">
                <Search aria-hidden className="size-4 shrink-0" />
                <input
                    type="search"
                    aria-label="搜索可创建节点"
                    placeholder={functionsOnly ? "搜索功能节点…" : "搜索基础或插件节点"}
                    value={query}
                    onChange={(e) => {
                        setQuery(e.target.value);
                        setGroup("全部");
                    }}
                    className="min-w-0 flex-1 bg-transparent text-xs outline-none"
                />
            </label>
            <div role="group" aria-label="节点分类" className="canvas-palette-filters">
                {groups
                    .filter((name) => name === "全部" || name === "最近" || available.some((c) => c.group === name))
                    .map((name) => (
                        <button
                            type="button"
                            key={name}
                            aria-pressed={name === group}
                            onClick={() => {
                                setQuery("");
                                setGroup(name);
                            }}
                        >
                            {name}
                        </button>
                    ))}
            </div>
            <div role="group" aria-label="可创建节点" className="canvas-palette-results" tabIndex={0} data-canvas-wheel-scroll>
                {sections.map(({ name, entries }) => (
                    <div key={name} className="canvas-palette-section">
                        {name && (
                            <h3 data-function-group={name}>
                                <span>{name}</span>
                                {functionsOnly && <small className="canvas-library-count">{entries.length}</small>}
                            </h3>
                        )}
                        <div className={functionsOnly ? "canvas-library-grid" : undefined}>
                            {entries.map((command) => (
                                <button
                                    key={command.id}
                                    {...(command.draggable ? buttonProps(command) : { type: "button" as const, onClick: command.onClick })}
                                    className="canvas-palette-card"
                                    data-function-group={functionsOnly ? command.group : undefined}
                                >
                                    {functionsOnly ? (
                                        <>
                                            <span className="canvas-library-art" aria-hidden>
                                                {command.icon}
                                            </span>
                                            <span className="canvas-library-name">
                                                <span className="canvas-library-title-line">
                                                    <strong>{command.label}</strong>
                                                    {command.alias && <em className="canvas-library-alias">{command.alias}</em>}
                                                </span>
                                                {command.summary && <small>{command.summary}</small>}
                                            </span>
                                            <span className="canvas-library-add" aria-hidden>
                                                <Plus />
                                            </span>
                                        </>
                                    ) : (
                                        <>
                                            <span className="canvas-palette-icon" aria-hidden>
                                                {command.icon}
                                            </span>
                                            <span className="flex-1 truncate text-left">{command.label}</span>
                                            {command.badge && (
                                                <span className="shrink-0 text-xs text-muted-foreground" aria-hidden>
                                                    {command.badge}
                                                </span>
                                            )}
                                            {command.draggable && <GripVertical className="canvas-palette-grip" aria-hidden />}
                                        </>
                                    )}
                                </button>
                            ))}
                        </div>
                    </div>
                ))}
                {!items.length && (
                    <p className="px-1 py-3 text-xs" role="status">
                        {group === "最近" ? "还没有最近使用的节点。" : "没有匹配的节点，试试其他名称。"}
                    </p>
                )}
            </div>
            <p className="canvas-palette-hint">
                {disabled ? (
                    "请先切换到画布视图"
                ) : (
                    <>
                        轻点添加<span className="hidden [@media(pointer:fine)]:inline">，或拖到画布</span>
                        <span aria-hidden> · </span>创建草稿不扣费
                    </>
                )}
            </p>
        </section>
    );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router";
import { Keyboard, X } from "lucide-react";

import { Kbd } from "@/components/ui/base/kbd";
import { cn } from "@/lib/utils";
import { workspacePagePath } from "@/lib/workspace-routes";

export interface ShortcutItem {
    id: string;
    label: string;
    keys: readonly string[];
}

export interface ShortcutGroup {
    id: "global" | "studio" | "timeline" | "interior" | "canvas";
    title: string;
    routeLabel: string;
    active: boolean;
    items: readonly ShortcutItem[];
}

const GLOBAL_SHORTCUTS: readonly ShortcutItem[] = [
    { id: "command-palette", label: "打开命令面板", keys: ["⌘K", "Ctrl+K"] },
    { id: "shortcuts-modal", label: "快捷键速查", keys: ["?"] },
    { id: "close-overlay", label: "关闭浮层", keys: ["Esc"] },
];

const CONTEXT_SHORTCUT_GROUPS: ReadonlyArray<{
    id: Exclude<ShortcutGroup["id"], "global">;
    title: string;
    routeLabel: string;
    match: (pagePath: string) => boolean;
    items: readonly ShortcutItem[];
}> = [
    {
        id: "studio",
        title: "工作台大图预览",
        routeLabel: "/studio",
        match: (pagePath) => pagePath === "/studio" || pagePath.startsWith("/studio/"),
        items: [
            { id: "studio-switch", label: "大图查看切换上一张 / 下一张", keys: ["←", "→"] },
            { id: "studio-exit", label: "退出大图预览", keys: ["Esc"] },
        ],
    },
    {
        id: "timeline",
        title: "剪辑台与项目",
        routeLabel: "/video-replication · /projects",
        match: (pagePath) => pagePath === "/video-replication" || pagePath.startsWith("/video-replication/") || pagePath === "/projects" || pagePath.startsWith("/projects/"),
        items: [
            { id: "timeline-undo", label: "剪辑台撤销", keys: ["⌘Z", "Ctrl+Z"] },
            { id: "timeline-redo", label: "剪辑台重做", keys: ["⌘⇧Z"] },
            { id: "timeline-play", label: "播放 / 暂停", keys: ["Space"] },
        ],
    },
    {
        id: "interior",
        title: "3D 空间视图",
        routeLabel: "/interior",
        match: (pagePath) => pagePath === "/interior" || pagePath.startsWith("/interior/"),
        items: [
            { id: "interior-rotate", label: "3D 视图拖拽旋转", keys: ["左键拖拽"] },
            { id: "interior-zoom", label: "3D 视图滚轮缩放", keys: ["滚轮"] },
        ],
    },
    {
        id: "canvas",
        title: "画布编辑",
        routeLabel: "/canvas",
        match: (pagePath) => pagePath === "/canvas" || pagePath.startsWith("/canvas/"),
        items: [
            { id: "canvas-context-menu", label: "打开右键菜单", keys: ["右键"] },
            { id: "canvas-delete", label: "删除选中项", keys: ["⌫"] },
            { id: "canvas-copy-paste", label: "复制 / 粘贴节点", keys: ["⌘C", "⌘V"] },
            { id: "canvas-undo", label: "撤销画布操作", keys: ["⌘Z"] },
            { id: "canvas-search", label: "搜索画布节点", keys: ["⌘F"] },
        ],
    },
];

export function isCanvasEditorPath(pathname: string): boolean {
    return /^\/canvas\/[^/]+(?:\/|$)/.test(workspacePagePath(pathname));
}

export function resolveWorkspaceShortcutGroups(pathname: string): ShortcutGroup[] {
    const pagePath = workspacePagePath(pathname);
    const matchedContextGroups: ShortcutGroup[] = [];
    const otherContextGroups: ShortcutGroup[] = [];

    for (const group of CONTEXT_SHORTCUT_GROUPS) {
        const active = group.match(pagePath);
        const resolved: ShortcutGroup = {
            id: group.id,
            title: group.title,
            routeLabel: group.routeLabel,
            active,
            items: group.items,
        };
        if (active) matchedContextGroups.push(resolved);
        else otherContextGroups.push(resolved);
    }

    const globalGroup: ShortcutGroup = {
        id: "global",
        title: "全局通用",
        routeLabel: "全站可用",
        active: matchedContextGroups.length === 0,
        items: GLOBAL_SHORTCUTS,
    };

    return [...matchedContextGroups, globalGroup, ...otherContextGroups];
}

const NON_TEXT_INPUT_TYPES = new Set(["button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit"]);

function isTextInputElement(element: Partial<HTMLElement> & { type?: string; getAttribute?: (name: string) => string | null }): boolean {
    const rawType = typeof element.type === "string" ? element.type : typeof element.getAttribute === "function" ? element.getAttribute("type") : "";
    const normalized = (rawType || "text").toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(normalized);
}

export function isEditableShortcutTarget(target: EventTarget | null): boolean {
    if (!target || typeof target !== "object") return false;
    const element = target as Partial<HTMLElement> & {
        tagName?: string;
        type?: string;
        isContentEditable?: boolean;
        getAttribute?: (name: string) => string | null;
        closest?: (selector: string) => Element | null;
    };
    const tagName = typeof element.tagName === "string" ? element.tagName.toUpperCase() : "";
    if (tagName === "TEXTAREA" || tagName === "SELECT") return true;
    if (tagName === "INPUT") return isTextInputElement(element);
    if (element.isContentEditable) return true;
    if (typeof element.getAttribute === "function") {
        const editable = element.getAttribute("contenteditable");
        if (editable === "" || editable === "true") return true;
    }
    if (typeof element.closest === "function") {
        if (element.closest("textarea, select, [contenteditable='true'], [contenteditable=''], [role='textbox'], .cm-editor")) {
            return true;
        }
        const closestInput = element.closest("input");
        if (closestInput && isTextInputElement(closestInput as Partial<HTMLElement> & { type?: string })) {
            return true;
        }
    }
    return false;
}

export function hasOtherOpenDialog(excludeElement?: Element | null): boolean {
    if (typeof document === "undefined") return false;
    const candidates = document.querySelectorAll("[role='dialog'], .ant-modal-wrap");
    for (const node of candidates) {
        if (excludeElement && (node === excludeElement || excludeElement.contains(node))) continue;
        if (node.getAttribute("aria-hidden") === "true") continue;
        const htmlNode = node as HTMLElement;
        if (htmlNode.hidden || htmlNode.style?.display === "none") continue;
        return true;
    }
    return false;
}

export function shouldToggleWorkspaceShortcuts(
    event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "repeat" | "defaultPrevented" | "target"> & { isComposing?: boolean },
    options: { open: boolean; pathname: string; dialogElement?: Element | null },
): boolean {
    if (event.key !== "?") return false;
    if (event.defaultPrevented || event.repeat || event.isComposing) return false;
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    if (isEditableShortcutTarget(event.target)) return false;
    if (options.open) return true;
    // 独立画布编辑页已有专属画布快捷键弹窗监听 ?，避免双弹窗叠加。
    if (isCanvasEditorPath(options.pathname)) return false;
    if (hasOtherOpenDialog(options.dialogElement)) return false;
    return true;
}

/** 全站上下文快捷键速查浮层：任意非编辑态按 ? 切换，按路由动态高亮当前页专属分组。 */
export function WorkspaceShortcutsModal() {
    const { pathname } = useLocation();
    const [open, setOpen] = useState(false);
    const dialogRef = useRef<HTMLDivElement>(null);
    const groups = useMemo(() => resolveWorkspaceShortcutGroups(pathname), [pathname]);
    const activeContextGroup = groups.find((group) => group.id !== "global" && group.active);

    useEffect(() => {
        setOpen(false);
    }, [pathname]);

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (open && event.key === "Escape") {
                event.preventDefault();
                setOpen(false);
                return;
            }
            if (
                shouldToggleWorkspaceShortcuts(event, {
                    open,
                    pathname,
                    dialogElement: dialogRef.current,
                })
            ) {
                event.preventDefault();
                setOpen((current) => !current);
            }
        };
        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [open, pathname]);

    if (!open || typeof document === "undefined") return null;

    return createPortal(
        <div className="fixed inset-0 z-[var(--z-dialog)] flex items-start justify-center bg-background/40 px-4 pt-20 backdrop-blur-sm sm:pt-24">
            <div className="absolute inset-0" onClick={() => setOpen(false)} />
            <div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-label="快捷键速查"
                className="relative flex max-h-[80dvh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[var(--workspace-border)] bg-[var(--workspace-surface-strong)] text-foreground shadow-2xl animate-in fade-in zoom-in-95 duration-200"
            >
                <div className="flex items-center justify-between gap-3 border-b border-[var(--workspace-border)] px-5 py-3.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                        <div className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-[var(--workspace-border)] bg-foreground/5 text-foreground/80">
                            <Keyboard className="size-4" strokeWidth={1.7} />
                        </div>
                        <div className="min-w-0">
                            <div className="flex items-center gap-2">
                                <h2 className="truncate text-[var(--fs-body)] font-semibold text-foreground">快捷键速查</h2>
                                {activeContextGroup ? (
                                    <span className="inline-flex shrink-0 items-center rounded-full border border-[var(--workspace-border-strong)] bg-foreground/8 px-2 py-0.5 text-[11px] font-medium text-foreground/85">
                                        当前：{activeContextGroup.title}
                                    </span>
                                ) : null}
                            </div>
                        </div>
                    </div>
                    <button type="button" onClick={() => setOpen(false)} className="shrink-0 rounded-md p-1.5 text-foreground/50 transition-colors hover:bg-surface-hover hover:text-foreground" aria-label="关闭快捷键速查">
                        <X className="size-4" strokeWidth={1.6} />
                    </button>
                </div>

                <div className="grid grid-cols-1 gap-3 overflow-y-auto p-4 sm:grid-cols-2">
                    {groups.map((group) => (
                        <section
                            key={group.id}
                            data-shortcut-group={group.id}
                            data-active-group={group.active ? "true" : "false"}
                            className={cn("rounded-[var(--r-md)] border p-3.5 transition-colors", group.active ? "border-[var(--workspace-border-strong)] bg-foreground/[.05] sm:col-span-2" : "border-[var(--workspace-border)] bg-foreground/[.02]")}
                        >
                            <div className="mb-2.5 flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                    <h3 className="text-[var(--fs-caption)] font-semibold text-foreground">{group.title}</h3>
                                    {group.active ? <span className="inline-flex items-center rounded-sm bg-foreground/12 px-1.5 py-0.5 text-[10px] font-medium text-foreground/85">当前页面</span> : null}
                                </div>
                                <span className="truncate font-mono text-[11px] text-foreground/45">{group.routeLabel}</span>
                            </div>

                            <ul className="flex flex-col gap-1.5">
                                {group.items.map((item) => (
                                    <li key={item.id} className="flex items-center justify-between gap-3 py-1">
                                        <span className="min-w-0 truncate text-[var(--fs-caption)] text-foreground/75">{item.label}</span>
                                        <span className="flex shrink-0 items-center gap-1">
                                            {item.keys.map((keyLabel, index) => (
                                                <span key={`${item.id}-${keyLabel}`} className="inline-flex items-center gap-1">
                                                    {index > 0 ? <span className="text-[11px] text-foreground/35">/</span> : null}
                                                    <Kbd className={cn(group.active && "border-[var(--workspace-border-strong)] text-foreground/85")}>{keyLabel}</Kbd>
                                                </span>
                                            ))}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    ))}
                </div>

                <div className="flex items-center justify-between border-t border-[var(--workspace-border)] bg-foreground/[.02] px-5 py-2.5 text-[11px] text-foreground/50">
                    <span className="flex items-center gap-1.5">
                        按 <Kbd>?</Kbd> 随时切换速查面板
                    </span>
                    <span className="flex items-center gap-1.5">
                        按 <Kbd>Esc</Kbd> 关闭
                    </span>
                </div>
            </div>
        </div>,
        document.body,
    );
}

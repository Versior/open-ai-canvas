import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button, Popover } from "antd";
import { Settings2 } from "lucide-react";
import { canvasThemes } from "@/lib/canvas-theme";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { usePopoverAnchorAlign } from "@/hooks/use-popover-anchor-align";

export type CanvasSettingsPlacement = "topLeft" | "top" | "topRight" | "bottomLeft" | "bottom" | "bottomRight" | "leftTop" | "rightTop";
const SETTINGS_POPOVER_VIEWPORT_GAP = 12;
const COMPACT_PADDING = 12;
const COMPACT_ANCHOR_GAP = 8;
const COMPACT_MAX_HEIGHT = 420;
type SettingsPopoverProps = {
    label: string;
    summary: string;
    children: ReactNode;
    placement?: CanvasSettingsPlacement;
    buttonClassName?: string;
    width?: number;
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    getPopupContainer?: (triggerNode: HTMLElement) => HTMLElement;
    autoAdjustOverflow?: boolean;
    compact?: boolean;
    disabled?: boolean;
};

export function CanvasSettingsPopover({ label, summary, children, placement = "topLeft", buttonClassName, width = 356, onOpenChange, getPopupContainer, autoAdjustOverflow = true, compact = false, disabled = false }: SettingsPopoverProps) {
    const [open, setOpen] = useState(false);
    const [layout, setLayout] = useState({ placement, height: COMPACT_MAX_HEIGHT - COMPACT_PADDING * 2, width: width - COMPACT_PADDING * 2, offsetX: 0 });
    const measure = useCallback(
        (anchor: HTMLElement) => {
            const viewport = window.visualViewport;
            const viewportTop = viewport?.offsetTop ?? 0;
            const topbar = anchor.closest(".app-spatial-workspace")?.querySelector(".canvas-topbar");
            const top = Math.max(viewportTop, topbar?.getBoundingClientRect().bottom ?? 0) + SETTINGS_POPOVER_VIEWPORT_GAP;
            const bottom = viewportTop + (viewport?.height ?? window.innerHeight) - SETTINGS_POPOVER_VIEWPORT_GAP;
            const rect = anchor.getBoundingClientRect();
            const above = rect.top - top - COMPACT_ANCHOR_GAP;
            const below = bottom - rect.bottom - COMPACT_ANCHOR_GAP;
            const preferAbove = placement.startsWith("top");
            const useAbove = preferAbove ? above >= COMPACT_MAX_HEIGHT || above >= below : below < COMPACT_MAX_HEIGHT && above > below;
            const nextPlacement = placement.replace(/^(top|bottom)/, useAbove ? "top" : "bottom") as CanvasSettingsPlacement;
            const height = Math.max(0, Math.floor(Math.min(COMPACT_MAX_HEIGHT, useAbove ? above : below) - COMPACT_PADDING * 2));

            // AntD 的横向避让使用布局视口。页面放大后按实际可见区域约束外框。
            const viewportLeft = viewport?.offsetLeft ?? 0;
            const left = viewportLeft + SETTINGS_POPOVER_VIEWPORT_GAP;
            const right = viewportLeft + (viewport?.width ?? window.innerWidth) - SETTINGS_POPOVER_VIEWPORT_GAP;
            const popupWidth = Math.max(COMPACT_PADDING * 2, Math.floor(Math.min(width, right - left)));
            const contentWidth = popupWidth - COMPACT_PADDING * 2;
            const anchorLeft = placement.endsWith("Left") ? rect.left : placement.endsWith("Right") ? rect.right - popupWidth : rect.left + (rect.width - popupWidth) / 2;
            const offsetX = Math.round(Math.max(left, Math.min(anchorLeft, right - popupWidth)) - anchorLeft);
            setLayout((previous) => (previous.placement === nextPlacement && previous.height === height && previous.width === contentWidth && previous.offsetX === offsetX ? previous : { placement: nextPlacement, height, width: contentWidth, offsetX }));
        },
        [placement, width],
    );
    const popoverRef = usePopoverAnchorAlign(open, compact ? measure : undefined);
    const triggerWrapRef = useRef<HTMLSpanElement>(null);
    const contentRef = useRef<HTMLElement>(null);
    const id = useId();
    const theme = canvasThemes[useActiveTheme()];
    const change = useCallback(
        (next: boolean) => {
            if (disabled && next) return;
            if (next) window.dispatchEvent(new CustomEvent("model-picker-open", { detail: id }));
            setOpen(next);
            onOpenChange?.(next);
        },
        [disabled, id, onOpenChange],
    );
    useEffect(() => {
        const closeOther = (event: Event) => {
            if ((event as CustomEvent<string>).detail !== id) {
                setOpen(false);
                onOpenChange?.(false);
            }
        };
        window.addEventListener("model-picker-open", closeOther);
        return () => window.removeEventListener("model-picker-open", closeOther);
    }, [id, onOpenChange]);
    useLayoutEffect(() => {
        if (open && compact) popoverRef.current?.forceAlign();
    }, [open, compact, layout, popoverRef]);

    useEffect(() => {
        if (!open) return;
        const closeOnOutsidePointer = (event: PointerEvent) => {
            const target = event.target;
            if (!(target instanceof Node) || triggerWrapRef.current?.contains(target) || popoverRef.current?.nativeElement?.contains(target) || contentRef.current?.closest(".ant-popover")?.contains(target)) return;
            if (target instanceof Element && target.closest(".ant-select-dropdown")) return;
            change(false);
        };
        const escape = (event: KeyboardEvent) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            change(false);
            triggerWrapRef.current?.querySelector("button")?.focus({ preventScroll: true });
        };
        window.addEventListener("pointerdown", closeOnOutsidePointer, true);
        window.addEventListener("keydown", escape, true);
        return () => {
            window.removeEventListener("pointerdown", closeOnOutsidePointer, true);
            window.removeEventListener("keydown", escape, true);
        };
    }, [open, change, popoverRef]);
    return (
        <Popover
            ref={popoverRef}
            open={disabled ? false : open}
            onOpenChange={change}
            trigger="click"
            placement={compact ? layout.placement : placement}
            getPopupContainer={getPopupContainer}
            autoAdjustOverflow={compact ? false : autoAdjustOverflow}
            // 无箭头时不保留 placement 的负间距，避免原生 shift 后仍有边缘越界。
            align={
                compact
                    ? { offset: [layout.offsetX, layout.placement.startsWith("top") ? -COMPACT_ANCHOR_GAP : COMPACT_ANCHOR_GAP], overflow: { shiftX: true } }
                    : autoAdjustOverflow
                      ? { offset: [0, 0], overflow: { shiftX: true, shiftY: true } }
                      : undefined
            }
            arrow={false}
            destroyOnHidden
            // shift 只会把浮层推到视口边缘；外层上下留 12px 透明内边距作为与视口、触发按钮的间距，内边距不接收指针。
            styles={{
                root: { zIndex: "var(--z-dialog-popover)", paddingBlock: compact ? 0 : SETTINGS_POPOVER_VIEWPORT_GAP, pointerEvents: "none" },
                container: { background: theme.canvas.background, color: theme.node.text, padding: COMPACT_PADDING, pointerEvents: "auto" },
            }}
            content={
                <section
                    ref={contentRef}
                    id={id}
                    aria-label={label}
                    data-canvas-no-zoom
                    data-canvas-wheel-scroll
                    className="canvas-image-settings-popover overflow-y-auto overscroll-contain"
                    // 100px 已覆盖外层上下间距与容器内边距（共 48px），整体始终落在视口内。
                    style={{ width: compact ? layout.width : `min(${width}px, calc(100vw - 48px))`, maxHeight: compact ? layout.height : "min(560px, calc(100dvh - 100px))", scrollbarGutter: "stable" }}
                    onPointerDown={(event) => event.stopPropagation()}
                    onMouseDown={(event) => event.stopPropagation()}
                    onClick={(event) => event.stopPropagation()}
                    onKeyDown={(event) => event.stopPropagation()}
                >
                    {children}
                </section>
            }
        >
            <span ref={triggerWrapRef} className="inline-flex max-w-full">
                <Button
                    type="text"
                    size="small"
                    disabled={disabled}
                    aria-expanded={disabled ? false : open}
                    aria-controls={open && !disabled ? id : undefined}
                    aria-label={`${label}：${summary}`}
                    title={`${label} · ${summary}`}
                    className={`canvas-generation-settings-trigger ${buttonClassName || "!h-8 !max-w-[180px] !justify-start !rounded-full !px-2"}`}
                    icon={<Settings2 className="size-3.5" />}
                >
                    <span className="truncate">{summary}</span>
                </Button>
            </span>
        </Popover>
    );
}

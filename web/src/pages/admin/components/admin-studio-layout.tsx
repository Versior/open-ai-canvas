import { Button } from "antd";
import { RotateCcw, Save } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { AdminStatusBadge, type AdminStatusTone } from "./admin-ui";
import "./admin-studio-layout.css";

export type AdminStudioTabItem<T extends string = string> = {
    value: T;
    label: string;
    icon?: ReactNode;
    count?: number;
    dirty?: boolean;
};

/** 现代控制台水平二级导航栏：把视图切换从拥挤的页头右上角解放出来，底部精确激活线 + 轻计数微标。 */
export function AdminStudioSubnav<T extends string>({
    ariaLabel,
    value,
    onChange,
    items,
    trailing,
    children,
    className,
}: {
    ariaLabel: string;
    value: T;
    onChange: (next: T) => void;
    items: readonly AdminStudioTabItem<T>[];
    trailing?: ReactNode;
    children?: ReactNode;
    className?: string;
}) {
    const rightSlot = trailing ?? children;
    return (
        <div className={cn("adm-subnav", className)}>
            <nav className="adm-subnav-tabs" role="tablist" aria-label={ariaLabel}>
                {items.map((item) => {
                    const active = item.value === value;
                    return (
                        <button key={item.value} type="button" role="tab" aria-selected={active} className={cn("adm-subnav-tab", active && "is-active")} onClick={() => onChange(item.value)}>
                            {item.icon ? (
                                <span className="adm-subnav-icon" aria-hidden>
                                    {item.icon}
                                </span>
                            ) : null}
                            <span>{item.label}</span>
                            {item.count !== undefined ? <span className="adm-subnav-count">{item.count}</span> : null}
                            {item.dirty ? (
                                <span className="adm-subnav-dot" title="有未保存修改">
                                    <span className="sr-only">有未保存修改</span>
                                </span>
                            ) : null}
                        </button>
                    );
                })}
            </nav>
            {rightSlot ? <div className="adm-subnav-trailing">{rightSlot}</div> : null}
        </div>
    );
}

/** 高质感 KPI 指标网格（默认 4 列，可切换 5 列）。 */
export function AdminStudioKpiGrid({ columns = 4, className, children }: { columns?: 3 | 4 | 5; className?: string; children: ReactNode }) {
    return <div className={cn("adm-kpi-grid", `is-cols-${columns}`, className)}>{children}</div>;
}

export function AdminStudioKpi({ label, value, detail, icon, badge }: { label: string; value: ReactNode; detail?: ReactNode; icon?: ReactNode; badge?: { label: string; tone?: AdminStatusTone } }) {
    return (
        <article className="adm-kpi-card">
            <div className="adm-kpi-head">
                <span className="adm-kpi-label">{label}</span>
                {icon ? (
                    <span className="adm-kpi-icon" aria-hidden>
                        {icon}
                    </span>
                ) : null}
            </div>
            <div className="adm-kpi-value">{value}</div>
            {detail || badge ? (
                <div className="adm-kpi-foot">
                    {badge ? <AdminStatusBadge label={badge.label} tone={badge.tone || "neutral"} /> : null}
                    {detail ? <span className="adm-kpi-detail">{detail}</span> : null}
                </div>
            ) : null}
        </article>
    );
}

/** 统一现代控制台内容卡片：纯净表面、统一圆角与呼吸留白。 */
export function AdminStudioPanel({ title, description, actions, flush = false, className, children }: { title?: ReactNode; description?: ReactNode; actions?: ReactNode; flush?: boolean; className?: string; children: ReactNode }) {
    return (
        <section className={cn("adm-panel", flush && "is-flush", className)}>
            {title || description || actions ? (
                <header className="adm-panel-head">
                    <div className="adm-panel-titles">
                        {title ? <h2>{title}</h2> : null}
                        {description ? <p>{description}</p> : null}
                    </div>
                    {actions ? <div className="adm-panel-actions">{actions}</div> : null}
                </header>
            ) : null}
            <div className="adm-panel-body">{children}</div>
        </section>
    );
}

/** 优雅关联提示微条：替代塞满页头的跨页跳转按钮。 */
export function AdminStudioHintStrip({ icon, text, action, className }: { icon?: ReactNode; text: ReactNode; action?: ReactNode; className?: string }) {
    return (
        <div className={cn("adm-hint-strip", className)}>
            <div className="adm-hint-strip-main">
                {icon ? (
                    <span className="adm-hint-strip-icon" aria-hidden>
                        {icon}
                    </span>
                ) : null}
                <span>{text}</span>
            </div>
            {action ? <div className="adm-hint-strip-action">{action}</div> : null}
        </div>
    );
}

/** 底部悬浮保存胶囊：仅在草稿存在未保存改动时出现，聚焦注意力且不占日常版面。 */
export function AdminStudioFloatingSaveBar({
    visible,
    message = "有未保存的更改，保存后立即同步到前台",
    saving = false,
    onDiscard,
    onSave,
    saveLabel = "保存配置",
}: {
    visible: boolean;
    message?: string;
    saving?: boolean;
    onDiscard: () => void;
    onSave: () => void;
    saveLabel?: string;
}) {
    if (!visible) return null;
    return (
        <div className="adm-floating-save" role="status" aria-live="polite">
            <span className="adm-floating-save-dot" aria-hidden />
            <span className="adm-floating-save-text">{message}</span>
            <div className="adm-floating-save-actions">
                <Button size="small" icon={<RotateCcw className="size-3.5" />} disabled={saving} onClick={onDiscard}>
                    撤销修改
                </Button>
                <Button type="primary" size="small" icon={<Save className="size-3.5" />} loading={saving} onClick={onSave}>
                    {saveLabel}
                </Button>
            </div>
        </div>
    );
}

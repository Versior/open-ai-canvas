import { CanvasWorkspaceAssetPanel } from "./canvas-workspace-asset-panel";
import { CanvasWorkspaceHistoryPanel } from "./canvas-workspace-history-panel";
import type { InsertAssetPayload } from "./asset-picker-modal";
import { useDeferredValue, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Button } from "antd";
import { PanelLeftClose, PanelLeftOpen, Layers3, Images, ListChecks, History, LayoutGrid, Blocks, X } from "lucide-react";
import { searchCanvasNodes } from "@/lib/canvas/canvas-node-search";
import { useEffectiveConfig } from "@/stores/use-config-store";
import { canvasDockStyle } from "@/lib/canvas/canvas-aceternity-style";
import { canvasThemes } from "@/lib/canvas-theme";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import type { CanvasNodeData } from "@/types/canvas";
import type { GenerationTask } from "@/services/api/task-center";
import { useCanvasWorkspaceTasks } from "@/pages/canvas/use-canvas-workspace-tasks";
import { CanvasWorkspaceNodeListPanel } from "./canvas-workspace-node-list-panel";
import { CanvasWorkspaceTaskPanel } from "./canvas-workspace-task-panel";
import { CanvasNodePalette, useCanvasNodePalette, type CanvasPaletteProps } from "./canvas-node-palette";
import "./canvas-workspace-panel.css";

const functionEntry = { id: "functions", label: "功能节点", icon: Blocks } as const;
const workspaceEntries = [
    { id: "create", label: "更多节点", icon: LayoutGrid },
    { id: "nodes", label: "节点", icon: Layers3 },
    { id: "assets", label: "素材库", icon: Images },
    { id: "tasks", label: "任务", icon: ListChecks },
    { id: "history", label: "历史", icon: History },
] as const;
type WorkspaceEntry = typeof functionEntry | (typeof workspaceEntries)[number];

export function CanvasWorkspacePanel({
    heading,
    functionsOnly,
    projectId,
    nodes,
    functionImageTaskIds,
    selectedNodeIds,
    onClose,
    open,
    onOpen,
    onInsertAssets,
    onFocus,
    onAssets,
    onProjectAssets,
    onCancelTask,
    palette,
}: {
    heading: ReactNode;
    functionsOnly?: boolean;
    projectId: string;
    nodes: CanvasNodeData[];
    functionImageTaskIds: ReadonlySet<string>;
    selectedNodeIds: Set<string>;
    onClose: () => void;
    open: boolean;
    onOpen: () => void;
    onInsertAssets: (payloads: InsertAssetPayload[]) => Promise<unknown>;
    onFocus: (id: string) => void;
    onAssets: () => void;
    onProjectAssets?: () => void;
    onCancelTask: (task: GenerationTask) => void;
    palette: CanvasPaletteProps;
}) {
    const [workspaceTab, setTab] = useState<WorkspaceEntry["id"]>("nodes");
    const tab = functionsOnly ? "functions" : workspaceTab;
    const panelTrigger = useRef<HTMLButtonElement>(null);
    const tools = useCanvasNodePalette(palette);
    const shortcuts = ["text", "image", "video", "audio", "script", "project-character", "previs"].flatMap((id) => palette.commands.filter((c) => c.id === id));
    const upload = palette.commands.find((c) => c.id === "upload");
    const theme = canvasThemes[useActiveTheme()];
    const [query, setQuery] = useState("");
    const history = tab === "history";
    const deferredQuery = useDeferredValue(query);
    const config = useEffectiveConfig();
    const results = useMemo(() => (open && tab === "nodes" ? searchCanvasNodes(nodes, deferredQuery, nodes.length, config) : []), [open, tab, nodes, deferredQuery, config]);
    const toggleRef = useRef<HTMLButtonElement>(null);
    const closePanel = () => {
        onClose();
        (panelTrigger.current || toggleRef.current)?.focus();
    };
    const tasks = useCanvasWorkspaceTasks(projectId, open && (tab === "tasks" || history));
    const content = (
        <div className="canvas-workspace-panel relative flex h-full min-h-0 flex-col text-foreground" data-canvas-wheel-scroll>
            <button className="canvas-workspace-close" type="button" aria-label="关闭工作区" onClick={closePanel}>
                <X className="size-4" />
            </button>
            {tab === "create" && <CanvasNodePalette {...tools} />}
            {tab === "functions" && <CanvasNodePalette {...tools} functionsOnly />}
            {tab === "nodes" && <CanvasWorkspaceNodeListPanel nodes={nodes} config={config} results={results} query={query} deferredQuery={deferredQuery} selectedNodeIds={selectedNodeIds} onQueryChange={setQuery} onFocus={onFocus} />}
            {tab === "assets" && <CanvasWorkspaceAssetPanel onInsert={onInsertAssets} onManage={onAssets} onProjectAssets={onProjectAssets} />}
            {(tab === "tasks" || history) && (
                <>
                    {tasks.error ? (
                        <div role="alert" className="p-4">
                            任务加载失败。<Button onClick={() => void tasks.refetch()}>重试</Button>
                        </div>
                    ) : tasks.loading ? (
                        <p className="p-4">正在加载任务…</p>
                    ) : history ? (
                        <CanvasWorkspaceHistoryPanel tasks={tasks.allTasks} functionImageTaskIds={functionImageTaskIds} refreshing={tasks.refreshing} onRefresh={() => void tasks.refetch()} onCancelTask={onCancelTask} />
                    ) : (
                        <CanvasWorkspaceTaskPanel
                            tasks={history ? tasks.allTasks : tasks.tasks.filter((t) => t.status === "queued" || t.status === "running")}
                            functionImageTaskIds={functionImageTaskIds}
                            refreshing={tasks.refreshing}
                            onRefresh={() => void tasks.refetch()}
                            onCancelTask={onCancelTask}
                        />
                    )}
                </>
            )}
        </div>
    );
    const entryButton = ({ id, label, icon: Icon }: WorkspaceEntry) => (
        <button
            key={id}
            type="button"
            className="canvas-workspace-rail-button"
            title={open && tab === id ? `收起${label}` : `打开${label}`}
            aria-pressed={id === "functions" ? undefined : open && tab === id}
            aria-expanded={id === "functions" ? open && tab === id : undefined}
            aria-controls={open && tab === id ? "canvas-workspace-details" : undefined}
            onClick={(event) => {
                panelTrigger.current = event.currentTarget;
                if (open && tab === id) onClose();
                else {
                    setTab(id);
                    onOpen();
                }
            }}
        >
            <Icon aria-hidden />
            <span>{label}</span>
        </button>
    );
    return (
        <div
            className={`canvas-workspace-corner${open ? " is-expanded" : ""}`}
            style={{ ...canvasDockStyle(theme), background: undefined, boxShadow: undefined, "--canvas-workspace-base": theme.node.panel, "--canvas-workspace-outline": theme.toolbar.border } as CSSProperties}
            data-canvas-no-zoom
            onWheel={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
        >
            {heading}
            <div
                className="canvas-workspace-shell"
                onKeyDown={(event) => {
                    if (open && event.key === "Escape" && !event.defaultPrevented) {
                        event.stopPropagation();
                        closePanel();
                    }
                }}
            >
                <nav className="canvas-workspace-rail" aria-label="画布左侧菜单" data-canvas-wheel-scroll>
                    <div className="canvas-workspace-rail-items canvas-workspace-rail-functions" role="group" aria-label="功能节点库">
                        {entryButton(functionEntry)}
                    </div>
                    {!functionsOnly && (
                        <>
                            <div className="canvas-workspace-rail-items" role="group" aria-label="常用创作工具">
                                {shortcuts.map((command) => (
                                    <button
                                        key={command.id}
                                        type="button"
                                        className="canvas-workspace-rail-button"
                                        title={command.label}
                                        {...(tools.available.some((c) => c.id === command.id) ? tools.buttonProps(command) : { disabled: palette.disabled, onClick: command.onClick })}
                                    >
                                        {command.icon}
                                        <span>{command.label}</span>
                                    </button>
                                ))}
                                {entryButton(workspaceEntries[0])}
                            </div>
                            <span className="canvas-workspace-rail-divider" aria-hidden />
                            <div className="canvas-workspace-rail-items" role="group" aria-label="画布管理">
                                {workspaceEntries.slice(1).map(entryButton)}
                                {upload && (
                                    <button type="button" className="canvas-workspace-rail-button" title={upload.label} disabled={palette.disabled} onClick={upload.onClick}>
                                        {upload.icon}
                                        <span>{upload.label}</span>
                                    </button>
                                )}
                            </div>
                            <button
                                ref={toggleRef}
                                className="canvas-workspace-rail-button canvas-workspace-rail-toggle"
                                type="button"
                                onClick={(event) => {
                                    panelTrigger.current = event.currentTarget;
                                    if (open) onClose();
                                    else onOpen();
                                }}
                                aria-expanded={open}
                                aria-controls={open ? "canvas-workspace-details" : undefined}
                                aria-label={open ? "折叠面板" : "展开面板"}
                                title={open ? "收起面板，扩大画布" : "展开工作区面板"}
                            >
                                {open ? <PanelLeftClose /> : <PanelLeftOpen />}
                                <span>{open ? "收起" : "展开"}</span>
                            </button>
                        </>
                    )}
                </nav>
                {tools.feedback}
                {open ? (
                    <aside id="canvas-workspace-details" className="min-h-0 min-w-0 flex-1" aria-label={tab === "functions" ? "功能节点面板" : "画布工作区"}>
                        {content}
                    </aside>
                ) : null}
            </div>
        </div>
    );
}

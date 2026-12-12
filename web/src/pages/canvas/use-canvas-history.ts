import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";

import type { CanvasAppearance } from "@/lib/canvas/canvas-appearance";
import type { CanvasBackgroundMode, CanvasColorTheme } from "@/lib/canvas-theme";
import type { CanvasAssistantSession, CanvasConnection, CanvasNodeData, ContextMenuState } from "@/types/canvas";

export type CanvasHistorySnapshot = {
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    chatSessions: CanvasAssistantSession[];
    activeChatId: string | null;
    canvasAppearance: CanvasAppearance;
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;
};

type EntityChange<T> = {
    id: string;
    before?: T;
    after?: T;
};

type EntityPatch<T> = {
    changes: EntityChange<T>[];
    beforeOrder?: string[];
    afterOrder?: string[];
};

type ValuePatch<T> = {
    before: T;
    after: T;
};

// 一次画布内的明暗选择可以撤销，但不是项目同步字段。
type EditorHistorySnapshot = CanvasHistorySnapshot & { themeOverride: CanvasColorTheme | null };

type CanvasHistoryPatch = {
    nodes?: EntityPatch<CanvasNodeData>;
    connections?: EntityPatch<CanvasConnection>;
    chatSessions?: EntityPatch<CanvasAssistantSession>;
    activeChatId?: ValuePatch<string | null>;
    canvasAppearance?: ValuePatch<CanvasAppearance>;
    themeOverride?: ValuePatch<CanvasColorTheme | null>;
    backgroundMode?: ValuePatch<CanvasBackgroundMode>;
    showImageInfo?: ValuePatch<boolean>;
};

type UseCanvasHistoryOptions = CanvasHistorySnapshot & {
    themeOverride?: CanvasColorTheme | null;
    onApplyNodeHistory?: (before: CanvasNodeData[], after: CanvasNodeData[]) => void;
    onRetainNodeHistory?: (nodeIds: ReadonlySet<string>) => void;
    projectLoaded: boolean;
    restoreHistoryNodes?: (nodes: CanvasNodeData[]) => CanvasNodeData[];
    setNodes?: Dispatch<SetStateAction<CanvasNodeData[]>>;
    setConnections: Dispatch<SetStateAction<CanvasConnection[]>>;
    setChatSessions: Dispatch<SetStateAction<CanvasAssistantSession[]>>;
    setActiveChatId: Dispatch<SetStateAction<string | null>>;
    setCanvasAppearance?: (appearance: CanvasAppearance) => void;
    applyCanvasAppearance?: (appearance: CanvasAppearance) => void;
    setThemeOverride?: (theme: CanvasColorTheme | null) => void;
    setBackgroundMode: Dispatch<SetStateAction<CanvasBackgroundMode>>;
    setShowImageInfo: Dispatch<SetStateAction<boolean>>;
    setSelectedNodeIds: Dispatch<SetStateAction<Set<string>>>;
    setSelectedConnectionId: Dispatch<SetStateAction<string | null>>;
    setContextMenu: Dispatch<SetStateAction<ContextMenuState | null>>;
};

export function useCanvasHistory({
    onApplyNodeHistory,
    onRetainNodeHistory,
    projectLoaded,
    nodes,
    connections,
    chatSessions,
    activeChatId,
    canvasAppearance,
    themeOverride = null,
    backgroundMode,
    showImageInfo,
    restoreHistoryNodes,
    setNodes,
    setConnections,
    setChatSessions,
    setActiveChatId,
    setCanvasAppearance,
    applyCanvasAppearance,
    setThemeOverride,
    setBackgroundMode,
    setShowImageInfo,
    setSelectedNodeIds,
    setSelectedConnectionId,
    setContextMenu,
}: UseCanvasHistoryOptions) {
    const historyRef = useRef<{ past: CanvasHistoryPatch[]; future: CanvasHistoryPatch[] }>({ past: [], future: [] });
    const lastHistoryRef = useRef<EditorHistorySnapshot | null>(null);
    const historyCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const historyPausedRef = useRef(false);
    const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
    const themeOverrideRef = useRef(themeOverride);
    useLayoutEffect(() => {
        themeOverrideRef.current = themeOverride;
    }, [themeOverride]);

    const createHistorySnapshot = useCallback(
        (): EditorHistorySnapshot => ({ nodes, connections, chatSessions, activeChatId, canvasAppearance, themeOverride, backgroundMode, showImageInfo }),
        [activeChatId, backgroundMode, canvasAppearance, chatSessions, connections, nodes, showImageInfo, themeOverride],
    );

    const clearCommitTimer = useCallback(() => {
        if (!historyCommitTimerRef.current) return;
        clearTimeout(historyCommitTimerRef.current);
        historyCommitTimerRef.current = null;
    }, []);

    const retainNodeHistory = useCallback(() => {
        if (!onRetainNodeHistory) return;
        const nodeIds = new Set<string>();
        for (const patch of [...historyRef.current.past, ...historyRef.current.future]) {
            for (const change of patch.nodes?.changes || []) nodeIds.add(change.id);
        }
        onRetainNodeHistory(nodeIds);
    }, [onRetainNodeHistory]);

    const resetHistory = useCallback(
        (snapshot: CanvasHistorySnapshot) => {
            clearCommitTimer();
            historyRef.current = { past: [], future: [] };
            retainNodeHistory();
            lastHistoryRef.current = { ...snapshot, themeOverride: themeOverrideRef.current };
            historyPausedRef.current = false;
            setHistoryState({ canUndo: false, canRedo: false });
        },
        [clearCommitTimer, retainNodeHistory],
    );

    const applyHistorySnapshot = useCallback(
        (snapshot: EditorHistorySnapshot) => {
            clearCommitTimer();
            onApplyNodeHistory?.(lastHistoryRef.current?.nodes || [], snapshot.nodes);
            const restoredNodes = restoreHistoryNodes ? restoreHistoryNodes(snapshot.nodes) : (setNodes?.(snapshot.nodes), snapshot.nodes);
            lastHistoryRef.current = { ...snapshot, nodes: restoredNodes };
            (setCanvasAppearance ?? applyCanvasAppearance)?.(snapshot.canvasAppearance);
            setThemeOverride?.(snapshot.themeOverride);
            setConnections(snapshot.connections);
            setChatSessions(snapshot.chatSessions);
            setActiveChatId(snapshot.activeChatId);
            setBackgroundMode(snapshot.backgroundMode);
            setShowImageInfo(snapshot.showImageInfo);
            setSelectedNodeIds(new Set());
            setSelectedConnectionId(null);
            setContextMenu(null);
            setHistoryState({ canUndo: historyRef.current.past.length > 0, canRedo: historyRef.current.future.length > 0 });
        },
        [
            applyCanvasAppearance,
            clearCommitTimer,
            onApplyNodeHistory,
            restoreHistoryNodes,
            setCanvasAppearance,
            setNodes,
            setThemeOverride,
            setActiveChatId,
            setBackgroundMode,
            setChatSessions,
            setConnections,
            setContextMenu,
            setSelectedConnectionId,
            setSelectedNodeIds,
            setShowImageInfo,
        ],
    );

    const flushPendingHistory = useCallback(() => {
        if (!historyCommitTimerRef.current) return;
        clearCommitTimer();
        const previous = lastHistoryRef.current;
        if (!previous) return;
        const next = createHistorySnapshot();
        if (snapshotsShareReferences(previous, next)) return;
        const patch = createCanvasHistoryPatch(previous, next);
        lastHistoryRef.current = next;
        if (!patch) return;
        historyRef.current.past = [...historyRef.current.past.slice(-49), patch];
        historyRef.current.future = [];
        retainNodeHistory();
    }, [clearCommitTimer, createHistorySnapshot, retainNodeHistory]);

    const undoCanvas = useCallback(() => {
        if (historyPausedRef.current) return;
        flushPendingHistory();
        const patch = historyRef.current.past.pop();
        const current = lastHistoryRef.current;
        if (!patch || !current) return;
        historyRef.current.future.push(patch);
        applyHistorySnapshot(applyCanvasHistoryPatch(current, patch, "before"));
    }, [applyHistorySnapshot, flushPendingHistory]);

    const redoCanvas = useCallback(() => {
        if (historyPausedRef.current) return;
        flushPendingHistory();
        const patch = historyRef.current.future.pop();
        const current = lastHistoryRef.current;
        if (!patch || !current) return;
        historyRef.current.past.push(patch);
        applyHistorySnapshot(applyCanvasHistoryPatch(current, patch, "after"));
    }, [applyHistorySnapshot, flushPendingHistory]);

    const getHistoryCleanupContext = useCallback(() => ({ history: historyRef.current, lastHistory: lastHistoryRef.current }), []);

    useEffect(() => {
        if (!projectLoaded || historyPausedRef.current) return;
        const next = createHistorySnapshot();
        const previous = lastHistoryRef.current;
        if (!previous || snapshotsShareReferences(previous, next)) return;

        clearCommitTimer();
        const record = () => {
            const patch = createCanvasHistoryPatch(previous, next);
            historyCommitTimerRef.current = null;
            lastHistoryRef.current = next;
            if (!patch) return;
            historyRef.current.past = [...historyRef.current.past.slice(-49), patch];
            historyRef.current.future = [];
            retainNodeHistory();
            setHistoryState({ canUndo: true, canRedo: false });
        };
        // Node/connection insertions and removals are discrete commands. Never merge rapid structural edits
        // or leave a newly added node/connection outside the immediately available undo stack.
        if (previous.nodes.length !== next.nodes.length || previous.connections.length !== next.connections.length) record();
        else historyCommitTimerRef.current = setTimeout(record, 180);

        return clearCommitTimer;
    }, [clearCommitTimer, createHistorySnapshot, projectLoaded, retainNodeHistory]);

    useEffect(
        () => () => {
            clearCommitTimer();
            onRetainNodeHistory?.(new Set());
        },
        [clearCommitTimer, onRetainNodeHistory],
    );

    const commitHistoryNow = useCallback(() => {
        clearCommitTimer();
        const current = createHistorySnapshot();
        const last = lastHistoryRef.current;
        if (!last) {
            lastHistoryRef.current = current;
            return;
        }
        const patch = createCanvasHistoryPatch(last, current);
        lastHistoryRef.current = current;
        if (!patch) return;
        historyRef.current.past = [...historyRef.current.past.slice(-49), patch];
        historyRef.current.future = [];
        retainNodeHistory();
        setHistoryState({ canUndo: true, canRedo: false });
    }, [clearCommitTimer, createHistorySnapshot, retainNodeHistory]);

    return { getHistoryCleanupContext, historyPausedRef, historyState, redoCanvas, resetHistory, undoCanvas, commitHistoryNow };
}

function snapshotsShareReferences(before: EditorHistorySnapshot, after: EditorHistorySnapshot) {
    return (
        before.nodes === after.nodes &&
        before.connections === after.connections &&
        before.chatSessions === after.chatSessions &&
        before.activeChatId === after.activeChatId &&
        before.canvasAppearance === after.canvasAppearance &&
        before.themeOverride === after.themeOverride &&
        before.backgroundMode === after.backgroundMode &&
        before.showImageInfo === after.showImageInfo
    );
}

function createCanvasHistoryPatch(before: EditorHistorySnapshot, after: EditorHistorySnapshot): CanvasHistoryPatch | null {
    const patch: CanvasHistoryPatch = {};
    patch.nodes = createEntityPatch(before.nodes, after.nodes);
    patch.connections = createEntityPatch(before.connections, after.connections);
    patch.chatSessions = createEntityPatch(before.chatSessions, after.chatSessions);
    if (before.activeChatId !== after.activeChatId) patch.activeChatId = { before: before.activeChatId, after: after.activeChatId };
    if (before.canvasAppearance !== after.canvasAppearance) patch.canvasAppearance = { before: before.canvasAppearance, after: after.canvasAppearance };
    if (before.themeOverride !== after.themeOverride) patch.themeOverride = { before: before.themeOverride, after: after.themeOverride };
    if (before.backgroundMode !== after.backgroundMode) patch.backgroundMode = { before: before.backgroundMode, after: after.backgroundMode };
    if (before.showImageInfo !== after.showImageInfo) patch.showImageInfo = { before: before.showImageInfo, after: after.showImageInfo };
    return Object.values(patch).some(Boolean) ? patch : null;
}

function createEntityPatch<T extends { id: string }>(before: T[], after: T[]): EntityPatch<T> | undefined {
    const beforeById = new Map(before.map((item) => [item.id, item]));
    const afterById = new Map(after.map((item) => [item.id, item]));
    const ids = new Set([...beforeById.keys(), ...afterById.keys()]);
    const changes: EntityChange<T>[] = [];
    ids.forEach((id) => {
        const beforeItem = beforeById.get(id);
        const afterItem = afterById.get(id);
        if (beforeItem !== afterItem) changes.push({ id, before: beforeItem, after: afterItem });
    });

    const beforeOrder = before.map((item) => item.id);
    const afterOrder = after.map((item) => item.id);
    const orderChanged = beforeOrder.length !== afterOrder.length || beforeOrder.some((id, index) => id !== afterOrder[index]);
    if (!changes.length && !orderChanged) return undefined;
    return {
        changes,
        beforeOrder: orderChanged ? beforeOrder : undefined,
        afterOrder: orderChanged ? afterOrder : undefined,
    };
}

function applyCanvasHistoryPatch(snapshot: EditorHistorySnapshot, patch: CanvasHistoryPatch, side: "before" | "after"): EditorHistorySnapshot {
    return {
        nodes: patch.nodes ? applyEntityPatch(snapshot.nodes, patch.nodes, side) : snapshot.nodes,
        connections: patch.connections ? applyEntityPatch(snapshot.connections, patch.connections, side) : snapshot.connections,
        chatSessions: patch.chatSessions ? applyEntityPatch(snapshot.chatSessions, patch.chatSessions, side) : snapshot.chatSessions,
        activeChatId: patch.activeChatId ? patch.activeChatId[side] : snapshot.activeChatId,
        canvasAppearance: patch.canvasAppearance ? patch.canvasAppearance[side] : snapshot.canvasAppearance,
        themeOverride: patch.themeOverride ? patch.themeOverride[side] : snapshot.themeOverride,
        backgroundMode: patch.backgroundMode ? patch.backgroundMode[side] : snapshot.backgroundMode,
        showImageInfo: patch.showImageInfo ? patch.showImageInfo[side] : snapshot.showImageInfo,
    };
}

function applyEntityPatch<T extends { id: string }>(current: T[], patch: EntityPatch<T>, side: "before" | "after") {
    const byId = new Map(current.map((item) => [item.id, item]));
    patch.changes.forEach((change) => {
        const value = change[side];
        if (value) byId.set(change.id, value);
        else byId.delete(change.id);
    });

    // 成员增删时按补丁记录恢复精确顺序；仅内容变化时保留当前顺序，避免无意义数组抖动。
    const order = side === "before" ? patch.beforeOrder : patch.afterOrder;
    if (!order) return current.map((item) => byId.get(item.id)).filter((item): item is T => Boolean(item));
    return order.map((id) => byId.get(id)).filter((item): item is T => Boolean(item));
}

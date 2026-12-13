import { afterAll, afterEach, expect, test } from "bun:test";
import { isValidElement, type ReactElement } from "react";
import { Window } from "happy-dom";

import { hasOtherOpenDialog, isCanvasEditorPath, isEditableShortcutTarget, resolveWorkspaceShortcutGroups, shouldToggleWorkspaceShortcuts, WorkspaceShortcutsModal } from "@/components/layout/workspace-shortcuts-modal";
import { showUndoableToast, type UndoableNotificationApi } from "@/lib/undoable-toast";

const dom = new Window({ url: "http://localhost/" });
const originalGlobals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    Element: dom.Element,
    HTMLElement: dom.HTMLElement,
    HTMLInputElement: dom.HTMLInputElement,
    HTMLTextAreaElement: dom.HTMLTextAreaElement,
    HTMLSelectElement: dom.HTMLSelectElement,
    KeyboardEvent: dom.KeyboardEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
})) {
    originalGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}

afterEach(() => {
    document.body.innerHTML = "";
});

afterAll(() => {
    dom.happyDOM.abort();
    for (const [key, value] of originalGlobals) {
        if (value) Object.defineProperty(globalThis, key, value);
        else Reflect.deleteProperty(globalThis, key);
    }
});

test("resolveWorkspaceShortcutGroups highlights route-specific groups and orders active group first", () => {
    const studioGroups = resolveWorkspaceShortcutGroups("/studio/gallery");
    expect(studioGroups[0]?.id).toBe("studio");
    expect(studioGroups[0]?.active).toBe(true);
    expect(studioGroups.find((group) => group.id === "global")?.active).toBe(false);

    const replicationGroups = resolveWorkspaceShortcutGroups("/video-replication");
    expect(replicationGroups[0]?.id).toBe("timeline");
    expect(replicationGroups[0]?.active).toBe(true);

    const projectGroups = resolveWorkspaceShortcutGroups("/projects/proj-1/e/ep-1");
    expect(projectGroups[0]?.id).toBe("timeline");
    expect(projectGroups[0]?.active).toBe(true);

    const interiorGroups = resolveWorkspaceShortcutGroups("/interior/scene-1");
    expect(interiorGroups[0]?.id).toBe("interior");
    expect(interiorGroups[0]?.active).toBe(true);

    const canvasGroups = resolveWorkspaceShortcutGroups("/teams/team-a/canvas");
    expect(canvasGroups[0]?.id).toBe("canvas");
    expect(canvasGroups[0]?.active).toBe(true);
    expect(isCanvasEditorPath("/teams/team-a/canvas")).toBe(false);
    expect(isCanvasEditorPath("/teams/team-a/canvas/proj-1")).toBe(true);

    const homeGroups = resolveWorkspaceShortcutGroups("/create");
    expect(homeGroups[0]?.id).toBe("global");
    expect(homeGroups[0]?.active).toBe(true);
});

test("shortcut trigger filtering ignores editable fields, modifier combos, canvas editor, and open dialogs", () => {
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const select = document.createElement("select");
    const editableHost = document.createElement("div");
    editableHost.setAttribute("contenteditable", "true");
    const editableChild = document.createElement("span");
    editableHost.append(editableChild);
    const plainButton = document.createElement("button");
    document.body.append(input, textarea, select, editableHost, plainButton);

    expect(isEditableShortcutTarget(input)).toBe(true);
    expect(isEditableShortcutTarget(textarea)).toBe(true);
    expect(isEditableShortcutTarget(select)).toBe(true);
    expect(isEditableShortcutTarget(editableHost)).toBe(true);
    expect(isEditableShortcutTarget(editableChild)).toBe(true);
    expect(isEditableShortcutTarget(plainButton)).toBe(false);

    const baseEvent = {
        key: "?",
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        repeat: false,
        defaultPrevented: false,
        target: plainButton,
    };

    expect(shouldToggleWorkspaceShortcuts(baseEvent, { open: false, pathname: "/studio" })).toBe(true);
    expect(shouldToggleWorkspaceShortcuts({ ...baseEvent, target: input }, { open: false, pathname: "/studio" })).toBe(false);
    expect(shouldToggleWorkspaceShortcuts({ ...baseEvent, target: editableChild }, { open: false, pathname: "/studio" })).toBe(false);
    expect(shouldToggleWorkspaceShortcuts({ ...baseEvent, ctrlKey: true }, { open: false, pathname: "/studio" })).toBe(false);
    expect(shouldToggleWorkspaceShortcuts({ ...baseEvent, metaKey: true }, { open: false, pathname: "/studio" })).toBe(false);
    expect(shouldToggleWorkspaceShortcuts({ ...baseEvent, altKey: true }, { open: false, pathname: "/studio" })).toBe(false);
    expect(shouldToggleWorkspaceShortcuts({ ...baseEvent, defaultPrevented: true }, { open: false, pathname: "/studio" })).toBe(false);
    expect(shouldToggleWorkspaceShortcuts(baseEvent, { open: false, pathname: "/canvas/proj-1" })).toBe(false);
    expect(shouldToggleWorkspaceShortcuts(baseEvent, { open: false, pathname: "/canvas" })).toBe(true);

    const otherDialog = document.createElement("div");
    otherDialog.setAttribute("role", "dialog");
    document.body.append(otherDialog);
    expect(hasOtherOpenDialog()).toBe(true);
    expect(shouldToggleWorkspaceShortcuts(baseEvent, { open: false, pathname: "/studio" })).toBe(false);
    expect(shouldToggleWorkspaceShortcuts(baseEvent, { open: true, pathname: "/studio" })).toBe(true);
});

test("WorkspaceShortcutsModal toggles on ? key, closes on Escape, and exposes dialog semantics", async () => {
    const { act, createElement } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { MemoryRouter } = await import("react-router");

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    await act(async () => {
        root.render(createElement(MemoryRouter, { initialEntries: ["/studio"] }, createElement(WorkspaceShortcutsModal)));
    });

    expect(document.querySelector("[role='dialog'][aria-label='快捷键速查']")).toBeNull();

    const input = document.createElement("input");
    document.body.append(input);
    await act(async () => {
        input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "?", bubbles: true }));
    });
    expect(document.querySelector("[role='dialog'][aria-label='快捷键速查']")).toBeNull();

    await act(async () => {
        window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "?", shiftKey: true, bubbles: true }));
    });

    const dialog = document.querySelector("[role='dialog'][aria-label='快捷键速查']");
    expect(dialog).not.toBeNull();
    expect(dialog?.getAttribute("aria-modal")).toBe("true");
    expect(dialog?.querySelector("[data-shortcut-group='studio']")?.getAttribute("data-active-group")).toBe("true");
    expect(dialog?.textContent).toContain("工作台大图预览");
    expect(dialog?.textContent).toContain("全局通用");

    await act(async () => {
        window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.querySelector("[role='dialog'][aria-label='快捷键速查']")).toBeNull();

    await act(async () => {
        window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "?", bubbles: true }));
    });
    expect(document.querySelector("[role='dialog'][aria-label='快捷键速查']")).not.toBeNull();

    await act(async () => {
        window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "?", bubbles: true }));
    });
    expect(document.querySelector("[role='dialog'][aria-label='快捷键速查']")).toBeNull();

    await act(async () => {
        root.unmount();
    });
});

test("showUndoableToast runs onUndo once and destroys notification immediately", () => {
    const opened: Array<{ key?: unknown; title?: unknown; duration?: unknown; actions?: unknown }> = [];
    const destroyed: unknown[] = [];
    const api: UndoableNotificationApi = {
        open: (config) => {
            opened.push({ key: config.key, title: config.title, duration: config.duration, actions: config.actions });
        },
        destroy: (key) => {
            destroyed.push(key);
        },
    };

    let undoCount = 0;
    const handle = showUndoableToast({
        notificationApi: api,
        title: "已清空当前创作内容",
        description: "5 秒内可撤销还原。",
        onUndo: () => {
            undoCount += 1;
        },
    });

    expect(opened).toHaveLength(1);
    expect(opened[0]?.title).toBe("已清空当前创作内容");
    expect(opened[0]?.duration).toBe(5);
    expect(isValidElement(opened[0]?.actions)).toBe(true);

    const actionButton = opened[0]?.actions as ReactElement<{ onClick?: () => void }>;
    actionButton.props.onClick?.();
    actionButton.props.onClick?.();

    expect(undoCount).toBe(1);
    expect(destroyed).toEqual([handle.key]);
});

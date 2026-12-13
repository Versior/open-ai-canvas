import { App, Button, notification as staticNotification } from "antd";
import type { NotificationPlacement } from "antd/es/notification/interface";
import { RotateCcw } from "lucide-react";

export type UndoableNotificationApi = Pick<ReturnType<typeof App.useApp>["notification"], "open" | "destroy">;

export interface UndoableToastOptions {
    title: string;
    description?: string;
    durationSeconds?: number;
    undoLabel?: string;
    placement?: NotificationPlacement;
    onUndo: () => void | Promise<void>;
    /** 优先传入 App.useApp().notification 实例以继承当前主题上下文。 */
    notificationApi?: UndoableNotificationApi;
}

export interface UndoableToastHandle {
    key: string;
    close: () => void;
}

let undoableToastSequence = 0;

/** 轻破坏操作 5 秒可撤销 Toast：点击「撤销」立即执行回调并关闭通知，内置防重复点击。 */
export function showUndoableToast({ title, description, durationSeconds = 5, undoLabel = "撤销", placement = "bottomRight", onUndo, notificationApi }: UndoableToastOptions): UndoableToastHandle {
    const api: UndoableNotificationApi = notificationApi ?? staticNotification;
    const key = `undoable-toast-${++undoableToastSequence}`;
    let handled = false;

    const handleUndo = () => {
        if (handled) return;
        handled = true;
        api.destroy(key);
        void Promise.resolve(onUndo());
    };

    api.open({
        key,
        title,
        description,
        placement,
        duration: durationSeconds,
        showProgress: true,
        pauseOnHover: true,
        role: "status",
        actions: (
            <Button type="primary" size="small" icon={<RotateCcw className="size-3.5" />} onClick={handleUndo}>
                {undoLabel}
            </Button>
        ),
    });

    return {
        key,
        close: () => {
            handled = true;
            api.destroy(key);
        },
    };
}

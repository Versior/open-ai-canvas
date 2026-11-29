import { useLayoutEffect } from "react";
import { create } from "zustand";
import { useThemeStore, type ThemeName } from "@/stores/use-theme-store";

// 只有当前路由能临时覆盖工作台明暗；不向本机偏好或项目写入。
const useCanvasThemeOverride = create<{ theme: ThemeName | null }>(() => ({ theme: null }));

/** 编辑器卸载后自动恢复工作台的主题偏好；包括 body 上的 AntD 浮层。 */
export function useCanvasThemeScope(theme: ThemeName | null) {
    useLayoutEffect(() => {
        useCanvasThemeOverride.setState({ theme });
        return () => useCanvasThemeOverride.setState({ theme: null });
    }, [theme]);
}

export function useActiveTheme() {
    const workspaceTheme = useThemeStore((state) => state.theme);
    const override = useCanvasThemeOverride((state) => state.theme);
    return override ?? workspaceTheme;
}

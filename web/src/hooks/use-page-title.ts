import { useLayoutEffect } from "react";

import { useDocumentTitleStore } from "@/stores/use-document-title-store";

/** 同步当前独立路由页的浏览器标签页标题；卸载时清空，避免残留到下一页面。 */
export function usePageTitle(title: string) {
    useLayoutEffect(() => {
        useDocumentTitleStore.getState().setPageTitle(title);
    }, [title]);

    useLayoutEffect(() => () => useDocumentTitleStore.getState().setPageTitle(""), []);
}

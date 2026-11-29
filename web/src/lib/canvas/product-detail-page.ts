import { ECOMMERCE_DETAIL_PAGE_SET } from "@/lib/ecommerce/ecommerce-deliverables";
import { CanvasNodeType, type CanvasBatchTableData, type CanvasNodeData } from "@/types/canvas";

// 通用三屏模板：主视觉、使用场景、细节。原图未明确的参数、价格和认证不由模型推断。
export const detailPageSlots = ECOMMERCE_DETAIL_PAGE_SET.slots.filter((s) => ["detail-1", "detail-5", "detail-6"].includes(s.id)).map(({ id, title, duty }) => ({ id, title: title.split(" · ").at(-1)!, duty }));

export function createDetailPageDraft(input: CanvasNodeData): CanvasBatchTableData {
    if (input.type !== CanvasNodeType.Image || !input.metadata?.storageKey) throw new Error("请先连接一张已保存的商品原图");
    return { operation: "product", concurrency: 1, detailSourceKey: input.metadata.storageKey, productLock: "", rows: detailPageSlots.map((slot) => ({ id: slot.id, enabled: true, inputNodeIds: [input.id], prompt: slot.duty, cells: { headline: "" } })) };
}

export function detailPageInputMatches(table: CanvasBatchTableData | undefined, input: CanvasNodeData | undefined) {
    return Boolean(input?.type === CanvasNodeType.Image && input.metadata?.storageKey && table?.detailSourceKey === input.metadata.storageKey && table.rows.length && table.rows.every((r) => r.inputNodeIds.length === 1 && r.inputNodeIds[0] === input.id));
}

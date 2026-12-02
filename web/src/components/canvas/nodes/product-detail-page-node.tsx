import { Button, Input } from "antd";
import { Play } from "lucide-react";
import { FunctionCard, FunctionSource } from "./function-card";
import { createDetailPageDraft, detailPageInputMatches, detailPageSlots } from "@/lib/canvas/product-detail-page";
import { batchReceiptLabel, batchRowReceipt, failedBatchRow } from "@/lib/canvas/canvas-batch-receipt";
import { getActiveUserScope } from "@/lib/user-scope";
import { exportDetailPage } from "@/services/canvas-detail-page-export";
import { CanvasFileDownload } from "./canvas-file-download";
import { CanvasNodeType, type CanvasBatchRow, type CanvasBatchTableData, type CanvasNodeData } from "@/types/canvas";
import { CanvasFunctionGenerationSettings } from "../canvas-function-generation-settings";
import { useEffectiveConfig } from "@/stores/use-config-store";

type Props = {
    node: CanvasNodeData;
    inputs: CanvasNodeData[];
    nodeById: ReadonlyMap<string, CanvasNodeData>;
    readOnly?: boolean;
    onPatch?: (patch: Partial<CanvasBatchTableData>) => void;
    onRow?: (id: string, patch: Partial<CanvasBatchRow>) => void;
    onGenerate?: (ids: string[]) => void;
    onRetry?: (batchId: string, itemId: string) => void;
};

export function SharedProductDetailPage({ node }: { node: CanvasNodeData }) {
    const screens = node.metadata?.sharedDetailScreens || [];
    return (
        <FunctionCard tool={node.type} title="一键详情页" detail="只读预览" readOnly>
            {screens.length ? (
                <ol className="grid gap-2">
                    {screens.map((screen, i) => (
                        <li key={screen.id} className="rounded-lg border border-border p-3">
                            <span className="text-muted-foreground">
                                {String(i + 1).padStart(2, "0")} · {detailPageSlots.find((slot) => slot.id === screen.id)?.title}
                            </span>
                            <p className="mt-1 break-words">{screen.headline || "未设置标题"}</p>
                        </li>
                    ))}
                </ol>
            ) : (
                <p className="text-muted-foreground">暂无可展示的分屏。</p>
            )}
        </FunctionCard>
    );
}

export function ProductDetailPageNodeContent({ node, inputs, nodeById, readOnly, onPatch, onRow, onGenerate, onRetry }: Props) {
    const globalConfig = useEffectiveConfig();
    const storedTable = node.metadata?.batchTable;
    const input = inputs.length === 1 && inputs[0].type === CanvasNodeType.Image && inputs[0].metadata?.storageKey ? inputs[0] : undefined;
    const table = storedTable?.rows.length || !input ? storedTable : { ...storedTable, ...createDetailPageDraft(input) };
    const updateRow = (id: string, patch: Partial<CanvasBatchRow>) => {
        if (storedTable?.rows.length) onRow?.(id, patch);
        else if (table) onPatch?.({ ...table, rows: table.rows.map((row) => (row.id === id ? { ...row, ...patch } : row)) });
    };
    const current = detailPageInputMatches(table, input);
    const rows = (table?.rows || []).map((row, index) => {
        const title = detailPageSlots.find((s) => s.id === row.id)?.title || `第 ${index + 1} 屏`;
        const output = nodeById.get(row.outputNodeId || "");
        return { row, title, output, screen: batchRowReceipt(node, row, output) };
    });
    const started = rows.some(({ screen }) => screen.state !== "draft");
    const chosen = rows.filter(({ row, screen }) => screen.state === "draft" && row.enabled);
    const canGenerate = current && !!table?.productLock?.trim() && chosen.length > 0 && chosen.every(({ row }) => row.prompt.trim());
    const ready = rows.flatMap(({ row, screen, output, title }) => (screen.state === "done" && output?.metadata?.storageKey ? [{ id: row.id, title, headline: row.cells?.headline || "", storageKey: output.metadata.storageKey }] : []));
    const complete = current && detailPageSlots.length === ready.length && detailPageSlots.every((slot, i) => ready[i].id === slot.id);
    const generationSettings = table?.generationSettings || {};
    return (
        <FunctionCard
            tool={node.type}
            title="一键详情页"
            detail="三屏编排 · 750 px 商品长图"
            actions={
                !readOnly &&
                !!rows.length && (
                    <>
                        <CanvasFileDownload
                            key={JSON.stringify([getActiveUserScope(), node.id, input?.metadata?.storageKey, complete, ready])}
                            disabled={!complete}
                            label="下载详情页 ZIP"
                            makeFile={(signal) => exportDetailPage(ready, signal)}
                            filename={`${node.title || "画布"}.zip`}
                        />
                        {chosen.length > 0 && (
                            <Button type="primary" icon={<Play className="size-3.5" />} disabled={!canGenerate} onClick={() => onGenerate?.(chosen.map(({ row }) => row.id))}>
                                生成 {chosen.length} 屏
                            </Button>
                        )}
                    </>
                )
            }
        >
            <CanvasFunctionGenerationSettings
                config={globalConfig}
                values={generationSettings}
                referenceCount={1}
                orderReferenceCounts={current ? Array(chosen.length).fill(1) : undefined}
                oneImagePerRow
                showCount={false}
                disabled={readOnly}
                cameraControl={generationSettings.cameraControl}
                onCameraControlChange={(cameraControl) => onPatch?.({ generationSettings: { cameraControl } })}
                onChange={(patch) => onPatch?.({ generationSettings: patch })}
            />
            {!rows.length ? (
                <>
                    <FunctionSource label="商品原图" alt="详情页商品预览" input={input} empty="请接入一张已保存的商品原图" />
                    <ol className="canvas-function-sheet" aria-label="分屏顺序">
                        {detailPageSlots.map((slot, index) => (
                            <li key={slot.id}>
                                <span>{String(index + 1).padStart(2, "0")}</span>
                                {slot.title}
                            </li>
                        ))}
                    </ol>
                </>
            ) : (
                <>
                    {!current && !readOnly && <p role="status">商品原图已断开或换版。请恢复原图；新商品请另建详情页，不会覆盖这套草稿。</p>}
                    <label className="grid gap-1 font-medium" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                        已核实的商品事实
                        <Input.TextArea
                            aria-label="已核实的商品事实"
                            placeholder="如：实拍款号、可见结构。未核实的价格、认证不要填。"
                            rows={2}
                            maxLength={1200}
                            disabled={readOnly || started}
                            value={table?.productLock || ""}
                            onChange={(e) => onPatch?.({ ...(storedTable?.rows.length ? {} : table), productLock: e.target.value })}
                        />
                    </label>
                    <div className="grid gap-2" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
                        {rows.map(({ row, screen, title }, i) => (
                            <div key={row.id} className="space-y-1.5 rounded-lg border border-border px-3 py-2">
                                <div className="flex items-center gap-2">
                                    <label className="flex items-center gap-2 font-medium">
                                        <input
                                            type="checkbox"
                                            className="accent-primary"
                                            disabled={readOnly || !current || (screen.state !== "draft" && screen.state !== "retry")}
                                            checked={row.enabled}
                                            onChange={(e) => updateRow(row.id, { enabled: e.target.checked })}
                                        />
                                        {String(i + 1).padStart(2, "0")} · {title}
                                    </label>
                                    <span className="ml-auto text-muted-foreground">{batchReceiptLabel[screen.state]}</span>
                                </div>
                                <Input
                                    size="small"
                                    aria-label={`${title}本地标题`}
                                    placeholder="可选标题 · 导出时本地排字"
                                    maxLength={60}
                                    readOnly={readOnly}
                                    value={row.cells?.headline || ""}
                                    onChange={(e) => updateRow(row.id, { cells: { ...row.cells, headline: e.target.value } })}
                                />
                                <details className="text-muted-foreground">
                                    <summary className="cursor-pointer">画面说明</summary>
                                    <Input.TextArea aria-label={`${title}画面说明`} rows={2} maxLength={600} readOnly={readOnly || screen.state !== "draft"} value={row.prompt} onChange={(e) => updateRow(row.id, { prompt: e.target.value })} />
                                </details>
                                {screen.state === "retry" && !readOnly && (
                                    <Button size="small" disabled={!row.enabled || !current} onClick={() => onRetry?.(screen.batchId, screen.itemId)}>
                                        重试此屏（原参数）
                                    </Button>
                                )}
                                {!readOnly && failedBatchRow(node, row, nodeById) && (
                                    <Button size="small" disabled={!current} onClick={() => onGenerate?.([row.id])}>
                                        更换模型
                                    </Button>
                                )}
                            </div>
                        ))}
                    </div>
                    <p className="text-muted-foreground">每屏一张。三屏齐备后可改标题、重新导出，无需再生成。</p>
                </>
            )}
        </FunctionCard>
    );
}

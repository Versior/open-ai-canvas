import { useRef, useState } from "react";
import { Input } from "antd";
import { AppModal } from "@/components/ui/product/app-modal";

export function ImageDefaultCustomOutput({ disabled }: { disabled?: boolean }) {
    const [draft, setDraft] = useState<{ width: string; height: string } | null>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    return (
        <>
            <button ref={trigger} type="button" disabled={disabled} aria-haspopup="dialog" aria-expanded={Boolean(draft)} onClick={() => setDraft({ width: "", height: "" })}>
                自定义尺寸
            </button>
            <AppModal open={Boolean(draft)} title="自定义尺寸" okText="应用尺寸" cancelText="取消" onOk={() => setDraft(null)} onCancel={() => setDraft(null)} afterClose={() => trigger.current?.focus({ preventScroll: true })}>
                {draft ? (
                    <div>
                        <label>
                            <span>宽度（px）</span>
                            <Input value={draft.width} onChange={(event) => setDraft({ ...draft, width: event.target.value })} />
                        </label>
                        <label>
                            <span>高度（px）</span>
                            <Input value={draft.height} onChange={(event) => setDraft({ ...draft, height: event.target.value })} />
                        </label>
                    </div>
                ) : null}
            </AppModal>
        </>
    );
}

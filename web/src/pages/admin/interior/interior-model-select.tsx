import { Alert, Select } from "antd";
import { useMemo } from "react";
import type { InteriorModelRef } from "@/services/api/interior";
import { useEffectiveConfig } from "@/stores/use-config-store";
import { ModelPicker } from "@/components/model-picker";
import { interiorImageModelOptions, interiorModelRef, interiorModelValue, sameInteriorModel } from "@/pages/interior/interior-models";

function staleValue(ref: InteriorModelRef) {
    return `stale:${ref.logicalModelId || ref.channelId || ""}:${ref.model}`;
}

/** 系统图片模型的选择框。已保存但目录里找不到的模型标成失效，保存前提醒管理员换掉。 */
function useModelOptions(saved: InteriorModelRef[]) {
    const config = useEffectiveConfig();
    return useMemo(() => {
        const options = interiorImageModelOptions(config).map((item) => ({ value: item.value, label: item.ref.label || item.ref.model, ref: item.ref }));
        for (const ref of saved) {
            if (!options.some((option) => sameInteriorModel(option.ref, ref))) options.push({ value: staleValue(ref), label: `${ref.label || ref.model}（已不在模型目录）`, ref });
        }
        return options;
    }, [config, saved]);
}

export function InteriorModelSelect({ value, onChange, placeholder = "不指定" }: { value?: InteriorModelRef; onChange: (value: InteriorModelRef | undefined) => void; placeholder?: string }) {
    const config = useEffectiveConfig();
    const selected = interiorModelValue(config, value);
    const stale = Boolean(value && !selected);
    return (
        <div className="itd-admin-model-select">
            {stale ? <Alert type="warning" showIcon message={`已保存模型不可用：${value?.label || value?.model || "未命名模型"}`} description="它仍会随配置保存，重新选择后才会恢复使用。" /> : null}
            <div className="itd-admin-model-picker-row">
                <ModelPicker
                    config={config}
                    capability="image"
                    value={selected || undefined}
                    onChange={(next) => onChange(interiorModelRef(config, next) || undefined)}
                    fullWidth
                    placeholder={placeholder}
                    showSelectedPrice={false}
                    showOptionPrices={false}
                />
                {selected ? (
                    <button type="button" className="itd-admin-model-clear" aria-label="清除已选模型" onClick={() => onChange(undefined)}>
                        清除
                    </button>
                ) : null}
            </div>
        </div>
    );
}

export function InteriorModelMultiSelect({ value, onChange }: { value: InteriorModelRef[]; onChange: (value: InteriorModelRef[]) => void }) {
    const options = useModelOptions(value);
    const selected = value.map((ref) => options.find((option) => sameInteriorModel(option.ref, ref))?.value).filter((item): item is string => Boolean(item));
    return (
        <Select
            mode="multiple"
            allowClear
            optionFilterProp="label"
            value={selected}
            placeholder="不限制（用户可选全部系统图片模型）"
            options={options.map(({ value: optionValue, label }) => ({ value: optionValue, label }))}
            onChange={(next: string[]) => onChange(next.map((item) => options.find((option) => option.value === item)?.ref).filter((ref): ref is InteriorModelRef => Boolean(ref)))}
        />
    );
}

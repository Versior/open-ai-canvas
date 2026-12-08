import { Button, Input } from "antd";
import { RotateCw, Undo2 } from "lucide-react";
import { ECOMMERCE_STUDIO_CAPABILITIES } from "@/lib/ecommerce/ecommerce-capabilities";
import { AdminCallout, AdminSwitch } from "../ui/controls";

/** 电商生图台的能力：「商品档案」看图识别商品事实并写卖点与文案；「出图策划」按商品排详情页、主图套图和单张图的每一张。 */
export type StudioCapability = (typeof ECOMMERCE_STUDIO_CAPABILITIES)[number];
export const DOSSIER = ECOMMERCE_STUDIO_CAPABILITIES[0];
export const DETAIL_PLAN = ECOMMERCE_STUDIO_CAPABILITIES[1];
export const DOSSIER_DEFAULT_KEY = `cap:${DOSSIER.id}`;
export function studioCapabilityDefaultKey(capability: StudioCapability) {
    return `cap:${capability.id}`;
}
const PROMPT_MAX = 20000;
type CapabilityValue = { enabled: boolean; directorPrompt: string };

/**
 * 生图台能力的页签：开放开关和分析指令。
 * 用普通函数渲染而不是组件，开关、输入框和按钮留在设置页的元素树里，设置页的测试能直接找到。
 */
export function renderStudioCapabilityPanel({
    capability,
    value,
    defaultText,
    defaultsLoading,
    defaultsError,
    disabled,
    onChange,
    onRetryDefaults,
}: {
    capability: StudioCapability;
    value: CapabilityValue;
    defaultText: string;
    defaultsLoading: boolean;
    defaultsError: string;
    disabled: boolean;
    onChange: (change: Partial<CapabilityValue>) => void;
    onRetryDefaults: () => void;
}) {
    const custom = Boolean(value.directorPrompt);
    const text = value.directorPrompt || defaultText;
    const promptId = `ecm-${capability.id}-prompt`;
    const handlePromptChange = (nextValue: string) => {
        // 与内置默认一致或清空时回到默认（空串），不固化多余覆盖。
        const normalized = defaultText && nextValue.trim() === defaultText.trim() ? "" : nextValue;
        onChange({ directorPrompt: normalized });
    };
    return (
        <div className="ecm-card ecm-dossier">
            <section className="ecm-dossier-switch">
                <div>
                    <strong>{capability.name} · 开放使用</strong>
                    <p>{capability.description}</p>
                </div>
                <AdminSwitch aria-label={capability.name + "开放使用"} disabled={disabled} checked={value.enabled} onChange={(enabled) => onChange({ enabled })} />
            </section>
            <section className="ecm-dossier-prompt">
                <div className="ecm-field-head">
                    <label htmlFor={promptId}>{capability.name}指令</label>
                    <span className="ecm-field-count">
                        {text.length.toLocaleString()} / {PROMPT_MAX.toLocaleString()} 字
                    </span>
                    {custom ? (
                        <Button type="text" size="small" icon={<Undo2 className="size-3.5" />} disabled={disabled} onClick={() => onChange({ directorPrompt: "" })}>
                            恢复内置默认
                        </Button>
                    ) : null}
                </div>
                {defaultsError ? (
                    <AdminCallout
                        tone="warning"
                        title="内置指令没有读到"
                        action={
                            <Button size="small" icon={<RotateCw className="size-3.5" />} loading={defaultsLoading} onClick={() => void onRetryDefaults()}>
                                重试读取默认指令
                            </Button>
                        }
                    >
                        {defaultsError}
                    </AdminCallout>
                ) : null}
                <Input.TextArea
                    id={promptId}
                    className="ecm-dossier-textarea"
                    aria-label={capability.name + "私有分析指令"}
                    disabled={disabled || (!value.directorPrompt && !defaultText)}
                    autoSize={{ minRows: 6, maxRows: 20 }}
                    maxLength={PROMPT_MAX}
                    value={text}
                    placeholder={defaultsLoading ? "正在读取内置指令…" : "内置指令未读取成功，请点击上方重试"}
                    onChange={(event) => handlePromptChange(event.target.value)}
                />
                <p className="ecm-hint">{capability.id === "detail-plan" ? "留空则使用服务端内置策划指令；填写自定义内容后将在生图台策划阶段生效。" : "用于商品图识别与策划前提问；清空或还原为默认文本后自动沿用内置指令。"}</p>
            </section>
        </div>
    );
}

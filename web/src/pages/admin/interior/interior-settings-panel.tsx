import { App, Button, Form, InputNumber, Skeleton } from "antd";
import { RefreshCw, Save, SlidersHorizontal } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { SettingsSectionCard } from "@/pages/admin/components/admin-ui";
import { AdminCallout, AdminSelect, AdminSwitch } from "@/pages/admin/ui/controls";
import { getAdminInteriorSettings, saveAdminInteriorSettings, type InteriorSettings, type InteriorSurface } from "@/services/api/interior";

type SettingsForm = { defaultSurface: InteriorSurface; allowSurfaceSwitch: boolean; maxStylesPerRun: number; maxCountPerStyle: number };
const limitRules = [{ required: true, type: "integer" as const, min: 1, max: 4, message: "请输入 1 至 4 的整数" }];

function settingsFields({ defaultSurface, allowSurfaceSwitch, maxStylesPerRun, maxCountPerStyle }: InteriorSettings): SettingsForm {
    return { defaultSurface, allowSurfaceSwitch, maxStylesPerRun, maxCountPerStyle };
}

function errorText(error: unknown, fallback: string) {
    return error instanceof Error && error.message ? error.message : fallback;
}

/** 室内设计模式设置：控制前台默认交互模式、是否允许切换，以及单次风格对比和出图张数上限。 */
export function InteriorSettingsPanel() {
    const { message } = App.useApp();
    const [form] = Form.useForm<SettingsForm>();
    const [loading, setLoading] = useState(true);
    const [ready, setReady] = useState(false);
    const [error, setError] = useState("");
    const [saving, setSaving] = useState(false);
    const pending = useRef(false);
    const busy = loading || saving;

    const reload = useCallback(async () => {
        if (pending.current) return;
        pending.current = true;
        setLoading(true);
        try {
            const settings = await getAdminInteriorSettings();
            form.setFieldsValue(settingsFields(settings));
            setError("");
            setReady(true);
        } catch (cause) {
            setError(errorText(cause, "读取室内设计配置失败"));
        } finally {
            pending.current = false;
            setLoading(false);
        }
    }, [form]);

    useEffect(() => {
        void reload();
    }, [reload]);

    const save = async (values: SettingsForm) => {
        if (!ready || pending.current) return;
        pending.current = true;
        setSaving(true);
        try {
            const saved = await saveAdminInteriorSettings(values);
            form.setFieldsValue(settingsFields(saved));
            setError("");
            message.success("室内设计模式设置已保存");
        } catch (cause) {
            message.error(errorText(cause, "保存失败"));
        } finally {
            pending.current = false;
            setSaving(false);
        }
    };

    return (
        <div className="itd-admin-panel is-settings">
            {error ? (
                <AdminCallout
                    tone="error"
                    action={
                        <Button size="small" icon={<RefreshCw className="size-3.5" />} loading={loading} disabled={busy} onClick={() => void reload()}>
                            重新加载
                        </Button>
                    }
                >
                    {error}
                </AdminCallout>
            ) : null}

            {!ready && loading ? <Skeleton active paragraph={{ rows: 5 }} /> : null}
            <Form<SettingsForm> form={form} layout="vertical" className="itd-admin-form" disabled={busy} onFinish={(values) => void save(values)}>
                {ready && (
                    <SettingsSectionCard
                        icon={<SlidersHorizontal className="size-4" />}
                        title="交互模式与出图限额"
                        description="控制前台默认打开的交互界面以及每次出图的并发规模。"
                        footer={
                            <>
                                <span className="itd-admin-muted">出图计费按模型在「渠道与模型」里的单价结算。</span>
                                <div className="itd-admin-form-actions">
                                    <Button icon={<RefreshCw className="size-3.5" />} loading={loading} disabled={busy} onClick={() => void reload()}>
                                        重新读取
                                    </Button>
                                    <Button type="primary" htmlType="submit" icon={<Save className="size-3.5" />} loading={saving} disabled={busy}>
                                        保存设置
                                    </Button>
                                </div>
                            </>
                        }
                    >
                        <div className="itd-admin-grid">
                            <Form.Item name="defaultSurface" label="默认交互模式" extra="快速出图仅保留核心操作；专业模式开放模型、比例、画质及全部专业参数。">
                                <AdminSelect<InteriorSurface>
                                    disabled={busy}
                                    ariaLabel="默认交互模式"
                                    appearance="field"
                                    options={[
                                        { value: "quick", label: "快速出图" },
                                        { value: "pro", label: "专业模式" },
                                    ]}
                                />
                            </Form.Item>
                            <Form.Item name="allowSurfaceSwitch" label="允许用户切换交互模式" valuePropName="checked" extra="关闭后前台严格锁定为默认交互模式，且按出图方式的「面向」隔离可选列表。">
                                <AdminSwitch aria-label="允许用户切换交互模式" />
                            </Form.Item>
                            <Form.Item name="maxStylesPerRun" label="单次最多对比风格数" rules={limitRules} extra="每个风格单独建立出图任务并分别计费（1–4）。">
                                <InputNumber min={1} max={4} />
                            </Form.Item>
                            <Form.Item name="maxCountPerStyle" label="单风格最多出图张数" rules={limitRules} extra="若具体出图方式上限更小，以出图方式配置为准（1–4）。">
                                <InputNumber min={1} max={4} />
                            </Form.Item>
                        </div>
                    </SettingsSectionCard>
                )}
            </Form>
        </div>
    );
}

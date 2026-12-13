import { App, AutoComplete, Button, Form, Input, InputNumber, Space, Tag } from "antd";
import { Plus, RefreshCw, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AdminSearchInput } from "@/pages/admin/components/admin-search-input";
import { AdminDataTable, AdminRowActions, AdminTableEmpty } from "@/pages/admin/components/admin-ui";
import { AdminCallout, AdminSegmented, AdminSwitch } from "@/pages/admin/ui/controls";
import { AdminModal } from "@/pages/admin/ui/overlays";
import { ApiError } from "@/services/api/request";
import { INTERIOR_VERSION_CONFLICT, interiorPresetInput, listAdminInteriorPresets, saveAdminInteriorPreset, type InteriorPreset, type InteriorPresetInput, type InteriorPresetType } from "@/services/api/interior";
import { InteriorCoverUpload, type InteriorCover } from "./interior-cover-upload";

type PresetForm = { key: string; groupName: string; name: string; summary: string; prompt: string; sortOrder: number; enabled: boolean };

const COPY: Record<InteriorPresetType, { noun: string; promptLabel: string; promptHelp: string }> = {
    style: {
        noun: "风格",
        promptLabel: "风格要点（注入 {{style_prompt}}）",
        promptHelp: "例如：以白色、浅灰为主；平板无把手柜门；哑光墙面，浅色木地板；软装少而精。",
    },
    room: {
        noun: "空间",
        promptLabel: "空间要点（注入 {{room_prompt}}）",
        promptHelp: "例如：客厅需要有沙发、茶几、电视墙或背景墙，留出通往其他房间的通道。",
    },
};

function errorText(error: unknown, fallback: string) {
    return error instanceof Error && error.message ? error.message : fallback;
}

function formValues(preset?: InteriorPreset): PresetForm {
    return {
        key: preset?.key || "",
        groupName: preset?.groupName || "",
        name: preset?.name || "",
        summary: preset?.summary || "",
        prompt: preset?.prompt || "",
        sortOrder: preset?.sortOrder || 0,
        enabled: preset?.enabled ?? true,
    };
}

export function InteriorPresetsPanel({ type, onTypeChange }: { type: InteriorPresetType; onTypeChange?: (next: InteriorPresetType) => void }) {
    const { message } = App.useApp();
    const copy = COPY[type];
    const [presets, setPresets] = useState<InteriorPreset[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [editing, setEditing] = useState<{ preset?: InteriorPreset; cover: InteriorCover } | null>(null);
    const [coverUploading, setCoverUploading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [toggling, setToggling] = useState("");
    const [query, setQuery] = useState("");
    const [form] = Form.useForm<PresetForm>();

    const reload = useCallback(async () => {
        setLoading(true);
        try {
            setPresets(await listAdminInteriorPresets(type));
            setError("");
        } catch (cause) {
            setError(errorText(cause, `读取${COPY[type].noun}失败`));
        } finally {
            setLoading(false);
        }
    }, [type]);

    useEffect(() => {
        setQuery("");
        void reload();
    }, [reload]);

    const groups = useMemo(() => [...new Set(presets.map((item) => item.groupName).filter(Boolean))].map((value) => ({ value, label: value })), [presets]);
    const visible = useMemo(() => {
        const text = query.trim().toLowerCase();
        if (!text) return presets;
        return presets.filter((item) => `${item.name} ${item.key} ${item.groupName} ${item.summary}`.toLowerCase().includes(text));
    }, [presets, query]);

    const open = (preset?: InteriorPreset) => {
        form.resetFields();
        form.setFieldsValue(formValues(preset));
        setEditing({
            preset,
            cover: { resourceId: preset?.coverResourceId || "", ...(preset?.coverUrl ? { url: preset.coverUrl } : {}) },
        });
    };

    const saveFailed = (cause: unknown) => {
        if (cause instanceof ApiError && cause.reason === INTERIOR_VERSION_CONFLICT) {
            message.error("这条配置已被其他管理员修改，已刷新列表，请重新编辑");
            void reload();
            return;
        }
        message.error(errorText(cause, "保存失败"));
    };

    const save = async () => {
        if (!editing) return;
        const values = await form.validateFields().catch(() => null);
        if (!values) return;
        const input: InteriorPresetInput = {
            type,
            key: values.key.trim(),
            groupName: (values.groupName || "").trim(),
            name: values.name.trim(),
            summary: type === "style" ? (values.summary || "").trim() : editing.preset?.summary || "",
            coverResourceId: type === "style" ? editing.cover.resourceId : editing.preset?.coverResourceId || "",
            prompt: (values.prompt || "").trim(),
            tags: editing.preset?.tags || [],
            sortOrder: values.sortOrder || 0,
            enabled: values.enabled,
            version: editing.preset?.version || 0,
        };
        setSaving(true);
        try {
            await saveAdminInteriorPreset(editing.preset?.id, input);
            message.success("已保存");
            setEditing(null);
            await reload();
        } catch (cause) {
            saveFailed(cause);
        } finally {
            setSaving(false);
        }
    };

    const toggle = async (preset: InteriorPreset, enabled: boolean) => {
        setToggling(preset.id);
        try {
            await saveAdminInteriorPreset(preset.id, interiorPresetInput(preset, { enabled }));
            await reload();
        } catch (cause) {
            saveFailed(cause);
        } finally {
            setToggling("");
        }
    };

    return (
        <div className="itd-admin-panel">
            {error ? (
                <AdminCallout
                    tone="error"
                    action={
                        <Button size="small" onClick={() => void reload()}>
                            重新加载
                        </Button>
                    }
                >
                    {error}
                </AdminCallout>
            ) : null}

            <AdminDataTable<InteriorPreset>
                toolbar={
                    <div className="itd-admin-presets-toolbar">
                        {onTypeChange ? (
                            <AdminSegmented<InteriorPresetType>
                                ariaLabel="切换风格或空间预设"
                                value={type}
                                onChange={onTypeChange}
                                options={[
                                    { value: "style", label: "装修风格" },
                                    { value: "room", label: "空间类型" },
                                ]}
                            />
                        ) : null}
                        <AdminSearchInput allowClear prefix={<Search className="size-4" />} aria-label={`搜索${copy.noun}`} placeholder={`搜索${copy.noun}名称、标识或分组`} value={query} onValueChange={setQuery} />
                    </div>
                }
                toolbarActive={Boolean(query.trim())}
                onReset={() => setQuery("")}
                trailing={
                    <Space>
                        <Button icon={<RefreshCw className="size-3.5" />} loading={loading} onClick={() => void reload()}>
                            刷新
                        </Button>
                        <Button type="primary" icon={<Plus className="size-3.5" />} onClick={() => open()}>
                            新增{copy.noun}
                        </Button>
                    </Space>
                }
                table={{
                    rowKey: "id",
                    loading,
                    dataSource: visible,
                    pagination: { pageSize: 50, showSizeChanger: false, hideOnSinglePage: true },
                    scroll: { x: 760 },
                    columns: [
                        {
                            title: copy.noun,
                            key: "name",
                            render: (_, preset) => (
                                <div className="itd-admin-cell">
                                    <div className="itd-admin-name-row">
                                        <strong>{preset.name}</strong>
                                        {preset.builtin ? <Tag>内置</Tag> : null}
                                    </div>
                                    <small>{(type === "style" ? preset.summary : "") || preset.key}</small>
                                </div>
                            ),
                        },
                        { title: "分组", dataIndex: "groupName", width: 112 },
                        {
                            title: "提示词片段",
                            key: "prompt",
                            ellipsis: true,
                            render: (_, preset) => <span className="itd-admin-muted">{preset.prompt || "—"}</span>,
                        },
                        { title: "排序", dataIndex: "sortOrder", width: 72 },
                        {
                            title: "开放",
                            key: "enabled",
                            width: 76,
                            render: (_, preset) => <AdminSwitch size="sm" checked={preset.enabled} loading={toggling === preset.id} onChange={(checked) => void toggle(preset, checked)} aria-label={`开放${preset.name}`} />,
                        },
                        {
                            title: "操作",
                            key: "actions",
                            width: 84,
                            render: (_, preset) => <AdminRowActions primary={{ label: "编辑", onClick: () => open(preset) }} actions={[]} />,
                        },
                    ],
                }}
                empty={query.trim() ? <AdminTableEmpty filtered /> : <AdminTableEmpty title={`暂无${copy.noun}`} />}
            />

            <AdminModal
                open={Boolean(editing)}
                title={editing?.preset ? `编辑${copy.noun} · ${editing.preset.name}` : `新增${copy.noun}`}
                width={640}
                okText={coverUploading ? "等待封面上传" : "保存"}
                okButtonProps={{ disabled: coverUploading }}
                cancelText="取消"
                confirmLoading={saving}
                onOk={() => void save()}
                onCancel={() => !coverUploading && setEditing(null)}
                cancelButtonProps={{ disabled: coverUploading }}
                closable={!coverUploading}
                mask={{ closable: !coverUploading }}
                keyboard={!coverUploading}
                forceRender
                destroyOnHidden={false}
            >
                <Form<PresetForm> form={form} layout="vertical" className="itd-admin-form">
                    <div className="itd-admin-grid">
                        <Form.Item name="name" label="名称" rules={[{ required: true, message: "请填写名称" }]}>
                            <Input maxLength={120} />
                        </Form.Item>
                        <Form.Item name="key" label="标识" tooltip="小写字母、数字和短横线，保存后不可修改" rules={[{ required: true, pattern: /^[a-z0-9][a-z0-9-]{0,62}$/, message: "只能用小写字母、数字和短横线" }]}>
                            <Input maxLength={63} disabled={Boolean(editing?.preset)} />
                        </Form.Item>
                        <Form.Item name="groupName" label="前台分组">
                            <AutoComplete allowClear options={groups} placeholder={type === "style" ? "例如：现代、东方、复古" : "例如：住宅、商业"} filterOption={(input, option) => String(option?.value || "").includes(input)} />
                        </Form.Item>
                        <Form.Item name="sortOrder" label="排序">
                            <InputNumber min={0} max={100000} />
                        </Form.Item>
                    </div>

                    {type === "style" ? (
                        <>
                            <Form.Item name="summary" label="风格简介" extra="用于前台悬停提示与 3D 风格参考说明。">
                                <Input maxLength={240} />
                            </Form.Item>
                            <Form.Item label="风格封面" extra="展示在前台效果图风格按钮上，建议使用代表效果图。">
                                <InteriorCoverUpload value={editing?.cover || { resourceId: "" }} disabled={saving} onUploadingChange={setCoverUploading} onChange={(cover) => setEditing((current) => (current ? { ...current, cover } : current))} />
                            </Form.Item>
                        </>
                    ) : null}

                    <Form.Item name="prompt" label={copy.promptLabel} extra={copy.promptHelp} rules={type === "style" ? [{ required: true, message: "风格必须填写提示词片段" }] : []}>
                        <Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={2000} showCount />
                    </Form.Item>

                    <Form.Item name="enabled" label="对用户开放" valuePropName="checked">
                        <AdminSwitch />
                    </Form.Item>
                </Form>
            </AdminModal>
        </div>
    );
}

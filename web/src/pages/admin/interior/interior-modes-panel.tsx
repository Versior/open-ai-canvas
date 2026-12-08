import { App, Button, Form, Input, InputNumber, Select, Space, Tag } from "antd";
import { Plus, RefreshCw, Search, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AdminSearchInput } from "@/pages/admin/components/admin-search-input";
import { AdminDataTable, AdminRowActions, AdminStatusBadge, AdminTableEmpty } from "@/pages/admin/components/admin-ui";
import { AdminCallout, AdminSegmented, AdminSelect, AdminSwitch } from "@/pages/admin/ui/controls";
import { AdminModal } from "@/pages/admin/ui/overlays";
import { ApiError } from "@/services/api/request";
import {
    INTERIOR_VERSION_CONFLICT,
    interiorModeInput,
    listAdminInteriorModes,
    saveAdminInteriorMode,
    type InteriorAudience,
    type InteriorInputSlot,
    type InteriorMode,
    type InteriorModeInput,
    type InteriorModelRef,
    type InteriorParamDef,
    type InteriorParamOption,
} from "@/services/api/interior";
import { InteriorModelMultiSelect, InteriorModelSelect } from "./interior-model-select";

const AUDIENCE_OPTIONS: Array<{ value: InteriorAudience; label: string }> = [
    { value: "both", label: "快速出图 + 专业模式" },
    { value: "quick", label: "仅快速出图" },
    { value: "pro", label: "仅专业模式" },
];

const AUDIENCE_LABEL: Record<InteriorAudience, string> = { both: "快速 + 专业", quick: "仅快速", pro: "仅专业" };

const CORE_LINKED_MODE_NOTES: Record<string, string> = {
    "text-edit": "效果图「继续改」与选材全屋流转依赖此模式",
    "sketch-render": "3D 空间截图转效果图依赖此模式",
    "rough-to-finished": "装修选材按材料出图依赖此模式",
    "style-redesign": "装修选材按材料重绘依赖此模式",
};

const TEMPLATE_HELP = "可用变量：{{room}} 空间名、{{room_prompt}} 空间要点、{{style}} 风格名、{{style_prompt}} 风格要点、{{params}} 参数片段、{{notes}} 用户补充、{{notes_line}} 带说明的用户补充。";

type ModeForm = {
    key: string;
    name: string;
    subtitle: string;
    audience: InteriorAudience;
    promptTemplate: string;
    sourceName: string;
    referenceEnabled: boolean;
    referenceName: string;
    referenceRequired: boolean;
    requiresRoom: boolean;
    requiresStyle: boolean;
    notesRequired: boolean;
    maxCount: number;
    sortOrder: number;
    enabled: boolean;
};

type Editing = {
    mode?: InteriorMode;
    defaultModel?: InteriorModelRef;
    allowedModels: InteriorModelRef[];
    params: InteriorParamDef[];
    paramsJson: string;
    paramEditorMode: "visual" | "json";
};

function formValues(mode?: InteriorMode): ModeForm {
    const source = mode?.slots.find((slot) => slot.key === "source");
    const reference = mode?.slots.find((slot) => slot.key === "reference");
    return {
        key: mode?.key || "",
        name: mode?.name || "",
        subtitle: mode?.subtitle || "",
        audience: mode?.audience || "both",
        promptTemplate: mode?.promptTemplate || "",
        sourceName: source?.name || "房间照片",
        referenceEnabled: Boolean(reference),
        referenceName: reference?.name || "参考图",
        referenceRequired: reference?.required ?? true,
        requiresRoom: mode?.requiresRoom ?? true,
        requiresStyle: mode?.requiresStyle ?? true,
        notesRequired: mode?.notesRequired ?? false,
        maxCount: mode?.maxCount || 4,
        sortOrder: mode?.sortOrder || 0,
        enabled: mode?.enabled ?? false,
    };
}

function parseParamsJson(text: string): InteriorParamDef[] {
    const value: unknown = JSON.parse(text.trim() || "[]");
    if (!Array.isArray(value)) throw new Error("参数必须是数组");
    return value as InteriorParamDef[];
}

function errorText(error: unknown, fallback: string) {
    return error instanceof Error && error.message ? error.message : fallback;
}

function emptyParam(): InteriorParamDef {
    return {
        key: "",
        label: "",
        default: "",
        proOnly: false,
        options: [{ value: "", label: "", prompt: "" }],
    };
}

function emptyOption(): InteriorParamOption {
    return { value: "", label: "", prompt: "" };
}

/** 出图方式：配置前台下拉列表展示的出图模式、输入槽位、参数与模型策略。 */
export function InteriorModesPanel() {
    const { message, modal } = App.useApp();
    const [modes, setModes] = useState<InteriorMode[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [query, setQuery] = useState("");
    const [editing, setEditing] = useState<Editing | null>(null);
    const [saving, setSaving] = useState(false);
    const [toggling, setToggling] = useState("");
    const [form] = Form.useForm<ModeForm>();

    const reload = useCallback(async () => {
        setLoading(true);
        try {
            setModes(await listAdminInteriorModes());
            setError("");
        } catch (cause) {
            setError(errorText(cause, "读取出图方式失败"));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void reload();
    }, [reload]);

    const visibleModes = useMemo(() => {
        const keyword = query.trim().toLowerCase();
        if (!keyword) return modes;
        return modes.filter((mode) => `${mode.name} ${mode.key} ${mode.subtitle}`.toLowerCase().includes(keyword));
    }, [modes, query]);

    const open = (mode?: InteriorMode) => {
        form.resetFields();
        form.setFieldsValue(formValues(mode));
        const params = structuredClone(mode?.params || []);
        setEditing({
            mode,
            ...(mode?.defaultModel ? { defaultModel: mode.defaultModel } : {}),
            allowedModels: mode?.allowedModels || [],
            params,
            paramsJson: JSON.stringify(params, null, 2),
            paramEditorMode: "visual",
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

    const switchParamEditorMode = (nextMode: "visual" | "json") => {
        if (!editing || editing.paramEditorMode === nextMode) return;
        if (nextMode === "json") {
            setEditing({ ...editing, paramEditorMode: "json", paramsJson: JSON.stringify(editing.params, null, 2) });
            return;
        }
        try {
            const parsed = parseParamsJson(editing.paramsJson);
            setEditing({ ...editing, paramEditorMode: "visual", params: parsed });
        } catch (cause) {
            message.error(`JSON 解析失败，无法切换视图：${errorText(cause, "格式错误")}`);
        }
    };

    const updateParam = (index: number, updater: (item: InteriorParamDef) => InteriorParamDef) => {
        setEditing((current) => {
            if (!current) return current;
            const nextParams = current.params.map((item, idx) => (idx === index ? updater(item) : item));
            return { ...current, params: nextParams, paramsJson: JSON.stringify(nextParams, null, 2) };
        });
    };

    const removeParam = (index: number) => {
        setEditing((current) => {
            if (!current) return current;
            const nextParams = current.params.filter((_, idx) => idx !== index);
            return { ...current, params: nextParams, paramsJson: JSON.stringify(nextParams, null, 2) };
        });
    };

    const addParam = () => {
        setEditing((current) => {
            if (!current) return current;
            const nextParams = [...current.params, emptyParam()];
            return { ...current, params: nextParams, paramsJson: JSON.stringify(nextParams, null, 2) };
        });
    };

    const save = async () => {
        if (!editing) return;
        const values = await form.validateFields().catch(() => null);
        if (!values) return;

        let params: InteriorParamDef[];
        try {
            params = editing.paramEditorMode === "json" ? parseParamsJson(editing.paramsJson) : editing.params;
        } catch (cause) {
            message.error(`参数 JSON 无效：${errorText(cause, "格式错误")}`);
            return;
        }

        for (const param of params) {
            if (!param.key.trim() || !param.label.trim()) {
                message.error("每个参数都必须填写标识和显示名称");
                return;
            }
            if (!param.options?.length || param.options.some((opt) => !opt.value.trim() || !opt.label.trim())) {
                message.error(`参数「${param.label || param.key}」至少需要一个完整选项（值与名称）`);
                return;
            }
        }

        const normalizedParams = params.map((param) => ({
            ...param,
            key: param.key.trim(),
            label: param.label.trim(),
            default: param.default?.trim() || param.options[0]?.value.trim() || "",
            options: param.options.map((opt) => ({
                value: opt.value.trim(),
                label: opt.label.trim(),
                prompt: opt.prompt || "",
            })),
        }));

        const slots: InteriorInputSlot[] = [{ key: "source", name: values.sourceName.trim(), required: true, maxCount: 1 }];
        if (values.referenceEnabled) {
            const existingRef = editing.mode?.slots.find((slot) => slot.key === "reference");
            slots.push({
                key: "reference",
                name: values.referenceName.trim(),
                required: values.referenceRequired,
                maxCount: existingRef?.maxCount || 1,
            });
        }

        const input: InteriorModeInput = {
            key: values.key.trim(),
            name: values.name.trim(),
            subtitle: values.subtitle.trim(),
            description: editing.mode?.description || "",
            audience: values.audience,
            coverResourceId: editing.mode?.coverResourceId || "",
            slots,
            params: normalizedParams,
            promptTemplate: values.promptTemplate,
            requiresRoom: values.requiresRoom,
            requiresStyle: values.requiresStyle,
            notesRequired: values.notesRequired,
            ...(editing.defaultModel ? { defaultModel: editing.defaultModel } : {}),
            allowedModels: editing.allowedModels,
            maxCount: values.maxCount,
            sortOrder: values.sortOrder,
            enabled: values.enabled,
            version: editing.mode?.version || 0,
        };

        setSaving(true);
        try {
            await saveAdminInteriorMode(editing.mode?.id, input);
            message.success(input.enabled ? "已保存并对用户开放" : "已保存，暂不对用户开放");
            setEditing(null);
            await reload();
        } catch (cause) {
            saveFailed(cause);
        } finally {
            setSaving(false);
        }
    };

    const doToggle = async (mode: InteriorMode, enabled: boolean) => {
        setToggling(mode.id);
        try {
            await saveAdminInteriorMode(mode.id, interiorModeInput(mode, { enabled }));
            await reload();
        } catch (cause) {
            saveFailed(cause);
        } finally {
            setToggling("");
        }
    };

    const handleToggle = (mode: InteriorMode, enabled: boolean) => {
        const linkedNote = !enabled ? CORE_LINKED_MODE_NOTES[mode.key] : "";
        if (linkedNote) {
            modal.confirm({
                title: `停用核心出图方式「${mode.name}」？`,
                content: `${linkedNote}。停用后对应前台跨工作台入口将不可用。`,
                okText: "确认停用",
                cancelText: "取消",
                okButtonProps: { danger: true },
                onOk: () => doToggle(mode, false),
            });
            return;
        }
        void doToggle(mode, enabled);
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

            <AdminDataTable<InteriorMode>
                toolbar={<AdminSearchInput allowClear prefix={<Search className="size-4" />} aria-label="搜索出图方式" placeholder="搜索名称、标识或副标题" value={query} onValueChange={setQuery} />}
                toolbarActive={Boolean(query.trim())}
                onReset={() => setQuery("")}
                trailing={
                    <Space>
                        <Button icon={<RefreshCw className="size-3.5" />} loading={loading} onClick={() => void reload()}>
                            刷新
                        </Button>
                        <Button type="primary" icon={<Plus className="size-3.5" />} onClick={() => open()}>
                            新增出图方式
                        </Button>
                    </Space>
                }
                table={{
                    rowKey: "id",
                    loading,
                    dataSource: visibleModes,
                    pagination: false,
                    scroll: { x: 860 },
                    columns: [
                        {
                            title: "出图方式",
                            key: "name",
                            render: (_, mode) => (
                                <div className="itd-admin-cell">
                                    <div className="itd-admin-name-row">
                                        <strong>{mode.name}</strong>
                                        {mode.builtin ? <Tag>内置</Tag> : null}
                                        {CORE_LINKED_MODE_NOTES[mode.key] ? <AdminStatusBadge label="联动核心" tone="info" title={CORE_LINKED_MODE_NOTES[mode.key]} /> : null}
                                    </div>
                                    <small>{mode.subtitle || mode.key}</small>
                                </div>
                            ),
                        },
                        { title: "面向", key: "audience", width: 112, render: (_, mode) => AUDIENCE_LABEL[mode.audience] },
                        { title: "参数", key: "params", width: 84, render: (_, mode) => `${mode.params.length} 项` },
                        { title: "单风格上限", key: "maxCount", width: 96, render: (_, mode) => `${mode.maxCount} 张` },
                        {
                            title: "推荐模型",
                            key: "model",
                            width: 190,
                            render: (_, mode) => mode.defaultModel?.label || mode.defaultModel?.model || <span className="itd-admin-muted">由用户自选</span>,
                        },
                        { title: "排序", dataIndex: "sortOrder", width: 72 },
                        {
                            title: "开放",
                            key: "enabled",
                            width: 76,
                            render: (_, mode) => <AdminSwitch size="sm" checked={mode.enabled} loading={toggling === mode.id} onChange={(checked) => handleToggle(mode, checked)} aria-label={`开放${mode.name}`} />,
                        },
                        {
                            title: "操作",
                            key: "actions",
                            width: 84,
                            render: (_, mode) => <AdminRowActions primary={{ label: "编辑", onClick: () => open(mode) }} actions={[]} />,
                        },
                    ],
                }}
                empty={query.trim() ? <AdminTableEmpty filtered /> : <AdminTableEmpty title="暂无出图方式" />}
            />

            <AdminModal
                open={Boolean(editing)}
                title={editing?.mode ? `编辑出图方式 · ${editing.mode.name}` : "新增出图方式"}
                width={840}
                okText="保存"
                cancelText="取消"
                confirmLoading={saving}
                onOk={() => void save()}
                onCancel={() => setEditing(null)}
                forceRender
                destroyOnHidden={false}
            >
                <Form<ModeForm> form={form} layout="vertical" className="itd-admin-form">
                    <div className="itd-admin-grid">
                        <Form.Item name="name" label="名称" rules={[{ required: true, message: "请填写名称" }]}>
                            <Input maxLength={120} />
                        </Form.Item>
                        <Form.Item name="key" label="标识" tooltip="小写字母、数字和短横线，保存后不可修改" rules={[{ required: true, pattern: /^[a-z0-9][a-z0-9-]{0,62}$/, message: "只能用小写字母、数字和短横线" }]}>
                            <Input maxLength={63} disabled={Boolean(editing?.mode)} />
                        </Form.Item>
                        <Form.Item name="subtitle" label="前台副标题">
                            <Input maxLength={240} placeholder="显示在前台出图方式下拉说明中" />
                        </Form.Item>
                        <Form.Item name="audience" label="面向模式">
                            <Select options={AUDIENCE_OPTIONS} />
                        </Form.Item>
                    </div>

                    <div className="itd-admin-grid">
                        <Form.Item name="sourceName" label="原图槽位名称" rules={[{ required: true, message: "请填写原图名称" }]}>
                            <Input maxLength={40} />
                        </Form.Item>
                        <Form.Item name="referenceEnabled" label="启用参考图槽位（单张）" valuePropName="checked">
                            <AdminSwitch />
                        </Form.Item>
                        <Form.Item noStyle shouldUpdate={(prev, next) => prev.referenceEnabled !== next.referenceEnabled}>
                            {({ getFieldValue }) =>
                                getFieldValue("referenceEnabled") ? (
                                    <>
                                        <Form.Item name="referenceName" label="参考图槽位名称" rules={[{ required: true, message: "请填写参考图名称" }]}>
                                            <Input maxLength={40} />
                                        </Form.Item>
                                        <Form.Item name="referenceRequired" label="参考图必填" valuePropName="checked">
                                            <AdminSwitch />
                                        </Form.Item>
                                    </>
                                ) : null
                            }
                        </Form.Item>
                    </div>

                    <div className="itd-admin-grid is-four">
                        <Form.Item name="requiresRoom" label="必选空间" valuePropName="checked">
                            <AdminSwitch />
                        </Form.Item>
                        <Form.Item name="requiresStyle" label="必选风格" valuePropName="checked">
                            <AdminSwitch />
                        </Form.Item>
                        <Form.Item name="notesRequired" label="必填补充要求" valuePropName="checked">
                            <AdminSwitch />
                        </Form.Item>
                        <Form.Item name="enabled" label="对用户开放" valuePropName="checked">
                            <AdminSwitch />
                        </Form.Item>
                        <Form.Item name="maxCount" label="每风格最多（张）">
                            <InputNumber min={1} max={4} />
                        </Form.Item>
                        <Form.Item name="sortOrder" label="排序">
                            <InputNumber min={0} max={100000} />
                        </Form.Item>
                    </div>

                    <div className="itd-admin-grid">
                        <Form.Item label="推荐模型" tooltip="快速出图默认选中该模型；用户仍可自行切换">
                            <InteriorModelSelect value={editing?.defaultModel} onChange={(defaultModel) => setEditing((current) => (current ? { ...current, defaultModel } : current))} placeholder="不指定推荐模型" />
                        </Form.Item>
                        <Form.Item label="可选模型范围">
                            <InteriorModelMultiSelect value={editing?.allowedModels || []} onChange={(allowedModels) => setEditing((current) => (current ? { ...current, allowedModels } : current))} />
                        </Form.Item>
                    </div>

                    <Form.Item name="promptTemplate" label="服务端提示词模板" extra={TEMPLATE_HELP} rules={[{ required: true, message: "请填写提示词模板" }]}>
                        <Input.TextArea autoSize={{ minRows: 5, maxRows: 14 }} maxLength={8000} showCount />
                    </Form.Item>

                    <div className="itd-admin-params-section">
                        <div className="itd-admin-params-head">
                            <div>
                                <strong>可调参数（注入 {"{{params}}"}）</strong>
                                <span className="itd-admin-muted">前台展示给用户选择的控制项，标记「仅专业」的参数只在专业模式显示。</span>
                            </div>
                            <AdminSegmented<"visual" | "json">
                                ariaLabel="参数编辑视图"
                                value={editing?.paramEditorMode || "visual"}
                                onChange={switchParamEditorMode}
                                options={[
                                    { value: "visual", label: "可视化" },
                                    { value: "json", label: "JSON" },
                                ]}
                            />
                        </div>

                        {editing?.paramEditorMode === "json" ? (
                            <Input.TextArea
                                aria-label="参数 JSON"
                                autoSize={{ minRows: 5, maxRows: 14 }}
                                className="itd-admin-code"
                                spellCheck={false}
                                value={editing.paramsJson}
                                onChange={(e) => setEditing((cur) => (cur ? { ...cur, paramsJson: e.target.value } : cur))}
                            />
                        ) : (
                            <div className="itd-admin-param-list">
                                {(editing?.params || []).map((param, paramIndex) => (
                                    <div key={paramIndex} className="itd-admin-param-card">
                                        <div className="itd-admin-param-row">
                                            <Input size="small" aria-label={`参数 ${paramIndex + 1} 标识`} placeholder="标识，如 strength" value={param.key} onChange={(e) => updateParam(paramIndex, (item) => ({ ...item, key: e.target.value }))} />
                                            <Input size="small" aria-label={`参数 ${paramIndex + 1} 名称`} placeholder="显示名称，如 改造强度" value={param.label} onChange={(e) => updateParam(paramIndex, (item) => ({ ...item, label: e.target.value }))} />
                                            <AdminSelect
                                                size="sm"
                                                appearance="field"
                                                ariaLabel={`参数 ${paramIndex + 1} 默认值`}
                                                placeholder="默认选项"
                                                value={param.default}
                                                options={param.options.filter((opt) => opt.value.trim()).map((opt) => ({ value: opt.value, label: opt.label || opt.value }))}
                                                onChange={(value) => updateParam(paramIndex, (item) => ({ ...item, default: value }))}
                                            />
                                            <label className="itd-admin-inline-switch">
                                                <AdminSwitch size="sm" checked={Boolean(param.proOnly)} onChange={(proOnly) => updateParam(paramIndex, (item) => ({ ...item, proOnly }))} />
                                                <span>仅专业</span>
                                            </label>
                                            <Button type="text" size="small" danger icon={<Trash2 className="size-3.5" />} onClick={() => removeParam(paramIndex)}>
                                                删除
                                            </Button>
                                        </div>

                                        <div className="itd-admin-param-options">
                                            {param.options.map((opt, optIndex) => (
                                                <div key={optIndex} className="itd-admin-param-option">
                                                    <Input
                                                        size="small"
                                                        placeholder="值 (如 soft)"
                                                        value={opt.value}
                                                        onChange={(e) =>
                                                            updateParam(paramIndex, (item) => ({
                                                                ...item,
                                                                options: item.options.map((o, i) => (i === optIndex ? { ...o, value: e.target.value } : o)),
                                                            }))
                                                        }
                                                    />
                                                    <Input
                                                        size="small"
                                                        placeholder="选项名 (如 只换软装)"
                                                        value={opt.label}
                                                        onChange={(e) =>
                                                            updateParam(paramIndex, (item) => ({
                                                                ...item,
                                                                options: item.options.map((o, i) => (i === optIndex ? { ...o, label: e.target.value } : o)),
                                                            }))
                                                        }
                                                    />
                                                    <Input
                                                        size="small"
                                                        placeholder="写入提示词的片段"
                                                        value={opt.prompt || ""}
                                                        onChange={(e) =>
                                                            updateParam(paramIndex, (item) => ({
                                                                ...item,
                                                                options: item.options.map((o, i) => (i === optIndex ? { ...o, prompt: e.target.value } : o)),
                                                            }))
                                                        }
                                                    />
                                                    <Button
                                                        type="text"
                                                        size="small"
                                                        danger
                                                        disabled={param.options.length <= 1}
                                                        onClick={() =>
                                                            updateParam(paramIndex, (item) => ({
                                                                ...item,
                                                                options: item.options.filter((_, i) => i !== optIndex),
                                                            }))
                                                        }
                                                    >
                                                        移除
                                                    </Button>
                                                </div>
                                            ))}
                                            <Button size="small" type="dashed" icon={<Plus className="size-3" />} onClick={() => updateParam(paramIndex, (item) => ({ ...item, options: [...item.options, emptyOption()] }))}>
                                                添加选项
                                            </Button>
                                        </div>
                                    </div>
                                ))}
                                <Button size="small" icon={<Plus className="size-3.5" />} onClick={addParam}>
                                    新增参数项
                                </Button>
                            </div>
                        )}
                    </div>
                </Form>
            </AdminModal>
        </div>
    );
}

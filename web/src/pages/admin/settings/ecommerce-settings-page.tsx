import { App, Button, Skeleton } from "antd";
import { canonicalize } from "json-canonicalize";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useBlocker } from "react-router";
import { BookOpen, ExternalLink, FileText, History, LayoutTemplate, RefreshCw, Save, Sparkles, Undo2 } from "lucide-react";
import { AdminPageFrame } from "../components/admin-shell";
import { AdminStudioHintStrip, AdminStudioSubnav } from "../components/admin-studio-layout";
import { AdminStatusBadge } from "../components/admin-ui";
import { AdminCallout } from "../ui/controls";
import { ecommerceCapabilitySettings, ecommerceSettingsEqual, getAdminEcommerceDefaults, getAdminEcommerceSetting, getPreviousEcommerceSetting, saveAdminEcommerceSetting, type EcommerceSetting } from "@/services/api/ecommerce-canvas";
import { DETAIL_PLAN, DOSSIER, DOSSIER_DEFAULT_KEY, renderStudioCapabilityPanel, studioCapabilityDefaultKey, type StudioCapability } from "./ecommerce-dossier-panel";
import { EcommerceTemplateEditor } from "./ecommerce-template-editor";
import { StudioPromptsEditor } from "./studio-prompts-editor";
import "./ecommerce-settings-page.css";

type EcommerceTab = "capabilities" | "prompts" | "templates";

const same = (a: unknown, b: unknown) => canonicalize(a ?? null) === canonicalize(b ?? null);

/**
 * 电商生图台配置。
 *
 * 后端仍把整份设置存在 ecommerce_canvas 里并整体校验；页面只编辑商品档案能力、出图提示词和套图模板，
 * 其余字段（旧画布能力、功能开关、公共模特等）保存时按读取到的原样提交。
 */
export default function EcommerceSettingsPage() {
    const { message, modal } = App.useApp();
    const [saved, setSaved] = useState<EcommerceSetting>();
    const [defaults, setDefaults] = useState<Record<string, string>>({});
    const [defaultsError, setDefaultsError] = useState("");
    const [defaultsLoading, setDefaultsLoading] = useState(true);
    const loadDefaults = useCallback(async () => {
        setDefaultsLoading(true);
        setDefaultsError("");
        try {
            const result = await getAdminEcommerceDefaults();
            if (typeof result.defaults?.[DOSSIER_DEFAULT_KEY] !== "string" || !result.defaults[DOSSIER_DEFAULT_KEY].trim()) throw new Error("内置指令响应不完整，请更新后端后重试");
            setDefaults(result.defaults);
        } catch (error) {
            setDefaultsError(error instanceof Error ? error.message : "默认指令读取失败");
        } finally {
            setDefaultsLoading(false);
        }
    }, []);
    const [draft, setDraft] = useState<EcommerceSetting>();
    const [activeTab, setActiveTab] = useState<EcommerceTab>("capabilities");
    const [busy, setBusy] = useState(false);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const operationRef = useRef(false);
    const dirty = Boolean(draft && saved && !ecommerceSettingsEqual(draft, saved));
    const blocker = useBlocker(dirty || busy);
    const load = useCallback(async () => {
        if (operationRef.current) return;
        operationRef.current = true;
        setLoading(true);
        setError("");
        void loadDefaults();
        try {
            const value = await getAdminEcommerceSetting();
            setSaved(value);
            setDraft(structuredClone(value));
        } catch (error) {
            setError(error instanceof Error ? error.message : "读取失败");
        } finally {
            operationRef.current = false;
            setLoading(false);
        }
    }, [loadDefaults]);
    useEffect(() => {
        void load();
    }, [load]);
    useEffect(() => {
        if (!dirty && !busy) return;
        const handler = (event: BeforeUnloadEvent) => {
            event.preventDefault();
            event.returnValue = "";
        };
        window.addEventListener("beforeunload", handler);
        return () => window.removeEventListener("beforeunload", handler);
    }, [dirty, busy]);
    useEffect(() => {
        if (blocker.state !== "blocked") return;
        if (busy) {
            blocker.reset();
            message.info("正在处理修改，请完成后再离开");
            return;
        }
        const dialog = modal.confirm({ title: "离开并放弃未保存修改？", okText: "放弃并离开", cancelText: "继续编辑", onOk: () => blocker.proceed(), onCancel: () => blocker.reset() });
        return () => dialog.destroy();
    }, [blocker, busy, message, modal]);
    const refresh = () => (dirty ? modal.confirm({ title: "刷新会覆盖当前草稿", okText: "刷新", cancelText: "继续编辑", onOk: load }) : void load());
    const save = async () => {
        if (!draft || operationRef.current || loading) return;
        for (const template of draft.templates) {
            const label = template.name.trim() || "未命名模板";
            if (!template.name.trim()) {
                message.error("套图模板存在未填写名称的项，请补全后再保存");
                return;
            }
            const emptyShotIndex = template.shots.findIndex((shot) => !shot.title.trim() || !shot.duty.trim());
            if (emptyShotIndex >= 0) {
                message.error(`套图模板「${label}」的第 ${emptyShotIndex + 1} 张缺少标题或画面职责`);
                return;
            }
        }
        const expected = structuredClone(draft);
        operationRef.current = true;
        setBusy(true);
        try {
            const result = await saveAdminEcommerceSetting(expected);
            if (!ecommerceSettingsEqual(result, expected, true)) throw new Error("保存响应与提交不一致，请刷新核对");
            setSaved(result);
            setDraft(structuredClone(result));
            message.success("电商生图台配置已保存");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存失败");
        } finally {
            operationRef.current = false;
            setBusy(false);
        }
    };
    const previous = async () => {
        if (!draft || operationRef.current || loading) return;
        operationRef.current = true;
        setBusy(true);
        try {
            const value = await getPreviousEcommerceSetting();
            setDraft({ ...value, revision: draft.revision });
            message.info("上一版已载入草稿，保存后生效");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "读取上一版失败");
        } finally {
            operationRef.current = false;
            setBusy(false);
        }
    };
    const dossier = draft ? ecommerceCapabilitySettings(draft)[DOSSIER.id] : undefined;
    const detailPlan = draft ? ecommerceCapabilitySettings(draft)[DETAIL_PLAN.id] : undefined;
    const patchCapability = (capability: StudioCapability, change: Partial<NonNullable<typeof dossier>>) => {
        const current = draft ? ecommerceCapabilitySettings(draft)[capability.id] : undefined;
        if (!draft || !current) return;
        const capabilities = { ...ecommerceCapabilitySettings(draft), [capability.id]: { ...current, ...change } };
        // 读到的是未配置过能力的旧设置时，改回全默认就保持字段缺省，避免无改动也算脏草稿。
        const originalDefaults = !saved?.capabilities && Object.values(capabilities).every((item) => item.enabled && !item.directorPrompt);
        setDraft({ ...draft, capabilities: originalDefaults ? undefined : capabilities });
    };
    const capabilityChanged = saved && dossier ? !same(dossier, ecommerceCapabilitySettings(saved)[DOSSIER.id]) || Boolean(detailPlan && !same(detailPlan, ecommerceCapabilitySettings(saved)[DETAIL_PLAN.id])) : false;
    const ready = Boolean(draft && dossier && !loading);
    return (
        <AdminPageFrame
            title="商品档案与套图"
            description="管理商品分析与策划指令、前台生效出图规则及精选套图模板。"
            scroll
            actions={
                <>
                    {ready ? (
                        <span className="ecm-save-state">
                            <AdminStatusBadge label={dirty ? "有未保存修改" : "已保存"} tone={dirty ? "warning" : "success"} />
                        </span>
                    ) : null}
                    <Button type="primary" loading={busy} disabled={!dirty || loading} onClick={() => void save()} icon={<Save className="size-3.5" />}>
                        保存修改
                    </Button>
                </>
            }
        >
            <div className="adm-workspace ecm">
                <AdminStudioSubnav<EcommerceTab>
                    ariaLabel="电商生图台配置视图"
                    value={activeTab}
                    onChange={setActiveTab}
                    items={[
                        { value: "capabilities", label: "分析与策划", icon: <FileText className="size-4" />, dirty: capabilityChanged },
                        { value: "prompts", label: "出图提示词", icon: <Sparkles className="size-4" />, dirty: Boolean(draft && saved && !same(draft.studioPrompts, saved.studioPrompts)) },
                        { value: "templates", label: "套图模板", icon: <LayoutTemplate className="size-4" />, count: draft?.templates.length, dirty: Boolean(draft && saved && !same(draft.templates, saved.templates)) },
                    ]}
                >
                    <div className="ecm-subnav-tools">
                        <Button
                            size="small"
                            disabled={busy || loading || !draft}
                            onClick={() => (dirty ? modal.confirm({ title: "载入上一版会覆盖当前草稿", okText: "载入上一版", cancelText: "继续编辑", onOk: previous }) : void previous())}
                            icon={<History className="size-3.5" />}
                        >
                            载入上一版
                        </Button>
                        <Button size="small" disabled={busy || loading} onClick={refresh} icon={<RefreshCw className="size-3.5" />}>
                            刷新
                        </Button>
                        <Button size="small" disabled={!dirty || busy} onClick={() => setDraft(saved && structuredClone(saved))} icon={<Undo2 className="size-3.5" />}>
                            撤销
                        </Button>
                    </div>
                </AdminStudioSubnav>

                <AdminStudioHintStrip
                    icon={<BookOpen className="size-3.5" />}
                    text="电商生图台与电商 Agent 共用平台电商视觉知识库及品类规范，可在知识与技能页统一维护。"
                    action={
                        <Link to="/admin/ecommerce/library" className="ant-btn ant-btn-sm ant-btn-default inline-flex items-center gap-1.5">
                            <span>共用知识库</span>
                            <ExternalLink className="size-3" />
                        </Link>
                    }
                />

                {error ? (
                    <AdminCallout
                        tone="error"
                        title="电商生图台配置读取失败"
                        action={
                            <Button size="small" onClick={() => void load()}>
                                重试
                            </Button>
                        }
                    >
                        {error}
                    </AdminCallout>
                ) : null}
                {loading ? <Skeleton active paragraph={{ rows: 8 }} /> : null}
                {ready && draft && dossier && saved ? (
                    <>
                        {activeTab === "capabilities" ? (
                            <div className="ecm-capabilities-stack">
                                {renderStudioCapabilityPanel({
                                    capability: DOSSIER,
                                    value: dossier,
                                    defaultText: defaults[studioCapabilityDefaultKey(DOSSIER)] || "",
                                    defaultsLoading,
                                    defaultsError,
                                    disabled: busy,
                                    onChange: (change) => patchCapability(DOSSIER, change),
                                    onRetryDefaults: loadDefaults,
                                })}
                                {detailPlan
                                    ? renderStudioCapabilityPanel({
                                          capability: DETAIL_PLAN,
                                          value: detailPlan,
                                          defaultText: defaults[studioCapabilityDefaultKey(DETAIL_PLAN)] || "",
                                          defaultsLoading,
                                          defaultsError,
                                          disabled: busy,
                                          onChange: (change) => patchCapability(DETAIL_PLAN, change),
                                          onRetryDefaults: loadDefaults,
                                      })
                                    : null}
                            </div>
                        ) : null}
                        {activeTab === "prompts" ? (
                            <StudioPromptsEditor
                                scope="studio"
                                value={draft.studioPrompts}
                                disabled={busy}
                                onChange={(studioPrompts) => {
                                    const next = { ...draft, studioPrompts };
                                    if (!studioPrompts) delete next.studioPrompts;
                                    setDraft(next);
                                }}
                            />
                        ) : null}
                        {activeTab === "templates" ? <EcommerceTemplateEditor templates={draft.templates} disabled={busy} onChange={(templates) => setDraft({ ...draft, templates })} /> : null}
                    </>
                ) : null}
            </div>
        </AdminPageFrame>
    );
}

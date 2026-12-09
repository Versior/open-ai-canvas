import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Input, InputNumber } from "antd";
import { ArrowDown, ArrowUp, BarChart3, Box, Copy, Download, Eye, FolderKanban, Layers, Plus, RefreshCw, ShieldCheck, SlidersHorizontal, Sparkles, Trash2, Users } from "lucide-react";
import { nanoid } from "nanoid";
import { packagingApi } from "@/services/api/packaging";
import { adminResourceFileUrl } from "@/services/api/admin-storage";
import { captureUserSession, assertCurrentUserSession } from "@/lib/user-scope";
import { useUserStore } from "@/stores/use-user-store";
import { compilePackaging } from "@/lib/packaging/geometry";
import {
    newPackagingDocument,
    validatePackagingParameters,
    type PackagingCatalog,
    type PackagingMaterial,
    type PackagingParameters,
    type PackagingProject,
    type PackagingProjectSummary,
    type PackagingStructure,
    type PackagingTemplate,
} from "@/lib/packaging/types";
import { PackagingDieline } from "@/pages/packaging/packaging-dieline";
import { PackagingViewport } from "@/pages/packaging/packaging-viewport";
import { PackagingPreflightPanel } from "@/pages/packaging/packaging-preflight";
import { PackagingMockups } from "@/pages/packaging/packaging-mockups";
import { PackagingStructureIcon } from "@/pages/packaging/packaging-showcase";
import { downloadPackaging, packagingProjectZip } from "@/lib/packaging/delivery";
import { measurePackagingText } from "@/lib/packaging/typography";
import { packagingResourceIds } from "@/lib/packaging/layers";
import { AdminPageFrame } from "../components/admin-shell";
import { AdminSearchInput } from "../components/admin-search-input";
import { AdminStudioFloatingSaveBar, AdminStudioKpi, AdminStudioKpiGrid, AdminStudioPanel, AdminStudioSubnav } from "../components/admin-studio-layout";
import { AdminDataTable, AdminRowActions, AdminStatusBadge, PaginationBar, SettingsSectionCard } from "../components/admin-ui";
import { AdminCallout, AdminIconButton, AdminSelect, AdminSwitch } from "../ui/controls";
import { AdminModal } from "../ui/overlays";
import "@/pages/packaging/packaging.css";
import "./packaging-admin.css";

type Tab = "overview" | "projects" | "templates" | "materials" | "settings";

const CATEGORIES = ["折叠纸盒", "礼盒", "托盘展示", "软包装"] as const;

const STRUCTURE_LABELS: Record<PackagingStructure, string> = {
    tuck: "直插式折叠盒",
    "reverse-tuck": "反插式折叠盒",
    mailer: "飞机盒",
    tray: "托盘盒",
    display: "展示盒",
    "lid-base": "天地盖礼盒",
    drawer: "抽屉盒",
    book: "书型盒",
    "double-door": "双开门礼盒",
    pillow: "枕头盒",
    pouch: "软包装袋",
    "spout-pouch": "吸嘴袋",
};

const STRUCTURE_OPTIONS = (Object.keys(STRUCTURE_LABELS) as PackagingStructure[]).map((value) => ({
    value,
    label: STRUCTURE_LABELS[value],
}));

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

type ParameterFieldSpec = {
    key: keyof PackagingParameters;
    label: string;
    min: number;
    max: number;
    step?: number;
};

function editableParametersForStructure(structure: PackagingStructure, defaults: PackagingParameters): ParameterFieldSpec[] {
    const isPouch = structure === "pouch" || structure === "spout-pouch";
    const isSoft = isPouch || structure === "pillow";
    const fields: ParameterFieldSpec[] = [
        { key: "length", label: "外长（mm）", min: 10, max: 1000, step: 1 },
        { key: "width", label: isPouch ? "袋厚（mm）" : "外宽（mm）", min: 10, max: 1000, step: 1 },
        { key: "height", label: "外高（mm）", min: 10, max: 1000, step: 1 },
        { key: "bleed", label: "出血（mm）", min: 0, max: 20, step: 0.5 },
        { key: "glue", label: isPouch ? "封边（mm）" : "粘口（mm）", min: 2, max: 80, step: 0.5 },
    ];
    if (!isPouch) {
        fields.push({ key: "tab", label: "插舌（mm）", min: 2, max: 100, step: 0.5 }, { key: "gap", label: "套合间隙（mm）", min: 0.1, max: 10, step: 0.1 });
    }
    if (structure === "display") {
        fields.push({ key: "frontHeight", label: "展示前沿高（mm）", min: 5, max: Math.max(5, defaults.height), step: 1 });
    }
    if (!isSoft) {
        fields.push({ key: "windowWidth", label: "默认开窗宽（mm）", min: 0, max: Math.max(0, defaults.length - 4), step: 1 }, { key: "windowHeight", label: "默认开窗高（mm）", min: 0, max: Math.max(0, defaults.height - 4), step: 1 });
    }
    if (isSoft) {
        fields.push({ key: "inflation", label: "袋体鼓胀（0–1）", min: 0, max: 1, step: 0.05 });
    }
    if (structure === "spout-pouch") {
        fields.push({ key: "spoutRadius", label: "吸嘴半径（mm）", min: 0, max: Math.max(1, Math.min(defaults.length, defaults.width) / 4), step: 0.5 });
    }
    return fields;
}

function moveItem<T>(items: T[], index: number, delta: -1 | 1): T[] {
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= items.length) return items;
    const copy = [...items];
    const [moved] = copy.splice(index, 1);
    copy.splice(nextIndex, 0, moved);
    return copy;
}

function upsertItem<T extends { id: string }>(items: T[], next: T): T[] {
    const exists = items.some((item) => item.id === next.id);
    return exists ? items.map((item) => (item.id === next.id ? next : item)) : [...items, next];
}

function ProjectPreview({ project }: { project: PackagingProject }) {
    const [doc, setDoc] = useState(project.document);
    const [selected, setSelected] = useState("");
    const [checking, setChecking] = useState(false);
    const [mockups, setMockups] = useState(false);
    const [exporting, setExporting] = useState(false);
    const [previewError, setPreviewError] = useState("");
    const exportOperation = useRef<AbortController>(null);
    useEffect(() => () => exportOperation.current?.abort(), []);
    const [loaded, setLoaded] = useState({ resources: new Map<string, Blob>(), images: new Map<string, HTMLImageElement>() });
    const layout = useMemo(() => compilePackaging(doc), [doc.parameters, doc.template]);

    useEffect(() => {
        const controller = new AbortController();
        const session = captureUserSession();
        const resources = new Map<string, Blob>();
        const images = new Map<string, HTMLImageElement>();
        setPreviewError("");
        Promise.all(
            packagingResourceIds(doc).map(async (id) => {
                const response = await fetch(adminResourceFileUrl(id), { credentials: "include", signal: controller.signal });
                if (!response.ok) throw new Error(`图稿读取失败（${response.status}）`);
                const blob = await response.blob();
                const url = URL.createObjectURL(blob);
                try {
                    const image = new Image();
                    image.src = url;
                    await image.decode();
                    resources.set(id, blob);
                    images.set(id, image);
                } finally {
                    URL.revokeObjectURL(url);
                }
            }),
        )
            .then(() => {
                assertCurrentUserSession(session);
                if (!controller.signal.aborted) setLoaded({ resources, images });
            })
            .catch((e: unknown) => {
                if (!controller.signal.aborted && !session.signal.aborted) {
                    setPreviewError(e instanceof Error ? e.message : "预览读取失败");
                }
            });
        return () => controller.abort();
    }, [project.id]);

    return (
        <div className="pkg-admin-preview pkg-workbench">
            {previewError ? <AdminCallout tone="error">{previewError}</AdminCallout> : null}
            <div className="pkg-toolbar">
                <button type="button" onClick={() => setChecking(true)}>
                    交付检查
                </button>
                <button type="button" onClick={() => setMockups(true)}>
                    效果图库
                </button>
                <button
                    type="button"
                    disabled={exporting || packagingResourceIds(doc).some((id) => !loaded.images.has(id))}
                    onClick={() => {
                        const session = captureUserSession();
                        const controller = new AbortController();
                        exportOperation.current = controller;
                        setExporting(true);
                        setPreviewError("");
                        void document.fonts.ready
                            .then(() => packagingProjectZip(project.name, project.document, loaded.resources, layout, loaded.images, measurePackagingText))
                            .then((blob) => {
                                assertCurrentUserSession(session);
                                controller.signal.throwIfAborted();
                                downloadPackaging(blob, project.name, "zip");
                            })
                            .catch((error: unknown) => {
                                if (!controller.signal.aborted && !session.signal.aborted) {
                                    setPreviewError(error instanceof Error ? error.message : "方案包导出失败");
                                }
                            })
                            .finally(() => {
                                if (!controller.signal.aborted && !session.signal.aborted) setExporting(false);
                            });
                    }}
                >
                    <Download size={15} />
                    {exporting ? "正在导出…" : "方案包"}
                </button>
            </div>
            <div className="pkg-panels">
                <PackagingDieline
                    document={doc}
                    layout={layout}
                    selected={selected}
                    onSelect={setSelected}
                    onArtwork={() => {}}
                    onUpload={() => {}}
                    name={project.name}
                    resources={loaded.resources}
                    onError={setPreviewError}
                    readOnly
                    resourceUrl={adminResourceFileUrl}
                />
                <PackagingViewport document={doc} layout={layout} images={loaded.images} imageRevision={loaded.images.size} onChange={(view) => setDoc((d) => ({ ...d, view: { ...d.view, ...view } }))} onError={setPreviewError} name={project.name} />
            </div>
            <p className="pkg-help">
                开合状态仅在当前预览窗口生效 · 记录版本 v{project.revision} · 用户 ID：{project.userId}
            </p>
            <AdminModal open={mockups} onCancel={() => setMockups(false)} title="包装效果图库 · 只读" width={960} footer={null} centered>
                <PackagingMockups project={project} enabled={false} admin />
            </AdminModal>
            <AdminModal open={checking} onCancel={() => setChecking(false)} title="包装交付检查" width={760} footer={null} centered>
                <PackagingPreflightPanel document={project.document} layout={layout} images={loaded.images} name={project.name} />
            </AdminModal>
        </div>
    );
}

export default function PackagingAdminPage() {
    const userId = useUserStore((s) => s.user?.id);
    const draftSequence = useRef(0);
    const { modal, message } = App.useApp();
    const [tab, setTab] = useState<Tab>("overview");
    const [savedCatalog, setSavedCatalog] = useState<PackagingCatalog>();
    const [catalog, setCatalog] = useState<PackagingCatalog>();
    const [dirty, setDirty] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [stats, setStats] = useState<Awaited<ReturnType<typeof packagingApi.overview>>>();
    const [list, setList] = useState<Awaited<ReturnType<typeof packagingApi.projects>>>();
    const [userFilter, setUserFilter] = useState("");
    const [templateFilter, setTemplateFilter] = useState("");
    const [templateSearch, setTemplateSearch] = useState("");
    const [templateCategoryFilter, setTemplateCategoryFilter] = useState("");
    const [materialSearch, setMaterialSearch] = useState("");
    const [preview, setPreview] = useState<PackagingProject>();
    const [template, setTemplate] = useState<PackagingTemplate>();
    const [material, setMaterial] = useState<PackagingMaterial>();

    useEffect(() => {
        if (!dirty) return;
        const onBeforeUnload = (event: BeforeUnloadEvent) => {
            event.preventDefault();
        };
        window.addEventListener("beforeunload", onBeforeUnload);
        return () => window.removeEventListener("beforeunload", onBeforeUnload);
    }, [dirty]);

    const run = useCallback(async (action: () => Promise<void>) => {
        setBusy(true);
        setError("");
        try {
            await action();
        } catch (e) {
            setError(e instanceof Error ? e.message : "后台操作失败");
        } finally {
            setBusy(false);
        }
    }, []);

    const loadProjects = useCallback(
        async (page = 1, filters?: { userId?: string; templateId?: string }) => {
            const session = captureUserSession();
            const nextUser = filters ? (filters.userId ?? "") : userFilter;
            const nextTemplate = filters ? (filters.templateId ?? "") : templateFilter;
            const value = await packagingApi.projects(page, true, { userId: nextUser.trim(), templateId: nextTemplate }, session.signal);
            assertCurrentUserSession(session);
            setList(value);
        },
        [templateFilter, userFilter],
    );

    const reload = useCallback(
        async (filters?: { userId?: string; templateId?: string }) => {
            const session = captureUserSession();
            const submitted = draftSequence.current;
            const activeUser = filters ? (filters.userId ?? "") : userFilter;
            const activeTemplate = filters ? (filters.templateId ?? "") : templateFilter;
            const [c, s, p] = await Promise.all([packagingApi.catalog(session.signal, true), packagingApi.overview(), packagingApi.projects(1, true, { userId: activeUser.trim(), templateId: activeTemplate }, session.signal)]);
            assertCurrentUserSession(session);
            setSavedCatalog(c);
            if (submitted === draftSequence.current) {
                setCatalog(c);
                setDirty(false);
            }
            setStats(s);
            setList(p);
        },
        [templateFilter, userFilter],
    );

    useEffect(() => {
        setSavedCatalog(undefined);
        setCatalog(undefined);
        setDirty(false);
        draftSequence.current++;
        void run(() => reload({ userId: "", templateId: "" }));
    }, [userId]);

    const updateCatalog = (change: (c: PackagingCatalog) => PackagingCatalog) => {
        draftSequence.current++;
        setCatalog((c) => (c ? change(c) : c));
        setDirty(true);
    };

    const revertDraft = () => {
        if (!savedCatalog) return;
        draftSequence.current++;
        setCatalog(structuredClone(savedCatalog));
        setDirty(false);
        setError("");
    };

    const saveCatalog = async () => {
        if (!catalog) return;
        if (!catalog.templates.some((t) => t.enabled)) {
            throw new Error("至少保留一个启用的盒型");
        }
        if (!catalog.materials.some((m) => m.enabled)) {
            throw new Error("至少保留一种启用的材料");
        }
        const session = captureUserSession();
        const submitted = draftSequence.current;
        const saved = await packagingApi.saveCatalog(catalog);
        assertCurrentUserSession(session);
        setSavedCatalog(saved);
        setCatalog((current) => (submitted === draftSequence.current ? saved : current ? { ...current, revision: saved.revision } : saved));
        setDirty(submitted !== draftSequence.current);
        void message.success("包装刀板配置已保存");
    };

    const removeProject = async (p: PackagingProjectSummary) => {
        await run(async () => {
            const session = captureUserSession();
            await packagingApi.remove(p.id, p.revision, session.signal, true);
            assertCurrentUserSession(session);
            if (preview?.id === p.id) setPreview(undefined);
            const currentPage = list?.page || 1;
            const remainingOnPage = (list?.items.length || 1) - 1;
            const targetPage = remainingOnPage <= 0 && currentPage > 1 ? currentPage - 1 : currentPage;
            await loadProjects(targetPage);
            const value = await packagingApi.overview();
            assertCurrentUserSession(session);
            setStats(value);
            void message.success(`已删除「${p.name}」`);
        });
    };

    const templateNameById = useMemo(() => {
        const map = new Map<string, PackagingTemplate>();
        for (const item of catalog?.templates || []) map.set(item.id, item);
        return map;
    }, [catalog?.templates]);

    const projectTemplateOptions = useMemo(() => {
        const options = [{ value: "", label: "全部盒型" }];
        const seen = new Set<string>();
        for (const item of catalog?.templates || []) {
            seen.add(item.id);
            options.push({ value: item.id, label: item.name });
        }
        for (const row of stats?.byTemplate || []) {
            if (!seen.has(row.templateId)) {
                seen.add(row.templateId);
                options.push({ value: row.templateId, label: `${row.templateId}（已移除）` });
            }
        }
        return options;
    }, [catalog?.templates, stats?.byTemplate]);

    const enabledTemplateCount = useMemo(() => (catalog?.templates || []).filter((t) => t.enabled).length, [catalog?.templates]);
    const enabledMaterialCount = useMemo(() => (catalog?.materials || []).filter((m) => m.enabled).length, [catalog?.materials]);
    const defaultTemplateId = useMemo(() => catalog?.templates.find((t) => t.enabled)?.id, [catalog?.templates]);
    const defaultMaterialId = useMemo(() => catalog?.materials.find((m) => m.enabled)?.id, [catalog?.materials]);

    const filteredTemplates = useMemo(() => {
        const keyword = templateSearch.trim().toLowerCase();
        return (catalog?.templates || []).filter((item) => {
            if (templateCategoryFilter && item.category !== templateCategoryFilter) return false;
            if (!keyword) return true;
            return `${item.name} ${item.category} ${STRUCTURE_LABELS[item.structure] || item.structure} ${item.description}`.toLowerCase().includes(keyword);
        });
    }, [catalog?.templates, templateCategoryFilter, templateSearch]);

    const filteredMaterials = useMemo(() => {
        const keyword = materialSearch.trim().toLowerCase();
        return (catalog?.materials || []).filter((item) => {
            if (!keyword) return true;
            return `${item.name} ${item.color} ${item.insideColor}`.toLowerCase().includes(keyword);
        });
    }, [catalog?.materials, materialSearch]);

    const savedEnabledTemplates = savedCatalog?.templates.filter((t) => t.enabled) || [];
    const savedEnabledMaterials = savedCatalog?.materials.filter((m) => m.enabled) || [];

    const openProjectsForTemplate = (templateId: string) => {
        setTemplateFilter(templateId);
        setTab("projects");
        void run(() => loadProjects(1, { userId: userFilter, templateId }));
    };

    const handleRefreshClick = () => {
        if (dirty) {
            modal.confirm({
                title: "刷新并放弃未保存修改？",
                content: "当前草稿中的盒型、材料或配额改动尚未保存。",
                okText: "放弃并刷新",
                cancelText: "继续编辑",
                okButtonProps: { danger: true },
                onOk: () => run(() => reload()),
            });
            return;
        }
        void run(() => reload());
    };

    const commitTemplate = () => {
        if (!template || !catalog) return;
        const name = template.name.trim();
        if (!name) {
            void message.error("请输入盒型名称");
            return;
        }
        const isSoft = template.structure === "pouch" || template.structure === "spout-pouch" || template.structure === "pillow";
        const normalized: PackagingTemplate = {
            ...template,
            name,
            description: template.description.trim(),
            defaults: {
                ...template.defaults,
                windowWidth: isSoft ? 0 : template.defaults.windowWidth,
                windowHeight: isSoft ? 0 : template.defaults.windowHeight,
            },
        };
        try {
            validatePackagingParameters(normalized.defaults);
            const referenceMaterial = catalog.materials.find((m) => m.enabled) || catalog.materials[0];
            compilePackaging(newPackagingDocument(normalized, referenceMaterial));
            updateCatalog((c) => ({ ...c, templates: upsertItem(c.templates, normalized) }));
            setTemplate(undefined);
        } catch (e) {
            void message.error(e instanceof Error ? e.message : "盒型参数无效");
        }
    };

    const commitMaterial = () => {
        if (!material) return;
        const name = material.name.trim();
        const color = material.color.trim();
        const insideColor = material.insideColor.trim();
        if (!name) {
            void message.error("请输入材料名称");
            return;
        }
        if (!HEX_COLOR.test(color) || !HEX_COLOR.test(insideColor)) {
            void message.error("颜色格式须为 6 位十六进制，例如 #f0ece3");
            return;
        }
        if (material.thickness < 0.05 || material.thickness > 10 || material.roughness < 0 || material.roughness > 1 || material.metalness < 0 || material.metalness > 1) {
            void message.error("厚度、粗糙度或金属度超出允许范围");
            return;
        }
        updateCatalog((c) => ({
            ...c,
            materials: upsertItem(c.materials, { ...material, name, color, insideColor }),
        }));
        setMaterial(undefined);
    };

    const projectFilterActive = Boolean(userFilter.trim() || templateFilter);
    const templateFilterActive = Boolean(templateSearch.trim() || templateCategoryFilter);

    const navItems = [
        { value: "overview" as const, label: "概览", icon: <BarChart3 className="size-4" /> },
        { value: "projects" as const, label: "项目管理", icon: <FolderKanban className="size-4" />, count: list?.total ?? stats?.projects },
        { value: "templates" as const, label: "盒型目录", icon: <Box className="size-4" />, count: catalog?.templates.length },
        { value: "materials" as const, label: "材料库", icon: <Layers className="size-4" />, count: catalog?.materials.length },
        { value: "settings" as const, label: "开放与配额", icon: <SlidersHorizontal className="size-4" /> },
    ];

    return (
        <AdminPageFrame
            title="包装刀板"
            description="管理用户包装项目、前台参数化盒型与纸材库，以及保存和效果图配额。"
            scroll
            actions={
                <Button icon={<RefreshCw className="size-3.5" />} loading={busy} onClick={handleRefreshClick}>
                    刷新
                </Button>
            }
        >
            <div className="adm-workspace pkg-admin">
                <AdminStudioSubnav<Tab>
                    ariaLabel="包装刀板管理视图"
                    value={tab}
                    onChange={setTab}
                    items={navItems}
                    trailing={
                        savedCatalog ? (
                            <AdminStatusBadge label={dirty ? "草稿待保存" : savedCatalog.enabled ? `v${savedCatalog.revision} · 已开放` : `v${savedCatalog.revision} · 只读`} tone={dirty ? "warning" : savedCatalog.enabled ? "success" : "neutral"} />
                        ) : null
                    }
                />

                {error ? (
                    <AdminCallout
                        tone="error"
                        action={
                            <Button size="small" onClick={() => void run(() => reload())}>
                                重新加载
                            </Button>
                        }
                    >
                        {error}
                    </AdminCallout>
                ) : null}

                {!catalog ? (
                    <p className="pkg-admin-loading" role="status">
                        {busy ? "正在加载包装刀板目录…" : "目录加载失败，请点击重新加载。"}
                    </p>
                ) : (
                    <>
                        {tab === "overview" && stats && savedCatalog ? (
                            <div className="pkg-admin-stack">
                                <AdminStudioKpiGrid columns={4}>
                                    <AdminStudioKpi label="已保存项目" value={stats.projects} detail={`近 7 天新建 ${stats.last7Days}`} icon={<FolderKanban className="size-4" />} />
                                    <AdminStudioKpi label="使用用户" value={stats.users} detail={`单人上限 ${savedCatalog.maxProjects} 个`} icon={<Users className="size-4" />} />
                                    <AdminStudioKpi
                                        label="启用盒型"
                                        value={`${savedEnabledTemplates.length} / ${savedCatalog.templates.length}`}
                                        detail={savedEnabledTemplates[0] ? `默认：${savedEnabledTemplates[0].name}` : "未启用"}
                                        icon={<Box className="size-4" />}
                                    />
                                    <AdminStudioKpi
                                        label="服务状态"
                                        value={savedCatalog.enabled ? "已开放" : "只读"}
                                        badge={{
                                            label: savedCatalog.enabled && savedCatalog.mockupEnabled ? "效果图开启" : "效果图关闭",
                                            tone: savedCatalog.enabled && savedCatalog.mockupEnabled ? "success" : "neutral",
                                        }}
                                        detail={`材料 ${savedEnabledMaterials.length} 种`}
                                        icon={<ShieldCheck className="size-4" />}
                                    />
                                </AdminStudioKpiGrid>

                                <AdminStudioPanel
                                    title="各盒型项目分布"
                                    description="点击任一盒型可快速筛选对应用户项目。"
                                    flush
                                    actions={
                                        <Button size="small" onClick={() => setTab("projects")}>
                                            全部项目
                                        </Button>
                                    }
                                >
                                    <AdminDataTable<{ templateId: string; total: number }>
                                        table={{
                                            rowKey: "templateId",
                                            pagination: false,
                                            dataSource: stats.byTemplate || [],
                                            columns: [
                                                {
                                                    title: "盒型",
                                                    dataIndex: "templateId",
                                                    render: (id: string) => {
                                                        const found = templateNameById.get(id);
                                                        return found ? (
                                                            <div className="pkg-admin-template-lead">
                                                                <span className="pkg-admin-glyph-box">
                                                                    <PackagingStructureIcon structure={found.structure} />
                                                                </span>
                                                                <span>
                                                                    <strong>{found.name}</strong> <span className="pkg-admin-muted">· {STRUCTURE_LABELS[found.structure] || found.structure}</span>
                                                                </span>
                                                            </div>
                                                        ) : (
                                                            <span>
                                                                {id} <AdminStatusBadge label="已移除" tone="neutral" />
                                                            </span>
                                                        );
                                                    },
                                                },
                                                { title: "项目数", dataIndex: "total", width: 120 },
                                                {
                                                    title: "操作",
                                                    width: 120,
                                                    render: (_, row) => <AdminRowActions primary={{ label: "查看项目", onClick: () => openProjectsForTemplate(row.templateId) }} actions={[]} />,
                                                },
                                            ],
                                        }}
                                    />
                                </AdminStudioPanel>
                            </div>
                        ) : null}

                        {tab === "projects" ? (
                            <AdminDataTable<PackagingProjectSummary>
                                toolbar={
                                    <AdminSearchInput
                                        aria-label="按用户 ID 筛选包装项目"
                                        placeholder="输入用户 ID（精确匹配，回车查询）"
                                        value={userFilter}
                                        onValueChange={setUserFilter}
                                        onPressEnter={() => void run(() => loadProjects(1, { userId: userFilter, templateId: templateFilter }))}
                                    />
                                }
                                toolbarFilters={
                                    <>
                                        <AdminSelect
                                            ariaLabel="按盒型筛选项目"
                                            value={templateFilter}
                                            options={projectTemplateOptions}
                                            onChange={(next) => {
                                                setTemplateFilter(next);
                                                void run(() => loadProjects(1, { userId: userFilter, templateId: next }));
                                            }}
                                        />
                                        <Button disabled={busy} onClick={() => void run(() => loadProjects(1))}>
                                            查询
                                        </Button>
                                    </>
                                }
                                toolbarActive={projectFilterActive}
                                onReset={() => {
                                    setUserFilter("");
                                    setTemplateFilter("");
                                    void run(() => loadProjects(1, { userId: "", templateId: "" }));
                                }}
                                trailing={<span className="pkg-admin-muted">共 {list?.total || 0} 个项目</span>}
                                table={{
                                    rowKey: "id",
                                    loading: busy,
                                    dataSource: list?.items || [],
                                    pagination: false,
                                    scroll: { x: 760 },
                                    columns: [
                                        { title: "项目名称", dataIndex: "name" },
                                        {
                                            title: "盒型",
                                            dataIndex: "templateId",
                                            render: (id: string) => templateNameById.get(id)?.name || `${id}（已移除）`,
                                        },
                                        { title: "用户 ID", dataIndex: "userId", width: 220 },
                                        { title: "版本", dataIndex: "revision", width: 88, render: (v: number) => `v${v}` },
                                        { title: "更新时间", dataIndex: "updatedAt", width: 180, render: (date: string) => new Date(date).toLocaleString() },
                                        {
                                            title: "操作",
                                            width: 168,
                                            render: (_, p) => (
                                                <AdminRowActions
                                                    primary={{
                                                        label: "查看 / 导出",
                                                        icon: <Eye className="size-3.5" />,
                                                        onClick: () =>
                                                            void run(async () => {
                                                                const session = captureUserSession();
                                                                const item = await packagingApi.project(p.id, session.signal, true);
                                                                assertCurrentUserSession(session);
                                                                setPreview(item);
                                                            }),
                                                    }}
                                                    actions={[
                                                        {
                                                            key: "delete",
                                                            label: "删除",
                                                            icon: <Trash2 className="size-3.5" />,
                                                            danger: true,
                                                            confirm: {
                                                                title: `删除「${p.name}」`,
                                                                description: "删除用户的包装项目记录。原始图稿素材保留，操作写入管理员审计。",
                                                                okText: "删除项目",
                                                            },
                                                            onClick: () => removeProject(p),
                                                        },
                                                    ]}
                                                />
                                            ),
                                        },
                                    ],
                                }}
                                footer={list && list.total > 30 ? <PaginationBar current={list.page} pageSize={30} total={list.total} onChange={(page) => void run(() => loadProjects(page))} /> : undefined}
                            />
                        ) : null}

                        {tab === "templates" ? (
                            <AdminDataTable<PackagingTemplate>
                                toolbar={<AdminSearchInput aria-label="搜索盒型目录" placeholder="搜索名称、分类或结构" value={templateSearch} onValueChange={setTemplateSearch} />}
                                toolbarFilters={
                                    <AdminSelect ariaLabel="按盒型分类筛选" value={templateCategoryFilter} options={[{ value: "", label: "全部分类" }, ...CATEGORIES.map((value) => ({ value, label: value }))]} onChange={setTemplateCategoryFilter} />
                                }
                                toolbarActive={templateFilterActive}
                                onReset={() => {
                                    setTemplateSearch("");
                                    setTemplateCategoryFilter("");
                                }}
                                trailing={
                                    <Button
                                        type="primary"
                                        icon={<Plus className="size-3.5" />}
                                        onClick={() =>
                                            setTemplate({
                                                ...structuredClone(catalog.templates[0]),
                                                id: `template-${nanoid(10)}`,
                                                name: "新包装盒型",
                                                enabled: true,
                                            })
                                        }
                                    >
                                        新增盒型
                                    </Button>
                                }
                                table={{
                                    rowKey: "id",
                                    pagination: false,
                                    dataSource: filteredTemplates,
                                    scroll: { x: 860 },
                                    columns: [
                                        {
                                            title: "盒型名称",
                                            render: (_, t) => (
                                                <div className="pkg-admin-template-lead">
                                                    <span className="pkg-admin-glyph-box">
                                                        <PackagingStructureIcon structure={t.structure} />
                                                    </span>
                                                    <div className="pkg-admin-name-cell">
                                                        <div className="pkg-admin-name-row">
                                                            <strong>{t.name}</strong>
                                                            {t.id === defaultTemplateId ? <AdminStatusBadge label="前台默认" tone="info" /> : null}
                                                        </div>
                                                        {t.description ? <span className="pkg-admin-muted pkg-admin-clamp">{t.description}</span> : null}
                                                    </div>
                                                </div>
                                            ),
                                        },
                                        { title: "前台分类", dataIndex: "category", width: 112 },
                                        {
                                            title: "参数化结构",
                                            dataIndex: "structure",
                                            width: 136,
                                            render: (structure: PackagingStructure) => STRUCTURE_LABELS[structure] || structure,
                                        },
                                        {
                                            title: "默认尺寸（mm）",
                                            width: 156,
                                            render: (_, t) => (
                                                <span className="pkg-admin-mono">
                                                    {t.defaults.length} × {t.defaults.width} × {t.defaults.height}
                                                </span>
                                            ),
                                        },
                                        {
                                            title: "排序",
                                            width: 92,
                                            render: (_, t) => {
                                                const idx = catalog.templates.findIndex((item) => item.id === t.id);
                                                return (
                                                    <div className="pkg-admin-order">
                                                        <AdminIconButton
                                                            icon={ArrowUp}
                                                            aria-label={`上移盒型 ${t.name}`}
                                                            disabled={templateFilterActive || idx <= 0}
                                                            onClick={() => updateCatalog((c) => ({ ...c, templates: moveItem(c.templates, idx, -1) }))}
                                                        />
                                                        <AdminIconButton
                                                            icon={ArrowDown}
                                                            aria-label={`下移盒型 ${t.name}`}
                                                            disabled={templateFilterActive || idx < 0 || idx >= catalog.templates.length - 1}
                                                            onClick={() => updateCatalog((c) => ({ ...c, templates: moveItem(c.templates, idx, 1) }))}
                                                        />
                                                    </div>
                                                );
                                            },
                                        },
                                        {
                                            title: "开放",
                                            width: 80,
                                            render: (_, t) => {
                                                const lockDisable = t.enabled && enabledTemplateCount <= 1;
                                                return (
                                                    <AdminSwitch
                                                        size="sm"
                                                        aria-label={`开放盒型 ${t.name}`}
                                                        checked={t.enabled}
                                                        disabled={lockDisable}
                                                        onChange={(enabled) =>
                                                            updateCatalog((c) => ({
                                                                ...c,
                                                                templates: c.templates.map((v) => (v.id === t.id ? { ...v, enabled } : v)),
                                                            }))
                                                        }
                                                    />
                                                );
                                            },
                                        },
                                        {
                                            title: "操作",
                                            width: 190,
                                            render: (_, t) => {
                                                const cannotDelete = catalog.templates.length <= 1 || (t.enabled && enabledTemplateCount <= 1);
                                                return (
                                                    <AdminRowActions
                                                        primary={{ label: "编辑", onClick: () => setTemplate(structuredClone(t)) }}
                                                        actions={[
                                                            {
                                                                key: "copy",
                                                                label: "复制",
                                                                icon: <Copy className="size-3.5" />,
                                                                onClick: () =>
                                                                    setTemplate({
                                                                        ...structuredClone(t),
                                                                        id: `template-${nanoid(10)}`,
                                                                        name: `${t.name} 副本`,
                                                                        enabled: true,
                                                                    }),
                                                            },
                                                            {
                                                                key: "remove",
                                                                label: "移除",
                                                                danger: true,
                                                                disabled: cannotDelete,
                                                                confirm: {
                                                                    title: `移除盒型「${t.name}」`,
                                                                    description: "历史项目保留结构快照；再次保存时用户须改选其他启用盒型。",
                                                                    okText: "移除盒型",
                                                                },
                                                                onClick: () =>
                                                                    updateCatalog((c) => ({
                                                                        ...c,
                                                                        templates: c.templates.filter((v) => v.id !== t.id),
                                                                    })),
                                                            },
                                                        ]}
                                                    />
                                                );
                                            },
                                        },
                                    ],
                                }}
                            />
                        ) : null}

                        {tab === "materials" ? (
                            <AdminDataTable<PackagingMaterial>
                                toolbar={<AdminSearchInput aria-label="搜索包装材料" placeholder="搜索材料名称或色号" value={materialSearch} onValueChange={setMaterialSearch} />}
                                toolbarActive={Boolean(materialSearch.trim())}
                                onReset={() => setMaterialSearch("")}
                                trailing={
                                    <Button
                                        type="primary"
                                        icon={<Plus className="size-3.5" />}
                                        onClick={() =>
                                            setMaterial({
                                                ...structuredClone(catalog.materials[0]),
                                                id: `material-${nanoid(10)}`,
                                                name: "新材料",
                                                enabled: true,
                                            })
                                        }
                                    >
                                        新增材料
                                    </Button>
                                }
                                table={{
                                    rowKey: "id",
                                    pagination: false,
                                    dataSource: filteredMaterials,
                                    scroll: { x: 760 },
                                    columns: [
                                        {
                                            title: "材料名称",
                                            render: (_, m) => (
                                                <div className="pkg-admin-name-row">
                                                    <strong>{m.name}</strong>
                                                    {m.id === defaultMaterialId ? <AdminStatusBadge label="前台默认" tone="info" /> : null}
                                                </div>
                                            ),
                                        },
                                        { title: "厚度", dataIndex: "thickness", width: 100, render: (v: number) => `${v} mm` },
                                        {
                                            title: "外 / 内侧颜色",
                                            width: 224,
                                            render: (_, m) => (
                                                <div className="pkg-admin-swatches">
                                                    <span className="pkg-admin-swatch-stack" aria-hidden>
                                                        <span className="pkg-admin-swatch-outer" style={{ backgroundColor: m.color }} />
                                                        <span className="pkg-admin-swatch-inner" style={{ backgroundColor: m.insideColor }} />
                                                    </span>
                                                    <span className="pkg-admin-mono">
                                                        {m.color} / {m.insideColor}
                                                    </span>
                                                </div>
                                            ),
                                        },
                                        {
                                            title: "材质表现",
                                            width: 170,
                                            render: (_, m) => (
                                                <span className="pkg-admin-muted">
                                                    粗糙 {m.roughness} · 金属 {m.metalness}
                                                </span>
                                            ),
                                        },
                                        {
                                            title: "排序",
                                            width: 92,
                                            render: (_, m) => {
                                                const idx = catalog.materials.findIndex((item) => item.id === m.id);
                                                return (
                                                    <div className="pkg-admin-order">
                                                        <AdminIconButton
                                                            icon={ArrowUp}
                                                            aria-label={`上移材料 ${m.name}`}
                                                            disabled={Boolean(materialSearch.trim()) || idx <= 0}
                                                            onClick={() => updateCatalog((c) => ({ ...c, materials: moveItem(c.materials, idx, -1) }))}
                                                        />
                                                        <AdminIconButton
                                                            icon={ArrowDown}
                                                            aria-label={`下移材料 ${m.name}`}
                                                            disabled={Boolean(materialSearch.trim()) || idx < 0 || idx >= catalog.materials.length - 1}
                                                            onClick={() => updateCatalog((c) => ({ ...c, materials: moveItem(c.materials, idx, 1) }))}
                                                        />
                                                    </div>
                                                );
                                            },
                                        },
                                        {
                                            title: "开放",
                                            width: 80,
                                            render: (_, m) => {
                                                const lockDisable = m.enabled && enabledMaterialCount <= 1;
                                                return (
                                                    <AdminSwitch
                                                        size="sm"
                                                        aria-label={`开放材料 ${m.name}`}
                                                        checked={m.enabled}
                                                        disabled={lockDisable}
                                                        onChange={(enabled) =>
                                                            updateCatalog((c) => ({
                                                                ...c,
                                                                materials: c.materials.map((v) => (v.id === m.id ? { ...v, enabled } : v)),
                                                            }))
                                                        }
                                                    />
                                                );
                                            },
                                        },
                                        {
                                            title: "操作",
                                            width: 140,
                                            render: (_, m) => {
                                                const cannotDelete = catalog.materials.length <= 1 || (m.enabled && enabledMaterialCount <= 1);
                                                return (
                                                    <AdminRowActions
                                                        primary={{ label: "编辑", onClick: () => setMaterial(structuredClone(m)) }}
                                                        actions={[
                                                            {
                                                                key: "remove",
                                                                label: "移除",
                                                                danger: true,
                                                                disabled: cannotDelete,
                                                                confirm: {
                                                                    title: `移除材料「${m.name}」`,
                                                                    description: "历史项目保留当前材料快照；再次保存时用户须改选其他启用材料。",
                                                                    okText: "移除材料",
                                                                },
                                                                onClick: () =>
                                                                    updateCatalog((c) => ({
                                                                        ...c,
                                                                        materials: c.materials.filter((v) => v.id !== m.id),
                                                                    })),
                                                            },
                                                        ]}
                                                    />
                                                );
                                            },
                                        },
                                    ],
                                }}
                            />
                        ) : null}

                        {tab === "settings" ? (
                            <div className="pkg-admin-settings">
                                <SettingsSectionCard
                                    icon={<SlidersHorizontal className="size-4" />}
                                    title="前台写入与项目配额"
                                    description="控制普通用户是否可新建、导入、保存包装方案及单人保存上限。"
                                    status={{ label: catalog.enabled ? "已开放写入" : "只读模式", color: catalog.enabled ? "success" : "warning" }}
                                    footer={<span className="pkg-admin-muted">当前目录版本 v{catalog.revision}</span>}
                                >
                                    <div className="pkg-admin-setting-list">
                                        <div className="pkg-admin-setting-row">
                                            <div>
                                                <div className="pkg-admin-setting-label">允许新建、导入与保存</div>
                                                <div className="pkg-admin-setting-help">关闭后前台进入只读模式，已有方案仍可查看与导出。</div>
                                            </div>
                                            <AdminSwitch aria-label="允许新建与保存" checked={catalog.enabled} onChange={(enabled) => updateCatalog((c) => ({ ...c, enabled }))} />
                                        </div>
                                        <div className="pkg-admin-setting-row">
                                            <div>
                                                <div className="pkg-admin-setting-label">每用户项目配额（1–500）</div>
                                                <div className="pkg-admin-setting-help">前台项目列表将同步显示当前已用数量与上限。</div>
                                            </div>
                                            <InputNumber
                                                aria-label="每用户项目配额"
                                                min={1}
                                                max={500}
                                                value={catalog.maxProjects}
                                                onChange={(value) => {
                                                    if (value !== null) updateCatalog((c) => ({ ...c, maxProjects: value }));
                                                }}
                                            />
                                        </div>
                                    </div>
                                </SettingsSectionCard>

                                <SettingsSectionCard
                                    icon={<Sparkles className="size-4" />}
                                    title="AI 包装效果图"
                                    description="控制前台 3D 包装生成真实棚拍、生活场景与创意提案效果图。"
                                    status={{
                                        label: catalog.enabled && catalog.mockupEnabled ? "已开放" : "已关闭",
                                        color: catalog.enabled && catalog.mockupEnabled ? "success" : "neutral",
                                    }}
                                >
                                    <div className="pkg-admin-setting-list">
                                        <div className="pkg-admin-setting-row">
                                            <div>
                                                <div className="pkg-admin-setting-label">允许模型生成包装效果图</div>
                                                <div className="pkg-admin-setting-help">{catalog.enabled ? "生图沿用渠道模型与积分规则；关闭后历史效果图仍可查看下载。" : "写入权限关闭时效果图生成同步暂停，请先开启上方「允许新建、导入与保存」。"}</div>
                                            </div>
                                            <AdminSwitch aria-label="允许模型生成包装效果图" checked={catalog.mockupEnabled} disabled={!catalog.enabled} onChange={(mockupEnabled) => updateCatalog((c) => ({ ...c, mockupEnabled }))} />
                                        </div>
                                    </div>
                                </SettingsSectionCard>
                            </div>
                        ) : null}
                    </>
                )}

                <AdminStudioFloatingSaveBar visible={dirty} saving={busy} message="目录与配额修改尚未保存，保存后将同步更新前台" onDiscard={revertDraft} onSave={() => void run(saveCatalog)} />
            </div>

            <AdminModal
                title={template ? (catalog?.templates.some((t) => t.id === template.id) ? `编辑盒型 · ${template.name}` : "新增盒型") : "盒型编辑"}
                open={!!template}
                onCancel={() => setTemplate(undefined)}
                width={680}
                onOk={commitTemplate}
                okText="应用到草稿"
                cancelText="取消"
            >
                {template ? (
                    <div className="pkg-admin-form">
                        <div className="pkg-admin-form-grid">
                            <label>
                                <span>名称</span>
                                <Input aria-label="盒型名称" maxLength={80} value={template.name} onChange={(e) => setTemplate({ ...template, name: e.target.value })} />
                            </label>
                            <label>
                                <span>前台分类</span>
                                <AdminSelect ariaLabel="盒型分类" appearance="field" value={template.category} options={CATEGORIES.map((value) => ({ value, label: value }))} onChange={(category) => setTemplate({ ...template, category })} />
                            </label>
                            <label className="pkg-admin-form-span-2">
                                <span>参数化结构</span>
                                <AdminSelect
                                    ariaLabel="盒型结构"
                                    appearance="field"
                                    value={template.structure}
                                    options={STRUCTURE_OPTIONS}
                                    onChange={(structure) => {
                                        const next = structure as PackagingStructure;
                                        const soft = next === "pouch" || next === "spout-pouch" || next === "pillow";
                                        setTemplate({
                                            ...template,
                                            structure: next,
                                            defaults: soft ? { ...template.defaults, windowWidth: 0, windowHeight: 0 } : template.defaults,
                                        });
                                    }}
                                />
                            </label>
                            <label className="pkg-admin-form-span-2">
                                <span>说明</span>
                                <Input.TextArea aria-label="盒型说明" rows={2} maxLength={800} placeholder="用于前台搜索与悬停提示，可留空" value={template.description} onChange={(e) => setTemplate({ ...template, description: e.target.value })} />
                            </label>
                        </div>
                        <div className="pkg-admin-subhead">默认结构参数（纸材厚度由所选材料决定）</div>
                        <div className="pkg-admin-parameter-grid">
                            {editableParametersForStructure(template.structure, template.defaults).map((spec) => (
                                <label key={spec.key}>
                                    <span>{spec.label}</span>
                                    <InputNumber
                                        aria-label={spec.label}
                                        value={template.defaults[spec.key]}
                                        min={spec.min}
                                        max={spec.max}
                                        step={spec.step ?? 0.1}
                                        onChange={(value) => {
                                            if (value !== null) {
                                                setTemplate({
                                                    ...template,
                                                    defaults: { ...template.defaults, [spec.key]: value },
                                                });
                                            }
                                        }}
                                    />
                                </label>
                            ))}
                        </div>
                    </div>
                ) : null}
            </AdminModal>

            <AdminModal
                title={material ? (catalog?.materials.some((m) => m.id === material.id) ? `编辑材料 · ${material.name}` : "新增材料") : "材料编辑"}
                open={!!material}
                onCancel={() => setMaterial(undefined)}
                width={520}
                onOk={commitMaterial}
                okText="应用到草稿"
                cancelText="取消"
            >
                {material ? (
                    <div className="pkg-admin-form">
                        <label>
                            <span>材料名称</span>
                            <Input aria-label="材料名称" maxLength={80} value={material.name} onChange={(e) => setMaterial({ ...material, name: e.target.value })} />
                        </label>
                        <div className="pkg-admin-form-grid">
                            <label>
                                <span>外侧颜色</span>
                                <div className="pkg-admin-color-input">
                                    <input type="color" aria-label="外侧颜色选择器" value={HEX_COLOR.test(material.color) ? material.color : "#ffffff"} onChange={(e) => setMaterial({ ...material, color: e.target.value })} />
                                    <Input aria-label="外侧颜色色号" maxLength={7} value={material.color} onChange={(e) => setMaterial({ ...material, color: e.target.value })} />
                                </div>
                            </label>
                            <label>
                                <span>内侧颜色</span>
                                <div className="pkg-admin-color-input">
                                    <input type="color" aria-label="内侧颜色选择器" value={HEX_COLOR.test(material.insideColor) ? material.insideColor : "#eeeeee"} onChange={(e) => setMaterial({ ...material, insideColor: e.target.value })} />
                                    <Input aria-label="内侧颜色色号" maxLength={7} value={material.insideColor} onChange={(e) => setMaterial({ ...material, insideColor: e.target.value })} />
                                </div>
                            </label>
                        </div>
                        <div className="pkg-admin-parameter-grid">
                            {(
                                [
                                    ["thickness", "厚度（mm）", 0.05, 10, 0.05],
                                    ["roughness", "粗糙度（0–1）", 0, 1, 0.05],
                                    ["metalness", "金属度（0–1）", 0, 1, 0.05],
                                ] as const
                            ).map(([key, label, min, max, step]) => (
                                <label key={key}>
                                    <span>{label}</span>
                                    <InputNumber
                                        aria-label={label}
                                        value={material[key]}
                                        min={min}
                                        max={max}
                                        step={step}
                                        onChange={(value) => {
                                            if (value !== null) setMaterial({ ...material, [key]: value });
                                        }}
                                    />
                                </label>
                            ))}
                        </div>
                    </div>
                ) : null}
            </AdminModal>

            <AdminModal title={preview ? `${preview.name} · 只读预览` : "项目预览"} open={!!preview} onCancel={() => setPreview(undefined)} width="min(1360px, 94vw)" footer={null} centered>
                {preview ? <ProjectPreview key={preview.id} project={preview} /> : null}
            </AdminModal>
        </AdminPageFrame>
    );
}

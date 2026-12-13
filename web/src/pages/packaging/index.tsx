import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useBlocker, useSearchParams } from "react-router";
import { Download, FolderOpen, LayoutPanelLeft, PackageOpen, Plus, Save, Settings2, X, Undo2, Redo2, Printer, Sparkles } from "lucide-react";
import { App } from "antd";
import { AppModal } from "@/components/ui/product/app-modal";
import { compilePackaging } from "@/lib/packaging/geometry";
import { downloadPackaging, packagingProjectZip } from "@/lib/packaging/delivery";
import { validatePackagingParameters, type PackagingProject } from "@/lib/packaging/types";
import { useUserStore } from "@/stores/use-user-store";
import { useRequireLogin } from "@/hooks/use-require-login";
import { captureUserSession, assertCurrentUserSession } from "@/lib/user-scope";
import { packagingApi } from "@/services/api/packaging";
import { PackagingDieline } from "./packaging-dieline";
import { PackagingParametersPanel } from "./packaging-parameters";
import { PackagingViewport } from "./packaging-viewport";
import { usePackagingProject } from "./use-packaging-project";
import { PackagingProduction } from "./packaging-production";
import { PackagingPreflightPanel } from "./packaging-preflight";
import { PackagingMockups } from "./packaging-mockups";
import { PackagingDesignPanel, PackagingLayerInspector } from "./packaging-design";
import { PackagingSurfacePanel } from "./packaging-surface";
import { PackagingDelivery } from "./packaging-delivery";
import { PackagingShowcaseModal } from "./packaging-showcase";
import { packagingResourceIds } from "@/lib/packaging/layers";
import type { PackagingDocument } from "@/lib/packaging/types";
import { measurePackagingText } from "@/lib/packaging/typography";
import "./packaging.css";

export default function PackagingPage() {
    const state = usePackagingProject();
    const { modal } = App.useApp();
    const [search, setSearch] = useSearchParams();
    const [selected, setSelected] = useState("");
    const [selectedArtwork, setSelectedArtwork] = useState("");
    const [preflight, setPreflight] = useState(false);
    const [history, setHistory] = useState(false);
    const [parameters, setParameters] = useState(false);
    const [stage, setStage] = useState<"structure" | "design" | "model" | "delivery">("model");
    const [production, setProduction] = useState(false);
    const [showcaseOpen, setShowcaseOpen] = useState(false);
    const [mockups, setMockups] = useState<{ project: PackagingProject; reference?: Blob }>();
    const userId = useUserStore((s) => s.user?.id);
    const currentProject = useRef(state.project);
    currentProject.current = state.project;
    const [split, setSplit] = useState(50);
    const panels = useRef<HTMLDivElement>(null);
    const importer = useRef<HTMLInputElement>(null);
    const busy = state.status !== "ready";
    const requireLogin = useRequireLogin();
    const blocker = useBlocker(({ currentLocation, nextLocation }) => Boolean(userId) && state.dirty && currentLocation.pathname !== nextLocation.pathname);
    const doc = state.project?.document;
    const viewLayout = doc?.view.layout === "split" ? "split" : stage === "model" ? "model" : "dieline";
    useEffect(() => setParameters(false), [stage]);
    useEffect(() => setMockups(undefined), [userId, state.project?.id]);
    useEffect(() => {
        setSelected("");
        setSelectedArtwork("");
    }, [state.project?.id, doc?.template.structure]);
    const geometry = useMemo(() => {
        if (!doc) return { layout: undefined, error: "" };
        try {
            validatePackagingParameters(doc.parameters);
            return { layout: compilePackaging(doc), error: "" };
        } catch (e) {
            return { layout: undefined, error: e instanceof Error ? e.message : "结构参数无效" };
        }
    }, [doc?.parameters, doc?.template]);
    const templateNameById = useMemo(() => {
        const map = new Map<string, string>();
        for (const t of state.catalog?.templates || []) map.set(t.id, t.name);
        return map;
    }, [state.catalog?.templates]);
    const restored = useRef(false);
    useEffect(() => {
        if (!userId || !state.catalog || restored.current) return;
        restored.current = true;
        const id = search.get("project");
        if (id) void state.load(id).catch((e: unknown) => state.setError(e instanceof Error ? e.message : "项目读取失败"));
    }, [state.catalog, userId]);
    useEffect(() => {
        if (state.project?.id) setSearch({ project: state.project.id }, { replace: true });
    }, [state.project?.id]);
    useEffect(() => {
        if (!userId || !state.dirty) return;
        const warn = (e: BeforeUnloadEvent) => {
            e.preventDefault();
            e.returnValue = "";
        };
        window.addEventListener("beforeunload", warn);
        return () => window.removeEventListener("beforeunload", warn);
    }, [state.dirty, userId]);
    useEffect(() => {
        if (blocker.state !== "blocked") return;
        modal.confirm({ title: "离开包装刀板", content: "当前编辑尚未保存，离开后将放弃这些修改。", okText: "放弃并离开", cancelText: "继续编辑", onOk: () => blocker.proceed(), onCancel: () => blocker.reset() });
    }, [blocker.state]);
    useEffect(() => {
        const shortcut = (e: KeyboardEvent) => {
            if (busy || !(e.metaKey || e.ctrlKey) || e.altKey || !(e.target instanceof HTMLElement) || e.target.closest("input, textarea, select, [contenteditable='true'], [role='dialog']")) return;
            if (e.key.toLowerCase() === "z") {
                e.preventDefault();
                if (e.shiftKey) state.redo();
                if (!e.shiftKey) state.undo();
            }
            if (e.key.toLowerCase() === "y") {
                e.preventDefault();
                state.redo();
            }
        };
        window.addEventListener("keydown", shortcut);
        return () => window.removeEventListener("keydown", shortcut);
    }, [busy, state.undo, state.redo]);
    const execute = (operation: () => void | Promise<void>) => {
        if (!requireLogin()) return;
        void Promise.resolve()
            .then(operation)
            .catch((e: unknown) => state.setError(e instanceof Error ? e.message : "操作失败"));
    };
    const switchProject = (operation: () => void | Promise<void>) => {
        if (!state.dirty) {
            execute(operation);
            return;
        }
        modal.confirm({ title: "当前修改尚未保存", content: "切换后会放弃当前未保存的编辑。可先保存或另存副本。", okText: "放弃并切换", cancelText: "继续编辑", onOk: () => execute(operation) });
    };
    const changeTemplate = (id: string) => {
        const template = state.catalog!.templates.find((t) => t.id === id)!;
        const apply = () => {
            state.updateDocument((d) => ({ ...d, template: structuredClone(template), parameters: { ...template.defaults, thickness: d.material.thickness }, artworks: [], view: { ...d.view, fold: 1, open: 0 } }));
            setSelected("");
            setSelectedArtwork("");
        };
        if (doc?.artworks.length) {
            modal.confirm({ title: "切换包装结构", content: "各面的结构与尺寸将更新，当前贴图会移出此方案。原上传素材仍保留。", okText: "切换结构", onOk: apply });
            return;
        }
        apply();
    };
    const editDesign = (update: (document: PackagingDocument) => PackagingDocument, group?: string) => {
        if (!requireLogin()) return;
        state.updateDocument(update, group);
    };
    const exportPackage = () =>
        execute(async () => {
            const session = captureUserSession();
            if (packagingResourceIds(doc!).some((id) => !state.resources.has(id))) throw new Error("图稿未加载完成，不能导出完整方案包");
            const used = new Map([...state.resources].filter(([id]) => packagingResourceIds(doc!).includes(id)));
            await document.fonts.ready;
            const blob = await packagingProjectZip(state.project!.name, doc!, used, geometry.layout!, state.images, measurePackagingText);
            assertCurrentUserSession(session);
            downloadPackaging(blob, state.project!.name, "zip");
        });
    if (state.status === "loading")
        return (
            <div className="pkg-empty" role="status">
                正在读取包装刀板目录…
            </div>
        );
    if (!state.catalog || !doc || !state.project)
        return (
            <div className="pkg-empty">
                <PackageOpen size={32} />
                <h2>包装刀板</h2>
                <p>{state.error || "后台尚未提供启用的盒型和材料。"}</p>
                <button type="button" onClick={() => window.location.reload()}>
                    重新读取
                </button>
                {state.catalog ? (
                    <div className="pkg-project-list">
                        <p>已有包装项目</p>
                        {state.projects.map((p) => (
                            <button type="button" key={p.id} onClick={() => execute(() => state.load(p.id))}>
                                {p.name} · v{p.revision}
                            </button>
                        ))}
                        <div className="pkg-toolbar">
                            <button type="button" disabled={state.page <= 1} onClick={() => execute(() => state.loadPage(state.page - 1))}>
                                上一页
                            </button>
                            <span>共 {state.total} 个</span>
                            <button type="button" disabled={state.page * 30 >= state.total} onClick={() => execute(() => state.loadPage(state.page + 1))}>
                                下一页
                            </button>
                        </div>
                    </div>
                ) : null}
            </div>
        );
    const selectStage = (nextStage: "structure" | "design" | "model" | "delivery") => {
        setStage(nextStage);
        if (nextStage !== "delivery" && doc && doc.view.layout !== "split") {
            state.updateView({ layout: nextStage === "model" ? "model" : "dieline" });
        }
    };
    const openHistoryModal = () => {
        if (!requireLogin()) return;
        setHistory(true);
    };
    return (
        <main className={`pkg-workbench ${parameters ? "show-parameters" : ""}`}>
            <header className="pkg-page-header">
                <div className="pkg-page-identity">
                    <span className="pkg-brand-badge" aria-hidden>
                        <PackageOpen size={17} />
                    </span>
                    <div className="pkg-identity-meta">
                        <div className="pkg-identity-top">
                            <h1>包装刀板</h1>
                            <span className={`pkg-save-pill ${state.dirty ? "is-dirty" : state.project.id ? "is-saved" : ""}`}>
                                {state.status === "saving" ? "保存中" : state.dirty ? "有未保存修改" : state.project.id ? `已保存到服务器 · v${state.project.revision}` : "新方案"}
                            </span>
                        </div>
                        <input aria-label="包装项目名称" className="pkg-name-input" maxLength={120} placeholder="点击命名包装方案" value={state.project.name} onChange={(e) => state.edit((p) => ({ ...p, name: e.target.value }), "project-name")} />
                    </div>
                </div>

                <nav className="pkg-stage-tabs" aria-label="包装工作区">
                    {(["structure", "design", "model", "delivery"] as const).map((value, i) => (
                        <button type="button" key={value} aria-pressed={stage === value} onClick={() => selectStage(value)}>
                            <span>{i + 1}</span>
                            {["结构", "设计", "3D 与工艺", "交付"][i]}
                        </button>
                    ))}
                </nav>

                <div className="pkg-toolbar pkg-header-actions">
                    <button type="button" aria-label="撤销包装编辑" title="撤销 · Ctrl/Cmd+Z" disabled={busy || !state.canUndo} onClick={state.undo}>
                        <Undo2 size={15} />
                    </button>
                    <button type="button" aria-label="重做包装编辑" title="重做 · Ctrl/Cmd+Shift+Z" disabled={busy || !state.canRedo} onClick={state.redo}>
                        <Redo2 size={15} />
                    </button>
                    {stage !== "delivery" ? (
                        <button type="button" className="pkg-mobile-settings" aria-pressed={parameters} onClick={() => setParameters((v) => !v)}>
                            <Settings2 size={15} />
                            {stage === "design" ? "图层" : stage === "model" ? "工艺" : "参数"}
                        </button>
                    ) : null}
                    <button type="button" className="pkg-showcase-btn" onClick={() => setShowcaseOpen(true)}>
                        <Sparkles size={14} />
                        精选案例
                    </button>
                    <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                            switchProject(() => {
                                state.newProject(state.catalog!.templates[0]);
                                setSearch({}, { replace: true });
                                setSelected("");
                                setSelectedArtwork("");
                            })
                        }
                    >
                        <Plus size={15} />
                        新建
                    </button>
                    <button type="button" onClick={openHistoryModal}>
                        <FolderOpen size={15} />
                        项目
                    </button>
                    <button type="button" data-requires-login disabled={busy || !state.catalog.enabled} onClick={() => importer.current?.click()}>
                        导入
                    </button>
                    <button type="button" disabled={busy || !geometry.layout || !state.catalog.enabled} className="pkg-primary" onClick={() => execute(() => state.save())}>
                        <Save size={15} />
                        保存
                    </button>
                    <button type="button" disabled={busy || !geometry.layout || !state.catalog.enabled} onClick={() => execute(() => state.save(true))}>
                        另存
                    </button>
                </div>
            </header>
            {!state.catalog.enabled ? <div className="pkg-notice">包装刀板当前未开放写入。已有方案可查看和导出。</div> : null}
            {!userId ? <div className="pkg-guest-strip">当前为完整互动示例 · 点击「精选案例」可一键切换多款行业 3D 样板，保存与导出文件需登录</div> : null}
            {state.error ? (
                <div className="pkg-error" role="alert">
                    <span>{state.error}</span>
                    <button type="button" className="pkg-icon" aria-label="关闭错误提示" onClick={() => state.setError("")}>
                        <X size={16} />
                    </button>
                </div>
            ) : null}
            <div className="pkg-body">
                {stage === "structure" ? (
                    <PackagingParametersPanel
                        key={state.project.id || "new"}
                        catalog={state.catalog}
                        document={doc}
                        layout={geometry.layout}
                        onDocument={state.updateDocument}
                        onTemplate={changeTemplate}
                        onDesign={() => selectStage("design")}
                        onOpenShowcase={() => setShowcaseOpen(true)}
                        busy={busy}
                    />
                ) : null}
                {stage === "design" && geometry.layout ? (
                    <PackagingDesignPanel
                        document={doc}
                        layout={geometry.layout}
                        selected={selected}
                        selectedArtwork={selectedArtwork}
                        busy={busy}
                        onSelect={setSelected}
                        onSelectArtwork={(id) => {
                            setSelectedArtwork(id);
                            setParameters(false);
                        }}
                        onDocument={editDesign}
                        onUpload={(file, panelId, role) => execute(() => state.upload(file, panelId, role))}
                    />
                ) : null}
                {stage === "model" ? <PackagingSurfacePanel document={doc} onChange={(surface) => state.updateDocument((d) => ({ ...d, surface }), "surface")} onViewChange={state.updateView} onNext={() => selectStage("delivery")} /> : null}
                <div className="pkg-main">
                    {stage !== "delivery" ? (
                        <div className="pkg-workspace-toolbar">
                            <div className="pkg-toolbar pkg-view-pill">
                                {(
                                    [
                                        ["split", "并排"],
                                        ["dieline", "刀版"],
                                        ["model", "3D"],
                                    ] as const
                                ).map(([layout, label]) => (
                                    <button
                                        type="button"
                                        key={layout}
                                        aria-pressed={viewLayout === layout}
                                        onClick={() => {
                                            if (layout === "model") setStage("model");
                                            if (layout === "dieline" && stage === "model") setStage("design");
                                            state.updateView({ layout });
                                        }}
                                    >
                                        {layout === "split" ? <LayoutPanelLeft size={14} /> : null}
                                        {label}
                                    </button>
                                ))}
                            </div>
                            <span className="pkg-spec-pill">
                                {state.project.document.template.name} · {doc.parameters.length} × {doc.parameters.width} × {doc.parameters.height} mm
                            </span>
                            <button type="button" disabled={!geometry.layout || busy} onClick={() => setProduction(true)}>
                                <Printer size={14} />
                                生产试算
                            </button>
                            <button type="button" disabled={!geometry.layout || busy} onClick={() => setPreflight(true)}>
                                交付检查
                            </button>
                            <button
                                type="button"
                                disabled={Boolean(userId) && (!state.project.id || busy)}
                                onClick={() =>
                                    execute(async () => {
                                        const session = captureUserSession();
                                        const id = state.project!.id;
                                        const saved = await packagingApi.project(id, session.signal);
                                        assertCurrentUserSession(session);
                                        if (currentProject.current?.id === id) setMockups({ project: saved });
                                    })
                                }
                            >
                                <Sparkles size={14} />
                                效果图库
                            </button>
                            <button type="button" disabled={!geometry.layout || busy} onClick={exportPackage}>
                                <Download size={14} />
                                方案包
                            </button>
                        </div>
                    ) : null}
                    {geometry.error ? (
                        <div className="pkg-empty" role="alert">
                            <p>{geometry.error}</p>
                            <span>修正左侧参数后继续预览。</span>
                        </div>
                    ) : geometry.layout && stage === "delivery" ? (
                        <PackagingDelivery
                            document={doc}
                            layout={geometry.layout}
                            images={state.images}
                            imageRevision={state.imageRevision}
                            name={state.project.name}
                            onError={state.setError}
                            onSelect={(id) => {
                                setSelectedArtwork(id);
                                setStage("design");
                                if (doc.view.layout === "model") state.updateView({ layout: "dieline" });
                            }}
                            onPackage={exportPackage}
                            onProof={() => setProduction(true)}
                        />
                    ) : geometry.layout ? (
                        <div className={`pkg-panels is-${viewLayout}`} ref={panels} style={{ "--pkg-split": `${split}%` } as CSSProperties}>
                            {viewLayout !== "model" ? (
                                <PackagingDieline
                                    document={doc}
                                    layout={geometry.layout}
                                    selected={selected}
                                    onSelect={setSelected}
                                    selectedArtwork={selectedArtwork}
                                    onSelectArtwork={setSelectedArtwork}
                                    onInteractionStart={state.beginArtworkInteraction}
                                    onInteractionCancel={state.cancelArtworkInteraction}
                                    onArtwork={(id, change) => editDesign((d) => ({ ...d, artworks: d.artworks.map((a) => (a.id === id ? { ...a, ...change } : a)) }), `drag-${id}`)}
                                    onInteractionEnd={state.endHistoryGroup}
                                    onUpload={(file) => execute(() => state.upload(file, selected))}
                                    name={state.project.name}
                                    resources={state.resources}
                                    onError={state.setError}
                                    onViewChange={state.updateView}
                                    readOnly={!userId}
                                    busy={busy}
                                />
                            ) : null}
                            {viewLayout === "split" ? (
                                <div
                                    className="pkg-divider"
                                    role="separator"
                                    aria-label="调整刀版与模型宽度"
                                    aria-valuenow={split}
                                    tabIndex={0}
                                    onKeyDown={(e) => {
                                        if (e.key === "ArrowLeft") setSplit((v) => Math.max(25, v - 5));
                                        if (e.key === "ArrowRight") setSplit((v) => Math.min(75, v + 5));
                                    }}
                                    onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
                                    onPointerMove={(e) => {
                                        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                                        const b = panels.current!.getBoundingClientRect();
                                        setSplit(Math.min(75, Math.max(25, ((e.clientX - b.left) / b.width) * 100)));
                                    }}
                                    onPointerUp={(e) => e.currentTarget.releasePointerCapture(e.pointerId)}
                                />
                            ) : null}
                            {viewLayout !== "dieline" ? (
                                <PackagingViewport
                                    document={doc}
                                    layout={geometry.layout}
                                    images={state.images}
                                    imageRevision={state.imageRevision}
                                    onChange={state.updateView}
                                    onError={state.setError}
                                    name={state.project.name}
                                    mockupDisabled={Boolean(userId) && (busy || state.dirty || !state.project.id || !state.catalog.enabled || !state.catalog.mockupEnabled)}
                                    onMockup={(reference) => {
                                        if (!requireLogin()) return;
                                        if (currentProject.current !== state.project) {
                                            state.setError("截图期间方案有变化，请保存后重新截取参考图");
                                            return;
                                        }
                                        setMockups({ project: state.project!, reference });
                                    }}
                                />
                            ) : null}
                        </div>
                    ) : null}
                    <footer className="pkg-statusbar">
                        <span>{geometry.layout ? `面板 ${geometry.layout.panels.length} · 用纸面积 ${(geometry.layout.areaMm2 / 1_000_000).toFixed(3)} m² · 出血 ${doc.parameters.bleed} mm` : "参数待修正"}</span>
                        <details>
                            <summary>结构核对</summary>
                            {geometry.layout?.warnings.map((v) => (
                                <p key={v}>{v}</p>
                            ))}
                        </details>
                    </footer>
                </div>
                {stage === "design" && geometry.layout ? (
                    <PackagingLayerInspector
                        document={doc}
                        layout={geometry.layout}
                        selected={selected}
                        selectedArtwork={selectedArtwork}
                        busy={busy}
                        onSelect={setSelected}
                        onSelectArtwork={setSelectedArtwork}
                        onDocument={editDesign}
                        onUpload={(file, panelId, role) => execute(() => state.upload(file, panelId, role))}
                    />
                ) : null}
            </div>
            <AppModal open={!!mockups} onCancel={() => setMockups(undefined)} title="包装模型效果图" width={960} footer={null} centered styles={{ body: { maxHeight: "calc(100dvh - 128px)", overflowY: "auto" } }} destroyOnHidden>
                {mockups ? <PackagingMockups key={`${userId}-${mockups.project.id}`} project={mockups.project} reference={mockups.reference} enabled={state.catalog.enabled && state.catalog.mockupEnabled} /> : null}
            </AppModal>
            <AppModal open={production} onCancel={() => setProduction(false)} title="白样打印与整纸拼版" width={760} footer={null} centered styles={{ body: { maxHeight: "calc(100dvh - 128px)", overflowY: "auto" } }} destroyOnHidden>
                {geometry.layout ? <PackagingProduction layout={geometry.layout} name={state.project.name} onError={state.setError} /> : null}
            </AppModal>
            <AppModal open={preflight} onCancel={() => setPreflight(false)} title="包装交付检查" width={760} footer={null} centered styles={{ body: { maxHeight: "calc(100dvh - 128px)", overflowY: "auto" } }} destroyOnHidden>
                {geometry.layout ? (
                    <PackagingPreflightPanel
                        document={doc}
                        layout={geometry.layout}
                        images={state.images}
                        imageRevision={state.imageRevision}
                        name={state.project.name}
                        onSelect={(id) => {
                            setSelectedArtwork(id);
                            setStage("design");
                            if (doc.view.layout === "model") state.updateView({ layout: "dieline" });
                            setPreflight(false);
                        }}
                    />
                ) : null}
            </AppModal>
            <AppModal open={history} onCancel={() => setHistory(false)} title="包装项目" width={720} footer={null} centered styles={{ body: { maxHeight: "calc(100dvh - 128px)", overflowY: "auto" } }}>
                <div className="pkg-project-list">
                    {state.projects.length ? (
                        state.projects.map((p) => (
                            <button
                                type="button"
                                key={p.id}
                                disabled={busy}
                                onClick={() =>
                                    switchProject(async () => {
                                        await state.load(p.id);
                                        setHistory(false);
                                        setSelected("");
                                    })
                                }
                            >
                                <strong>{p.name}</strong>
                                <span>
                                    {templateNameById.get(p.templateId) || p.templateId} · v{p.revision}
                                </span>
                                <small>{new Date(p.updatedAt).toLocaleString()}</small>
                            </button>
                        ))
                    ) : (
                        <p>尚未保存包装项目。</p>
                    )}
                    <div className="pkg-toolbar">
                        <button type="button" disabled={state.page <= 1} onClick={() => execute(() => state.loadPage(state.page - 1))}>
                            上一页
                        </button>
                        <span>
                            {state.page} · 共 {state.total} / {state.catalog.maxProjects} 个
                        </span>
                        <button type="button" disabled={state.page * 30 >= state.total} onClick={() => execute(() => state.loadPage(state.page + 1))}>
                            下一页
                        </button>
                        {state.project.id ? (
                            <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                    modal.confirm({
                                        title: `删除「${state.project!.name}」`,
                                        content: "删除此项目记录，上传图稿仍保留在素材库。",
                                        okText: "删除项目",
                                        okButtonProps: { danger: true },
                                        onOk: async () => {
                                            try {
                                                await state.remove();
                                                setHistory(false);
                                                setSearch({});
                                            } catch (e) {
                                                state.setError(e instanceof Error ? e.message : "删除项目失败");
                                            }
                                        },
                                    })
                                }
                            >
                                删除当前项目
                            </button>
                        ) : null}
                    </div>
                </div>
            </AppModal>
            <PackagingShowcaseModal
                open={showcaseOpen}
                catalog={state.catalog}
                onClose={() => setShowcaseOpen(false)}
                onApply={(name, nextDoc) => {
                    const apply = () => {
                        state.applyPreset(name, nextDoc);
                        setSearch({}, { replace: true });
                        setSelected("");
                        setSelectedArtwork("");
                        setStage("model");
                    };
                    if (state.dirty) {
                        modal.confirm({ title: "套用精选案例？", content: "当前未保存修改将被替换为所选案例方案。", okText: "套用案例", cancelText: "取消", onOk: apply });
                        return;
                    }
                    apply();
                }}
            />
            <input
                ref={importer}
                type="file"
                accept=".zip"
                hidden
                onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) switchProject(() => state.importProject(file));
                    e.target.value = "";
                }}
            />
        </main>
    );
}

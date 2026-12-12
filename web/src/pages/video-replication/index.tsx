import { useQuery } from "@tanstack/react-query";
import { App, Button } from "antd";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";

import { WorkspacePage } from "@/components/layout/workspace-page";
import { nanoid } from "nanoid";
import { readReplicaPlan } from "@/lib/canvas/video-replica-plan";
import { readVideoReplicationAnalysis, videoTeardownModelError, type VideoTeardownAnalysis } from "@/lib/canvas/video-teardown";
import { createRemakeJob, isRemakeJob, type RemakeProduct } from "@/lib/remake/job";
import { CREATIVE_SCENES, createCreativeJob, creativeFactsInput, creativeCastError, isCommercialCreativeScene, type CreativeBrief, type CreativeCast } from "@/lib/remake/creative";
import { executeCreativeRun } from "./remake/creative-runner";
import { replicaScriptImageCount, replicaScriptModelError } from "./replication-script";
import { remakeDefaultStep } from "@/lib/remake/editor";
import { setReferenceReplicationMode } from "@/lib/remake/reference-replication";
import { getActiveUserScope } from "@/lib/user-scope";
import { getVideoReplication, getVideoReplicationConfig, listVideoReplications, parseVideoTeardownBundle, type VideoReplicationDetail, type VideoTeardownBundle } from "@/services/api/video-replication";
import { selectableModelsByCapability, useEffectiveConfig } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import { useRequireLogin } from "@/hooks/use-require-login";
import { openVideoTeardownInCanvas, type VideoReplicaOptions } from "./replication-canvas";
import { ReplicationHome, type ChatRemakeOptions } from "./replication-home";
import { ReplicationTabs, type ReplicationTab } from "./replication-mode-switch";
import { ReplicationWorkspace, type ReplicationView } from "./replication-workspace";
import { dismissReplicationError, reanalyzeReplication, resumePendingReplication, startReplication, useReplicationRun, videoReplicationKeys, type ReplicationSource } from "./use-replication-runner";
import { RemakeWorkbench, type RemakeStep } from "./remake/remake-workbench";
import { RemakeWorks } from "./remake/remake-works";
import { resumeRemakes } from "./remake/remake-runner";
import { resumeProductVideos } from "./replace/product-video-runner";
import { createProductVideo, loadProductVideos, useProductVideoStore } from "./replace/use-product-video-store";
import "./remake/remake.css";
import "./video-replication.css";
import "./video-creation.css";
import { loadStudioPromptConfig } from "@/pages/ecommerce-studio/studio-prompt-config";

function errorText(error: unknown) {
    return error ? (error instanceof Error ? error.message : "读取失败") : "";
}

/**
 * 视频创作：首页提供素材创作、参考复刻与人物处理入口，作品列表由 ?tab=works 进入。
 * 拆解记录（?id=）拆完后点「开始复刻」建一条复刻作品，进复刻工作台（?remake=，见 remake/remake-workbench.tsx）。
 * 没有 ?id= 时是首页（拆解入口 + 最近拆解），有 ?id= 时是这条记录的工作区（时间线、原视频、分镜）。
 * 新建拆解的进度与结果留在首页对话；拆解结果（镜头事实和模型分析）都存在服务端，
 * 「去画布复刻」再把它们铺到一张新画布上（复刻分镜、关键帧、商品图和报告），在画布里生成首帧、视频和成片。
 */
export default function VideoReplicationPage() {
    const requireLogin = useRequireLogin();
    const user = useUserStore((state) => state.user);
    const { message } = App.useApp();
    const config = useEffectiveConfig();
    const [params, setParams] = useSearchParams();
    const scope = useUserStore((state) => state.user?.id || "guest");
    const models = useMemo(() => selectableModelsByCapability(config, "text"), [config]);
    const defaultModel = useMemo(() => [config.textModel, ...models].find((item) => item && !videoTeardownModelError(config, item)) || "", [config, models]);
    const [pickedModel, setPickedModel] = useState("");
    const model = pickedModel || defaultModel;
    const [transcribe, setTranscribe] = useState(true);
    const [opening, setOpening] = useState(false);
    const [creatingCreative, setCreatingCreative] = useState(false);
    const [directorJobId, setDirectorJobId] = useState("");
    const [chatReference, setChatReference] = useState({ scope, id: "" });
    const referenceId = chatReference.scope === scope ? chatReference.id : "";
    const remakeCreating = useRef(false);
    const creativeCreating = useRef(false);
    const directorController = useRef<AbortController | undefined>(undefined);
    useEffect(() => () => directorController.current?.abort(), [scope]);
    const rootRef = useRef<HTMLDivElement>(null);
    const linkImportEnabled = useUserStore((state) => !state.user || state.features.socialVideoImportEnabled);

    // 时长、镜头数上限和能不能识别口播以后台设置为准；没读到时不在前端拦，由服务端校验。
    const limitsQuery = useQuery({ queryKey: videoReplicationKeys.config(scope), queryFn: ({ signal }) => getVideoReplicationConfig(signal), staleTime: 60_000, enabled: Boolean(user) });
    const limits = limitsQuery.data;
    const transcribeNote = limits && !limits.transcribeAvailable ? limits.transcribeNote || "暂时不能识别口播，口播从画面字幕识别" : "";
    const effectiveTranscribe = transcribe && !transcribeNote;

    const history = useQuery({
        queryKey: videoReplicationKeys.list(scope),
        queryFn: ({ signal }) => listVideoReplications(signal),
        enabled: Boolean(user),
        refetchInterval: (query) => (query.state.data?.some((record) => record.status === "queued" || record.status === "running") ? 3000 : false),
    });
    const records = history.data;
    const selectedId = user ? params.get("id") || "" : "";
    const requestedView = params.get("view");
    const view: ReplicationView = requestedView === "plan" || requestedView === "canvas" ? requestedView : "teardown";
    const detail = useQuery({
        queryKey: videoReplicationKeys.detail(scope, selectedId),
        queryFn: ({ signal }) => getVideoReplication(selectedId, signal),
        enabled: Boolean(user && selectedId),
        refetchInterval: (query) => (query.state.data?.task.status === "queued" || query.state.data?.task.status === "running" ? 2000 : false),
    });

    const remakeId = params.get("remake") || "";
    const tab: ReplicationTab = !selectedId && (params.get("tab") === "works" || params.get("mode") === "replace") ? "works" : "new";
    const savedWorks = useProductVideoStore((state) => state.jobs);
    const works = user ? savedWorks : [];
    const selectedWork = works.find((job) => job.id === remakeId);
    const remakeStep: RemakeStep = params.get("step") === "edit" ? "edit" : params.get("step") === "produce" ? "produce" : params.get("step") === "recipe" ? "recipe" : remakeDefaultStep(isRemakeJob(selectedWork) ? selectedWork : undefined);
    const relatedWorks = works.filter((job) => isRemakeJob(job) && job.source?.teardownId === selectedId);
    const worksStatus = useProductVideoStore((state) => state.status);
    const worksError = useProductVideoStore((state) => state.error);
    const changeTab = useCallback((next: ReplicationTab) => setParams(next === "works" ? { tab: "works" } : {}), [setParams]);
    const tabs = <ReplicationTabs value={tab} onChange={changeTab} works={works.length} />;
    const select = useCallback((id: string) => setParams(id ? { id } : {}), [setParams]);
    const changeView = useCallback((next: ReplicationView) => setParams(next === "teardown" ? { id: selectedId } : { id: selectedId, view: next }), [selectedId, setParams]);
    const receiveReference = useCallback((id: string) => setChatReference({ scope, id }), [scope]);
    const { run, running } = useReplicationRun(receiveReference);
    const configRef = useRef(config);
    configRef.current = config;
    useEffect(() => {
        if (!user) return;
        const controller = new AbortController();
        void loadStudioPromptConfig(controller.signal).catch(() => {
            if (!controller.signal.aborted) message.warning("视频策划提示词配置读取失败，本次使用内置规则");
        });
        return () => controller.abort();
    }, [scope, message, user]);
    // 作品列表一到就接着跑上次没跑完的复刻（刷新或关页面时打断的）。
    useEffect(() => {
        if (!user) return;
        void loadProductVideos(true);
    }, [user]);
    const resumedScope = useRef<string | null>(null);
    useEffect(() => {
        if (!user || worksStatus !== "ready" || resumedScope.current === scope) return;
        resumedScope.current = scope;
        const jobs = useProductVideoStore.getState().jobs;
        resumeRemakes(jobs.filter(isRemakeJob), configRef.current);
        resumeProductVideos(jobs.filter((job) => !isRemakeJob(job)) as Parameters<typeof resumeProductVideos>[0], configRef.current);
    }, [scope, worksStatus, user]);
    // 记录列表一到就看看有没有上次刷新、关页面打断的拆解，有就接着跑。
    useEffect(() => {
        if (user && records) resumePendingReplication(records, configRef.current);
    }, [records, user]);
    // 首页、记录和复刻方案之间切换时回到页面顶部。
    useEffect(() => {
        rootRef.current?.closest(".app-workspace-scroll")?.scrollTo({ top: 0 });
    }, [selectedId, view]);

    const startRun = (source: ReplicationSource, options: { model: string; transcribe: boolean }) => {
        if (!requireLogin()) return;
        if (running) return;
        setChatReference({ scope, id: "" });
        dismissReplicationError();
        void startReplication(source, options, config, limits).then((started) => {
            if (!started) message.info("已有一条拆解在进行，等它结束再开始");
        });
    };
    const reanalyzeSelected = (fallbackTitle: string) => {
        if (!requireLogin()) return;
        const error = videoTeardownModelError(config, model);
        if (error) {
            message.warning(error);
            return;
        }
        dismissReplicationError();
        void reanalyzeReplication(selectedId, { model, transcribe: effectiveTranscribe }, fallbackTitle, config).then((started) => {
            if (!started) message.info("已有一条拆解在进行，等它结束再分析");
        });
    };
    const openInCanvas = async (bundle: VideoTeardownBundle, analysis: VideoTeardownAnalysis & { model: string }, options: VideoReplicaOptions) => {
        if (!requireLogin()) return null;
        setOpening(true);
        try {
            const created = await openVideoTeardownInCanvas(bundle, analysis, analysis.model || model, options);
            if (created.syncError) message.warning("画布已在本机创建，云端同步稍后自动重试");
            // 跳转交给画布生成这一步：它先把新画布记进方案再打开。
            return { id: created.id, title: `复刻 · ${analysis.title || "视频拆解"}` };
        } catch (error) {
            message.error(`打开画布失败：${errorText(error)}`);
            return null;
        } finally {
            setOpening(false);
        }
    };

    // 拆解记录 → 复刻作品：带上镜头、AI 解读和复刻方案里填过的商品，进工作台的「换成我的」。
    const startRemakeFrom = async (record: VideoReplicationDetail, fallbackTitle: string, options?: ChatRemakeOptions) => {
        if (!requireLogin()) return;
        if (remakeCreating.current) return;
        if (options && (!options.product.name.trim() || !options.product.images.length)) throw new Error("请先确认主体名称与图片");
        if (options?.mode === "style" && (!Number.isInteger(options.seconds) || options.seconds < 5 || options.seconds > 60)) throw new Error("风格复刻的目标片长须为5–60整数秒");
        const startingScope = getActiveUserScope();
        remakeCreating.current = true;
        try {
            const bundle = parseVideoTeardownBundle(record.task);
            const analysis = readVideoReplicationAnalysis(record.analysis, bundle.shots.length);
            const job = createRemakeJob(nanoid(12), { teardownId: record.task.id, bundle, analysis, sourceName: fallbackTitle });
            if (analysis && record.plan) {
                const plan = readReplicaPlan(record.plan, bundle, analysis);
                const planned = plan.product;
                job.campaign = plan.campaign;
                job.shots = job.shots.map((shot) => {
                    const saved = plan.shots.find((item) => item.shotNumber === shot.index);
                    return saved
                        ? {
                              ...shot,
                              ...(plan.activeScriptId || saved.dialogue !== shot.originalDialogue ? { dialogue: saved.dialogue } : {}),
                              ...(plan.activeScriptId || saved.onScreenText !== shot.onScreenText ? { onScreenText: saved.onScreenText } : {}),
                              ...(shot.treatment === "remake" && saved.director ? { director: saved.director } : {}),
                          }
                        : shot;
                });
                if (planned.name || planned.images.length)
                    job.product = {
                        name: planned.name,
                        sellingPoints: planned.sellingPoints,
                        images: planned.images.map((image) => ({ id: image.resourceId, resourceId: image.resourceId, name: planned.name, width: image.width, height: image.height })),
                    };
            }
            const prepared = options ? setReferenceReplicationMode(job, options.mode, job.shots) : job;
            if (options) {
                prepared.product = options.product;
                prepared.note = options.note;
                if (options.ratio) prepared.ratio = options.ratio;
                if (prepared.replication) {
                    prepared.replication.brief = options.note;
                    if (options.mode === "style") prepared.replication.targetDurationMs = options.seconds * 1000;
                }
            }
            await createProductVideo(prepared);
            if (getActiveUserScope() === startingScope) setParams({ remake: prepared.id });
        } finally {
            remakeCreating.current = false;
        }
    };

    const createCreative = async (product: RemakeProduct, start: { brief: CreativeBrief; note: string; ratio: string; director: { model: string; confirmedInput: string }; cast: CreativeCast }) => {
        if (!requireLogin()) return;
        if (creativeCreating.current) return;
        if (!product.name.trim() || !product.images.length) {
            message.error("请先填写名称并添加主体图片");
            return;
        }
        const startingScope = getActiveUserScope();
        const totalReferenceImages = new Set([
            ...product.images.map((image) => image.resourceId),
            ...(start.cast.people === "model" ? start.cast.models.map((image) => image.resourceId) : []),
            ...start.cast.backgrounds.map((image) => image.resourceId),
        ]).size;
        const modelImageCapacity = replicaScriptImageCount(config, start.director.model, totalReferenceImages);
        const problem =
            (!Number.isInteger(start.brief.seconds) || start.brief.seconds < 4 || start.brief.seconds > 60 ? "目标片长须为4–60整数秒" : "") ||
            creativeCastError(start.brief.scene, start.cast) ||
            replicaScriptModelError(config, start.director.model) ||
            (!modelImageCapacity ? "导演分析需要支持参考图片的文本模型" : modelImageCapacity < totalReferenceImages ? "导演模型无法接收全部商品、人物与场景参考，请减少参考图或更换模型" : "") ||
            (start.director.confirmedInput !== creativeFactsInput({ product }) ? "主体资料已变化，请重新核对" : "");
        if (problem) {
            message.error(problem);
            return;
        }
        const controller = new AbortController();
        directorController.current = controller;
        creativeCreating.current = true;
        setCreatingCreative(true);
        try {
            const job = createCreativeJob(nanoid(12), product);
            Object.assign(job, start.cast);
            job.creative!.brief = start.brief;
            job.creative!.confirmedInput = start.director.confirmedInput;
            job.note = start.note;
            job.ratio = start.ratio;
            job.title = `${CREATIVE_SCENES.find((scene) => scene.id === start.brief.scene)?.name || "创意视频"} · ${product.name}`.slice(0, 60);
            if (!isCommercialCreativeScene(start.brief.scene)) {
                job.campaign = { ...job.campaign!, goal: "engagement", continuity: "主体外观、人物身份、场景光线与动作衔接一致" };
            }
            await createProductVideo(job);
            if (controller.signal.aborted || getActiveUserScope() !== startingScope) return;
            setDirectorJobId(job.id);
            setParams({ remake: job.id });
            await executeCreativeRun(job.id, config, controller.signal, { kind: "plan", model: start.director.model, count: 4 });
        } catch (error) {
            if (!controller.signal.aborted && getActiveUserScope() === startingScope) message.error(errorText(error));
        } finally {
            if (directorController.current === controller) directorController.current = undefined;
            creativeCreating.current = false;
            setCreatingCreative(false);
        }
    };
    if (user && remakeId)
        return (
            <RemakeWorkbench
                key={`${getActiveUserScope()}:${remakeId}`}
                id={remakeId}
                step={remakeStep}
                onStep={(next) => setParams({ remake: remakeId, step: next })}
                onBack={() => setParams({ tab: "works" })}
                onOpen={(next) => setParams({ remake: next })}
                onOpenTeardown={(teardownId) => setParams({ id: teardownId, returnRemake: remakeId })}
                creativeRunning={creatingCreative && directorJobId === remakeId}
            />
        );

    return (
        <WorkspacePage fluid>
            {/* 复刻方案整页滚动；拆解结果在宽屏下是一屏布局。 */}
            <div ref={rootRef} className="vr-page" data-view={selectedId ? (view !== "teardown" && detail.data?.analysis ? "plan" : "record") : "home"}>
                {selectedId ? (
                    <>
                        {relatedWorks.length ? (
                            <div className="rw-record-return" aria-label="继续已有复刻">
                                <span>这条视频已有 {relatedWorks.length} 个复刻作品</span>
                                {relatedWorks.map((job) => (
                                    <Button key={job.id} size="small" onClick={() => setParams({ remake: job.id, step: "produce" })}>
                                        {params.get("returnRemake") === job.id ? "返回生成台与剪辑" : `继续 ${job.title}`}
                                    </Button>
                                ))}
                            </div>
                        ) : null}
                        <ReplicationWorkspace
                            detail={detail.data}
                            loading={detail.isPending}
                            error={errorText(detail.error)}
                            run={run}
                            busy={running}
                            opening={opening}
                            config={config}
                            model={model}
                            onModelChange={setPickedModel}
                            onReanalyze={reanalyzeSelected}
                            onOpenCanvas={openInCanvas}
                            onBack={() => select("")}
                            view={view}
                            onViewChange={changeView}
                            onRemake={(record, fallbackTitle) => void startRemakeFrom(record, fallbackTitle).catch((error) => message.error(`没能开始复刻：${errorText(error)}`))}
                        />
                    </>
                ) : (
                    <ReplicationHome
                        key={scope}
                        referenceId={referenceId}
                        onReferenceChange={(id) => {
                            setChatReference({ scope, id });
                            dismissReplicationError();
                        }}
                        onRemake={startRemakeFrom}
                        creating={creatingCreative}
                        onCreative={(brief, note, ratio, product, director, cast) => createCreative(product, { brief, note, ratio, director, cast })}
                        composer={{
                            config,
                            model,
                            onModelChange: setPickedModel,
                            transcribe: effectiveTranscribe,
                            transcribeNote,
                            onTranscribeChange: setTranscribe,
                            limits,
                            linkImportEnabled,
                            busy: running,
                            run,
                            onStart: startRun,
                        }}
                        records={records}
                        loading={history.isPending}
                        error={errorText(history.error)}
                        activeRun={running && run?.id ? run : null}
                        onOpen={select}
                        tabs={tabs}
                        tab={tab}
                        works={<RemakeWorks jobs={works} status={worksStatus} error={worksError} config={config} onReload={() => void loadProductVideos(true)} onOpen={(id) => setParams({ remake: id })} onNew={() => changeTab("new")} />}
                    />
                )}
            </div>
        </WorkspacePage>
    );
}

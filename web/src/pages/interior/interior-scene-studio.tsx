import { App, Button, Input, Select, Tooltip } from "antd";
import { useRequireLogin } from "@/hooks/use-require-login";
import { useUserStore } from "@/stores/use-user-store";
import { BookOpen, Box, History, Info, LoaderCircle, Plus, SlidersHorizontal, Sparkles, Trash2, Wand2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ModelPicker } from "@/components/model-picker";
import { buildSceneAnalysisPrompt, buildSceneEditPrompt, knowledgeLines, SCENE_SCOPES, type InteriorSceneScope } from "@/lib/interior/scene-3d";
import { sceneStats } from "@/lib/interior/scene-compile";
import { buildSceneSpecEditPrompt, buildSceneSpecPrompt, type InteriorSceneData } from "@/lib/interior/scene-spec";
import { drawingBaselineBrief } from "@/lib/interior/scene-drawing-baseline";
import { modelCompatibilityError } from "@/lib/model-selection";
import { cn } from "@/lib/utils";
import { getInteriorDrawingBaseline, type InteriorCatalog, type InteriorImageRef, type InteriorProject, type InteriorProjectDocument, type InteriorSceneItem } from "@/services/api/interior";
import { selectableModelsByCapability, type AiConfig } from "@/stores/use-config-store";
import { groupPresets, uploadInteriorImage, UploadSlot, type InteriorUpload } from "./interior-composer";
import { interiorImageUrl, newInteriorId, patchInteriorScene } from "./interior-models";
import { InteriorSceneBuildStage } from "./interior-scene-build";
import { catalogKeys, fetchSceneKnowledge, loadSceneFile, sceneModelProblem, sceneModelRequirements, scenePromptInput, sceneKnowledgeQuery, submitSceneTask } from "./interior-scene-tasks";
import { InteriorSceneViewer } from "./interior-scene-viewer";
import { InteriorSceneDelivery } from "./interior-scene-delivery";
import { useInteriorSceneTasks } from "./use-interior-scene-tasks";
import { applySceneLocalEdit, buildSceneLocalEditPrompt, sceneEditOptions, type SceneEditTarget } from "@/lib/interior/scene-local-edit";
import { getActiveUserScope } from "@/lib/user-scope";
import { saveSceneFile } from "./interior-scene-tasks";
import { InteriorLocalControls } from "./interior-local-controls";
import { GenerationCostNotice, TaskSettlement } from "@/components/generation-cost-notice";
import { InteriorPlanViewer } from "./interior-plan-viewer";
import { InteriorDesignBudget } from "./interior-design-budget";
import { emptyDesignPlan, validateDesignPlan, type InteriorDesignPlan } from "@/lib/interior/design-plan";
import { checkSceneCompletion } from "@/lib/interior/scene-validation";
import { InteriorDrawingReview } from "./interior-drawing-review";

/** 一个项目最多保存的 3D 模型数。 */
const MAX_SCENES = 30;

const STAGE_LABELS: Record<NonNullable<InteriorSceneItem["stage"]>, string> = { analyze: "AI 正在分析方案", spec: "AI 正在读图建模", plan: "正在规划", parts: "正在分部分搭", edit: "正在改" };

type ScopeChoice = InteriorSceneScope | "auto";

const SCOPE_CHOICES: { value: ScopeChoice; label: string; hint: string }[] = [{ value: "auto", label: "AI 判断", hint: "传张图或写一句话，AI 判断是房间、户型还是建筑" }, ...SCENE_SCOPES];

/** 从效果图带过来的内容：那张图当参考图，空间、风格和补充要求跟着带上。 */
export type InteriorSceneHandoff = { id: string; image: InteriorImageRef; roomKey?: string; styleKey?: string; description?: string };

/** 带去出效果图的内容：模型截图当白模原图，空间、风格和方案分析里的效果图要求跟着带上。 */
export type InteriorRenderHandoff = { image: InteriorImageRef; roomKey?: string; styleKey?: string; notes?: string };

function errorText(error: unknown, fallback: string) {
    return error instanceof Error && error.message ? error.message : fallback;
}

function formatTime(value: string) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function sceneTitle(item: InteriorSceneItem) {
    if (item.title) return item.title;
    return [item.roomName, item.styleName, SCENE_SCOPES.find((scope) => scope.value === item.scope)?.label].filter(Boolean).join(" · ") || "3D 模型";
}

type Props = {
    catalog: InteriorCatalog;
    config: AiConfig;
    project: InteriorProject | null;
    header: ReactNode;
    ensureProject: () => Promise<InteriorProject>;
    update: (projectId: string, mutate: (document: InteriorProjectDocument) => InteriorProjectDocument) => void;
    saveProject: () => Promise<void>;
    onBusyChange: (busy: boolean) => void;
    removeScene: (projectId: string, sceneId: string) => void;
    handoff: InteriorSceneHandoff | null;
    onHandoffUsed: () => void;
    onRender: (handoff: InteriorRenderHandoff) => void;
};

/**
 * 室内设计的「3D 模型」：传一张户型图、照片或效果图，或者写一句话，AI 先查知识库做方案分析，再搭出三维场景，
 * 在页面里旋转、缩放查看，还能一句话改一版、按当前视角出效果图。场景和效果图共用项目，存在项目文档的 scenes 里。
 * 生成按所选文本模型计费。
 */
export function InteriorSceneStudio({ catalog, config, project, header, ensureProject, update, saveProject, onBusyChange, removeScene, handoff, onHandoffUsed, onRender }: Props) {
    const requireLogin = useRequireLogin();
    const user = useUserStore((state) => state.user);
    const { message, modal } = App.useApp();
    const [scope, setScope] = useState<ScopeChoice>("auto");
    const [composerOpen, setComposerOpen] = useState(false);
    const [panel, setPanel] = useState<"edit" | "history" | "info">("edit");
    const [rendering, setRendering] = useState(false);
    const [description, setDescription] = useState("");
    const [roomKey, setRoomKey] = useState("");
    const [styleKey, setStyleKey] = useState("");
    const [reference, setReference] = useState<InteriorUpload | null>(null);
    const [instruction, setInstruction] = useState("");
    const [targetKey, setTargetKey] = useState("");
    const [submitting, setSubmitting] = useState(false);
    const [readingKnowledge, setReadingKnowledge] = useState(false);
    const knowledgeRequest = useRef(false);
    const busy = submitting || readingKnowledge;
    useEffect(() => {
        onBusyChange(busy);
        return () => onBusyChange(false);
    }, [busy, onBusyChange]);
    const [error, setError] = useState("");
    const [selectedId, setSelectedId] = useState("");
    const [display, setDisplay] = useState<"3d" | "plan" | "split">("3d");
    const [activeFloor, setActiveFloor] = useState(0);
    const previewUrls = useRef(new Set<string>());
    const textModels = useMemo(() => selectableModelsByCapability(config, "text"), [config]);
    const requirements = useMemo(() => sceneModelRequirements(config, reference?.resourceId ? 1 : 0), [config, reference?.resourceId]);
    const [model, setModel] = useState("");
    const tasks = useInteriorSceneTasks(project, update, config, catalog);
    // 从效果图带过来：把那张图当参考图，空间和风格跟着填好，用户点生成就行。
    useEffect(() => {
        if (!handoff) return;
        setReference({ ...handoff.image, name: "效果图" });
        setRoomKey(handoff.roomKey || "");
        setStyleKey(handoff.styleKey || "");
        setScope(handoff.roomKey ? "room" : "auto");
        setDescription(handoff.description || "");
        setError("");
        setComposerOpen(true);
        setPanel("edit");
        onHandoffUsed();
        message.info("已带上这张效果图和它的空间、风格，点「生成 3D 模型」就行");
    }, [handoff, message, onHandoffUsed]);

    useEffect(() => {
        const urls = previewUrls.current;
        return () => {
            for (const url of urls) URL.revokeObjectURL(url);
        };
    }, []);
    // 默认选当前的文本模型；不合适（例如附了图但不能看图）时换第一个合适的。
    useEffect(() => {
        if (model && !modelCompatibilityError(config, model, requirements)) return;
        const next = [config.textModel, ...textModels].find((item) => item && !modelCompatibilityError(config, item, requirements));
        if (next && next !== model) setModel(next);
    }, [config, model, requirements, textModels]);

    const projectId = project?.id || "";
    useEffect(() => {
        setSelectedId("");
        setActiveFloor(0);
        setError("");
        setInstruction("");
        setTargetKey("");
    }, [projectId]);

    const scenes = project?.document.scenes || [];
    const selected = scenes.find((item) => item.id === selectedId) || scenes[0];
    const selectedFile = selected?.status === "succeeded" ? selected.sceneFile?.resourceId || "" : "";
    const [loaded, setLoaded] = useState<{ resourceId: string; scene?: InteriorSceneData; error?: string } | null>(null);
    useEffect(() => {
        if (!selectedFile) return;
        let cancelled = false;
        void loadSceneFile(selectedFile)
            .then((scene) => !cancelled && setLoaded({ resourceId: selectedFile, scene }))
            .catch((cause: unknown) => !cancelled && setLoaded({ resourceId: selectedFile, error: errorText(cause, "读取 3D 模型失败") }));
        return () => {
            cancelled = true;
        };
    }, [selectedFile]);
    const selectedLoad = loaded?.resourceId === selectedFile ? loaded : null;
    const selectedScene = selectedLoad?.scene;
    const viewFloor = selectedScene?.version === 2 ? Math.min(activeFloor, selectedScene.spec.floors.length - 1) : 0;
    const design = useMemo(() => selected?.design || emptyDesignPlan(), [selected?.design]);
    const designError = useMemo(() => {
        if (selectedScene?.version !== 2) return "";
        try {
            validateDesignPlan(design, selectedScene.spec);
            return "";
        } catch (cause) {
            return errorText(cause, "辅助图层数据无效");
        }
    }, [design, selectedScene]);
    const changeDesign = (next: InteriorDesignPlan) => {
        if (!project || !selected || selectedScene?.version !== 2 || busy) return;
        try {
            validateDesignPlan(next, selectedScene.spec);
            update(project.id, (document) => patchInteriorScene(document, selected.id, { design: next }));
        } catch (cause) {
            message.error(errorText(cause, "辅助图层未保存"));
        }
    };
    const selectTarget = (target: SceneEditTarget) => {
        const option = editOptions.find((item) => JSON.stringify(item.target) === JSON.stringify(target));
        if (option) {
            if (target.kind !== "object") setActiveFloor(target.floor);
            setTargetKey(option.value);
            setPanel("edit");
            setComposerOpen(false);
        }
    };
    const autoClosedSceneIdRef = useRef<string | undefined>(undefined);
    useEffect(() => {
        if (selectedScene && selected?.id && autoClosedSceneIdRef.current !== selected.id) {
            autoClosedSceneIdRef.current = selected.id;
            setComposerOpen(false);
        }
    }, [selected?.id, selectedScene]);
    const editOptions = useMemo(() => (selectedScene ? sceneEditOptions(selectedScene) : []), [selectedScene]);
    const editOption = targetKey === "whole" ? undefined : editOptions.find((item) => item.value === targetKey) || editOptions.find((item) => item.target.kind !== "object" && item.target.floor === viewFloor) || editOptions[0];
    const changeFloor = (floor: number) => {
        setActiveFloor(floor);
        setTargetKey("");
    };
    useEffect(() => {
        setTargetKey("");
        setInstruction("");
    }, [selectedFile]);
    const room = catalog.rooms.find((item) => item.key === roomKey);
    const style = catalog.styles.find((item) => item.key === styleKey);
    const modelProblem = sceneModelProblem(config, model, reference?.resourceId ? 1 : 0);
    const problem = reference?.uploading ? "图片还在上传" : reference?.error ? "请移除上传失败的图片" : !description.trim() && !room && !style && !reference?.resourceId ? "传一张户型图或照片、写一句话，或者选个空间和风格" : modelProblem;

    const pickReference = (file: File) => {
        if (!requireLogin()) return;
        const previewUrl = URL.createObjectURL(file);
        previewUrls.current.add(previewUrl);
        setReference({ resourceId: "", name: file.name, uploading: true, previewUrl });
        void uploadInteriorImage(file)
            .then((image) => setReference({ ...image, name: file.name, previewUrl }))
            .catch((cause: unknown) => setReference({ resourceId: "", name: file.name, previewUrl, error: errorText(cause, "上传失败") }));
    };

    /** 记一条生成中的模型，再提交第一步的文本任务；任务 ID 写回后由监听接着往下走。 */
    const start = async (item: Omit<InteriorSceneItem, "id" | "createdAt" | "status" | "model">, prompt: string) => {
        if (submitting) return false;
        if (scenes.length >= MAX_SCENES) {
            setError(`一个项目最多保存 ${MAX_SCENES} 个 3D 模型，先删掉不要的，或者新建一个项目`);
            return false;
        }
        setSubmitting(true);
        setError("");
        let target: InteriorProject | null = null;
        const id = newInteriorId();
        const account = getActiveUserScope();
        try {
            target = await ensureProject();
            const entry: InteriorSceneItem = { ...item, id, createdAt: new Date().toISOString(), status: "pending", model };
            update(target.id, (document) => ({ ...document, scenes: [entry, ...(document.scenes || [])] }));
            setSelectedId(id);
            await saveProject();
            if (getActiveUserScope() !== account) throw new Error("账号已切换，未提交生成");
            const task = await submitSceneTask(config, model, prompt, item.stage || "plan", item.reference, { projectId: target.id, sceneId: id });
            update(target.id, (document) => patchInteriorScene(document, id, { taskId: task.id }));
            await saveProject().catch(() => undefined);
            window.dispatchEvent(new CustomEvent("wallet:updated"));
            return true;
        } catch (cause) {
            const text = errorText(cause, "提交失败，请稍后重试");
            setError(text);
            if (target) update(target.id, (document) => patchInteriorScene(document, id, { status: "failed", error: text }));
            return false;
        } finally {
            setSubmitting(false);
        }
    };

    /**
     * 先读图确认空间，再按读图结果检索知识和建模；空需求不能只凭默认知识给户型套一座别墅。
     */
    const generate = async () => {
        if (!requireLogin()) return;
        if (busy || knowledgeRequest.current) return;
        if (problem) {
            setError(problem);
            return;
        }
        const image = reference?.resourceId ? { resourceId: reference.resourceId, ...(reference.width ? { width: reference.width } : {}), ...(reference.height ? { height: reference.height } : {}) } : undefined;
        let found: Awaited<ReturnType<typeof fetchSceneKnowledge>>;
        let baseline: Awaited<ReturnType<typeof getInteriorDrawingBaseline>> = null;
        let brief: ReturnType<typeof drawingBaselineBrief> | undefined;
        const account = getActiveUserScope();
        knowledgeRequest.current = true;
        setReadingKnowledge(true);
        try {
            if (image) {
                baseline = await getInteriorDrawingBaseline(image.resourceId);
                if (baseline) brief = drawingBaselineBrief(await loadSceneFile(baseline.sceneFile.resourceId), description);
                if (brief && scope !== "auto" && scope !== brief.scope) throw new Error("这张图的已校准结构范围与当前选择不同，请选择「AI 判断」或原结构范围");
            }
            found = await fetchSceneKnowledge({
                scope: brief?.scope || (scope === "auto" ? undefined : scope),
                roomKey: room?.key,
                styleKey: style?.key,
                text: [description, brief?.spaces.map((space) => space.name).join("、")].filter(Boolean).join("\n"),
            });
            if (getActiveUserScope() !== account) throw new Error("账号已切换，未提交建模");
        } catch (cause) {
            setError(`准备建模失败：${errorText(cause, "请稍后重试")}`);
            return;
        } finally {
            knowledgeRequest.current = false;
            setReadingKnowledge(false);
        }
        const item: Omit<InteriorSceneItem, "id" | "createdAt" | "status" | "model"> = {
            scope: brief?.scope || (scope === "auto" ? "room" : scope),
            ...(!brief && scope === "auto" ? { autoScope: true } : {}),
            description: description.trim(),
            stage: brief ? "spec" : "analyze",
            ...(brief && baseline ? { brief, structureSource: { projectId: baseline.projectId, sceneId: baseline.sceneId, title: baseline.title, notice: baseline.notice }, notice: baseline.notice || "复用这张图已校准的结构，只生成材质与家具" } : {}),
            knowledge: found.refs,
            ...(room ? { roomKey: room.key, roomName: room.name } : {}),
            ...(style ? { styleKey: style.key, styleName: style.name, ...(style.summary ? { styleHint: style.summary } : {}) } : {}),
            ...(image ? { reference: image } : {}),
        };
        void start(
            item,
            brief
                ? buildSceneSpecPrompt({ scope: brief.scope, description, roomName: room?.name, styleName: style?.name, hasReference: Boolean(image), brief, knowledge: found.knowledge, ...catalogKeys(catalog) })
                : buildSceneAnalysisPrompt({ scope, description, roomName: room?.name, styleName: style?.name, hasReference: Boolean(image), knowledge: found.knowledge, ...catalogKeys(catalog) }),
        );
    };

    const confirmReadDrawing = async (heights: number[], furnishing: "preserve" | "auto") => {
        if (busy || !project || selected?.status !== "review" || !selected.brief?.layout) return;
        const account = getActiveUserScope();
        setSubmitting(true);
        setError("");
        try {
            const original = selected.brief.layout;
            if (heights.length !== original.floors.length || heights.some((height) => !Number.isFinite(height) || height < 2 || height > 8)) throw new Error("请确认每层 2–8 米范围内的实际层高");
            const layout = { ...original, floors: original.floors.map((floor, i) => ({ ...floor, height: heights[i] })) };
            const { issues } = checkSceneCompletion(layout, layout.scope);
            if (issues.length) throw new Error(`确认后的结构未通过校核：${issues.join("；")}`);
            const next = { ...selected, drawingConfirmed: true, furnishing, brief: { ...selected.brief, layout, ...(selected.brief.size ? { size: { ...selected.brief.size, storeyHeight: heights[0] } } : {}) } };
            const { knowledge, refs } = await fetchSceneKnowledge(sceneKnowledgeQuery(next));
            await saveProject();
            if (getActiveUserScope() !== account) throw new Error("账号已切换，未继续建模");
            const prompt = [
                buildSceneSpecPrompt({ ...scenePromptInput(next, knowledge), ...catalogKeys(catalog) }),
                furnishing === "preserve" ? "用户选择保留原图布置：不要自动添加家具，保留结构里已有家具；只填写地面与配色。" : "用户确认层高与结构：可在保留房间、门窗和公共区域的前提下补充家具与装修。",
            ].join("\n");
            const task = await submitSceneTask(config, selected.model, prompt, "spec", selected.reference, { projectId: project.id, sceneId: selected.id, sourceTaskId: selected.taskId, confirmation: { heights, furnishing } });
            if (getActiveUserScope() !== account) throw new Error("账号已切换，未更新项目");
            update(project.id, (document) => patchInteriorScene(document, selected.id, { brief: next.brief, furnishing, drawingConfirmed: true, status: "pending", stage: "spec", taskId: task.id, knowledge: refs, notice: undefined }));
            await saveProject();
            window.dispatchEvent(new CustomEvent("wallet:updated"));
        } catch (cause) {
            setError(errorText(cause, "确认结构后提交失败，请重试"));
        } finally {
            setSubmitting(false);
        }
    };

    const restoreDrawingBaseline = async () => {
        if (busy || !selected?.reference || !project) return;
        if (scenes.length >= MAX_SCENES) {
            message.error("模型版本数量已达上限，请先整理历史版本");
            return;
        }
        const account = getActiveUserScope();
        setSubmitting(true);
        try {
            const baseline = await getInteriorDrawingBaseline(selected.reference.resourceId);
            if (!baseline) throw new Error("这张图还没有已确认的结构基准，请先校准结构，或更换看图模型重新读取");
            const scene = await loadSceneFile(baseline.sceneFile.resourceId);
            const brief = drawingBaselineBrief(scene, selected.description);
            if (getActiveUserScope() !== account) throw new Error("账号已切换，未恢复结构");
            await saveProject();
            if (getActiveUserScope() !== account) throw new Error("账号已切换，未保存新版本");
            const id = newInteriorId();
            const entry: InteriorSceneItem = {
                id,
                createdAt: new Date().toISOString(),
                status: "succeeded",
                model: "manual",
                stage: "edit",
                scope: brief.scope,
                description: selected.description,
                parentId: selected.id,
                instruction: "恢复同图已校准结构",
                reference: selected.reference,
                brief,
                sceneFile: baseline.sceneFile,
                title: scene.title,
                summary: scene.summary,
                stats: sceneStats(scene),
                structureSource: { projectId: baseline.projectId, sceneId: baseline.sceneId, title: baseline.title, notice: baseline.notice },
                notice: baseline.notice || "已恢复本人确认的同图结构，可继续局部调整；未调用生成模型。",
            };
            update(project.id, (document) => ({ ...document, scenes: [entry, ...(document.scenes || [])] }));
            await saveProject();
            if (getActiveUserScope() !== account) throw new Error("账号已切换，未确认保存");
            setSelectedId(id);
            message.success("已恢复同图结构并保存新版本，原失败记录保留");
        } catch (cause) {
            message.error(errorText(cause, "恢复结构失败"));
        } finally {
            setSubmitting(false);
        }
    };

    const confirmDrawingBaseline = async () => {
        if (busy || !project || !selected?.reference || !selectedScene) return;
        const account = getActiveUserScope();
        setSubmitting(true);
        try {
            drawingBaselineBrief(selectedScene, selected.description);
            update(project.id, (document) => patchInteriorScene(document, selected.id, { drawingBaseline: !selected.drawingBaseline }));
            await saveProject();
            if (getActiveUserScope() !== account) throw new Error("账号已切换，未确认保存");
            message.success(selected.drawingBaseline ? "已取消结构基准" : "这张图再次上传时将复用当前结构");
        } catch (cause) {
            message.error(errorText(cause, "保存结构基准失败"));
        } finally {
            setSubmitting(false);
        }
    };

    /** 按当前视角截一张图存成素材，带去「效果图」用白模渲染出图。 */
    const render = async (blob: Blob) => {
        if (!selected || !requireLogin()) return;
        const account = getActiveUserScope();
        setRendering(true);
        try {
            const image = await uploadInteriorImage(new File([blob], `${sceneTitle(selected)}-白模.png`, { type: "image/png" }));
            if (getActiveUserScope() !== account) return;
            onRender({ image, roomKey: selected.roomKey, styleKey: selected.styleKey, notes: selected.brief?.renderNotes });
        } catch (cause) {
            if (getActiveUserScope() === account) message.error(errorText(cause, "截图保存失败"));
        } finally {
            setRendering(false);
        }
    };

    const edit = async () => {
        if (busy || knowledgeRequest.current || !selected?.sceneFile || !selectedScene || !instruction.trim()) return;
        const editProblem = sceneModelProblem(config, model, 0);
        if (editProblem) {
            setError(editProblem);
            return;
        }
        let found: Awaited<ReturnType<typeof fetchSceneKnowledge>>;
        const account = getActiveUserScope();
        knowledgeRequest.current = true;
        setReadingKnowledge(true);
        try {
            found = await fetchSceneKnowledge({ scope: selected.scope, roomKey: selected.roomKey, styleKey: selected.styleKey, text: instruction });
            if (getActiveUserScope() !== account) throw new Error("账号已切换，未提交调整");
        } catch (cause) {
            setError(`读取室内设计知识库失败：${errorText(cause, "请稍后重试")}`);
            return;
        } finally {
            knowledgeRequest.current = false;
            setReadingKnowledge(false);
        }
        const ok = await start(
            {
                scope: selected.scope,
                description: selected.description,
                stage: "edit",
                ...(selected.roomKey ? { roomKey: selected.roomKey, roomName: selected.roomName } : {}),
                ...(selected.styleKey ? { styleKey: selected.styleKey, styleName: selected.styleName, styleHint: selected.styleHint } : {}),
                parentId: selected.id,
                instruction: instruction.trim(),
                knowledge: found.refs,
                ...(selected.reference ? { reference: selected.reference } : {}),
                ...(selected.brief ? { brief: selected.brief } : {}),
                ...(editOption && selected.design ? { design: selected.design } : {}),
                ...(editOption ? { editTarget: editOption.target } : {}),
                ...(editOption && selected.structureSource ? { structureSource: selected.structureSource, notice: selected.structureSource.notice } : {}),
            },
            editOption
                ? buildSceneLocalEditPrompt(selectedScene, editOption.target, instruction, found.knowledge)
                : [selectedScene.version === 2 ? buildSceneSpecEditPrompt(selectedScene.spec, instruction) : buildSceneEditPrompt(selectedScene, instruction), ...knowledgeLines(found.knowledge)].filter(Boolean).join("\n\n"),
        );
        if (ok) setInstruction("");
    };

    const applyManual = async (patch: Record<string, unknown>, explicitTarget?: SceneEditTarget) => {
        const target = explicitTarget || editOption?.target;
        if (busy || !selected || !selectedScene || !target || !project) throw new Error("请先选择已完成的模型和调整目标");
        if (scenes.length >= MAX_SCENES) throw new Error(`一个项目最多保存 ${MAX_SCENES} 个模型，请先整理历史版本`);
        const scene = applySceneLocalEdit(selectedScene, target, patch);
        if (scene.version === 2 && target.kind === "furniture") {
            const { issues } = checkSceneCompletion(scene.spec, scene.spec.scope);
            if (issues.length) throw new Error(`调整未通过空间校核：${issues.join("；")}`);
        }
        const account = getActiveUserScope();
        setSubmitting(true);
        try {
            await saveProject();
            if (getActiveUserScope() !== account) throw new Error("账号已切换，未应用修改");
            const sceneFile = await saveSceneFile(scene);
            if (getActiveUserScope() !== account) throw new Error("账号已切换，未更新项目");
            const id = newInteriorId();
            const entry: InteriorSceneItem = {
                ...selected,
                id,
                createdAt: new Date().toISOString(),
                parentId: selected.id,
                drawingBaseline: undefined,
                instruction: `手动调整：${editOptions.find((item) => JSON.stringify(item.target) === JSON.stringify(target))?.label || "平面家具"}`,
                editTarget: target,
                taskId: undefined,
                status: "succeeded",
                stage: "edit",
                sceneFile,
                title: scene.title,
                summary: scene.summary,
                stats: sceneStats(scene),
                error: undefined,
                notice: selected.structureSource?.notice,
            };
            update(project.id, (document) => ({ ...document, scenes: [entry, ...(document.scenes || [])] }));
            await saveProject();
            if (getActiveUserScope() !== account) throw new Error("账号已切换，未确认新版本保存");
            setSelectedId(id);
            message.success("局部调整已保存为新版本，可在历史中查看上一版");
        } finally {
            setSubmitting(false);
        }
    };

    const remove = (item: InteriorSceneItem) => {
        if (!project || busy || knowledgeRequest.current) return;
        modal.confirm({
            title: `删除「${sceneTitle(item)}」？`,
            content: item.status === "pending" ? "还在生成的任务会继续跑完并照常计费，只是结果不再保存。" : "删除后不能恢复。",
            okText: "删除",
            okButtonProps: { danger: true },
            cancelText: "取消",
            onOk: () => removeScene(project.id, item.id),
        });
    };

    const parent = selected?.parentId ? scenes.find((item) => item.id === selected.parentId) : undefined;
    const stalledText = selected ? tasks.stalled[selected.id] : "";
    const referenceUrl = selected?.reference?.resourceId ? interiorImageUrl(selected.reference.resourceId) : undefined;
    const sceneWarning = Boolean(selected?.failedParts?.length || selected?.dropped || selected?.notice);
    const showComposer = !scenes.length || composerOpen;
    const openPanel = (next: typeof panel) => {
        setComposerOpen(false);
        setPanel(next);
    };

    return (
        <div className={cn("itd-shell itd-model-shell", !showComposer && "is-model-focused")}>
            {showComposer ? (
                <aside className="itd-composer" aria-label="3D 模型设置">
                    {scenes.length ? (
                        <Button type="text" icon={<X className="size-4" aria-hidden />} onClick={() => setComposerOpen(false)}>
                            收起新建设置
                        </Button>
                    ) : null}
                    <div className="itd-composer-scroll thin-scrollbar">
                        <section className="itd-section">
                            <h2 className="itd-section-title">做什么</h2>
                            <div className="itd-mode-grid" role="radiogroup" aria-label="模型范围">
                                {SCOPE_CHOICES.map((item) => (
                                    <button key={item.value} type="button" role="radio" aria-checked={scope === item.value} className={cn("itd-mode", scope === item.value && "is-active")} onClick={() => setScope(item.value)} disabled={busy}>
                                        <strong>{item.label}</strong>
                                        <span>{item.hint}</span>
                                    </button>
                                ))}
                            </div>
                        </section>
                        <section className="itd-section">
                            <label className="itd-field is-block">
                                <span className="itd-field-label">描述</span>
                                <Input.TextArea
                                    value={description}
                                    maxLength={500}
                                    showCount
                                    autoSize={{ minRows: 3, maxRows: 6 }}
                                    placeholder={
                                        scope === "building"
                                            ? "例如：三层新中式别墅，带前院和围墙，一层大落地窗，二层露台，坡屋顶"
                                            : scope === "home"
                                              ? "例如：三室两厅，客厅朝南带阳台，开放式厨房，主卧带衣帽间"
                                              : "例如：20 平米的客厅，L 型沙发、电视墙、落地窗和一张大地毯"
                                    }
                                    onChange={(event) => setDescription(event.target.value)}
                                    disabled={busy}
                                />
                            </label>
                        </section>
                        <section className="itd-section">
                            <h2 className="itd-section-title">
                                户型图或照片<small>可选，模型要能看图</small>
                            </h2>
                            <div className="itd-upload-row">
                                <UploadSlot label="户型图 / 现场照片" value={reference} onPick={pickReference} onClear={() => setReference(null)} disabled={busy} />
                            </div>
                        </section>
                        {scope !== "building" ? (
                            <section className="itd-section">
                                <h2 className="itd-section-title">
                                    空间<small>可选</small>
                                </h2>
                                {groupPresets(catalog.rooms).map(([group, rooms]) => (
                                    <div key={group} className="itd-chip-group">
                                        <span className="itd-chip-group-label">{group}</span>
                                        <div className="itd-chips">
                                            {rooms.map((item) => (
                                                <button key={item.key} type="button" className="itd-chip" aria-pressed={roomKey === item.key} onClick={() => setRoomKey(roomKey === item.key ? "" : item.key)} disabled={busy}>
                                                    {item.name}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                ))}
                            </section>
                        ) : null}
                        <section className="itd-section">
                            <h2 className="itd-section-title">
                                风格<small>可选</small>
                            </h2>
                            {groupPresets(catalog.styles).map(([group, styles]) => (
                                <div key={group} className="itd-chip-group">
                                    <span className="itd-chip-group-label">{group}</span>
                                    <div className="itd-chips">
                                        {styles.map((item) => (
                                            <button key={item.key} type="button" className="itd-chip" aria-pressed={styleKey === item.key} title={item.summary} onClick={() => setStyleKey(styleKey === item.key ? "" : item.key)} disabled={busy}>
                                                {item.name}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            ))}
                        </section>
                        <section className="itd-section">
                            <div className="itd-field is-block">
                                <span className="itd-field-label">
                                    建模模型<small>读图、建模；不通过时最多修正一次</small>
                                </span>
                                <ModelPicker
                                    config={config}
                                    capability="text"
                                    value={model}
                                    onChange={(next) => {
                                        if (!busy) setModel(next);
                                    }}
                                    modelDisabledReason={() => (busy ? "正在读取知识或提交模型" : "")}
                                    requirements={requirements}
                                    variant="creation"
                                    fullWidth
                                    className="creation-model-picker itd-model-picker"
                                    placeholder="选择文本模型"
                                />
                            </div>
                        </section>
                    </div>
                    <footer className="itd-composer-foot">
                        {user ? <GenerationCostNotice config={config} model={model} capability="text" requirements={requirements} count={2} label="读图与建模" /> : null}
                        {error ? (
                            <p className="itd-inline-error" role="alert">
                                {error}
                            </p>
                        ) : null}
                        <Button
                            type="primary"
                            size="large"
                            block
                            icon={busy ? <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden /> : <Sparkles className="size-4" aria-hidden />}
                            disabled={Boolean(user) && (Boolean(problem) || busy)}
                            onClick={() => void generate()}
                        >
                            {readingKnowledge ? "正在读取知识" : submitting ? "正在提交" : reference?.resourceId && !description.trim() ? "AI 分析并生成 3D 模型" : "生成 3D 模型"}
                        </Button>
                        <p className="itd-muted-note">{problem && !busy ? problem : "先读图，再按实际空间查知识建模；检查不通过最多额外修正一次，按所选模型计费。"}</p>
                    </footer>
                </aside>
            ) : null}
            <section className="itd-board" aria-label="3D 模型">
                {header}
                <div className="itd-model-actions" aria-label="模型工作区工具">
                    <strong title={selected ? sceneTitle(selected) : "3D 模型"}>{selected ? sceneTitle(selected) : "3D 模型"}</strong>
                    {selectedScene?.version === 2 ? (
                        <div className="itd-model-display" role="group" aria-label="设计视图">
                            {(
                                [
                                    { value: "3d", label: "3D" },
                                    { value: "plan", label: "2D 平面" },
                                    { value: "split", label: "2D / 3D 联动" },
                                ] as const
                            ).map((item) => (
                                <Button size="small" key={item.value} aria-pressed={display === item.value} onClick={() => setDisplay(item.value)}>
                                    {item.label}
                                </Button>
                            ))}
                        </div>
                    ) : null}
                    <Button
                        size="small"
                        icon={<Plus className="size-3.5" aria-hidden />}
                        aria-pressed={showComposer}
                        onClick={() => {
                            setComposerOpen(!showComposer);
                        }}
                    >
                        新建
                    </Button>
                    {showComposer && scenes.length ? (
                        <Button size="small" onClick={() => setComposerOpen(false)}>
                            返回设计工具
                        </Button>
                    ) : null}
                </div>
                {error && !showComposer ? (
                    <p className="itd-error" role="alert">
                        {error}
                    </p>
                ) : null}
                <div className={cn("itd-scene-body", !showComposer && "has-panel")}>
                    <div className="itd-scene-stage">
                        {!selected ? (
                            <div className="itd-scene-empty">
                                <Box className="size-6" aria-hidden />
                                <strong>还没有 3D 模型</strong>
                                <span>写一句想要的房子，或者传一张户型图，生成后可以拖动旋转、滚轮缩放，下载 GLB 到 Blender、SketchUp 里继续改。</span>
                            </div>
                        ) : selected.status === "succeeded" ? (
                            selectedScene ? (
                                <div className={cn("itd-design-views", selectedScene.version === 2 && display === "split" && !designError && "is-split")}>
                                    {selectedScene.version === 2 && display !== "3d" && !designError ? (
                                        <InteriorPlanViewer
                                            spec={selectedScene.spec}
                                            design={design}
                                            floor={viewFloor}
                                            onFloorChange={changeFloor}
                                            disabled={busy}
                                            onChange={changeDesign}
                                            onSelect={selectTarget}
                                            onMove={(target, pos) => applyManual({ pos }, target)}
                                            onError={(text) => message.error(text)}
                                        />
                                    ) : null}
                                    {display !== "plan" || selectedScene.version !== 2 || designError ? (
                                        <div className="itd-design-3d">
                                            <InteriorSceneViewer
                                                scene={selectedScene}
                                                design={designError ? undefined : design}
                                                activeFloor={viewFloor}
                                                onFloorChange={changeFloor}
                                                compact={display === "split"}
                                                editTarget={editOption?.target}
                                                onRoomSelect={(name, elevation) => {
                                                    if (!busy && selectedScene.version === 2) {
                                                        const option = editOptions.find((item) => {
                                                            if (item.target.kind !== "room" || item.target.room !== name) return false;
                                                            const bottom = selectedScene.spec.floors.slice(0, item.target.floor).reduce((sum, floor) => sum + floor.height, 0);
                                                            return elevation >= bottom && elevation < bottom + selectedScene.spec.floors[item.target.floor].height;
                                                        });
                                                        if (option) selectTarget(option.target);
                                                    }
                                                }}
                                                onError={(text) => message.error(text)}
                                                onSnapshot={(blob) => void render(blob)}
                                                snapshotBusy={rendering}
                                                referenceUrl={referenceUrl}
                                            />
                                        </div>
                                    ) : null}
                                    {designError ? (
                                        <p className="itd-error" role="alert">
                                            辅助图层读取失败：{designError}。原保存数据保留，三维结构仍可查看。
                                        </p>
                                    ) : null}
                                </div>
                            ) : selectedLoad?.error ? (
                                <div className="itd-scene-empty is-error" role="alert">
                                    <strong>打不开这个模型</strong>
                                    <span>{selectedLoad.error}</span>
                                </div>
                            ) : (
                                <div className="itd-scene-empty" role="status">
                                    <LoaderCircle className="size-6 motion-safe:animate-spin" aria-hidden />
                                    <span>正在读取模型</span>
                                </div>
                            )
                        ) : selected.status === "review" && selected.brief?.layout ? (
                            <InteriorDrawingReview key={selected.id} spec={selected.brief.layout} referenceUrl={referenceUrl} busy={busy} onConfirm={confirmReadDrawing} />
                        ) : selected.status === "pending" ? (
                            <InteriorSceneBuildStage
                                key={selected.id}
                                text={tasks.live[selected.id] || ""}
                                scope={selected.autoScope ? "auto" : selected.scope}
                                startedAt={selected.createdAt}
                                stage={selected.stage}
                                stalled={stalledText || undefined}
                                referenceUrl={referenceUrl}
                                layout={selected.brief?.layout}
                                preserveFurniture={selected.furnishing === "preserve"}
                                onRetry={() => tasks.retry(selected.id)}
                            />
                        ) : (
                            <div className="itd-scene-empty is-error" role="alert">
                                <strong>{selected.stage === "analyze" ? "图纸结构未通过校核" : "这次没有搭出来"}</strong>
                                <span>{selected.stage === "analyze" ? "模型未能完整保留原图的空间、尺寸或连接，已停止建模。" : "生成未通过检查，原版本保留。"}</span>
                                {selected.reference ? (
                                    <Button disabled={busy} loading={submitting} onClick={() => void restoreDrawingBaseline()}>
                                        恢复已校准结构
                                    </Button>
                                ) : null}
                                <Button
                                    type="primary"
                                    disabled={busy}
                                    onClick={() => {
                                        setScope(selected.autoScope ? "auto" : selected.scope);
                                        setDescription(selected.description || "");
                                        setRoomKey(selected.roomKey || "");
                                        setStyleKey(selected.styleKey || "");
                                        setReference(selected.reference ? { ...selected.reference, name: "参考图" } : null);
                                        setError("");
                                        setComposerOpen(true);
                                    }}
                                >
                                    按原设置重填 / 换模型
                                </Button>
                                <details>
                                    <summary>查看校核详情</summary>
                                    <span>{selected.error || "生成失败"}</span>
                                </details>
                            </div>
                        )}
                    </div>
                    {!showComposer ? (
                        <aside className="itd-model-panel thin-scrollbar" aria-label={panel === "edit" ? "局部调整面板" : panel === "history" ? "模型版本" : "方案与知识"}>
                            <header>
                                <strong>设计工具</strong>
                            </header>
                            <nav className="itd-model-panel-tabs" aria-label="设计工具">
                                <button type="button" aria-pressed={panel === "edit"} onClick={() => openPanel("edit")}>
                                    <SlidersHorizontal size={14} aria-hidden />
                                    调整
                                </button>
                                <button type="button" aria-pressed={panel === "info"} onClick={() => openPanel("info")}>
                                    <BookOpen size={14} aria-hidden />
                                    方案
                                </button>
                                <button type="button" aria-pressed={panel === "history"} onClick={() => openPanel("history")}>
                                    <History size={14} aria-hidden />
                                    版本 {scenes.length}
                                </button>
                            </nav>
                            {panel !== "history" && !selectedScene ? (
                                <p className="itd-muted-note">
                                    {selectedLoad?.error ||
                                        (selected?.status === "pending" ? "模型生成后，可在这里调整家具、材质和布局。" : selected?.status === "failed" ? "本次模型生成失败，可在版本中查看其他方案，或新建模型。" : "正在读取模型与设计工具…")}
                                </p>
                            ) : null}
                            {panel === "info" && sceneWarning ? <p className="itd-scene-warning">方案需核对</p> : null}
                            {panel === "info" && selected?.status === "succeeded" && selectedScene ? (
                                <div className="itd-scene-meta">
                                    <div className="itd-scene-meta-copy">
                                        <strong>{selectedScene.title}</strong>
                                        <span>{[selectedScene.summary, sceneStats(selectedScene), selected.instruction ? `在「${parent ? sceneTitle(parent) : "上一版"}」上改：${selected.instruction}` : ""].filter(Boolean).join(" · ")}</span>
                                        {selected.knowledge?.length ? (
                                            <details>
                                                <summary className="itd-scene-knowledge">
                                                    <BookOpen className="size-3.5" aria-hidden />
                                                    {`参考知识 ${selected.knowledge.length} 条`}
                                                </summary>
                                                <ul>
                                                    {selected.knowledge.map((item) => (
                                                        <li key={item.id}>
                                                            {item.title}
                                                            <small> · {item.kindName}</small>
                                                        </li>
                                                    ))}
                                                </ul>
                                            </details>
                                        ) : null}
                                        {selected.failedParts?.length || selected.dropped || selected.notice ? (
                                            <span className="itd-scene-warning">
                                                {[selected.notice || "", selected.failedParts?.length ? `「${selected.failedParts.join("、")}」没搭出来，已跳过` : "", selected.dropped ? `${selected.dropped} 个物体读不懂，已去掉` : ""]
                                                    .filter(Boolean)
                                                    .join("；")}
                                            </span>
                                        ) : null}
                                    </div>
                                </div>
                            ) : null}
                            {panel === "edit" && selectedScene ? (
                                <>
                                    <div className="itd-scene-edit">
                                        <label className="itd-field is-block">
                                            <span className="itd-field-label">调整范围</span>
                                            <Select
                                                aria-label="局部调整目标"
                                                value={editOption?.value || "whole"}
                                                disabled={busy}
                                                showSearch
                                                optionFilterProp="label"
                                                options={[...editOptions.map(({ value, label }) => ({ value, label })), { value: "whole", label: "整套方案（可调整结构）" }]}
                                                onChange={(value) => {
                                                    const option = editOptions.find((item) => item.value === value);
                                                    if (option) selectTarget(option.target);
                                                    else setTargetKey(value);
                                                }}
                                            />
                                        </label>
                                        <Input.TextArea
                                            value={instruction}
                                            maxLength={300}
                                            placeholder={editOption ? "例如：只把这里的沙发换成 L 型，其他家具保留" : "例如：二层加一个露台"}
                                            onChange={(event) => setInstruction(event.target.value)}
                                            autoSize={{ minRows: 2, maxRows: 5 }}
                                            disabled={busy}
                                            aria-label="修改要求"
                                        />
                                        {user ? <GenerationCostNotice config={config} model={model} capability="text" label={editOption ? "局部对话" : "整套方案调整"} /> : null}
                                        <Button icon={<Wand2 className="size-4" aria-hidden />} disabled={!instruction.trim() || busy || Boolean(sceneModelProblem(config, model, 0))} loading={busy} onClick={() => void edit()}>
                                            {editOption ? "对话调整局部" : "调整整套方案"}
                                        </Button>
                                        <Tooltip title={editOption ? "只改选定目标，其余房间与结构保留；可点击模型房间标注选取目标。" : "整体调整允许改变结构，请核对新版本。"}>
                                            <span className="itd-muted-note">
                                                <Info className="size-3" aria-hidden />
                                                {editOption ? "仅修改选定目标" : "允许修改整体结构"}
                                            </span>
                                        </Tooltip>
                                        {parent ? (
                                            <Button size="small" onClick={() => setSelectedId(parent.id)} disabled={busy}>
                                                查看上一版
                                            </Button>
                                        ) : null}
                                    </div>
                                </>
                            ) : null}
                            {panel === "edit" && selected?.status === "succeeded" && selectedScene && editOption ? (
                                <InteriorLocalControls key={`${selected.id}:${editOption.value}`} scene={selectedScene} target={editOption.target} disabled={busy} onApply={applyManual} />
                            ) : null}
                            {panel === "info" && selected?.taskId ? <TaskSettlement ids={[selected.taskId]} /> : null}
                            {panel === "info" && selected?.status === "succeeded" && selectedScene?.version === 2 && !designError ? (
                                <>
                                    <InteriorDesignBudget spec={selectedScene.spec} design={design} disabled={busy} onChange={changeDesign} />
                                    <InteriorSceneDelivery spec={selectedScene.spec} design={design} onError={(text) => message.error(text)} />
                                </>
                            ) : null}
                            {panel === "info" && selected?.status === "succeeded" && selected.reference && selectedScene?.version === 2 && selectedScene.spec.grid?.source === "drawing" ? (
                                <div>
                                    <p>对照原图确认房间、门窗和尺寸后，可将当前版本设为同图结构基准。相同图纸再次上传时复用结构，材质与家具仍可调整。</p>
                                    <Button disabled={busy} loading={submitting} onClick={() => void confirmDrawingBaseline()}>
                                        {selected.drawingBaseline ? "取消结构基准" : "已核对，设为结构基准"}
                                    </Button>
                                </div>
                            ) : null}
                            {panel === "history" && scenes.length ? (
                                <ul className="itd-scene-list thin-scrollbar" aria-label="这个项目的 3D 模型">
                                    {scenes.map((item) => (
                                        <li key={item.id}>
                                            <button type="button" disabled={busy} className={cn("itd-scene-card", item.id === selected?.id && "is-active")} aria-pressed={item.id === selected?.id} onClick={() => setSelectedId(item.id)}>
                                                <strong>{sceneTitle(item)}</strong>
                                                <span>
                                                    {item.status === "review" ? "待核对图纸结构" : item.status === "pending" ? STAGE_LABELS[item.stage || "plan"] : item.status === "failed" ? "失败" : item.stats || `${item.objectCount || 0} 个物体`}
                                                </span>
                                                <small>{[item.instruction ? "改过一版" : SCENE_SCOPES.find((scope) => scope.value === item.scope)?.label, formatTime(item.createdAt)].filter(Boolean).join(" · ")}</small>
                                            </button>
                                            <button type="button" className="itd-scene-card-remove" aria-label={`删除「${sceneTitle(item)}」`} disabled={busy} onClick={() => remove(item)}>
                                                <Trash2 className="size-3.5" aria-hidden />
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            ) : null}
                        </aside>
                    ) : null}
                </div>
            </section>
        </div>
    );
}

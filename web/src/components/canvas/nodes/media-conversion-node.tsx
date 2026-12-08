import { ArrowRightLeft } from "lucide-react";
import { Button } from "antd";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CachedResourceImage } from "@/components/cached-resource-image";
import { FunctionCard } from "./function-card";
import { CanvasFileDownload } from "./canvas-file-download";

import { getNodeInputKind } from "@/lib/canvas/node-registry";
import {
    createDefaultMediaConversionState,
    isLocalImageOperation,
    mediaConversionOperationDescription,
    mediaConversionOperationLabel,
    mediaConversionSourceFingerprint,
    MEDIA_CONVERSION_OPERATION_LABELS,
    type MediaConversionNodeState,
    type MediaConversionOperation,
} from "@/lib/media-conversion/contracts";
import { convertImageLocally, LocalImageConversionError } from "@/lib/media-conversion/local-converter";
import { captureUserSession } from "@/lib/user-scope";
import { readCanvasOriginalBlob, resolveProcessableImageSource } from "@/services/canvas-original-image";
import { runLocalDepthEstimation } from "@/services/depth-runtime";
import { runLocalLineartEstimation } from "@/services/lineart-runtime";
import { runLocalPoseEstimation } from "@/services/pose-runtime";
import { resolveImageUrl, setImageBlob } from "@/services/image-storage";
import { resolveMediaUrl } from "@/services/file-storage";
import { LocalRuntimeClientError } from "@/services/local-runtime-session";
import { useLocalRuntimeStore } from "@/stores/use-local-runtime-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

import { useCanvasNodeActions } from "../canvas-node-action-context";
import { useUpstreamNodes } from "../canvas-node-graph-context";

type MediaConversionNodeContentProps = {
    node: CanvasNodeData;
    contentReadOnly?: boolean;
};

const OPERATIONS = Object.keys(MEDIA_CONVERSION_OPERATION_LABELS) as MediaConversionOperation[];
// 本机模型服务不随发行版提供，提示里不能指向不存在的启动脚本。
const LOCAL_RUNTIME_UNAVAILABLE_NOTICE = "未检测到本机模型服务。AI 线稿、深度图和姿态骨架需要另行部署本机模型服务，当前发行版未附带；可先改用灰度图或 Canny 边缘";

export function MediaConversionNodeContent({ node, contentReadOnly }: MediaConversionNodeContentProps) {
    const { updateMetadata, updateNode } = useCanvasNodeActions();
    if (contentReadOnly || node.metadata?.locked || (!updateMetadata && !updateNode)) {
        const preview = node.metadata?.previewContent || node.metadata?.content;
        const resultKey = node.metadata?.mediaConversion?.resultStorageKey || node.metadata?.storageKey;
        return (
            <FunctionCard icon={ArrowRightLeft} title="转换" detail="只读预览" readOnly>
                {resultKey || preview ? (
                    <div className="canvas-function-photo">
                        <CachedResourceImage storageKey={resultKey} src={preview} variant="thumbnail" alt="转换结果预览" draggable={false} fallback={<p className="text-muted-foreground">转换结果预览不可用。</p>} />
                    </div>
                ) : (
                    <p className="text-muted-foreground">没有可展示的结果。</p>
                )}
            </FunctionCard>
        );
    }
    return <EditableConversion node={node} />;
}

function EditableConversion({ node }: { node: CanvasNodeData }) {
    const { updateMetadata, updateNode } = useCanvasNodeActions();
    const upstream = useUpstreamNodes(node.id);
    const localRuntimeConnection = useLocalRuntimeStore((runtime) => runtime.connection);
    const localRuntimeConnecting = useLocalRuntimeStore((runtime) => runtime.connecting);
    const reconnectLocalRuntime = useLocalRuntimeStore((runtime) => runtime.connect);
    const mediaInputs = upstream.filter((item) => item.type === CanvasNodeType.Image || item.type === CanvasNodeType.Video);
    const input = mediaInputs[0];
    const inputKind = input ? getNodeInputKind(input.type) : undefined;
    const storedState = node.metadata?.mediaConversion;
    const state = storedState || createDefaultMediaConversionState();
    const currentFingerprint = input ? mediaConversionSourceFingerprint(input) : "";
    const hasMultipleInputs = mediaInputs.length > 1;
    const isStale = Boolean(state.status === "completed" && (!currentFingerprint || state.sourceFingerprint !== currentFingerprint));
    const [running, setRunning] = useState(false);
    const interrupted = state.status === "processing" && !running;
    const status = isStale ? "stale" : interrupted ? "idle" : state.status;
    const [sourceUrl, setSourceUrl] = useState("");
    const [resultUrl, setResultUrl] = useState("");
    const [showResult, setShowResult] = useState(status === "completed" || status === "stale");
    const [notice, setNotice] = useState("");
    const abortRef = useRef<AbortController | null>(null);
    const mountedRef = useRef(true);
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    useEffect(() => {
        let active = true;
        const fallback = input?.metadata?.previewContent || input?.metadata?.content || "";
        setSourceUrl(fallback);
        if (!input?.metadata?.storageKey)
            return () => {
                active = false;
            };
        const resolver = input.type === CanvasNodeType.Image ? resolveImageUrl : resolveMediaUrl;
        void resolver(input.metadata.storageKey, fallback)
            .then((resolved) => {
                if (active) setSourceUrl(resolved || fallback);
            })
            .catch(() => {
                if (active) setSourceUrl(fallback);
            });
        return () => {
            active = false;
        };
    }, [input?.id, input?.metadata?.content, input?.metadata?.previewContent, input?.metadata?.storageKey, input?.type]);

    useEffect(() => {
        let active = true;
        setResultUrl("");
        if (!state.resultStorageKey)
            return () => {
                active = false;
            };
        void resolveImageUrl(state.resultStorageKey)
            .then((resolved) => {
                if (active) setResultUrl(resolved);
            })
            .catch(() => {
                if (active) setResultUrl("");
            });
        return () => {
            active = false;
        };
    }, [state.resultStorageKey]);

    useEffect(() => {
        if ((!updateNode && !updateMetadata) || state.status !== "completed") return;
        if (currentFingerprint && state.sourceFingerprint === currentFingerprint) return;
        const markStale = (current: MediaConversionNodeState | undefined) => {
            if (!current || current.status !== "completed") return current;
            if (currentFingerprint && current.sourceFingerprint === currentFingerprint) return current;
            return { ...current, status: "stale" as const, updatedAt: new Date().toISOString() };
        };
        // 用最新 metadata 判状态，避免异步 stale 写入覆盖正在 processing 的结果。
        if (updateNode) {
            updateNode(node.id, (current) => {
                const next = markStale(current.metadata?.mediaConversion);
                if (current.metadata?.locked || !next || next === current.metadata?.mediaConversion) return current;
                return { ...current, metadata: { ...current.metadata, mediaConversion: next } };
            });
            return;
        }
        updateMetadata?.(node.id, {
            mediaConversion: { ...state, status: "stale", updatedAt: new Date().toISOString() },
        });
    }, [currentFingerprint, node.id, state, updateMetadata, updateNode]);

    useEffect(() => {
        if (status === "stale") setShowResult(false);
    }, [status]);

    useLayoutEffect(() => {
        setRunning(false);
        return () => {
            abortRef.current?.abort();
            abortRef.current = null;
        };
    }, [node.id, currentFingerprint, state.operation]);

    const updateState = (patch: Partial<MediaConversionNodeState>) => {
        if (updateNode) {
            updateNode(node.id, (current) => ({
                ...current,
                metadata: {
                    ...current.metadata,
                    mediaConversion: {
                        ...(current.metadata?.mediaConversion || createDefaultMediaConversionState()),
                        ...patch,
                        schemaVersion: 1,
                    },
                },
            }));
            return;
        }
        updateMetadata?.(node.id, { mediaConversion: { ...state, ...patch, schemaVersion: 1 } });
    };

    const selectOperation = (operation: MediaConversionOperation) => {
        if (operation === state.operation || abortRef.current) return;
        setNotice("");
        updateState({
            operation,
            status: state.resultStorageKey ? "stale" : "idle",
            errorCode: undefined,
            errorMessage: undefined,
            updatedAt: new Date().toISOString(),
        });
        setShowResult(false);
    };

    const run = async () => {
        if (abortRef.current) return;
        setNotice("");
        if (!input || !currentFingerprint) {
            setNotice("请先连接一张图片或一个视频");
            return;
        }
        if (hasMultipleInputs) {
            setNotice("转换节点只能连接一个输入，请移除多余连线");
            return;
        }
        if (inputKind === "video") {
            updateState({ status: "unavailable", outputKind: "video", errorCode: "video_not_ready", errorMessage: "本地视频转换还在进行短片性能验证", updatedAt: new Date().toISOString() });
            setNotice("视频转换暂未开启，先完成单图模型验证");
            return;
        }
        if (!isLocalImageOperation(state.operation) && state.operation !== "depth" && state.operation !== "lineart" && state.operation !== "pose") {
            updateState({ status: "unavailable", outputKind: "image", errorCode: "model_missing", errorMessage: "该转换需要先安装并验证本地模型", updatedAt: new Date().toISOString() });
            setNotice(mediaConversionOperationDescription(state.operation));
            return;
        }
        if (!sourceUrl) {
            updateState({ status: "error", errorCode: "source_unreadable", errorMessage: "图片预览尚未准备好，请稍后重试", updatedAt: new Date().toISOString() });
            setNotice("图片预览尚未准备好，请稍后重试");
            return;
        }

        const controller = new AbortController();
        const session = captureUserSession();
        const signal = AbortSignal.any([controller.signal, session.signal]);
        abortRef.current = controller;
        setRunning(true);
        const startedAt = new Date().toISOString();
        updateState({ status: "processing", sourceNodeId: input.id, sourceFingerprint: currentFingerprint, outputKind: "image", errorCode: undefined, errorMessage: undefined, startedAt, updatedAt: startedAt });
        let source: Awaited<ReturnType<typeof resolveProcessableImageSource>> | undefined;
        try {
            source = await resolveProcessableImageSource(input);
            signal.throwIfAborted();
            const result =
                state.operation === "depth"
                    ? await runLocalDepthEstimation(source.url, signal)
                    : state.operation === "lineart"
                      ? await runLocalLineartEstimation(source.url, signal)
                      : state.operation === "pose"
                        ? await runLocalPoseEstimation(source.url, signal)
                        : await convertImageLocally(source.url, state.operation, { signal, maxDimension: 1024 });
            signal.throwIfAborted();
            const storageKey = `image:${session.scope}:media-conversion:${node.id}:${currentFingerprint}:${state.operation}`;
            const url = await setImageBlob(storageKey, result.blob);
            signal.throwIfAborted();
            const completedAt = new Date().toISOString();
            const detectedPeople = state.operation === "pose" && "personCount" in result && typeof result.personCount === "number" ? result.personCount : undefined;
            const completedPatch = {
                content: "",
                previewContent: "",
                storageKey,
                mimeType: result.blob.type || "image/png",
                bytes: result.blob.size,
                naturalWidth: result.width,
                naturalHeight: result.height,
            } as const;
            const completedConversion = {
                schemaVersion: 1 as const,
                operation: state.operation,
                status: "completed" as const,
                sourceNodeId: input.id,
                sourceFingerprint: currentFingerprint,
                outputKind: "image" as const,
                resultStorageKey: storageKey,
                resultWidth: result.width,
                resultHeight: result.height,
                ...(detectedPeople !== undefined ? { detectedPeople } : {}),
                errorCode: undefined,
                errorMessage: undefined,
                startedAt,
                updatedAt: completedAt,
            };
            let committed = true;
            if (updateNode) {
                updateNode(node.id, (current) => {
                    if (current.metadata?.locked || signal.aborted) {
                        committed = false;
                        return current;
                    }
                    return {
                        ...current,
                        metadata: {
                            ...current.metadata,
                            ...completedPatch,
                            mediaConversion: {
                                ...(current.metadata?.mediaConversion || createDefaultMediaConversionState()),
                                ...completedConversion,
                            },
                        },
                    };
                });
            } else {
                updateMetadata?.(node.id, {
                    ...completedPatch,
                    mediaConversion: {
                        ...state,
                        ...completedConversion,
                    },
                });
            }
            if (committed && mountedRef.current && !signal.aborted) {
                setResultUrl(url);
                setShowResult(true);
            }
        } catch (error) {
            if (signal.aborted) return;
            const aborted = error instanceof LocalImageConversionError && error.code === "aborted";
            if (aborted) return;
            if (error instanceof LocalRuntimeClientError) {
                if (error.code === "pose_no_person") {
                    updateState({ status: "skipped", errorCode: error.code, errorMessage: error.message, detectedPeople: 0, updatedAt: new Date().toISOString() });
                    setNotice("未检测到可用人物姿态，可更换含人物的图片或选择其他转换方式");
                    return;
                }
                const nextStatus = ["depth_model_missing", "depth_runtime_unavailable", "lineart_model_missing", "lineart_runtime_unavailable", "pose_model_missing", "pose_runtime_unavailable"].includes(error.code) ? "unavailable" : "error";
                updateState({ status: nextStatus, errorCode: error.code, errorMessage: error.message, updatedAt: new Date().toISOString() });
                setNotice(localRuntimeNotice(error, useLocalRuntimeStore.getState().connection));
                return;
            }
            const conversionError = error instanceof LocalImageConversionError ? error : new LocalImageConversionError("source_unreadable", error instanceof Error ? error.message : "本地图片转换失败");
            const nextStatus = conversionError.code === "model_missing" ? "unavailable" : "error";
            updateState({ status: nextStatus, errorCode: conversionError.code, errorMessage: conversionError.message, updatedAt: new Date().toISOString() });
            setNotice(conversionError.message);
        } finally {
            source?.release();
            if (abortRef.current === controller) {
                abortRef.current = null;
                setRunning(false);
            }
        }
    };

    const effectiveResult = Boolean(resultUrl && (status === "completed" || status === "stale"));
    const displayResult = showResult && effectiveResult;
    const buttonDisabled = !input || hasMultipleInputs || status === "processing";
    const statusText = mediaConversionStatusLabel(status);
    const previewStatusText = state.operation === "pose" && status === "completed" && typeof state.detectedPeople === "number" ? `${statusText} · ${state.detectedPeople} 人` : statusText;
    const showRuntimeRecovery =
        (state.operation === "depth" || state.operation === "lineart" || state.operation === "pose") &&
        (localRuntimeConnection === "unreachable" || state.errorCode === "depth_runtime_unavailable" || state.errorCode === "lineart_runtime_unavailable" || state.errorCode === "pose_runtime_unavailable");
    const retryLocalRuntime = async () => {
        setNotice("");
        await reconnectLocalRuntime();
        if (!mountedRef.current) return;
        const next = useLocalRuntimeStore.getState();
        if (next.connection === "connected") {
            setNotice("本地模型服务已连接，可以重新开始转换");
        } else {
            setNotice(next.connection === "unreachable" ? LOCAL_RUNTIME_UNAVAILABLE_NOTICE : next.error || LOCAL_RUNTIME_UNAVAILABLE_NOTICE);
        }
    };

    return (
        <FunctionCard
            icon={ArrowRightLeft}
            title="转换"
            detail={input?.title || "连接一张图片或一个视频"}
            badge="本地转换"
            badgeTone="local"
            actions={
                <>
                    <span role="status">{hasMultipleInputs ? "已连接多个输入" : interrupted ? "上次转换中断" : previewStatusText}</span>
                    {showRuntimeRecovery && (
                        <Button loading={localRuntimeConnecting} onClick={() => void retryLocalRuntime()}>
                            重试连接
                        </Button>
                    )}
                    <Button type="primary" loading={running} disabled={buttonDisabled} onClick={() => void run()}>
                        {running ? "处理中" : effectiveResult ? "重新转换" : "开始转换"}
                    </Button>
                </>
            }
        >
            <figure className="grid min-w-0 gap-1.5 m-0">
                <div className="canvas-function-photo">
                    {displayResult ? (
                        <img src={resultUrl} alt={`${mediaConversionOperationLabel(state.operation)}结果`} draggable={false} />
                    ) : input?.type === CanvasNodeType.Image && sourceUrl ? (
                        <img src={sourceUrl} alt="转换输入" draggable={false} />
                    ) : input?.type === CanvasNodeType.Video && sourceUrl ? (
                        <video src={sourceUrl} controls preload="metadata" />
                    ) : (
                        <span className="text-xs">等待输入</span>
                    )}
                </div>
                <figcaption className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground" aria-live="polite">
                    <span>{hasMultipleInputs ? "已连接多个输入" : interrupted ? "上次转换中断，可重新开始" : previewStatusText}</span>
                    {displayResult && state.resultWidth && state.resultHeight ? (
                        <span className="tabular-nums">
                            {state.resultWidth} × {state.resultHeight}
                        </span>
                    ) : null}
                </figcaption>
            </figure>
            {effectiveResult && (
                <div className="studio-choices" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
                    <button type="button" aria-pressed={!showResult} onClick={() => setShowResult(false)}>
                        原素材
                    </button>
                    <button type="button" aria-pressed={showResult} onClick={() => setShowResult(true)}>
                        结果
                    </button>
                    {state.resultStorageKey && (
                        <CanvasFileDownload
                            key={state.resultStorageKey}
                            filename={`${node.title || "转换结果"}-${state.operation}.${resultUrl.startsWith("data:image/jpeg") ? "jpg" : resultUrl.startsWith("data:image/webp") ? "webp" : resultUrl.startsWith("data:image/gif") ? "gif" : "png"}`}
                            label="下载转换结果"
                            disabled={running}
                            makeFile={() => readCanvasOriginalBlob(state.resultStorageKey!)}
                        />
                    )}
                </div>
            )}
            <label className="grid gap-1.5 text-xs font-medium text-muted-foreground" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
                <span>转换方式</span>
                <select value={state.operation} disabled={running} onChange={(e) => selectOperation(e.target.value as MediaConversionOperation)}>
                    {OPERATIONS.map((op) => (
                        <option key={op} value={op}>
                            {mediaConversionOperationLabel(op)}
                        </option>
                    ))}
                </select>
            </label>
            <p role="status" className="text-[11.5px] leading-relaxed text-muted-foreground">
                {notice || state.errorMessage || mediaConversionOperationDescription(state.operation)}
            </p>
        </FunctionCard>
    );
}

function mediaConversionStatusLabel(status: MediaConversionNodeState["status"] | "stale") {
    if (status === "processing") return "正在处理";
    if (status === "completed") return "已完成";
    if (status === "stale") return "输入已变化，结果待更新";
    if (status === "unavailable") return "本地能力不可用";
    if (status === "skipped") return "未检测到人物姿态";
    if (status === "error") return "处理失败";
    return "尚未转换";
}

function localRuntimeNotice(error: LocalRuntimeClientError, connection: ReturnType<typeof useLocalRuntimeStore.getState>["connection"]) {
    if (connection === "unreachable") return LOCAL_RUNTIME_UNAVAILABLE_NOTICE;
    if (error.code === "depth_model_missing") return "深度模型尚未安装，请先完成本地模型安装";
    if (error.code === "lineart_model_missing") return "AI 线稿依赖或模型尚未安装，请先完成本地线稿模型安装";
    if (error.code === "pose_model_missing") return "姿态模型或依赖尚未安装，请先完成本地姿态模型安装";
    return error.message;
}

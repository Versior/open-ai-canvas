import { Button, Input, Select } from "antd";
import { useUserStore } from "@/stores/use-user-store";
import { Check, ChevronDown, ChevronUp, Hammer, ImagePlus, Layers, LoaderCircle, Palette, PencilLine, Search, Sofa, Sparkles, Wand2, X } from "lucide-react";
import { useMemo, useRef, useState, type DragEvent } from "react";
import { ModelPicker } from "@/components/model-picker";
import { SegmentedControl } from "@/components/ui/base/segmented-control";
import { cn } from "@/lib/utils";
import { uploadResourceFile } from "@/services/api/resources";
import type { InteriorCatalog, InteriorImageRef, InteriorMode, InteriorPreset, InteriorSurface } from "@/services/api/interior";
import { modelRequestOptions, type ModelRequirements } from "@/lib/model-selection";
import type { AiConfig } from "@/stores/use-config-store";
import { interiorImageUrl, interiorModelPermitted, interiorModelRef } from "./interior-models";
import { useInteriorEstimate } from "./use-interior-estimate";
import { renovationProblem, renovationRenderNote, type RenovationSpec } from "@/lib/interior/renovation";
import { availableInteriorTasks } from "./interior-navigator";

export type InteriorUpload = InteriorImageRef & { name: string; uploading?: boolean; error?: string; previewUrl?: string };

export type InteriorDraft = {
    modeId: string;
    roomKey: string;
    styleKeys: string[];
    params: Record<string, string>;
    notes: string;
    count: number;
    size: string;
    quality: string;
    modelValue: string;
    source: InteriorUpload | null;
    references: InteriorUpload[];
};

const SIZE_OPTIONS = ["auto", "4:3", "3:4", "16:9", "9:16", "3:2", "2:3", "1:1"].map((value) => ({ value, label: value === "auto" ? "跟随原图" : value }));
const QUALITY_OPTIONS = [
    { value: "auto", label: "自动" },
    { value: "low", label: "草图" },
    { value: "medium", label: "标准" },
    { value: "high", label: "精细" },
];

const FEATURED_ROOM_KEYS = ["living-room", "bedroom", "master-bedroom", "kitchen", "bathroom", "dining-room", "study", "balcony"];

function modeIcon(key: string) {
    if (key === "rough-to-finished") return Hammer;
    if (key === "style-redesign") return Palette;
    if (key === "reference-transfer") return Layers;
    if (key === "sketch-render") return Wand2;
    if (key === "virtual-staging") return Sofa;
    if (key === "text-edit") return PencilLine;
    return Sparkles;
}

async function imageSize(file: File): Promise<{ width?: number; height?: number }> {
    if (typeof createImageBitmap !== "function") return {};
    try {
        const bitmap = await createImageBitmap(file);
        const size = { width: bitmap.width, height: bitmap.height };
        bitmap.close();
        return size;
    } catch {
        return {};
    }
}

export async function uploadInteriorImage(file: File): Promise<InteriorImageRef> {
    const size = await imageSize(file);
    const resource = await uploadResourceFile(file, "image", { fileName: file.name, ...size });
    const width = resource.width || size.width;
    const height = resource.height || size.height;
    return { resourceId: resource.id, ...(width ? { width } : {}), ...(height ? { height } : {}) };
}

export function visibleInteriorModes(catalog: InteriorCatalog, surface: InteriorSurface) {
    return catalog.modes.filter((mode) => mode.audience === "both" || mode.audience === surface);
}

export function interiorCountLimit(catalog: InteriorCatalog, mode: InteriorMode | undefined) {
    return Math.max(1, Math.min(mode?.maxCount || 1, catalog.settings.maxCountPerStyle || 1));
}

/** 提交前的阻断原因；返回空串表示可以提交。 */
export function interiorDraftProblem(draft: InteriorDraft, mode: InteriorMode | undefined, surface: InteriorSurface, config: AiConfig) {
    if (!mode) return "请选择出图方式";
    if (!draft.source) return `请上传${mode.slots.find((slot) => slot.key === "source")?.name || "原图"}`;
    if (draft.source.uploading || draft.references.some((item) => item.uploading)) return "图片还在上传";
    if (draft.source.error || draft.references.some((item) => item.error)) return "请移除上传失败的图片";
    const referenceSlot = mode.slots.find((slot) => slot.key === "reference");
    if (referenceSlot?.required && !draft.references.length) return `请上传${referenceSlot.name}`;
    if (mode.requiresRoom && !draft.roomKey) return "请选择空间";
    if (mode.requiresStyle && !draft.styleKeys.length) return "请至少选择一个风格";
    if (mode.notesRequired && !draft.notes.trim()) return "请写下要修改的内容";
    {
        const ref = interiorModelRef(config, draft.modelValue);
        if (!ref) return "请选择出图模型";
        if (ref && !interiorModelPermitted(mode, ref)) return "所选模型不在这个出图方式的可选范围内";
    }
    return "";
}

export function groupPresets(items: InteriorPreset[]) {
    const groups = new Map<string, InteriorPreset[]>();
    for (const item of items) {
        const key = item.groupName || "其他";
        groups.set(key, [...(groups.get(key) || []), item]);
    }
    return [...groups.entries()];
}

export function UploadSlot({ label, value, onPick, onClear, disabled }: { label: string; value: InteriorUpload | null; onPick: (file: File) => void; onClear: () => void; disabled?: boolean }) {
    const input = useRef<HTMLInputElement>(null);
    const [dragging, setDragging] = useState(false);
    const drop = (event: DragEvent<HTMLElement>) => {
        event.preventDefault();
        setDragging(false);
        const file = Array.from(event.dataTransfer.files).find((item) => item.type.startsWith("image/"));
        if (file) onPick(file);
    };
    const preview = value?.previewUrl || (value?.resourceId ? interiorImageUrl(value.resourceId, true) : "");
    return (
        <div
            className={cn("itd-upload", dragging && "is-dragging", value && "has-image")}
            onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={drop}
        >
            {value && preview ? (
                <>
                    <img src={preview} alt={label} />
                    {value.uploading ? (
                        <span className="itd-upload-state">
                            <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden />
                            上传中
                        </span>
                    ) : null}
                    {value.error ? <span className="itd-upload-state is-error">{value.error}</span> : null}
                    <button type="button" className="itd-upload-clear" aria-label={`移除${label}`} onClick={onClear} disabled={disabled}>
                        <X className="size-3.5" aria-hidden />
                    </button>
                </>
            ) : (
                <button type="button" className="itd-upload-empty" onClick={() => input.current?.click()} disabled={disabled}>
                    <ImagePlus className="size-5" aria-hidden />
                    <span>{label}</span>
                    <small>点击、拖入或 Ctrl+V 粘贴</small>
                </button>
            )}
            <input
                ref={input}
                type="file"
                accept="image/*"
                hidden
                onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) onPick(file);
                }}
            />
        </div>
    );
}

type ComposerProps = {
    professional?: RenovationSpec;
    useProfessional: boolean;
    onUseProfessional: (value: boolean) => void;
    catalog: InteriorCatalog;
    config: AiConfig;
    surface: InteriorSurface;
    draft: InteriorDraft;
    busy: boolean;
    error: string;
    onChange: (patch: Partial<InteriorDraft>) => void;
    onModeChange: (mode: InteriorMode) => void;
    onPickSource: (file: File) => void;
    onPickReference: (file: File) => void;
    onSubmit: () => void;
};

export function InteriorComposer({ catalog, config, surface, draft, busy, error, professional: availableProfessional, useProfessional, onUseProfessional, onChange, onModeChange, onPickSource, onPickReference, onSubmit }: ComposerProps) {
    const user = useUserStore((state) => state.user);
    const [allRoomsOpen, setAllRoomsOpen] = useState(false);
    const [roomQuery, setRoomQuery] = useState("");
    const [styleGroup, setStyleGroup] = useState("all");
    const [styleQuery, setStyleQuery] = useState("");

    const professional = useProfessional ? availableProfessional : undefined;
    const modes = useMemo(() => availableInteriorTasks(catalog, surface), [catalog, surface]);
    const mode = modes.find((item) => item.id === draft.modeId);
    const sourceSlot = mode?.slots.find((slot) => slot.key === "source");
    const referenceSlot = mode?.slots.find((slot) => slot.key === "reference");
    const params = (mode?.params || []).filter((param) => surface === "pro" || !param.proOnly);
    const showRoom = Boolean(mode && (mode.requiresRoom || mode.requiresStyle));
    const maxStyles = Math.max(1, catalog.settings.maxStylesPerRun || 1);
    const countLimit = interiorCountLimit(catalog, mode);
    const recommended = mode?.defaultModel;
    const problem = (professional && renovationProblem(professional)) || interiorDraftProblem(draft, mode, surface, config);
    const total = (mode?.requiresStyle ? Math.max(1, draft.styleKeys.length) : 1) * draft.count;
    const estimate = useInteriorEstimate(
        !problem && mode && draft.source
            ? {
                  surface,
                  ...(professional ? { professional } : {}),
                  modeId: mode.id,
                  sourceResourceId: draft.source.resourceId,
                  count: draft.count,
                  ...(draft.roomKey ? { roomKey: draft.roomKey } : {}),
                  ...(mode.requiresStyle ? { styleKeys: draft.styleKeys } : {}),
                  params: draft.params,
                  notes: draft.notes.trim(),
                  referenceResourceIds: draft.references.map((item) => item.resourceId),
                  model: interiorModelRef(config, draft.modelValue) || undefined,
                  ...(surface === "pro" ? { size: draft.size === "auto" ? "" : draft.size, quality: draft.quality === "auto" ? "" : draft.quality } : {}),
              }
            : null,
    );
    const modelFilter = (value: string) => Boolean(mode) && interiorModelPermitted(mode!, interiorModelRef(config, value));

    const enabledRooms = useMemo(() => catalog.rooms.filter((item) => item.enabled !== false), [catalog.rooms]);
    const featuredRooms = useMemo(() => {
        const picked: InteriorPreset[] = [];
        const seen = new Set<string>();
        const push = (item?: InteriorPreset) => {
            if (item && !seen.has(item.key)) {
                seen.add(item.key);
                picked.push(item);
            }
        };
        if (draft.roomKey) push(enabledRooms.find((r) => r.key === draft.roomKey));
        for (const key of FEATURED_ROOM_KEYS) push(enabledRooms.find((r) => r.key === key));
        for (const item of enabledRooms) {
            if (picked.length >= 8) break;
            push(item);
        }
        return picked;
    }, [draft.roomKey, enabledRooms]);

    const filteredRoomGroups = useMemo(() => {
        const q = roomQuery.trim().toLowerCase();
        const items = q ? enabledRooms.filter((r) => `${r.name} ${r.groupName}`.toLowerCase().includes(q)) : enabledRooms;
        return groupPresets(items);
    }, [enabledRooms, roomQuery]);

    const enabledStyles = useMemo(() => catalog.styles.filter((item) => item.enabled !== false), [catalog.styles]);
    const styleGroups = useMemo(() => groupPresets(enabledStyles), [enabledStyles]);
    const visibleStyles = useMemo(() => {
        const q = styleQuery.trim().toLowerCase();
        return enabledStyles.filter((style) => {
            if (styleGroup !== "all" && (style.groupName || "其他") !== styleGroup) return false;
            if (q && !`${style.name} ${style.summary} ${style.groupName}`.toLowerCase().includes(q)) return false;
            return true;
        });
    }, [enabledStyles, styleGroup, styleQuery]);

    const selectedStyleObjects = useMemo(() => draft.styleKeys.map((key) => enabledStyles.find((s) => s.key === key)).filter((s): s is InteriorPreset => Boolean(s)), [draft.styleKeys, enabledStyles]);

    const toggleStyle = (key: string) => {
        if (draft.styleKeys.includes(key)) {
            onChange({ styleKeys: draft.styleKeys.filter((item) => item !== key) });
        } else if (draft.styleKeys.length < maxStyles) {
            onChange({ styleKeys: [...draft.styleKeys, key] });
        } else if (maxStyles === 1) {
            onChange({ styleKeys: [key] });
        }
    };

    const step1Done = Boolean(mode && draft.source?.resourceId && (!referenceSlot?.required || draft.references[0]?.resourceId));
    const step2Done = (!mode?.requiresRoom || Boolean(draft.roomKey)) && (!mode?.requiresStyle || draft.styleKeys.length > 0);

    return (
        <aside className="itd-composer" aria-label="出图设置">
            <div className="itd-composer-scroll thin-scrollbar">
                {availableProfessional ? (
                    <section className="itd-section is-banner">
                        <label className="itd-material-toggle">
                            <input type="checkbox" checked={useProfessional} disabled={busy} onChange={(event) => onUseProfessional(event.target.checked)} />
                            <span>
                                本轮携带装修 / 石材方案<small>{useProfessional ? "尺寸、材质、对纹实板会随生成提交" : "仅按空间与风格设置生成"}</small>
                            </span>
                        </label>
                        {professional ? (
                            <details className="itd-muted-note">
                                <summary>查看本轮材料与保留要求</summary>
                                <p>{renovationRenderNote(professional)}</p>
                            </details>
                        ) : null}
                    </section>
                ) : null}

                {/* STEP 1: 出图方式 & 图片 */}
                <section className="itd-step-card">
                    <header className="itd-step-head">
                        <span className={cn("itd-step-num", step1Done && "is-done")} aria-label={step1Done ? "第 1 步已完成" : "第 1 步"}>
                            1
                        </span>
                        <div className="itd-step-titles">
                            <h2 className="itd-section-title">选择改造方式并上传原图</h2>
                            {mode?.subtitle ? <p className="itd-step-sub">{mode.subtitle}</p> : null}
                        </div>
                        {step1Done ? <Check className="size-4 shrink-0 text-[var(--status-success,#16a34a)]" aria-hidden /> : null}
                    </header>

                    {modes.length ? (
                        <div className="itd-mode-grid" role="radiogroup" aria-label="出图方式">
                            {modes.map((item) => {
                                const Icon = modeIcon(item.key);
                                const active = item.id === mode?.id;
                                return (
                                    <button key={item.id} type="button" role="radio" aria-checked={active} className={cn("itd-mode-tile", active && "is-active")} disabled={busy} title={item.subtitle || item.name} onClick={() => onModeChange(item)}>
                                        <span className="itd-mode-tile-icon" aria-hidden>
                                            <Icon className="size-4" />
                                        </span>
                                        <span className="itd-mode-tile-name">{item.name}</span>
                                    </button>
                                );
                            })}
                        </div>
                    ) : (
                        <p className="itd-muted-note is-left">{surface === "pro" ? "专业模式下暂时没有开放的出图方式。" : "暂时没有开放的出图方式。"}</p>
                    )}

                    {mode ? (
                        <div className={cn("itd-upload-row", referenceSlot && "has-reference")}>
                            <UploadSlot label={sourceSlot?.name || "房间原图"} value={draft.source} onPick={onPickSource} onClear={() => onChange({ source: null })} disabled={busy} />
                            {referenceSlot ? <UploadSlot label={referenceSlot.name} value={draft.references[0] || null} onPick={onPickReference} onClear={() => onChange({ references: [] })} disabled={busy} /> : null}
                        </div>
                    ) : null}
                </section>

                {/* STEP 2: 空间与风格 */}
                {showRoom || mode?.requiresStyle ? (
                    <section className="itd-step-card">
                        <header className="itd-step-head">
                            <span className={cn("itd-step-num", step2Done && "is-done")} aria-label={step2Done ? "第 2 步已完成" : "第 2 步"}>
                                2
                            </span>
                            <div className="itd-step-titles">
                                <h2 className="itd-section-title">定义空间与设计风格</h2>
                                <p className="itd-step-sub">{mode?.requiresStyle && maxStyles > 1 ? `支持同时勾选最多 ${maxStyles} 种风格出图对比` : "选定目标空间和风格基调"}</p>
                            </div>
                            {step2Done ? <Check className="size-4 shrink-0 text-[var(--status-success,#16a34a)]" aria-hidden /> : null}
                        </header>

                        {showRoom ? (
                            <div className="itd-subblock">
                                <div className="itd-subblock-head">
                                    <span className="itd-field-label">空间{mode?.requiresRoom ? null : <small>可选</small>}</span>
                                    {enabledRooms.length > featuredRooms.length ? (
                                        <button type="button" className="itd-link-btn" onClick={() => setAllRoomsOpen((v) => !v)}>
                                            {allRoomsOpen ? "收起" : `全部 ${enabledRooms.length} 个`}
                                            {allRoomsOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                                        </button>
                                    ) : null}
                                </div>
                                {!allRoomsOpen ? (
                                    <div className="itd-chips">
                                        {featuredRooms.map((room) => (
                                            <button key={room.key} type="button" className="itd-chip" aria-pressed={draft.roomKey === room.key} onClick={() => onChange({ roomKey: draft.roomKey === room.key ? "" : room.key })} disabled={busy}>
                                                {room.name}
                                            </button>
                                        ))}
                                    </div>
                                ) : (
                                    <div className="itd-picker-drawer">
                                        <Input size="small" allowClear prefix={<Search className="size-3.5" />} placeholder="搜索空间类型…" value={roomQuery} onChange={(e) => setRoomQuery(e.target.value)} />
                                        {filteredRoomGroups.map(([group, rooms]) => (
                                            <div key={group} className="itd-chip-group">
                                                <span className="itd-chip-group-label">{group}</span>
                                                <div className="itd-chips">
                                                    {rooms.map((room) => (
                                                        <button key={room.key} type="button" className="itd-chip" aria-pressed={draft.roomKey === room.key} onClick={() => onChange({ roomKey: draft.roomKey === room.key ? "" : room.key })} disabled={busy}>
                                                            {room.name}
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        ) : null}

                        {mode?.requiresStyle ? (
                            <div className="itd-subblock">
                                <div className="itd-subblock-head">
                                    <span className="itd-field-label">
                                        风格
                                        <small>{maxStyles > 1 ? `已选 ${draft.styleKeys.length}/${maxStyles}` : "单选"}</small>
                                    </span>
                                    <Input size="small" allowClear className="itd-inline-search" prefix={<Search className="size-3" />} placeholder="搜风格" value={styleQuery} onChange={(e) => setStyleQuery(e.target.value)} />
                                </div>

                                {selectedStyleObjects.length ? (
                                    <div className="itd-selected-pills" aria-label="已选风格">
                                        {selectedStyleObjects.map((style) => (
                                            <button key={style.key} type="button" className="itd-selected-pill" onClick={() => toggleStyle(style.key)} disabled={busy}>
                                                <span>{style.name}</span>
                                                <X className="size-3" aria-hidden />
                                            </button>
                                        ))}
                                    </div>
                                ) : null}

                                {styleGroups.length > 1 ? (
                                    <div className="itd-style-tabs" role="tablist" aria-label="风格分组">
                                        <button type="button" role="tab" aria-selected={styleGroup === "all"} onClick={() => setStyleGroup("all")}>
                                            全部
                                        </button>
                                        {styleGroups.map(([group]) => (
                                            <button key={group} type="button" role="tab" aria-selected={styleGroup === group} onClick={() => setStyleGroup(group)}>
                                                {group}
                                            </button>
                                        ))}
                                    </div>
                                ) : null}

                                <div className="itd-style-grid thin-scrollbar">
                                    {visibleStyles.map((style) => {
                                        const selected = draft.styleKeys.includes(style.key);
                                        const atCap = !selected && draft.styleKeys.length >= maxStyles && maxStyles > 1;
                                        return (
                                            <button
                                                key={style.key}
                                                type="button"
                                                className={cn("itd-style-chip", style.coverUrl && "has-cover", selected && "is-selected")}
                                                aria-pressed={selected}
                                                title={atCap ? `最多同时对比 ${maxStyles} 个风格，先点击已选风格取消即可替换` : style.summary}
                                                onClick={() => toggleStyle(style.key)}
                                                disabled={busy || atCap}
                                            >
                                                {style.coverUrl ? <img src={style.coverUrl} alt="" aria-hidden /> : null}
                                                <span>{style.name}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        ) : null}
                    </section>
                ) : null}

                {/* STEP 3: 定制要求与出图参数 */}
                {mode ? (
                    <section className="itd-step-card">
                        <header className="itd-step-head">
                            <span className="itd-step-num">3</span>
                            <div className="itd-step-titles">
                                <h2 className="itd-section-title">细节控制与出图设置</h2>
                            </div>
                        </header>

                        {params.length ? (
                            <div className="itd-param-stack">
                                {params.map((param) => (
                                    <div key={param.key} className="itd-field">
                                        <span className="itd-field-label">{param.label}</span>
                                        <SegmentedControl<string>
                                            size="sm"
                                            ariaLabel={param.label}
                                            value={draft.params[param.key] || param.default}
                                            options={param.options.map((option) => ({ value: option.value, label: option.label }))}
                                            onChange={(value) => onChange({ params: { ...draft.params, [param.key]: value } })}
                                            disabled={busy}
                                        />
                                    </div>
                                ))}
                            </div>
                        ) : null}

                        <label className="itd-field is-block">
                            <span className="itd-field-label">{mode.notesRequired ? "要改什么（必填）" : "补充要求（可选）"}</span>
                            <Input.TextArea
                                value={draft.notes}
                                maxLength={500}
                                showCount
                                autoSize={{ minRows: 2, maxRows: 4 }}
                                placeholder={mode.notesRequired ? "例如：把沙发换成米白羊羔绒，茶几换成洞石圆桌" : "例如：保留原木地板，增强自然采光与收纳"}
                                onChange={(event) => onChange({ notes: event.target.value })}
                                disabled={busy}
                            />
                        </label>

                        <div className="itd-field">
                            <span className="itd-field-label">{mode.requiresStyle ? "每风格出图" : "出图张数"}</span>
                            <SegmentedControl<string>
                                size="sm"
                                ariaLabel="出图张数"
                                value={String(draft.count)}
                                options={Array.from({ length: countLimit }, (_, index) => ({ value: String(index + 1), label: `${index + 1} 张` }))}
                                onChange={(value) => onChange({ count: Number(value) })}
                                disabled={busy}
                            />
                        </div>

                        {surface === "pro" ? (
                            <div className="itd-pro-row">
                                <div className="itd-field is-block">
                                    <span className="itd-field-label">画面比例</span>
                                    <Select size="small" className="itd-select" value={draft.size} options={SIZE_OPTIONS} onChange={(size) => onChange({ size })} disabled={busy} />
                                </div>
                                <div className="itd-field is-block">
                                    <span className="itd-field-label">画质</span>
                                    <Select size="small" className="itd-select" value={draft.quality} options={QUALITY_OPTIONS} onChange={(quality) => onChange({ quality })} disabled={busy} />
                                </div>
                            </div>
                        ) : null}

                        <div className="itd-field is-block">
                            <span className="itd-field-label">出图模型{recommended ? <small>推荐 {recommended.label || recommended.model}</small> : null}</span>
                            <ModelPicker
                                config={config}
                                value={draft.modelValue}
                                onChange={(modelValue) => onChange({ modelValue })}
                                capability="image"
                                requirements={
                                    {
                                        capability: "image",
                                        input: { textCount: 1, imageCount: Math.max(1, 1 + draft.references.filter((item) => item.resourceId).length), videoCount: 0, audioCount: 0, characterCount: 0 },
                                        options: modelRequestOptions(config, "image"),
                                    } satisfies ModelRequirements
                                }
                                disabled={busy}
                                variant="creation"
                                fullWidth
                                className="creation-model-picker itd-model-picker"
                                showSelectedPrice={false}
                                showOptionPrices
                                placeholder="选择图片模型"
                                modelFilter={modelFilter}
                            />
                        </div>
                    </section>
                ) : null}
            </div>
            <footer className="itd-composer-foot">
                {mode ? (
                    <p className="itd-muted-note">
                        {[mode.name, mode.requiresStyle ? `已选 ${draft.styleKeys.length} 个风格` : "", `${total} 张`].filter(Boolean).join(" · ")}
                    </p>
                ) : null}
                {estimate ? (
                    <p className="itd-muted-note" role="status">
                        {estimate}
                    </p>
                ) : null}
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
                    onClick={onSubmit}
                >
                    {busy ? "正在提交" : `生成效果图 · ${total} 张`}
                </Button>
                {problem && !busy ? <p className="itd-muted-note">{problem}</p> : null}
            </footer>
        </aside>
    );
}

import { App, Button, Input, InputNumber, Select } from "antd";
import { Download, ImagePlus, Layers, LoaderCircle, Sparkles, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_RENOVATION, RENOVATION_OPTIONS, planStoneLayout, renovationProblem, stoneLayoutSvg, type RenovationSpec } from "@/lib/interior/renovation";
import { getResourceBlob, resourceFileUrl, resourceStorageKey } from "@/services/api/resources";
import { createZip } from "@/lib/zip";
import { getActiveUserScope } from "@/lib/user-scope";
import { downloadBrowserMedia } from "@/services/browser-download";
import { uploadInteriorImage } from "./interior-composer";

export function InteriorRenovation({ value, disabled, onChange, onCreate, onRender }: { value?: RenovationSpec; disabled: boolean; onChange: (value: RenovationSpec) => void; onCreate: () => void; onRender: (value: RenovationSpec) => void }) {
    const { message } = App.useApp();
    const [uploading, setUploading] = useState(false);
    const [exporting, setExporting] = useState(false);
    const exportingRef = useRef(false);
    const mountedRef = useRef(true);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [draftSpec, setDraftSpec] = useState<RenovationSpec>(value || DEFAULT_RENOVATION);
    const latestSpecRef = useRef<RenovationSpec>(draftSpec);
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);
    useEffect(() => {
        if (value) {
            latestSpecRef.current = value;
            setDraftSpec(value);
        }
    }, [value]);
    const spec = draftSpec;
    const patch = (change: Partial<RenovationSpec>) => {
        const next = { ...latestSpecRef.current, ...change };
        latestSpecRef.current = next;
        setDraftSpec((current) => ({ ...current, ...change }));
        if (!renovationProblem(next)) onChangeRef.current(next);
    };
    const layout = useMemo(() => {
        try {
            return { result: planStoneLayout(spec), error: "" };
        } catch (error) {
            return { error: error instanceof Error ? error.message : "排板失败" };
        }
    }, [spec]);

    const upload = async (file?: File) => {
        if (!file || uploading) return;
        if (!file.type.startsWith("image/") || file.size > 20 * 1024 * 1024) {
            message.error("请选择 20 MB 以内的石材实板照片");
            return;
        }
        setUploading(true);
        const scope = getActiveUserScope();
        try {
            const image = await uploadInteriorImage(file);
            if (!mountedRef.current || getActiveUserScope() !== scope) return;
            patch({ texture: { resourceId: image.resourceId } });
        } catch (error) {
            if (mountedRef.current) message.error(error instanceof Error ? error.message : "石材照片上传失败");
        } finally {
            if (mountedRef.current) setUploading(false);
        }
    };

    const download = async () => {
        if (!layout.result || exportingRef.current) return;
        exportingRef.current = true;
        setExporting(true);
        const data = { scheme: spec, ...layout.result };
        const header = "编号,横坐标mm,纵坐标mm,宽mm,高mm,左右镜像,上下镜像";
        const rows = layout.result.pieces.map((p) => [p.id, p.x, p.y, p.width, p.height, p.flipX, p.flipY].join(","));
        let url = "";
        try {
            const files: { name: string; data: BlobPart }[] = [
                { name: "排板.csv", data: `\ufeff${header}\n${rows.join("\n")}` },
                { name: "材料方案与预算.json", data: JSON.stringify(data, null, 2) },
                { name: "复核要求.txt", data: layout.result.warnings.join("\n") },
            ];
            let imageFile: string | undefined;
            if (spec.texture?.resourceId) {
                const image = await getResourceBlob(resourceStorageKey(spec.texture.resourceId));
                if (!image) throw new Error("石材照片读取失败，未完成交付");
                imageFile = `stone.${image.type.includes("jpeg") ? "jpg" : image.type.includes("webp") ? "webp" : "png"}`;
                files.push({ name: imageFile, data: image });
            }
            files.push({ name: "排板.svg", data: stoneLayoutSvg(spec, imageFile) });
            url = URL.createObjectURL(await createZip(files));
            await downloadBrowserMedia({ fileName: "材料排板与预算.zip", url });
        } catch (error) {
            if (mountedRef.current) message.error(error instanceof Error ? error.message : "下载失败");
        } finally {
            if (url) URL.revokeObjectURL(url);
            exportingRef.current = false;
            if (mountedRef.current) setExporting(false);
        }
    };

    const svgPreview = (
        <svg viewBox={`0 0 ${spec.widthMm} ${spec.heightMm}`} role="img" aria-label="石材分块与对纹预览" className="itd-stone-preview">
            {layout.result?.pieces.map((piece) => (
                <g key={piece.id}>
                    {spec.texture?.resourceId ? (
                        <svg x={piece.x} y={piece.y} width={piece.width} height={piece.height} viewBox={`0 0 ${piece.width} ${piece.height}`} overflow="hidden">
                            <image
                                href={resourceFileUrl(spec.texture.resourceId)}
                                width={spec.slabWidthMm}
                                height={spec.slabHeightMm}
                                preserveAspectRatio="none"
                                transform={`translate(${piece.flipX ? spec.slabWidthMm : 0},${piece.flipY ? spec.slabHeightMm : 0}) scale(${piece.flipX ? -1 : 1},${piece.flipY ? -1 : 1})`}
                            />
                        </svg>
                    ) : (
                        <rect x={piece.x} y={piece.y} width={piece.width} height={piece.height} fill="var(--itd-muted)" />
                    )}
                    <rect x={piece.x} y={piece.y} width={piece.width} height={piece.height} fill="none" stroke="var(--itd-ink-3)" strokeWidth={Math.max(spec.widthMm / 800, 1)} />
                    <text x={piece.x + piece.width / 2} y={piece.y + piece.height / 2} textAnchor="middle" fontSize={Math.min(piece.width / 7, spec.widthMm / 42)} fill="var(--itd-ink)">
                        {piece.id}
                    </text>
                </g>
            ))}
        </svg>
    );

    if (!value) {
        return (
            <div className="itd-renovation is-onboarding">
                <div className="itd-renovation-hero">
                    <div className="itd-renovation-hero-copy">
                        <span className="itd-showcase-eyebrow">
                            <Layers className="size-3.5" aria-hidden />
                            石材对纹排板与预算算量
                        </span>
                        <h2>所见即所得的墙地面石材排版与落地预算</h2>
                        <p>输入实测区域尺寸与板材规格，实时生成直铺、左右对纹、四向对纹或错缝分块图；支持上传真实大板照片模拟纹理，并一键带入效果图生成真实上墙效果。</p>
                        <ol className="itd-flow-strip">
                            <li>
                                <span>01</span>
                                <div>
                                    <strong>定范围与材质工艺</strong>
                                    <small>选定石材/岩板/木饰面与表面光感</small>
                                </div>
                            </li>
                            <li>
                                <span>02</span>
                                <div>
                                    <strong>输尺寸看实时对纹</strong>
                                    <small>自动扣缝算面积、含损耗采购量与总价</small>
                                </div>
                            </li>
                            <li>
                                <span>03</span>
                                <div>
                                    <strong>导出排板或出效果图</strong>
                                    <small>导出 SVG/CSV 交付包或直接带图渲染</small>
                                </div>
                            </li>
                        </ol>
                        <Button type="primary" size="large" icon={<Sparkles className="size-4" />} onClick={onCreate} disabled={disabled}>
                            建立材料方案
                        </Button>
                    </div>
                    <div className="itd-renovation-hero-preview">
                        {svgPreview}
                        <span className="itd-showcase-compare-hint">示例排板 · 建好方案后可自由修改尺寸、对纹与实板纹理</span>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="itd-renovation">
            <header className="itd-renovation-head">
                <div>
                    <h2>装修与石材工作台</h2>
                    <p>实时计算对纹排板、含损耗采购面积与预估造价，完成后可直接带入效果图上墙渲染。</p>
                </div>
                <div className="itd-renovation-actions">
                    <Button icon={<Download className="size-4" />} loading={exporting} disabled={disabled || uploading || exporting || Boolean(layout.error)} onClick={() => void download()}>
                        导出排板与预算
                    </Button>
                    <Button type="primary" icon={<Sparkles className="size-4" />} disabled={disabled || uploading || Boolean(renovationProblem(spec))} onClick={() => onRender(spec)}>
                        按材料方案出效果图
                    </Button>
                </div>
            </header>

            <div className="itd-renovation-grid">
                <div className="itd-renovation-cards">
                    <section className="itd-reno-card">
                        <h3>01 · 空间与材料工艺</h3>
                        <div className="itd-renovation-fields">
                            {(Object.keys(RENOVATION_OPTIONS) as (keyof typeof RENOVATION_OPTIONS)[]).map((key) => {
                                const label = { scope: "设计范围", stage: "装修阶段", material: "材料", finish: "表面工艺", pattern: "铺装方式", lighting: "灯光" }[key];
                                return (
                                    <label key={key} className="itd-field is-block">
                                        <span className="itd-field-label">{label}</span>
                                        <Select aria-label={label} value={spec[key]} disabled={disabled} options={Object.entries(RENOVATION_OPTIONS[key]).map(([v, l]) => ({ value: v, label: l }))} onChange={(selected) => patch({ [key]: selected })} />
                                    </label>
                                );
                            })}
                        </div>
                    </section>

                    <section className="itd-reno-card">
                        <h3>02 · 区域尺寸与板材规格（mm）</h3>
                        <div className="itd-renovation-fields">
                            {(
                                [
                                    { key: "widthMm", label: "设计区域宽 mm", min: 100, max: 30000 },
                                    { key: "heightMm", label: "设计区域高 / 长 mm", min: 100, max: 30000 },
                                    { key: "slabWidthMm", label: "板材宽 mm", min: 100, max: 30000 },
                                    { key: "slabHeightMm", label: "板材高 / 长 mm", min: 100, max: 30000 },
                                    { key: "seamMm", label: "拼缝 mm", min: 0, max: 20 },
                                    { key: "wastePercent", label: "预留损耗 %", min: 0, max: 50 },
                                ] as const
                            ).map((field) => (
                                <label key={field.key} className="itd-field is-block">
                                    <span className="itd-field-label">{field.label}</span>
                                    <InputNumber aria-label={field.label} value={spec[field.key]} min={field.min} max={field.max} disabled={disabled} onChange={(number) => patch({ [field.key]: number ?? 0 })} />
                                </label>
                            ))}
                        </div>
                    </section>

                    <section className="itd-reno-card">
                        <h3>03 · 预算单价与实板照片</h3>
                        <div className="itd-renovation-fields">
                            {(
                                [
                                    { key: "materialPrice", label: "材料单价 元/㎡（0 为待报价）", min: 0, max: 10000000 },
                                    { key: "laborPrice", label: "铺装单价 元/㎡（0 为待报价）", min: 0, max: 10000000 },
                                    { key: "budget", label: "区域预算 元（0 为未设定）", min: 0, max: 10000000 },
                                ] as const
                            ).map((field) => (
                                <label key={field.key} className="itd-field is-block">
                                    <span className="itd-field-label">{field.label}</span>
                                    <InputNumber aria-label={field.label} value={spec[field.key]} min={field.min} max={field.max} disabled={disabled} onChange={(number) => patch({ [field.key]: number ?? 0 })} />
                                </label>
                            ))}
                            <label className="itd-field is-block itd-wide">
                                <span className="itd-field-label">保留与施工要求</span>
                                <Input.TextArea
                                    aria-label="保留与施工要求"
                                    maxLength={300}
                                    autoSize={{ minRows: 2, maxRows: 4 }}
                                    placeholder="例如：保留原吊顶与落地窗，电视墙居中四向对纹"
                                    value={spec.preserve}
                                    disabled={disabled}
                                    onChange={(event) => patch({ preserve: event.target.value })}
                                />
                            </label>
                            <div className="itd-field is-block itd-wide">
                                <span className="itd-field-label">石材实板照片（用于对纹预览与上墙参考）</span>
                                <div className="itd-slab-upload">
                                    {spec.texture?.resourceId ? (
                                        <div className="itd-slab-thumb">
                                            <img src={resourceFileUrl(spec.texture.resourceId)} alt="已上传石材实板" />
                                            <button type="button" className="itd-upload-clear" aria-label="移除实板照片" disabled={disabled} onClick={() => patch({ texture: undefined })}>
                                                <X className="size-3.5" aria-hidden />
                                            </button>
                                        </div>
                                    ) : (
                                        <button type="button" className="itd-slab-drop" disabled={disabled || uploading} onClick={() => fileInputRef.current?.click()}>
                                            {uploading ? <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden /> : <ImagePlus className="size-4" aria-hidden />}
                                            <span>{uploading ? "正在上传实板照片…" : "上传裁正无透视的整块实板照片（20 MB 以内）"}</span>
                                        </button>
                                    )}
                                    <input
                                        ref={fileInputRef}
                                        type="file"
                                        accept="image/*"
                                        aria-label="石材实板照片"
                                        hidden
                                        disabled={disabled || uploading}
                                        onChange={(event) => {
                                            void upload(event.target.files?.[0]);
                                            event.target.value = "";
                                        }}
                                    />
                                </div>
                            </div>
                        </div>
                    </section>
                </div>

                <div className="itd-renovation-preview">
                    {svgPreview}
                    {!spec.texture?.resourceId ? <p className="itd-muted-note is-left">上传裁正无透视的整块实板照片后即可在此预览真实对称纹理。</p> : null}
                    {layout.error ? (
                        <p className="itd-inline-error" role="alert">
                            {layout.error}
                        </p>
                    ) : null}
                    {layout.result ? (
                        <>
                            <div className="itd-material-summary">
                                <div>
                                    <small>分块 / 净铺装</small>
                                    <strong>
                                        {layout.result.pieces.length} 块 · {layout.result.netArea.toFixed(2)} ㎡
                                    </strong>
                                </div>
                                <div>
                                    <small>含损耗采购</small>
                                    <strong>{layout.result.purchaseArea.toFixed(2)} ㎡</strong>
                                </div>
                                <div>
                                    <small>材料 / 铺装费</small>
                                    <strong>
                                        {layout.result.materialCost === null ? "待报价" : `¥${layout.result.materialCost.toFixed(0)}`} / {layout.result.laborCost === null ? "待报价" : `¥${layout.result.laborCost.toFixed(0)}`}
                                    </strong>
                                </div>
                                <div>
                                    <small>预估合计</small>
                                    <strong className="is-accent">{layout.result.total === null ? "需补齐单价" : `¥${layout.result.total.toFixed(2)}`}</strong>
                                </div>
                            </div>
                            {layout.result.warnings.length ? (
                                <ul className="itd-reno-warnings">
                                    {layout.result.warnings.map((warning) => (
                                        <li key={warning}>{warning}</li>
                                    ))}
                                </ul>
                            ) : null}
                        </>
                    ) : null}
                </div>
            </div>
        </div>
    );
}

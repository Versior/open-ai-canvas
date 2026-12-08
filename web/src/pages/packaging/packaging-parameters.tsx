import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Sparkles } from "lucide-react";
import type { PackagingCatalog, PackagingDocument, PackagingLayout, PackagingParameters } from "@/lib/packaging/types";
import { PackagingStructureIcon } from "./packaging-showcase";

type Props = {
    catalog: PackagingCatalog;
    document: PackagingDocument;
    layout?: PackagingLayout;
    onDocument: (update: (document: PackagingDocument) => PackagingDocument, group?: string) => void;
    onTemplate: (id: string) => void;
    onDesign: () => void;
    onOpenShowcase?: () => void;
    busy: boolean;
};

/** 缓冲数字输入框：允许用户自由清空重打，不因中间态空字符串立刻报错弹回旧值。 */
function NumericField({ label, value, min, max, step = 0.1, disabled, onCommit }: { label: string; value: number; min: number; max: number; step?: number; disabled?: boolean; onCommit: (next: number) => void }) {
    const [text, setText] = useState(String(value));
    const [focused, setFocused] = useState(false);

    useEffect(() => {
        if (!focused) setText(String(value));
    }, [focused, value]);

    return (
        <label>
            {label}
            <input
                aria-label={label}
                type="number"
                min={min}
                max={max}
                step={step}
                disabled={disabled}
                value={text}
                onFocus={() => setFocused(true)}
                onBlur={() => {
                    setFocused(false);
                    const parsed = Number(text);
                    if (text.trim() === "" || !Number.isFinite(parsed)) {
                        setText(String(value));
                        return;
                    }
                    if (parsed !== value) onCommit(parsed);
                }}
                onChange={(e) => {
                    const next = e.target.value;
                    setText(next);
                    if (next.trim() === "") return;
                    const parsed = Number(next);
                    if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
                        onCommit(parsed);
                    }
                }}
            />
        </label>
    );
}

function PackagingWindowFields({ parameters, onDocument, busy }: { parameters: PackagingParameters; onDocument: Props["onDocument"]; busy: boolean }) {
    const [width, setWidth] = useState(String(parameters.windowWidth));
    const [height, setHeight] = useState(String(parameters.windowHeight));
    const changed = Number(width) !== parameters.windowWidth || Number(height) !== parameters.windowHeight;
    return (
        <>
            <label>
                开窗宽
                <input aria-label="开窗宽" type="number" min={0} max={parameters.length - 4} step={0.1} value={width} onChange={(event) => setWidth(event.target.value)} />
            </label>
            <label>
                开窗高
                <input aria-label="开窗高" type="number" min={0} max={parameters.height - 4} step={0.1} value={height} onChange={(event) => setHeight(event.target.value)} />
            </label>
            <button type="button" disabled={busy || !width || !height || !changed} onClick={() => onDocument((current) => ({ ...current, parameters: { ...current.parameters, windowWidth: Number(width), windowHeight: Number(height) } }))}>
                应用开窗尺寸
            </button>
        </>
    );
}

export function PackagingParametersPanel(props: Props) {
    const [query, setQuery] = useState("");
    const [activeCategory, setActiveCategory] = useState("");
    const categories = useMemo(() => Array.from(new Set(props.catalog.templates.map((t) => t.category).filter(Boolean))), [props.catalog.templates]);
    const filteredTemplates = useMemo(() => {
        const keyword = query.trim().toLowerCase();
        return props.catalog.templates.filter((t) => {
            if (activeCategory && t.category !== activeCategory) return false;
            if (!keyword) return true;
            return `${t.name} ${t.category} ${t.description}`.toLowerCase().includes(keyword);
        });
    }, [activeCategory, props.catalog.templates, query]);

    const structure = props.document.template.structure;
    const isPouch = structure === "pouch" || structure === "spout-pouch";
    const isSoft = isPouch || structure === "pillow";

    const field = (key: keyof PackagingParameters, label: string, min: number, max: number, step = 0.1) => (
        <NumericField
            key={key}
            label={label}
            value={props.document.parameters[key]}
            min={min}
            max={max}
            step={step}
            disabled={props.busy}
            onCommit={(next) => props.onDocument((d) => ({ ...d, parameters: { ...d.parameters, [key]: next } }), `parameter-${key}`)}
        />
    );

    return (
        <aside className="pkg-parameters">
            {props.onOpenShowcase ? (
                <button type="button" className="pkg-showcase-trigger" onClick={props.onOpenShowcase}>
                    <Sparkles size={15} aria-hidden />
                    <span>
                        <strong>精选行业包装案例</strong>
                        <small>一键套用多面高定方案与材质工艺</small>
                    </span>
                    <ArrowRight size={14} aria-hidden />
                </button>
            ) : null}

            <section>
                <h3>
                    结构与盒型 <small>{props.catalog.templates.length} 款可选</small>
                </h3>
                <input aria-label="搜索包装盒型" placeholder="搜索盒型或分类" value={query} onChange={(e) => setQuery(e.target.value)} />
                {categories.length > 1 ? (
                    <div className="pkg-category-tabs" role="group" aria-label="按盒型分类筛选">
                        <button type="button" aria-pressed={activeCategory === ""} onClick={() => setActiveCategory("")}>
                            全部
                        </button>
                        {categories.map((category) => (
                            <button type="button" key={category} aria-pressed={activeCategory === category} onClick={() => setActiveCategory(category)}>
                                {category}
                            </button>
                        ))}
                    </div>
                ) : null}
                <div className="pkg-template-grid">
                    {filteredTemplates.map((t) => (
                        <button type="button" key={t.id} aria-pressed={props.document.template.id === t.id} disabled={props.busy} title={t.description || t.category} onClick={() => props.onTemplate(t.id)}>
                            <PackagingStructureIcon structure={t.structure} />
                            <span>{t.name}</span>
                        </button>
                    ))}
                </div>
            </section>

            <section>
                <h3>
                    尺寸与纸材 <small>外尺寸 · mm</small>
                </h3>
                <label>
                    纸材
                    <select
                        aria-label="包装纸材"
                        value={props.document.material.id}
                        onChange={(e) => {
                            const material = props.catalog.materials.find((m) => m.id === e.target.value)!;
                            props.onDocument((d) => ({ ...d, material: structuredClone(material), parameters: { ...d.parameters, thickness: material.thickness } }));
                        }}
                    >
                        {props.catalog.materials.map((m) => (
                            <option key={m.id} value={m.id}>
                                {m.name}（{m.thickness} mm）
                            </option>
                        ))}
                    </select>
                </label>
                <div className="pkg-fields">
                    {field("length", "外长", 10, 1000, 1)}
                    {field("width", isPouch ? "袋厚" : "外宽", 10, 1000, 1)}
                    {field("height", "外高", 10, 1000, 1)}
                    {field("thickness", "材料厚度", 0.05, 10, 0.05)}
                    {field("glue", isPouch ? "封边" : "粘口", 2, 80, 0.5)}
                    {field("bleed", "出血", 0, 20, 0.5)}
                    {!isPouch ? field("tab", "插舌长度", 2, 100, 0.5) : null}
                    {!isPouch ? field("gap", "套合间隙", 0.1, 10, 0.1) : null}
                </div>
            </section>

            <details>
                <summary>结构细节与开窗</summary>
                <div className="pkg-fields">
                    {structure === "display" ? field("frontHeight", "展示前沿高", 5, props.document.parameters.height, 1) : null}
                    {!isSoft ? (
                        <PackagingWindowFields
                            key={`${props.document.template.id}:${props.document.parameters.windowWidth}:${props.document.parameters.windowHeight}`}
                            parameters={props.document.parameters}
                            onDocument={props.onDocument}
                            busy={props.busy}
                        />
                    ) : null}
                    {structure === "spout-pouch" ? field("spoutRadius", "吸嘴半径", 0, 50, 0.5) : null}
                    {isSoft ? field("inflation", "袋体鼓胀", 0, 1, 0.05) : null}
                </div>
                <p className="pkg-help">{isSoft ? "软袋鼓胀用于 3D 立体曲面预览。" : "宽高一起应用；两项设为 0 后应用可关闭开窗。"}</p>
            </details>

            <section className="pkg-next-card">
                <h3>
                    设计图层 <small>{props.document.artworks.length} 层</small>
                </h3>
                <button type="button" className="pkg-primary" onClick={props.onDesign}>
                    <span>下一步：编辑文字、图形与工艺</span>
                    <ArrowRight size={14} aria-hidden />
                </button>
            </section>

            <details>
                <summary>方案备注</summary>
                <textarea aria-label="包装方案备注" rows={3} maxLength={4000} value={props.document.notes} placeholder="材料批次、印刷要求或白样核对记录" onChange={(e) => props.onDocument((d) => ({ ...d, notes: e.target.value }), "notes")} />
            </details>
        </aside>
    );
}

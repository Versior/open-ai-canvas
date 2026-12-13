import { ArrowRight, Sparkles } from "lucide-react";
import { AppModal } from "@/components/ui/product/app-modal";
import { packagingThemedSampleDocument, type PackagingShowcaseTheme } from "@/lib/packaging/sample";
import type { PackagingCatalog, PackagingDocument, PackagingStructure } from "@/lib/packaging/types";

/** 12 种参数化包装结构的精准等轴测矢量缩略图，替代泛化双矩形占位。 */
export function PackagingStructureIcon({ structure }: { structure: PackagingStructure }) {
    const common = { viewBox: "0 0 48 40", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, className: "pkg-structure-svg", "aria-hidden": true as const };
    switch (structure) {
        case "tuck":
        case "reverse-tuck":
            return (
                <svg {...common}>
                    <path d="M12 13L24 7L36 13V30L24 36L12 30V13Z" />
                    <path d="M12 13L24 19L36 13M24 19V36" />
                    <path d="M16 11L24 4L32 8" strokeDasharray={structure === "reverse-tuck" ? "2 2" : undefined} />
                </svg>
            );
        case "mailer":
            return (
                <svg {...common}>
                    <path d="M8 20L24 13L40 20V29L24 36L8 29V20Z" />
                    <path d="M8 20L24 27L40 20M24 27V36" />
                    <path d="M8 20L17 7L33 13L40 20" />
                </svg>
            );
        case "tray":
            return (
                <svg {...common}>
                    <path d="M8 18L24 11L40 18V27L24 34L8 27V18Z" />
                    <path d="M8 18L24 25L40 18M24 25V34" />
                    <path d="M13 18L24 14L35 18L24 22Z" strokeOpacity={0.45} />
                </svg>
            );
        case "display":
            return (
                <svg {...common}>
                    <path d="M10 17L24 11L38 17V30L24 36L10 30V17Z" />
                    <path d="M10 17L10 8L24 4L24 11" />
                    <path d="M10 23L24 29L38 23" />
                </svg>
            );
        case "lid-base":
            return (
                <svg {...common}>
                    <path d="M10 14L24 7L38 14V20L24 27L10 20V14Z" />
                    <path d="M10 14L24 21L38 14" />
                    <path d="M12 22V30L24 36L36 30V22" />
                </svg>
            );
        case "drawer":
            return (
                <svg {...common}>
                    <path d="M8 15L22 9L34 14V26L20 32L8 27V15Z" />
                    <path d="M20 20L34 14M20 20V32" />
                    <path d="M24 23L39 17V25L25 31" />
                </svg>
            );
        case "book":
            return (
                <svg {...common}>
                    <path d="M11 11L24 6L37 12V30L24 35L11 29V11Z" />
                    <path d="M11 11L24 17L37 12M24 17V35" />
                    <path d="M37 12L41 14V32L37 30" />
                </svg>
            );
        case "double-door":
            return (
                <svg {...common}>
                    <path d="M12 12L24 6L36 12V30L24 36L12 30V12Z" />
                    <path d="M12 12L24 18L36 12M24 18V36" />
                    <path d="M12 12L6 15V31L12 30M36 12L42 15V31L36 30" strokeOpacity={0.6} />
                </svg>
            );
        case "pillow":
            return (
                <svg {...common}>
                    <path d="M10 13C18 8 30 8 38 13C40 19 40 23 38 29C30 34 18 34 10 29C8 23 8 19 10 13Z" />
                    <path d="M12 13C15 19 15 23 12 29M36 13C33 19 33 23 36 29" strokeOpacity={0.55} />
                </svg>
            );
        case "pouch":
            return (
                <svg {...common}>
                    <path d="M14 7H34L37 32C31 35 17 35 11 32L14 7Z" />
                    <path d="M14 12H34" strokeOpacity={0.5} />
                    <path d="M13 31C19 28 29 28 35 31" strokeOpacity={0.45} />
                </svg>
            );
        case "spout-pouch":
            return (
                <svg {...common}>
                    <path d="M21 3H27V7H21V3Z" />
                    <path d="M14 9H34L37 33C31 36 17 36 11 33L14 9Z" />
                    <path d="M14 13H34" strokeOpacity={0.5} />
                </svg>
            );
    }
}

type ShowcaseItem = {
    id: string;
    name: string;
    tag: string;
    structure: PackagingStructure;
    desc: string;
    craftBadges: string[];
    theme: PackagingShowcaseTheme;
};

const PACKAGING_SHOWCASES: ShowcaseItem[] = [
    {
        id: "botanical-tuck",
        name: "森萃护肤 · 触感直插盒",
        tag: "护肤美妆",
        structure: "tuck",
        desc: "深森绿细纹特种纸搭配哑膜、精致烫金主标与局部 UV 徽章，完整多面延展排布。",
        craftBadges: ["直插盒", "烫金", "局部 UV", "哑膜"],
        theme: {
            baseColor: "#294e4a",
            sideColor: "#21403d",
            accentColor: "#d9b465",
            copyColor: "#f4ede0",
            brand: "YINGCE",
            subtitle: "BOTANICAL SERUM\n精研植萃精华",
            sideCopy: "50ML · 1.7 FL.OZ\nCRAFTED EDITION",
            film: "matte",
            paper: "linen",
            studio: "warm",
            foilColor: "#d9b465",
        },
    },
    {
        id: "tea-lid-base",
        name: "山茶礼颂 · 天地盖精装礼盒",
        tag: "精品礼盒",
        structure: "lid-base",
        desc: "温润米灰特种纸与香槟金压纹，支持 3D 实时演示开合盖与内盒结构。",
        craftBadges: ["天地盖", "香槟烫金", "细纹特种纸"],
        theme: {
            baseColor: "#ece4d8",
            sideColor: "#dfd5c6",
            accentColor: "#b8904c",
            copyColor: "#4a3f35",
            brand: "CAMELLIA",
            subtitle: "HIGHLAND OOLONG\n高山乌龙茶礼",
            sideCopy: "SINGLE ORIGIN\nNET WT 150G",
            film: "soft",
            paper: "linen",
            studio: "commerce",
            foilColor: "#c59b52",
        },
    },
    {
        id: "coffee-mailer",
        name: "原焙手冲 · 精品飞机盒",
        tag: "新消费电商",
        structure: "mailer",
        desc: "牛皮纤维瓦楞质感配陶土红与炭黑极简印刷，适配精品咖啡、文创开箱体验。",
        craftBadges: ["飞机盒", "牛皮纤维", "极简双色"],
        theme: {
            baseColor: "#b6885b",
            sideColor: "#a2764c",
            accentColor: "#1f1d1a",
            copyColor: "#2b2119",
            brand: "ROAST LAB",
            subtitle: "MICRO-LOT POUR OVER\n手冲精品挂耳礼箱",
            sideCopy: "FRESH ROASTED\n12 DRIP BAGS",
            film: "none",
            paper: "kraft",
            studio: "warm",
            foilColor: "#231f1b",
        },
    },
    {
        id: "coldbrew-pouch",
        name: "晨露冷萃 · 哑光吸嘴软袋",
        tag: "饮品软包装",
        structure: "spout-pouch",
        desc: "鼠尾草白哑光软膜带立体鼓胀曲面预览与局部亮面工艺，适配饮品与果泥袋装。",
        craftBadges: ["吸嘴袋", "立体鼓胀", "触感哑膜"],
        theme: {
            baseColor: "#dce4dd",
            sideColor: "#cfd8d0",
            accentColor: "#2f4f44",
            copyColor: "#33443c",
            brand: "DEW BREW",
            subtitle: "COLD EXTRACTION\n冷萃鲜果饮",
            sideCopy: "180ML · CHILLED\nZERO SUGAR",
            film: "soft",
            paper: "smooth",
            studio: "commerce",
            foilColor: "#2f4f44",
        },
    },
];

export function PackagingShowcaseModal({ open, catalog, onClose, onApply }: { open: boolean; catalog: PackagingCatalog; onClose: () => void; onApply: (name: string, document: PackagingDocument) => void }) {
    const applyItem = (item: ShowcaseItem) => {
        const template = catalog.templates.find((t) => t.structure === item.structure) || catalog.templates[0];
        const material =
            item.structure === "pouch" || item.structure === "spout-pouch"
                ? catalog.materials.find((m) => m.thickness <= 0.25) || catalog.materials[0]
                : item.structure === "lid-base"
                  ? catalog.materials.find((m) => m.thickness >= 1.2) || catalog.materials[0]
                  : catalog.materials[0];
        const doc = packagingThemedSampleDocument(template, material, item.theme);
        doc.view.layout = "split";
        onApply(item.name, doc);
        onClose();
    };

    return (
        <AppModal open={open} onCancel={onClose} footer={null} width={920} centered styles={{ body: { maxHeight: "calc(100dvh - 128px)", overflowY: "auto" } }} title="精选包装案例 · 一键套用实时 3D 方案">
            <div className="pkg-showcase">
                <div className="pkg-showcase-banner">
                    <img src="/images/create-showcase/stage-packaging-box.webp" alt="包装商业效果图示例" />
                    <div className="pkg-showcase-banner-copy">
                        <span className="pkg-showcase-eyebrow">
                            <Sparkles size={13} aria-hidden />
                            从毫米级刀版到商业级视觉大片
                        </span>
                        <h3>选择任一行业样板，立即进入 2D/3D 实时联动编辑</h3>
                        <p>套用后支持直接修改尺寸参数、替换品牌图文、实时演练烫金击凸 3D 开合，并一键输出 300 DPI 彩稿、白样 PDF 与 AI 商业棚拍图。</p>
                    </div>
                </div>
                <div className="pkg-showcase-grid">
                    {PACKAGING_SHOWCASES.map((item) => (
                        <article key={item.id} className="pkg-showcase-card">
                            <div className="pkg-showcase-card-top" style={{ background: item.theme.baseColor, color: item.theme.copyColor }}>
                                <span className="pkg-showcase-tag">{item.tag}</span>
                                <div className="pkg-showcase-glyph" style={{ color: item.theme.accentColor }}>
                                    <PackagingStructureIcon structure={item.structure} />
                                </div>
                                <strong style={{ color: item.theme.accentColor }}>{item.theme.brand}</strong>
                            </div>
                            <div className="pkg-showcase-card-body">
                                <h4>{item.name}</h4>
                                <p>{item.desc}</p>
                                <div className="pkg-showcase-badges">
                                    {item.craftBadges.map((b) => (
                                        <span key={b}>{b}</span>
                                    ))}
                                </div>
                                <button type="button" className="pkg-showcase-apply" onClick={() => applyItem(item)}>
                                    <span>套用并预览 3D</span>
                                    <ArrowRight size={14} aria-hidden />
                                </button>
                            </div>
                        </article>
                    ))}
                </div>
            </div>
        </AppModal>
    );
}

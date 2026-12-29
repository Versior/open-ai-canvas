import { ArrowRight, ArrowUp, ChevronsLeftRight, Clapperboard, Play, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { workspacePath } from "@/lib/workspace-routes";
import { useUserStore, type FeatureAvailability } from "@/stores/use-user-store";
import type { CreationMode } from "./creation-assets";
import "./creation-creative-hub.css";

type ProcessStage =
    | { kind: "detail-flow"; raw: string; pages: [string, string, string] }
    | { kind: "video-remake"; refFrame: string; product: string; output: string }
    | { kind: "fashion-tryon"; garment: string; editorial: string }
    | { kind: "drama-script"; sceneTitle: string; scriptLine: string; frames: [string, string, string] }
    | { kind: "canvas-nodes"; refImg: string; outputImg: string }
    | { kind: "packaging-craft"; swatches: string[]; material: string; output: string }
    | { kind: "interior-split"; before: string; after: string }
    | { kind: "prompt-cinema"; left: string; right: string; sample: string };

interface HubCard {
    id: string;
    badge?: string;
    kicker: string;
    title: string;
    desc: string;
    stage: ProcessStage;
    action: { kind: "route"; to: string } | { kind: "prompt"; mode: CreationMode; prompt: string };
    enabled?: (features: FeatureAvailability, guest: boolean) => boolean;
}

const HUB_CARDS: HubCard[] = [
    {
        id: "studio-detail",
        badge: "HOT",
        kicker: "电商生图台",
        title: "策划整套商品详情页",
        desc: "上传 1 张白底实拍自动建档，逐屏生成大牌质感详情页长卷。",
        stage: {
            kind: "detail-flow",
            raw: "/images/create-showcase/cards-v1/stage-ecom-raw.webp",
            pages: ["/images/create-showcase/cards-v1/stage-ecom-p1.webp", "/images/create-showcase/cards-v1/stage-ecom-p2.webp", "/images/create-showcase/cards-v1/stage-ecom-p3.webp"],
        },
        action: { kind: "route", to: "/studio" },
        enabled: (f, guest) => guest || f.ecommerceStudioEnabled,
    },
    {
        id: "video-remake",
        badge: "NEW",
        kicker: "爆款视频复刻",
        title: "拆解爆款，一键换品重拍",
        desc: "解析对标视频镜头与手势，无缝替换成你的商品快速出片。",
        stage: {
            kind: "video-remake",
            refFrame: "/images/create-showcase/cards-v1/stage-remake-ref.webp",
            product: "/images/create-showcase/cards-v1/stage-remake-prod.webp",
            output: "/images/create-showcase/cards-v1/stage-remake-out.webp",
        },
        action: { kind: "route", to: "/video-replication" },
        enabled: (f, guest) => guest || f.videoReplicationEnabled,
    },
    {
        id: "fashion-tryon",
        badge: "NEW",
        kicker: "服装模特工作台",
        title: "换装 · 换脸 · 印花",
        desc: "锁定单品版型与面料细节，一键化身先锋高定时装大片。",
        stage: {
            kind: "fashion-tryon",
            garment: "/images/create-showcase/cards-v1/yc-fashion-garment.webp",
            editorial: "/images/create-showcase/cards-v1/yc-fashion-studio.webp",
        },
        action: { kind: "route", to: "/studio?tool=fashion" },
        enabled: (f, guest) => guest || f.ecommerceStudioEnabled,
    },
    {
        id: "short-drama",
        badge: "HOT",
        kicker: "短剧制作工作台",
        title: "从故事一键到漫剧成片",
        desc: "剧本智能拆分多景别胶片分镜，锁定角色造型直出完整成片。",
        stage: {
            kind: "drama-script",
            sceneTitle: "第 1 场 · 海岸车站",
            scriptLine: "清晨薄雾漫过滨海站台，灰风衣旅人握紧旧车票…",
            frames: ["/images/create-showcase/cards-v1/stage-drama-01.webp", "/images/create-showcase/cards-v1/stage-drama-02.webp", "/images/create-showcase/cards-v1/stage-drama-03.webp"],
        },
        action: { kind: "route", to: "/projects" },
        enabled: (f, guest) => guest || f.shortDramaEnabled,
    },
    {
        id: "infinite-canvas",
        kicker: "无限创作画布",
        title: "多模型节点自由编排",
        desc: "自由串联图文视频模型节点，配合 3D 导演台边看边调。",
        stage: {
            kind: "canvas-nodes",
            refImg: "/images/create-showcase/cards-v1/stage-prompt-2.webp",
            outputImg: "/images/create-showcase/cards-v1/yc-infinite-canvas.webp",
        },
        action: { kind: "route", to: "/canvas" },
    },
    {
        id: "packaging-studio",
        badge: "NEW",
        kicker: "品牌包装设计",
        title: "定制高定产品礼盒包装",
        desc: "从盒型刀版结构与色板材质出发，一键生成可落地包装提案。",
        stage: {
            kind: "packaging-craft",
            swatches: ["#8FA493", "#E9E4DA", "#C8B08E"],
            material: "刀版结构 · 艺术压纹纸",
            output: "/images/create-showcase/cards-v1/stage-packaging-box.webp",
        },
        action: { kind: "route", to: "/packaging" },
    },
    {
        id: "interior-studio",
        kicker: "室内空间设计",
        title: "毛坯秒变高定实景空间",
        desc: "保留原有户型结构与采光，悬停预览精装空间蜕变效果。",
        stage: {
            kind: "interior-split",
            before: "/images/create-showcase/cards-v1/yc-interior-raw.webp",
            after: "/images/create-showcase/cards-v1/yc-interior.webp",
        },
        action: { kind: "route", to: "/interior" },
        enabled: (f, guest) => guest || f.interiorEnabled,
    },
    {
        id: "prompt-cinema",
        kicker: "文案直出大片",
        title: "一句话生成胶片级短片",
        desc: "描述画面与光影情绪，直接驱动顶级视频模型自然成片。",
        stage: {
            kind: "prompt-cinema",
            left: "/images/create-showcase/cards-v1/stage-prompt-1.webp",
            right: "/images/create-showcase/cards-v1/stage-prompt-2.webp",
            sample: "清晨淡雾海岸与白色灯塔，120 中画幅胶片静谧镜头…",
        },
        action: {
            kind: "prompt",
            mode: "video",
            prompt: "清晨淡雾笼罩着平静海岸，一座极简白色灯塔伫立在浅灰蓝海面尽头，120 中画幅胶片自然光质感，镜头极其缓慢地平移推进，干爽克制、零人工修饰感",
        },
    },
];

function StageImage({ src, className }: { src: string; className?: string }) {
    return <img className={className} alt="" decoding="async" fetchPriority="low" src={src} />;
}

function ProcessStageVisual({ stage }: { stage: ProcessStage }) {
    if (stage.kind === "detail-flow") {
        return (
            <div className="cch-v cch-v-detail" aria-hidden="true">
                <div className="cch-raw-card">
                    <StageImage src={stage.raw} />
                    <span className="cch-chip-mini">
                        <i className="is-green" />
                        实拍原图
                    </span>
                </div>
                <span className="cch-step-arrow">
                    <ArrowRight size={12} strokeWidth={2.4} />
                </span>
                <div className="cch-detail-stack">
                    <figure className="cch-detail-screen is-s1">
                        <StageImage src={stage.pages[0]} />
                    </figure>
                    <figure className="cch-detail-screen is-s2">
                        <StageImage src={stage.pages[1]} />
                    </figure>
                    <figure className="cch-detail-screen is-s3">
                        <StageImage src={stage.pages[2]} />
                    </figure>
                </div>
            </div>
        );
    }

    if (stage.kind === "video-remake") {
        return (
            <div className="cch-v cch-v-transform" aria-hidden="true">
                <div className="cch-tx-source-wrap">
                    <figure className="cch-tx-source">
                        <StageImage src={stage.refFrame} />
                        <span className="cch-timeline-bar">
                            <i />
                            <em>00:15</em>
                        </span>
                    </figure>
                    <figure className="cch-tx-inset">
                        <StageImage src={stage.product} />
                    </figure>
                </div>
                <span className="cch-step-arrow">
                    <ArrowRight size={12} strokeWidth={2.4} />
                </span>
                <figure className="cch-tx-result">
                    <StageImage src={stage.output} />
                    <span className="cch-play-pill">
                        <Play size={8} fill="currentColor" />
                        <span>成片</span>
                    </span>
                </figure>
            </div>
        );
    }

    if (stage.kind === "fashion-tryon") {
        return (
            <div className="cch-v cch-v-transform" aria-hidden="true">
                <figure className="cch-tx-source is-garment">
                    <StageImage src={stage.garment} />
                    <span className="cch-chip-mini">原款锁定</span>
                </figure>
                <span className="cch-step-arrow">
                    <ArrowRight size={12} strokeWidth={2.4} />
                </span>
                <figure className="cch-tx-result is-fashion">
                    <StageImage src={stage.editorial} />
                </figure>
            </div>
        );
    }

    if (stage.kind === "drama-script") {
        return (
            <div className="cch-v cch-v-drama" aria-hidden="true">
                <div className="cch-script-card">
                    <span className="cch-script-head">
                        <Clapperboard size={10} />
                        <strong>{stage.sceneTitle}</strong>
                    </span>
                    <p>{stage.scriptLine}</p>
                </div>
                <div className="cch-storyboard-row">
                    <figure className="cch-frame is-f1">
                        <StageImage src={stage.frames[0]} />
                        <em>01</em>
                    </figure>
                    <figure className="cch-frame is-f2">
                        <StageImage src={stage.frames[1]} />
                        <em>02</em>
                    </figure>
                    <figure className="cch-frame is-f3">
                        <StageImage src={stage.frames[2]} />
                        <em>03</em>
                    </figure>
                </div>
            </div>
        );
    }

    if (stage.kind === "canvas-nodes") {
        return (
            <div className="cch-v cch-v-nodes" aria-hidden="true">
                <div className="cch-node-col">
                    <div className="cch-node-box is-mini">
                        <span className="cch-node-bar">
                            <i />
                            视觉参考
                        </span>
                        <StageImage src={stage.refImg} />
                    </div>
                    <div className="cch-node-box is-param">
                        <span className="cch-node-bar">
                            <i className="is-amber" />
                            光影风格
                        </span>
                        <span className="cch-param-tags">
                            <em>35mm</em>
                            <em>高定冷光</em>
                        </span>
                    </div>
                </div>
                <svg className="cch-node-wires" viewBox="0 0 38 110" fill="none">
                    <path d="M2 28 C 18 28, 20 55, 36 55" stroke="currentColor" strokeWidth="1.5" strokeDasharray="3 3" />
                    <path d="M2 84 C 18 84, 20 55, 36 55" stroke="currentColor" strokeWidth="1.5" strokeDasharray="3 3" />
                    <circle cx="3" cy="28" r="2.5" fill="currentColor" />
                    <circle cx="3" cy="84" r="2.5" fill="currentColor" />
                    <circle cx="35" cy="55" r="2.8" fill="currentColor" />
                </svg>
                <div className="cch-node-box is-output">
                    <span className="cch-node-bar is-ready">
                        <i />
                        画布成片
                    </span>
                    <StageImage src={stage.outputImg} />
                </div>
            </div>
        );
    }

    if (stage.kind === "packaging-craft") {
        return (
            <div className="cch-v cch-v-transform" aria-hidden="true">
                <div className="cch-dieline-card">
                    <div className="cch-dieline-top">
                        <span className="cch-dieline-title">刀版 1:1</span>
                        <div className="cch-swatches">
                            {stage.swatches.map((hex) => (
                                <span key={hex} className="cch-swatch-dot" style={{ background: hex }} />
                            ))}
                        </div>
                    </div>
                    <svg className="cch-dieline-svg" viewBox="0 0 88 76" fill="none">
                        <path d="M26 14 L30 6 L58 6 L62 14" stroke="currentColor" strokeWidth="1.2" />
                        <rect x="26" y="14" width="36" height="44" rx="1" stroke="currentColor" strokeWidth="1.2" />
                        <path d="M26 18 L10 22 L10 54 L26 58" stroke="currentColor" strokeWidth="1.1" />
                        <path d="M62 18 L78 22 L78 54 L62 58" stroke="currentColor" strokeWidth="1.1" />
                        <path d="M26 58 L31 68 L57 68 L62 58" stroke="currentColor" strokeWidth="1.1" />
                        <path d="M26 14 H62 M26 58 H62 M26 14 V58 M62 14 V58 M44 14 V58" stroke="currentColor" strokeWidth="0.9" strokeDasharray="2.5 2.5" opacity="0.65" />
                        <rect x="37" y="28" width="14" height="14" rx="2" stroke="currentColor" strokeWidth="0.9" opacity="0.7" />
                    </svg>
                    <span className="cch-swatch-mat">{stage.material}</span>
                </div>
                <span className="cch-step-arrow">
                    <ArrowRight size={12} strokeWidth={2.4} />
                </span>
                <figure className="cch-tx-result is-pack">
                    <StageImage src={stage.output} />
                </figure>
            </div>
        );
    }

    if (stage.kind === "interior-split") {
        return (
            <div className="cch-v cch-v-split" aria-hidden="true">
                <div className="cch-split-frame">
                    <StageImage className="cch-split-after" src={stage.after} />
                    <div className="cch-split-before-clip">
                        <StageImage className="cch-split-before" src={stage.before} />
                    </div>
                    <span className="cch-split-divider">
                        <span className="cch-split-knob">
                            <ChevronsLeftRight size={11} strokeWidth={2.3} />
                        </span>
                    </span>
                    <span className="cch-split-tag is-left">毛坯</span>
                    <span className="cch-split-tag is-right">实景</span>
                </div>
            </div>
        );
    }

    return (
        <div className="cch-v cch-v-prompt" aria-hidden="true">
            <div className="cch-prompt-stack">
                <figure className="cch-prompt-pic is-left">
                    <StageImage src={stage.left} />
                </figure>
                <figure className="cch-prompt-pic is-right">
                    <StageImage src={stage.right} />
                </figure>
            </div>
            <div className="cch-prompt-pill">
                <Sparkles size={11} className="cch-prompt-icon" />
                <span className="cch-prompt-sample">{stage.sample}</span>
                <span className="cch-prompt-go">
                    <ArrowUp size={11} strokeWidth={2.5} />
                </span>
            </div>
        </div>
    );
}

export function CreationCreativeHub({ onStartPrompt }: { onStartPrompt: (mode: CreationMode, prompt: string, title: string) => void }) {
    const navigate = useNavigate();
    const userId = useUserStore((state) => state.user?.id);
    const features = useUserStore((state) => state.features);
    const guest = !userId;

    const availableCards = useMemo(() => HUB_CARDS.filter((card) => !card.enabled || card.enabled(features, guest)), [features, guest]);
    const gridRef = useRef<HTMLDivElement>(null);
    const [activatedCards, setActivatedCards] = useState(() => new Set<string>());
    const canObserve = typeof IntersectionObserver !== "undefined";

    useEffect(() => {
        const grid = gridRef.current;
        if (!grid || !canObserve) return;

        // The app scrolls in this container, not in the document viewport.
        const observer = new IntersectionObserver(
            (entries) => {
                const approaching: string[] = [];
                for (const { isIntersecting, target } of entries) {
                    if (!isIntersecting) continue;
                    observer.unobserve(target);
                    const id = target.getAttribute("data-cch-card");
                    if (id) approaching.push(id);
                }
                if (approaching.length) setActivatedCards((previous) => new Set([...previous, ...approaching]));
            },
            { root: grid.closest(".creation-home-scroll"), rootMargin: "160px 0px" },
        );
        for (const card of grid.children) observer.observe(card);
        return () => observer.disconnect();
    }, [availableCards, canObserve]);

    if (!availableCards.length) return null;

    const handleCardClick = (card: HubCard) => {
        if (card.action.kind === "route") {
            navigate(workspacePath(card.action.to));
            return;
        }
        onStartPrompt(card.action.mode, card.action.prompt, card.title);
    };

    return (
        <section className="creation-creative-hub" aria-labelledby="cch-heading">
            <header className="cch-header">
                <h2 id="cch-heading" className="cch-heading">
                    创意制作
                </h2>
            </header>
            <div className="cch-grid" ref={gridRef}>
                {availableCards.map((card) => (
                    <button key={card.id} data-cch-card={card.id} type="button" className="cch-card" onClick={() => handleCardClick(card)}>
                        <div className="cch-stage">
                            {card.badge ? <span className={`cch-badge${card.badge === "HOT" ? " is-hot" : ""}`}>{card.badge}</span> : null}
                            {!canObserve || activatedCards.has(card.id) ? <ProcessStageVisual stage={card.stage} /> : null}
                        </div>
                        <div className="cch-body">
                            <span className="cch-kicker">{card.kicker}</span>
                            <h3 className="cch-title">{card.title}</h3>
                            <p className="cch-desc">{card.desc}</p>
                        </div>
                    </button>
                ))}
            </div>
        </section>
    );
}

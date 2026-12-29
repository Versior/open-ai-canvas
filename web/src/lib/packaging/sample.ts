import { compilePackaging } from "./geometry";
import { packagingPanelBounds } from "./production";
import { measurePackagingText, packagingTextLayout } from "./typography";
import { newPackagingDocument, type PackagingArtwork, type PackagingMaterial, type PackagingTemplate } from "./types";

export type PackagingShowcaseTheme = {
    baseColor: string;
    sideColor: string;
    accentColor: string;
    copyColor: string;
    brand: string;
    subtitle: string;
    sideCopy: string;
    film: "none" | "matte" | "gloss" | "soft";
    paper: "smooth" | "kraft" | "linen";
    studio: "neutral" | "commerce" | "warm" | "dramatic";
    foilColor: string;
};

const DEFAULT_THEME: PackagingShowcaseTheme = {
    baseColor: "#294e4a",
    sideColor: "#21403d",
    accentColor: "#d9b465",
    copyColor: "#f4ede0",
    brand: "YINGCE",
    subtitle: "BOTANICAL LAB\n精研护肤包装",
    sideCopy: "NET WT. 50ML\nCRAFTED STUDIO",
    film: "matte",
    paper: "linen",
    studio: "warm",
    foilColor: "#d9b465",
};

export function packagingThemedSampleDocument(template: PackagingTemplate, material: PackagingMaterial, theme: PackagingShowcaseTheme = DEFAULT_THEME) {
    const document = newPackagingDocument(template, material);
    const layout = compilePackaging(document);
    const front = layout.panels.find((p) => p.id.endsWith("-front")) || layout.panels[0];
    const b = packagingPanelBounds(front.points);
    const makeLayer = (
        panelId: string,
        bounds: { x: number; y: number; width: number; height: number },
        id: string,
        name: string,
        role: PackagingArtwork["role"],
        y: number,
        width: number,
        height: number,
        content: NonNullable<PackagingArtwork["content"]>,
    ): PackagingArtwork => ({
        id,
        resourceId: "",
        name,
        panelId,
        role,
        x: bounds.x + (bounds.width - width) / 2,
        y: bounds.y + y,
        width,
        height,
        rotation: 0,
        opacity: 1,
        content,
    });

    const artworks: PackagingArtwork[] = [
        {
            ...makeLayer(front.id, b, "sample-base", "正面底色", "artwork", 0, b.width, b.height, { kind: "shape", shape: "rectangle", color: theme.baseColor }),
            x: b.x - 3,
            y: b.y - 3,
            width: b.width + 6,
            height: b.height + 6,
        },
        makeLayer(front.id, b, "sample-brand", "品牌 · 烫金文字", "foil", b.height * 0.2, b.width * 0.82, b.height * 0.14, {
            kind: "text",
            value: theme.brand,
            font: "serif",
            weight: 700,
            align: "center",
            color: theme.accentColor,
        }),
        makeLayer(front.id, b, "sample-copy", "产品说明", "artwork", b.height * 0.42, b.width * 0.84, b.height * 0.14, {
            kind: "text",
            value: theme.subtitle,
            font: "sans",
            weight: 400,
            align: "center",
            color: theme.copyColor,
        }),
        makeLayer(front.id, b, "sample-mark", "标识 · 局部 UV", "uv", b.height * 0.67, b.width * 0.26, b.height * 0.12, {
            kind: "shape",
            shape: "ellipse",
            color: "#ffffff",
        }),
    ];

    // 为其余主要可视面补充和谐底色与极简品牌点缀，让 3D 旋转 360° 均呈现完整成品观感。
    const extras = layout.panels.filter((p) => p.id !== front.id && (p.id.endsWith("-back") || p.id.endsWith("-left") || p.id.endsWith("-right") || p.id.endsWith("-top") || p.id.endsWith("-lid")));
    for (const panel of extras.slice(0, 4)) {
        const pb = packagingPanelBounds(panel.points);
        if (pb.width < 12 || pb.height < 12) continue;
        const fillColor = panel.id.endsWith("-back") || panel.id.endsWith("-top") || panel.id.endsWith("-lid") ? theme.baseColor : theme.sideColor;
        artworks.push({
            ...makeLayer(panel.id, pb, `sample-bg-${panel.id}`, `${panel.name} · 底色`, "artwork", 0, pb.width, pb.height, { kind: "shape", shape: "rectangle", color: fillColor }),
            x: pb.x - 3,
            y: pb.y - 3,
            width: pb.width + 6,
            height: pb.height + 6,
        });
        if (panel.id.endsWith("-top") || panel.id.endsWith("-lid")) {
            artworks.push(
                makeLayer(panel.id, pb, `sample-emblem-${panel.id}`, `${panel.name} · 烫金徽标`, "foil", pb.height * 0.36, pb.width * 0.68, pb.height * 0.28, {
                    kind: "text",
                    value: theme.brand,
                    font: "serif",
                    weight: 700,
                    align: "center",
                    color: theme.accentColor,
                }),
            );
        } else if (panel.id.endsWith("-back")) {
            artworks.push(
                makeLayer(panel.id, pb, `sample-info-${panel.id}`, `${panel.name} · 品牌说明`, "artwork", pb.height * 0.42, pb.width * 0.76, pb.height * 0.16, {
                    kind: "text",
                    value: theme.sideCopy,
                    font: "sans",
                    weight: 400,
                    align: "center",
                    color: theme.copyColor,
                }),
            );
        }
    }

    // 模板长宽比和示例文案各异，按导出预检的字形度量缩小超框的示例文字。
    if (typeof globalThis.document !== "undefined") {
        for (const art of artworks) {
            if (art.content?.kind !== "text") continue;
            const layout = packagingTextLayout(art, measurePackagingText(art));
            const scale = Math.min(art.width / layout.width!, art.height / layout.height);
            if (scale < 1) art.content.fontSize = layout.fontSize * scale * 0.98;
        }
    }
    document.artworks = artworks;
    document.surface = {
        ...document.surface!,
        film: theme.film,
        paper: theme.paper,
        studio: theme.studio,
        foilColor: theme.foilColor,
    };
    document.view.layout = "model";
    return document;
}

export function packagingSampleDocument(template: PackagingTemplate, material: PackagingMaterial) {
    return packagingThemedSampleDocument(template, material, DEFAULT_THEME);
}

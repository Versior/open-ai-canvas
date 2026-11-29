import { Box, Camera, Expand, Focus, ImageMinus, Images, Layers, Layers3, LayoutTemplate, Pencil, ScanFace, ScanLine, Shirt, SlidersHorizontal, UserRound, UsersRound, type LucideIcon } from "lucide-react";
import type { studioTypes } from "@/lib/canvas/commerce-studio";
export const studioIcons: Record<(typeof studioTypes)[number], LucideIcon> = {
    "studio-cutout": ImageMinus,
    "studio-expand": Expand,
    "studio-detail": Focus,
    "studio-lineart": Pencil,
    "studio-psd": Layers3,
    "studio-flatlay": Shirt,
    "studio-try-on": UsersRound,
    "studio-on-model": UserRound,
    "studio-outfit": Layers,
    "studio-scene": Images,
    "studio-retouch": SlidersHorizontal,
    "studio-hero": LayoutTemplate,
    "studio-mesh": Box,
    "studio-angles": Camera,
    "studio-recast": ScanLine,
    "studio-face-swap": ScanFace,
};

import { Button } from "antd";
import { PersonStanding, UserRound } from "lucide-react";
import { canvasCastSlot, type CastLibrary } from "@/lib/canvas/canvas-cast-library";
import type { CanvasNodeData } from "@/types/canvas";

export function CastLibraryButtons({ node, inputs, onPick }: { node: CanvasNodeData; inputs: CanvasNodeData[]; onPick: (kind: CastLibrary) => void }) {
    const slots = (["model", "pose"] as const).flatMap((library) => {
        const slot = canvasCastSlot(node, library, inputs);
        return slot ? [{ library, ...slot }] : [];
    });
    if (!slots.length) return null;
    return (
        <div className="flex flex-wrap gap-2" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()}>
            {slots.map(({ library, limit, replace }) => (
                <Button key={library} size="small" disabled={!limit} icon={library === "model" ? <UserRound size={15} /> : <PersonStanding size={15} />} onClick={() => onPick(library)}>
                    {`从${library === "model" ? "模特库" : "姿势库"}${replace ? "更换" : "选择"}`}
                </Button>
            ))}
        </div>
    );
}

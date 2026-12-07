import type { StudioDetailPlan } from "@/lib/ecommerce-studio/types";

export function StudioPlanDirectionCard({ plan, detail = false }: { plan: StudioDetailPlan; detail?: boolean }) {
    const { artDirection: direction } = plan;
    const title = detail ? (direction ? "整套美术方向" : "") : plan.concept?.trim();
    const notes = [...new Set([direction?.visualWorld?.trim() || "", direction?.typographyTreatment?.trim() || "", direction?.screenVariationPlan?.trim() || ""])].filter((value) => value && value !== title);
    if (!title && !notes.length) return null;

    return (
        <section className="es-plan-direction" aria-label="整套美术方向">
            {title ? <h3>{title}</h3> : null}
            {notes.map((value) => (
                <p key={value}>{value}</p>
            ))}
        </section>
    );
}

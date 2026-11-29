import { CanvasNodeType, type CanvasBatchTableData, type CanvasNodeData } from "@/types/canvas";
import { createFashionBatchDraft, fashionBatchInputsMatch, fashionBatchProblem } from "./fashion-batch";

export function poseInputProblem(subject: CanvasNodeData | undefined, poses: CanvasNodeData[]) {
    return fashionBatchProblem(CanvasNodeType.PoseVariation, subject, poses);
}

export function createPoseVariationDraft(subject: CanvasNodeData, poses: CanvasNodeData[]): CanvasBatchTableData {
    return createFashionBatchDraft(CanvasNodeType.PoseVariation, subject, poses);
}

export function poseInputsMatch(table: CanvasBatchTableData | undefined, inputs: CanvasNodeData[]) {
    return fashionBatchInputsMatch(CanvasNodeType.PoseVariation, table, inputs);
}

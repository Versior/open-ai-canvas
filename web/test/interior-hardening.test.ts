import { expect, test } from "bun:test";
import { compileSceneSpec } from "@/lib/interior/scene-compile";
import { designQuantities } from "@/lib/interior/design-plan";
import { interiorDeliveryFiles, interiorRoomSchedule } from "@/lib/interior/scene-delivery";
import { normalizeSceneV2, type SceneSpec } from "@/lib/interior/scene-spec";

function livingRoomSpec(overrides?: Partial<SceneSpec["floors"][number]>): SceneSpec {
    return normalizeSceneV2({
        version: 2,
        title: "客厅测试",
        summary: "测试家具索引与交付清单",
        spec: {
            title: "客厅测试",
            summary: "测试家具索引与交付清单",
            scope: "room",
            style: "modern",
            roof: { type: "flat" },
            floors: [
                {
                    name: "一层",
                    height: 6.5,
                    rooms: [{ name: "客厅", type: "living", rect: [0, 0, 6, 5] }],
                    open: [],
                    doors: [{ room: "客厅", side: "s", at: 3, width: 1.0, height: 2.1 }],
                    windows: [],
                    stairs: [],
                    balconies: [],
                    pillars: [],
                    furniture: [],
                    ...overrides,
                },
            ],
        },
    }).spec;
}

test("同房间多件同类家具经 layoutRoom 重排后 sourceIndex 依然精确绑定原数组下标", () => {
    // 第 0 项用靠墙锚点（layoutRoom 后排），第 1 项用明确 pos（layoutRoom 先排）
    const spec = livingRoomSpec({
        furniture: [
            { type: "armchair", room: "客厅", at: "w", color: "#111111" },
            { type: "armchair", room: "客厅", at: "c", pos: [4.5, 2.5], color: "#eeeeee" },
        ],
    });
    const compiled = compileSceneSpec(spec);
    const chairs = compiled.plans[0].furniture.filter((item) => item.type === "armchair");
    expect(chairs).toHaveLength(2);
    const posChair = chairs.find((item) => item.x > 3.5);
    const wallChair = chairs.find((item) => item.x <= 3.5);
    expect(posChair?.index).toBe(1);
    expect(wallChair?.index).toBe(0);
});

test("自动配家具的房间在工程量、房间面积表与家具清单 CSV 中的家具数量完全一致", () => {
    const spec = livingRoomSpec({ furniture: [] });
    const quantities = designQuantities(spec);
    const furnitureQty = quantities.filter((item) => item.category === "家具").reduce((sum, item) => sum + item.quantity, 0);
    expect(furnitureQty).toBeGreaterThan(0);

    const schedule = interiorRoomSchedule(spec);
    expect(schedule[0].furniture).toBe(furnitureQty);

    const files = interiorDeliveryFiles(spec);
    const csv = files.find((item) => item.name === "家具清单.csv")?.data || "";
    const dataRows = csv
        .trim()
        .split("\n")
        .slice(1)
        .filter((line) => line.trim().length > 0);
    expect(dataRows).toHaveLength(furnitureQty);
});

test("挑空层高 6.5m 与低层高 2.1m 在 normalizeSceneV2 中与图纸核对区间 2–8m 保持一致", () => {
    const tall = normalizeSceneV2({ version: 2, title: "挑空", summary: "", spec: livingRoomSpec({ height: 6.5 }) });
    expect(tall.spec.floors[0].height).toBe(6.5);
    const loft = normalizeSceneV2({ version: 2, title: "阁楼", summary: "", spec: livingRoomSpec({ height: 2.1 }) });
    expect(loft.spec.floors[0].height).toBe(2.1);
});

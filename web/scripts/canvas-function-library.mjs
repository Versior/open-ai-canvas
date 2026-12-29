// Independent acceptance list: do not derive this from the production registry.
export const functionGroups = {
    主体与图层: ["去除背景", "AI 图层拆分"],
    图片精修: ["局部修改", "印花提取", "智能扩图", "商品精修", "AI 线稿"],
    电商: ["一键详情页", "万物迁移", "商品裂变", "服装工艺细节", "服装平铺生成", "多单品搭配融合", "场景替换", "卖点主图", "多角度商品摄影"],
    模特: ["姿势裂变", "一图多模", "动作裂变", "模特换装", "虚拟试穿", "平铺转模特", "模特替换", "换脸"],
    交付: ["SKU 多规格交付", "平铺转3D"],
};

export function functionLibrary(page) {
    const library = page.getByRole("navigation", { name: "画布工作区菜单", exact: true });
    return { trigger: library.getByRole("button", { name: "功能节点", exact: true }), panel: page.getByRole("region", { name: "选择功能节点", exact: true }) };
}

export async function addFunctionNode(page, label) {
    const { trigger, panel } = functionLibrary(page);
    if ((await trigger.getAttribute("aria-pressed")) !== "true") await trigger.click();
    await panel.getByRole("searchbox").fill(label);
    const name = { "AI 抠图": "去除背景", "PSD 拆分": "AI 图层拆分" }[label] || label;
    await panel.getByRole("button", { name: `添加${name}节点`, exact: true }).click();
    if ((await trigger.getAttribute("aria-pressed")) === "true") await trigger.click();
}

// Older project snapshots can still contain these cards and their original wires.
export function seedLegacyFunctionNode(project, type, title, sourceId = "source") {
    const source = project.nodes.find((n) => n.id === sourceId);
    const id = `legacy-${type}`;
    project.nodes.push({ id, type, title, width: 380, height: 340, position: { x: source.position.x + source.width + 48, y: source.position.y }, metadata: { status: "idle" } });
    project.connections.push({ id: `wire-${id}`, fromNodeId: sourceId, toNodeId: id });
}

import { Button, Input } from "antd";
import { Search, Undo2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { compactStudioPrompts, studioPromptGroups, type StudioPromptGroup } from "@/lib/ecommerce-studio/prompt-registry";
import { AdminEmpty } from "../components/admin-ui";

export type StudioPromptEditorScope = "studio" | "video";

const STUDIO_ACTIVE_GROUP_IDS = new Set(["shooting", "market", "style", "family", "tweak"]);

/** 按模块过滤真正在对应前台生效的提示词分组：
 * - studio：仅保留电商生图台真实消费的 5 组 44 条（移除 138 条死镜头 shot.*、15 条未消费 style.*.light 及 62 条视频提示词）。
 * - video：仅保留视频创作消费的 3 组 62 条（video.planning / video.scene / video.tone）。 */
function scopedPromptGroups(scope: StudioPromptEditorScope): StudioPromptGroup[] {
    const all = studioPromptGroups();
    if (scope === "video") {
        return all.filter((group) => group.id.startsWith("video."));
    }
    return all
        .filter((group) => STUDIO_ACTIVE_GROUP_IDS.has(group.id))
        .map((group) => {
            if (group.id !== "style") return group;
            return {
                ...group,
                title: "视觉质感",
                hint: "用户手动选择质感预设（非默认「由图片模型设计」）时，写进出图提示词的气质要求。",
                entries: group.entries.filter((entry) => !entry.key.endsWith(".light")),
            };
        });
}

/**
 * 提示词覆盖编辑器：按所属模块列出真实生效的内置写法，改过的保存为覆盖；
 * 与内置写法一致或清空时自动恢复默认，并保留其他模块已保存的覆盖项。
 */
export function StudioPromptsEditor({ scope = "studio", value, disabled, onChange }: { scope?: StudioPromptEditorScope; value: Record<string, string> | undefined; disabled: boolean; onChange: (value: Record<string, string> | undefined) => void }) {
    const allGroups = useMemo(() => studioPromptGroups(), []);
    const groups = useMemo(() => scopedPromptGroups(scope), [scope]);
    const scopedKeys = useMemo(() => new Set(groups.flatMap((group) => group.entries.map((entry) => entry.key))), [groups]);
    const [groupId, setGroupId] = useState(groups[0]?.id || "");
    const [query, setQuery] = useState("");

    useEffect(() => {
        if (groups.length && !groups.some((group) => group.id === groupId)) {
            setGroupId(groups[0].id);
        }
    }, [groupId, groups]);

    const overrides = value || {};
    const text = query.trim().toLowerCase();
    const visibleGroups = text
        ? groups.flatMap((group) => {
              if (group.title.toLowerCase().includes(text)) return [group];
              const entries = group.entries.filter((entry) => `${entry.label} ${overrides[entry.key] ?? entry.defaultText}`.toLowerCase().includes(text));
              return entries.length ? [{ ...group, entries }] : [];
          })
        : groups;
    const group = visibleGroups.find((item) => item.id === groupId) || visibleGroups[0];
    const changedIn = (item: StudioPromptGroup) => groups.find((full) => full.id === item.id)?.entries.filter((entry) => overrides[entry.key] !== undefined).length ?? 0;
    const totalChanged = useMemo(() => [...scopedKeys].filter((key) => overrides[key] !== undefined).length, [overrides, scopedKeys]);

    const updateScoped = (nextScoped: Record<string, string>) => {
        const preservedOther = Object.fromEntries(Object.entries(overrides).filter(([key]) => !scopedKeys.has(key)));
        const compactedScoped = compactStudioPrompts(nextScoped, groups) || {};
        const merged = { ...preservedOther, ...compactedScoped };
        onChange(compactStudioPrompts(merged, allGroups));
    };

    const patch = (key: string, next: string | undefined) => {
        const currentScoped = Object.fromEntries(Object.entries(overrides).filter(([k]) => scopedKeys.has(k)));
        if (next === undefined) delete currentScoped[key];
        else currentScoped[key] = next;
        updateScoped(currentScoped);
    };

    const restoreGroup = (item: StudioPromptGroup) => {
        const keys = new Set(groups.find((full) => full.id === item.id)?.entries.map((entry) => entry.key));
        const currentScoped = Object.fromEntries(Object.entries(overrides).filter(([key]) => scopedKeys.has(key) && !keys.has(key)));
        updateScoped(currentScoped);
    };

    const groupChanged = group ? changedIn(group) : 0;

    return (
        <div className="ecm-card ecm-prompts">
            <aside className="ecm-prompts-rail">
                <div className="ecm-prompts-rail-inner">
                    <Input
                        aria-label={scope === "video" ? "搜索视频策划提示词" : "搜索出图提示词"}
                        placeholder={scope === "video" ? "搜索场景、风格或规则内容" : "搜索拍法、市场、质感或微调"}
                        prefix={<Search className="size-3.5" aria-hidden />}
                        value={query}
                        allowClear
                        onChange={(event) => setQuery(event.target.value)}
                    />
                    <p className="ecm-prompts-total">{text ? `${visibleGroups.reduce((sum, item) => sum + item.entries.length, 0)} 条匹配` : totalChanged ? `已自定义 ${totalChanged} 条，其余用内置写法` : "全部使用内置写法"}</p>
                    <nav className="ecm-prompts-nav" aria-label="提示词分组">
                        <div className="ecm-prompts-section">
                            <span className="ecm-prompts-section-title">{scope === "video" ? "视频创作规则" : "前台生效规则"}</span>
                            {visibleGroups.map((item) => {
                                const changed = changedIn(item);
                                return (
                                    <button key={item.id} type="button" aria-pressed={item.id === group?.id} onClick={() => setGroupId(item.id)}>
                                        <span>{item.title.replace(/^商品视频 · /, "")}</span>
                                        {changed ? <em>已改 {changed}</em> : null}
                                    </button>
                                );
                            })}
                        </div>
                    </nav>
                </div>
            </aside>
            {group ? (
                <section className="ecm-prompts-main" aria-label={group.title}>
                    <header className="ecm-prompts-head">
                        <div>
                            <h3>{group.title}</h3>
                            <p>{group.hint}</p>
                        </div>
                        {groupChanged ? (
                            <Button size="small" icon={<Undo2 className="size-3.5" />} disabled={disabled} onClick={() => restoreGroup(group)}>
                                本组恢复内置
                            </Button>
                        ) : null}
                    </header>
                    <div className="ecm-prompts-entries">
                        {group.entries.map((entry) => {
                            const custom = overrides[entry.key] !== undefined;
                            const id = `ecm-prompt-${entry.key}`;
                            return (
                                <div key={entry.key} className="ecm-prompt">
                                    <div className="ecm-field-head">
                                        <label htmlFor={id}>{entry.label}</label>
                                        {custom ? (
                                            <Button type="text" size="small" icon={<Undo2 className="size-3.5" />} disabled={disabled} onClick={() => patch(entry.key, undefined)}>
                                                恢复内置
                                            </Button>
                                        ) : null}
                                    </div>
                                    <Input.TextArea
                                        id={id}
                                        aria-label={`${group.title} ${entry.label}`}
                                        disabled={disabled}
                                        autoSize={{ minRows: 2, maxRows: 8 }}
                                        maxLength={2000}
                                        value={overrides[entry.key] ?? entry.defaultText}
                                        onChange={(event) => patch(entry.key, event.target.value)}
                                    />
                                </div>
                            );
                        })}
                    </div>
                </section>
            ) : (
                <div className="ecm-prompts-main">
                    <AdminEmpty title="没有匹配的提示词" description="换个关键词，或清空搜索看全部分组。" />
                </div>
            )}
        </div>
    );
}

import { App, Button, Skeleton } from "antd";
import { RefreshCw, Save, Sparkles, Undo2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { canonicalize } from "json-canonicalize";
import { AdminStatusBadge, SettingsSectionCard } from "@/pages/admin/components/admin-ui";
import { AdminCallout } from "@/pages/admin/ui/controls";
import { StudioPromptsEditor } from "@/pages/admin/settings/studio-prompts-editor";
import { getAdminEcommerceSetting, saveAdminEcommerceSetting, type EcommerceSetting } from "@/services/api/ecommerce-canvas";
import "@/pages/admin/settings/ecommerce-settings-page.css";

function videoPromptSubset(prompts?: Record<string, string>) {
    if (!prompts) return {};
    return Object.fromEntries(Object.entries(prompts).filter(([key]) => key.startsWith("video.")));
}

/** 视频创作策划提示词：独立读写 studioPrompts 中的 video.* 分组，不改动电商生图台的其他配置。 */
export function VideoPromptsSection({ active }: { active: boolean }) {
    const { message } = App.useApp();
    const [saved, setSaved] = useState<EcommerceSetting>();
    const [draftPrompts, setDraftPrompts] = useState<Record<string, string> | undefined>();
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const loadedRef = useRef(false);

    const load = useCallback(async () => {
        setLoading(true);
        setError("");
        try {
            const setting = await getAdminEcommerceSetting();
            setSaved(setting);
            setDraftPrompts(setting.studioPrompts ? { ...setting.studioPrompts } : undefined);
            loadedRef.current = true;
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "读取视频策划提示词失败");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (!active || loadedRef.current) return;
        void load();
    }, [active, load]);

    const dirty = useMemo(() => {
        if (!saved) return false;
        return canonicalize(videoPromptSubset(draftPrompts)) !== canonicalize(videoPromptSubset(saved.studioPrompts));
    }, [draftPrompts, saved]);

    const save = async () => {
        if (!saved || saving) return;
        setSaving(true);
        try {
            const latest = await getAdminEcommerceSetting();
            const preservedNonVideo = Object.fromEntries(Object.entries(latest.studioPrompts || {}).filter(([key]) => !key.startsWith("video.")));
            const nextVideo = videoPromptSubset(draftPrompts);
            const merged = { ...preservedNonVideo, ...nextVideo };
            const nextSetting: EcommerceSetting = { ...latest };
            if (Object.keys(merged).length) nextSetting.studioPrompts = merged;
            else delete nextSetting.studioPrompts;
            const result = await saveAdminEcommerceSetting(nextSetting);
            setSaved(result);
            setDraftPrompts(result.studioPrompts ? { ...result.studioPrompts } : undefined);
            message.success("视频策划提示词已保存");
        } catch (cause) {
            message.error(cause instanceof Error ? cause.message : "保存视频策划提示词失败");
        } finally {
            setSaving(false);
        }
    };

    return (
        <SettingsSectionCard
            icon={<Sparkles className="size-4" />}
            title="视频策划提示词"
            description="管理前台视频创作使用的素材分析、整片策划、内容类型与视觉风格内置规则。"
            layout="stacked"
            status={saved ? <AdminStatusBadge label={dirty ? "有未保存修改" : "已保存"} tone={dirty ? "warning" : "success"} /> : undefined}
            footer={
                <>
                    <span className="admin-vr-muted">仅影响视频创作脚本与分镜策划，清空恢复系统默认写法。</span>
                    <div className="admin-vr-settings-buttons">
                        <Button size="small" icon={<RefreshCw className="size-3.5" />} loading={loading} disabled={saving} onClick={() => void load()}>
                            刷新
                        </Button>
                        {dirty ? (
                            <Button size="small" icon={<Undo2 className="size-3.5" />} disabled={saving} onClick={() => setDraftPrompts(saved?.studioPrompts ? { ...saved.studioPrompts } : undefined)}>
                                撤销修改
                            </Button>
                        ) : null}
                        <Button type="primary" size="small" icon={<Save className="size-3.5" />} disabled={!dirty || !saved} loading={saving} onClick={() => void save()}>
                            保存提示词
                        </Button>
                    </div>
                </>
            }
        >
            {error ? (
                <AdminCallout
                    tone="error"
                    action={
                        <Button size="small" onClick={() => void load()}>
                            重新加载
                        </Button>
                    }
                >
                    {error}
                </AdminCallout>
            ) : loading && !saved ? (
                <Skeleton active paragraph={{ rows: 5 }} />
            ) : saved ? (
                <StudioPromptsEditor scope="video" value={draftPrompts} disabled={saving} onChange={setDraftPrompts} />
            ) : null}
        </SettingsSectionCard>
    );
}

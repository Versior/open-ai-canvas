import { Button } from "antd";
import { BarChart3, Film, Flame, Link2, RefreshCw, SlidersHorizontal } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { AdminPageFrame } from "@/pages/admin/components/admin-shell";
import { AdminStudioSubnav } from "@/pages/admin/components/admin-studio-layout";
import { getAdminFeatureAvailability } from "@/services/api/admin-settings";
import { getSocialVideoParseOverview, type SocialVideoParseOverview } from "@/services/api/social-video-parse";
import { getAdminVideoReplicationOverview, type AdminVideoReplicationOverview } from "@/services/api/video-replication-admin";
import type { FeatureAvailability } from "@/stores/use-user-store";
import { ParsePoolPanel, type ParsePoolView } from "./parse-pool-panel";
import { ReplicationOverviewPanel, type VideoReplicationAdminTab } from "./replication-overview-panel";
import { ReplicationRecordsPanel } from "./replication-records-panel";
import { ReplicationSettingsPanel } from "./replication-settings-panel";
import { TrendAccountsPanel } from "./trend-accounts-panel";
import "./video-replication-admin.css";

const TABS: VideoReplicationAdminTab[] = ["overview", "records", "parse", "trends", "settings"];
const PARSE_VIEWS: ParsePoolView[] = ["apis", "sources", "logs", "settings"];

function errorText(cause: unknown, fallback: string) {
    return cause instanceof Error ? cause.message : fallback;
}

/**
 * 后台「视频创作」：运行概览、视频拆解记录、链接解析池、热点平台账号与创作设置（含视频策划提示词）。
 * 当前视图、拆解记录、解析子视图与热点来源同步到地址栏（?tab=、?record=、?view=、?source=）。
 */
export default function VideoReplicationAdminPage() {
    const [params, setParams] = useSearchParams();
    const requested = params.get("tab") as VideoReplicationAdminTab | null;
    const tab: VideoReplicationAdminTab = requested && TABS.includes(requested) ? requested : "overview";
    const recordId = params.get("record") || "";
    const requestedView = params.get("view") as ParsePoolView | null;
    const parseView: ParsePoolView = requestedView && PARSE_VIEWS.includes(requestedView) ? requestedView : "apis";

    const [overview, setOverview] = useState<AdminVideoReplicationOverview | null>(null);
    const [parse, setParse] = useState<SocialVideoParseOverview | null>(null);
    const [features, setFeatures] = useState<FeatureAvailability | null>(null);
    const [loading, setLoading] = useState(true);
    const [overviewError, setOverviewError] = useState("");
    const [featuresError, setFeaturesError] = useState("");
    const requestRef = useRef(0);
    const featuresVersionRef = useRef(0);

    const reload = useCallback(async () => {
        const request = ++requestRef.current;
        const featuresVersion = featuresVersionRef.current;
        setLoading(true);
        const [overviewResult, parseResult, featuresResult] = await Promise.allSettled([getAdminVideoReplicationOverview(), getSocialVideoParseOverview(), getAdminFeatureAvailability()]);
        if (request !== requestRef.current) return;
        if (overviewResult.status === "fulfilled") setOverview(overviewResult.value);
        if (parseResult.status === "fulfilled") setParse(parseResult.value);
        if (featuresVersion === featuresVersionRef.current) {
            if (featuresResult.status === "fulfilled") setFeatures(featuresResult.value.features);
            setFeaturesError(featuresResult.status === "rejected" ? errorText(featuresResult.reason, "读取功能开放配置失败") : "");
        }
        const failures = [overviewResult.status === "rejected" ? errorText(overviewResult.reason, "读取视频创作统计失败") : "", parseResult.status === "rejected" ? errorText(parseResult.reason, "读取解析接口失败") : ""].filter(Boolean);
        setOverviewError(failures.join("；"));
        setLoading(false);
    }, []);

    useEffect(() => {
        void reload();
        return () => {
            requestRef.current += 1;
        };
    }, [reload]);

    const changeFeatures = useCallback((next: FeatureAvailability) => {
        featuresVersionRef.current += 1;
        setFeatures(next);
        setFeaturesError("");
    }, []);

    const navigate = useCallback(
        (next: { tab?: VideoReplicationAdminTab; record?: string; view?: ParsePoolView }) => {
            setParams(
                (current) => {
                    const updated = new URLSearchParams(current);
                    const nextTab = next.tab ?? tab;
                    if (nextTab === "overview") updated.delete("tab");
                    else updated.set("tab", nextTab);

                    if (nextTab === "records" && next.record) updated.set("record", next.record);
                    else updated.delete("record");

                    if (nextTab === "parse") {
                        const nextView = next.view ?? parseView;
                        if (nextView === "apis") updated.delete("view");
                        else updated.set("view", nextView);
                    } else {
                        updated.delete("view");
                    }

                    if (nextTab !== "trends") {
                        updated.delete("source");
                    }
                    return updated;
                },
                { replace: next.tab === undefined },
            );
        },
        [parseView, setParams, tab],
    );

    const navItems = [
        { value: "overview" as const, label: "概览", icon: <BarChart3 className="size-4" /> },
        { value: "records" as const, label: "拆解记录", icon: <Film className="size-4" />, count: overview?.teardowns.total },
        { value: "parse" as const, label: "链接解析", icon: <Link2 className="size-4" />, count: parse?.apis.length },
        { value: "trends" as const, label: "热点账号", icon: <Flame className="size-4" /> },
        { value: "settings" as const, label: "创作设置", icon: <SlidersHorizontal className="size-4" /> },
    ];

    return (
        <AdminPageFrame
            title="视频创作"
            description="管理视频拆解、链接解析池、热点平台账号、口播转写与视频策划提示词。"
            scroll
            actions={
                tab === "overview" ? (
                    <Button icon={<RefreshCw className="size-3.5" />} loading={loading} onClick={() => void reload()}>
                        刷新
                    </Button>
                ) : undefined
            }
        >
            <div className="adm-workspace">
                <AdminStudioSubnav<VideoReplicationAdminTab> ariaLabel="视频创作后台视图" value={tab} onChange={(next) => navigate({ tab: next })} items={navItems} />

                {overviewError && tab === "overview" ? (
                    <div className="admin-vr-load-error" role="alert">
                        <span>{overviewError}</span>
                        <Button size="small" onClick={() => void reload()}>
                            重新加载
                        </Button>
                    </div>
                ) : null}

                {tab === "overview" ? (
                    <ReplicationOverviewPanel
                        overview={overview}
                        parse={parse}
                        features={features}
                        featuresError={featuresError}
                        loading={loading}
                        onOpenTab={(next) => navigate({ tab: next })}
                        onOpenRecord={(id) => navigate({ tab: "records", record: id })}
                    />
                ) : null}

                {tab === "records" ? <ReplicationRecordsPanel active recordId={recordId} onOpenRecord={(id) => navigate({ record: id })} onRecordsChanged={() => void reload()} /> : null}

                {tab === "parse" ? (
                    <ParsePoolPanel
                        initialOverview={parse}
                        view={parseView}
                        onViewChange={(view) => navigate({ tab: "parse", view })}
                        linkImportEnabled={features?.socialVideoImportEnabled}
                        onLoaded={setParse}
                        onOpenSettings={() => navigate({ tab: "settings" })}
                    />
                ) : null}

                {tab === "trends" ? (
                    <TrendAccountsPanel
                        active
                        source={params.get("source") || undefined}
                        onSourceChange={(source) =>
                            setParams(
                                (current) => {
                                    const next = new URLSearchParams(current);
                                    next.set("tab", "trends");
                                    next.set("source", source);
                                    return next;
                                },
                                { replace: true },
                            )
                        }
                    />
                ) : null}

                {tab === "settings" ? <ReplicationSettingsPanel active features={features} featuresError={featuresError} onFeaturesChange={changeFeatures} onSaved={() => void reload()} /> : null}
            </div>
        </AdminPageFrame>
    );
}

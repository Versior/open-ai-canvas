import { BarChart3, BookOpenCheck, Image as ImageIcon, Palette, SlidersHorizontal, Wand2 } from "lucide-react";
import { useCallback, useMemo } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { AdminPageFrame } from "../components/admin-shell";
import { AdminStudioSubnav } from "../components/admin-studio-layout";
import { InteriorKnowledgePanel } from "./interior-knowledge-panel";
import { InteriorModesPanel } from "./interior-modes-panel";
import { InteriorOverviewPanel, type InteriorAdminTab } from "./interior-overview-panel";
import { InteriorPresetsPanel } from "./interior-presets-panel";
import { InteriorRecordsPanel } from "./interior-records-panel";
import { InteriorSettingsPanel } from "./interior-settings-panel";
import "./interior-admin.css";

type PrimaryTab = "overview" | "records" | "modes" | "presets" | "knowledge" | "settings";

const PRIMARY_TABS: { value: PrimaryTab; label: string; path: string; icon: React.ReactNode }[] = [
    { value: "overview", label: "概览", path: "/admin/interior/overview", icon: <BarChart3 className="size-4" /> },
    { value: "records", label: "出图记录", path: "/admin/interior/records", icon: <ImageIcon className="size-4" /> },
    { value: "modes", label: "出图方式", path: "/admin/interior/modes", icon: <Wand2 className="size-4" /> },
    { value: "presets", label: "风格与空间", path: "/admin/interior/styles", icon: <Palette className="size-4" /> },
    { value: "knowledge", label: "知识库", path: "/admin/interior/knowledge", icon: <BookOpenCheck className="size-4" /> },
    { value: "settings", label: "模式设置", path: "/admin/interior/settings", icon: <SlidersHorizontal className="size-4" /> },
];

const TAB_PATHS: Record<InteriorAdminTab, string> = {
    overview: "/admin/interior/overview",
    records: "/admin/interior/records",
    modes: "/admin/interior/modes",
    styles: "/admin/interior/styles",
    rooms: "/admin/interior/rooms",
    knowledge: "/admin/interior/knowledge",
    settings: "/admin/interior/settings",
};

/** 室内设计后台：出图统计与记录、出图方式、风格与空间预设、3D 建模知识库和前台交互限额。 */
export default function InteriorAdminPage() {
    const { pathname } = useLocation();
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();

    const active = useMemo<InteriorAdminTab>(() => {
        if (pathname.startsWith("/admin/interior/records")) return "records";
        if (pathname.startsWith("/admin/interior/modes")) return "modes";
        if (pathname.startsWith("/admin/interior/styles")) return "styles";
        if (pathname.startsWith("/admin/interior/rooms")) return "rooms";
        if (pathname.startsWith("/admin/interior/knowledge")) return "knowledge";
        if (pathname.startsWith("/admin/interior/settings")) return "settings";
        return "overview";
    }, [pathname]);

    const primaryTab: PrimaryTab = active === "styles" || active === "rooms" ? "presets" : active;
    const recordId = searchParams.get("record") || "";

    const openTab = useCallback(
        (tab: InteriorAdminTab) => {
            navigate(TAB_PATHS[tab], { replace: true });
        },
        [navigate],
    );

    const openPrimaryTab = useCallback(
        (tab: PrimaryTab) => {
            const target = PRIMARY_TABS.find((item) => item.value === tab);
            if (target) navigate(target.path, { replace: true });
        },
        [navigate],
    );

    const openRecord = useCallback(
        (id: string) => {
            if (id && active !== "records") {
                navigate(`/admin/interior/records?record=${encodeURIComponent(id)}`, { replace: true });
                return;
            }
            setSearchParams(id ? { record: id } : {}, { replace: true });
        },
        [active, navigate, setSearchParams],
    );

    return (
        <AdminPageFrame title="室内设计" description="管理出图统计与记录、前台出图方式、风格与空间预设、3D 知识库及模式限额。" scroll>
            <div className="adm-workspace">
                <AdminStudioSubnav<PrimaryTab> ariaLabel="室内设计后台视图" value={primaryTab} onChange={openPrimaryTab} items={PRIMARY_TABS.map((tab) => ({ value: tab.value, label: tab.label, icon: tab.icon }))} />
                {active === "overview" ? <InteriorOverviewPanel active onOpenTab={openTab} onOpenRecord={openRecord} /> : null}
                {active === "records" ? <InteriorRecordsPanel active recordId={recordId} onOpenRecord={openRecord} /> : null}
                {active === "modes" ? <InteriorModesPanel /> : null}
                {active === "styles" || active === "rooms" ? <InteriorPresetsPanel type={active === "rooms" ? "room" : "style"} onTypeChange={(nextType) => openTab(nextType === "room" ? "rooms" : "styles")} /> : null}
                {active === "knowledge" ? <InteriorKnowledgePanel /> : null}
                {active === "settings" ? <InteriorSettingsPanel /> : null}
            </div>
        </AdminPageFrame>
    );
}

import { useSkillLibraryAccess } from "@/lib/skill-access";
import { ArrowUpRight, Clapperboard, Layers3, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useState } from "react";
import { AgentOrb } from "@/components/ui/agent-orb";
import { useAgentAvatarBundle } from "@/hooks/use-agent-avatar-bundle";
import { agentAvatarClipForState, agentCopy, DEFAULT_AGENT_AVATAR_CLIP_STATES, type CanvasAppearance } from "@/lib/canvas/agent-appearance";
import { dramaAgentShortcuts } from "@/lib/agent-page-context";
import { AGENT_PET_ASPECT } from "@/lib/canvas/agent-pet";
import { live2DModelURL } from "@/services/api/appearance";
import { agentPetSpritesheetURL, type AgentPet } from "@/services/api/agent-pets";
import { AgentAvatarVideo } from "./agent-avatar-video";
import { AgentPetSprite } from "./agent-pet-sprite";
import { Live2DAvatar } from "./live2d-avatar";

/** 已安装技能少于这个数时，欢迎页主动提示按行业安装推荐技能。 */
const RECOMMEND_SKILLS_BELOW = 3;

type AgentWelcomeProps = {
    appearance: CanvasAppearance;
    pet?: AgentPet | null;
    petPending?: boolean;
    dramaPageLabel?: string;
    workspacePageLabel?: string;
    /** null 表示当前不在画布中。 */
    nodeCount: number | null;
    /** null 表示技能库还没读到。 */
    installedSkillCount?: number | null;
    onOpenSkillRecommendations?: () => void;
    onDraftPrompt: (prompt: string) => void;
};

function AgentWelcomeAvatar({ appearance, pet, pending }: { appearance: CanvasAppearance; pet?: AgentPet | null; pending?: boolean }) {
    const builtinPoster = appearance.avatarType === "bundle" && !appearance.avatarBundleResourceId && (appearance.avatarClipStates?.idle || DEFAULT_AGENT_AVATAR_CLIP_STATES.idle) === "idle";
    const { manifest, fileUrl, loading } = useAgentAvatarBundle(appearance, !pending && !pet && appearance.avatarType === "bundle" && !builtinPoster);
    const [failedSource, setFailedSource] = useState("");
    const mediaFile = manifest?.clips[agentAvatarClipForState(appearance, "idle", manifest)];
    const mediaUrl = mediaFile ? fileUrl(mediaFile) : "";
    const spriteUrl = pet ? agentPetSpritesheetURL(pet) : "";
    const height = 86;
    const orb = <AgentOrb size={60} />;
    let preview;
    if (pending || loading) preview = null;
    else if (pet) {
        preview =
            spriteUrl === failedSource ? (
                orb
            ) : (
                <AgentPetSprite
                    key={spriteUrl}
                    src={spriteUrl}
                    version={pet.spriteVersion}
                    state="idle"
                    stateRows={pet.stateRows}
                    width={Math.round(height * AGENT_PET_ASPECT)}
                    height={height}
                    pixelated={pet.pixelated}
                    paused
                    onError={() => setFailedSource(spriteUrl)}
                />
            );
    } else if (appearance.avatarType === "live2d" && appearance.live2dResourceId && appearance.live2dEntry) {
        preview = <Live2DAvatar url={live2DModelURL(appearance.live2dResourceId, appearance.live2dEntry, appearance.avatarAssetScope)} width={Math.round(height * 0.75)} height={height} fallback={orb} reducedMotion />;
    } else if (builtinPoster) {
        preview = <img src="/doll/mascot-idle.webp" alt="" width={96} height={height} draggable={false} />;
    } else if (mediaUrl && mediaUrl !== failedSource) {
        preview = <AgentAvatarVideo key={mediaUrl} src={mediaUrl} paused onError={() => setFailedSource(mediaUrl)} />;
    } else preview = orb;
    return (
        <div className="agent-welcome-agent" role="img" aria-label={pet?.name ?? appearance.agentName} aria-busy={pending || loading || undefined}>
            {preview}
        </div>
    );
}

export function AgentWelcome({ appearance, pet, petPending, dramaPageLabel, workspacePageLabel, nodeCount, installedSkillCount = null, onOpenSkillRecommendations, onDraftPrompt }: AgentWelcomeProps) {
    const { t } = useTranslation();
    const canUseSkills = useSkillLibraryAccess();
    const suggestRecommendations = canUseSkills && Boolean(onOpenSkillRecommendations) && installedSkillCount !== null && installedSkillCount < RECOMMEND_SKILLS_BELOW;
    if (dramaPageLabel || workspacePageLabel) {
        const shortcuts = dramaPageLabel
            ? dramaAgentShortcuts
            : [
                  { label: "这个页面怎么用？", hint: workspacePageLabel || "", prompt: `我在${workspacePageLabel}。请解释这个页面能做什么，我的账号可以从这里继续做什么？` },
                  ...(workspacePageLabel === "模型渠道"
                      ? [{ label: "配置模型渠道", hint: "查看渠道并发和启停状态", prompt: "查一下当前的系统渠道和并发设置，我想调整一个分组。" }]
                      : workspacePageLabel === "存储设置"
                        ? [{ label: "检查素材访问地址", hint: "区分配置和公网可达性", prompt: "帮我排查参考素材的访问地址配置。" }]
                        : [{ label: "创建并进入画布", hint: "使用个人工作区", prompt: "帮我创建一个新的个人画布并进入，先和我确认名称。" }]),
              ];
        return (
            <section className="agent-welcome" aria-label={dramaPageLabel ? "短剧制作助手" : "页面助手"}>
                <div className="agent-welcome-intro">
                    <h2>{dramaPageLabel || workspacePageLabel}</h2>
                    {dramaPageLabel && <p>可以直接说「打开第 2 集剧本」或「把同时生成数改成 2」。</p>}
                </div>
                <div className="agent-welcome-actions">
                    {shortcuts.map((shortcut) => (
                        <button type="button" key={shortcut.label} onClick={() => onDraftPrompt(shortcut.prompt)}>
                            <span>
                                <strong>{shortcut.label}</strong>
                                <small>{shortcut.hint}</small>
                            </span>
                            <ArrowUpRight className="agent-welcome-arrow" aria-hidden="true" />
                        </button>
                    ))}
                </div>
            </section>
        );
    }
    return (
        <section className="agent-welcome" aria-label={t("canvasA.welcome.label")}>
            <div className="agent-welcome-intro">
                <AgentWelcomeAvatar appearance={appearance} pet={pet} pending={petPending} />
                <h2>{agentCopy(appearance.welcomeTitle, appearance.agentName)}</h2>
                <p>{agentCopy(appearance.welcomeDescription, appearance.agentName)}</p>
            </div>
            <div className="agent-welcome-actions">
                {suggestRecommendations ? (
                    <button type="button" onClick={() => onOpenSkillRecommendations?.()}>
                        <Sparkles aria-hidden="true" />
                        <span>
                            <strong>{t("canvasA.welcome.recommendTitle")}</strong>
                            <small>{installedSkillCount ? t("canvasA.welcome.recommendInstalled", { count: installedSkillCount }) : t("canvasA.welcome.recommendHint")}</small>
                        </span>
                        <ArrowUpRight className="agent-welcome-arrow" aria-hidden="true" />
                    </button>
                ) : null}
                <button type="button" onClick={() => onDraftPrompt("我想创作一段短片，请先和我一起梳理故事方向。先询问我的想法，不要直接生成。")}>
                    <Clapperboard aria-hidden="true" />
                    <span>
                        <strong>{t("canvasA.welcome.storyTitle")}</strong>
                        <small>{t("canvasA.welcome.storyHint")}</small>
                    </span>
                    <ArrowUpRight className="agent-welcome-arrow" aria-hidden="true" />
                </button>
                <button type="button" disabled={!nodeCount} onClick={() => onDraftPrompt("请先阅读当前画布，梳理素材与节点之间的关系，给出接下来的创作建议。先不要修改节点或提交生成任务。")}>
                    <Layers3 aria-hidden="true" />
                    <span>
                        <strong>{t("canvasA.welcome.reviewTitle")}</strong>
                        <small>{nodeCount === null ? t("canvasA.welcome.reviewNoCanvas") : nodeCount > 0 ? t("canvasA.welcome.reviewNodes", { count: nodeCount }) : t("canvasA.welcome.reviewEmpty")}</small>
                    </span>
                    <ArrowUpRight className="agent-welcome-arrow" aria-hidden="true" />
                </button>
            </div>
            <p className="agent-welcome-footnote">Agent 会按任务自动查找技能 · {t("canvasA.welcome.footnote")}</p>
        </section>
    );
}

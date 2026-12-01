import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentWelcome } from "@/components/canvas/canvas-agent-welcome";
import { AgentConversation } from "@/components/canvas/canvas-cloud-agent-panel-parts";
import { AgentChatComposer } from "@/components/canvas/canvas-cloud-agent-chat-ui";
import { agentPermissionVisual } from "@/components/canvas/canvas-cloud-agent-settings";
import { canvasThemes } from "@/lib/canvas-theme";
import { AgentStatusCard, parseAgentStatusCard } from "@/components/canvas/agent-page-trail";
import { DEFAULT_CANVAS_APPEARANCE, agentCopy } from "@/lib/canvas/agent-appearance";

const noop = () => {};

test("welcome uses the independent assistant name and escapes it as text", () => {
    const html = renderToStaticMarkup(<AgentWelcome appearance={{ ...DEFAULT_CANVAS_APPEARANCE, agentName: "我的<工作室>" }} nodeCount={2} onDraftPrompt={noop} />);
    expect(html).toContain("在这里，和我的&lt;工作室&gt;让灵感，慢慢成形");
    expect(html).toContain("2 个节点");
    expect(html.match(/type="button"/g)).toHaveLength(2);
    expect(html).toContain("Agent 会按任务自动查找技能");
    expect(html).not.toContain("选择技能");
    expect(html).not.toContain('disabled=""');
});

test("empty canvas disables only the canvas-analysis shortcut", () => {
    const html = renderToStaticMarkup(<AgentWelcome appearance={DEFAULT_CANVAS_APPEARANCE} nodeCount={0} onDraftPrompt={noop} />);
    expect(html.match(/disabled=""/g)).toHaveLength(1);
    expect(html).toContain("添加节点后，一起梳理创作思路");
    expect(html).not.toContain("生成前由你确认");
});

const conversationProps = { theme: canvasThemes.light, references: [], approval: null, approvalSubmitting: false, onApprovalReasonChange: noop, onApprove: noop, onReject: noop };

test("submission state is explicit instead of claiming the model is thinking", () => {
    const html = renderToStaticMarkup(<AgentConversation {...conversationProps} messages={[]} busy activity="submitting" />);
    expect(html).toContain("正在发送…");
    expect(html).not.toContain("正在思考");
    expect(html).not.toContain("实时处理中");
});

test("agent request leaves skill routing to the backend marketplace search", () => {
    const panel = readFileSync(new URL("../src/components/canvas/canvas-cloud-agent-panel.tsx", import.meta.url), "utf8");
    const requestStart = panel.indexOf("const input = {");
    const requestEnd = panel.indexOf("\n                };", requestStart);
    expect(requestStart).toBeGreaterThan(-1);
    expect(requestEnd).toBeGreaterThan(requestStart);
    expect(panel.slice(requestStart, requestEnd)).not.toMatch(/(?:skillIds|pinnedSkillIds):/);
    expect(panel).not.toContain("<CanvasAgentSkillLibraryModal");
});

test("assistant template replacement treats names literally", () => {
    expect(agentCopy("{agentName} / {agentName}", "$&小鱼")).toBe("$&小鱼 / $&小鱼");
});

test("permission modes have distinct icons, not just distinct colors", () => {
    const icons = (["read_only", "request_approval", "auto"] as const).map((mode) => {
        const Icon = agentPermissionVisual(mode).icon;
        return renderToStaticMarkup(<Icon />);
    });
    expect(new Set(icons).size).toBe(3);
    expect(icons[0]).toContain("lucide-lock-keyhole");
    expect(icons[1]).toContain("lucide-shield-check");
    expect(icons[2]).toContain("lucide-circle-play");
});

test("compact send button preserves empty-draft and sending guards", () => {
    for (const [prompt, sending, disabled] of [
        ["", false, true],
        ["故事灵感", false, false],
        ["故事灵感", true, true],
    ] as const) {
        const html = renderToStaticMarkup(<AgentChatComposer prompt={prompt} sending={sending} placeholder="聊聊想法" theme={canvasThemes.dark} onPromptChange={noop} onSubmit={noop} />);
        const button = html.match(/<button\b[^>]*class="agent-composer-send [^"]*"[^>]*>/)?.[0];
        expect(button).toBeDefined();
        expect(button).toContain("h-7");
        expect(button?.includes('disabled=""')).toBe(disabled);
        expect(button).not.toContain("box-shadow:");
    }
});

test("状态回复整理成可读的确认卡片并隐藏内部字段", () => {
    const parsed = parseAgentStatusCard(`已确认的当前状态

第 2 集
0 段 · 0 镜
sourceFormat=script

作品进度
制作暂停 · 12%

制作参数
单集目标 90 秒

下一步：恢复制作`);
    expect(parsed?.sections).toHaveLength(3);
    expect(parsed?.sections[0]?.items).toContain("内容类型：剧本正文");
    expect(parsed?.after).toContain("下一步：恢复制作");
    const html = renderToStaticMarkup(<AgentStatusCard data={parsed!} />);
    for (const label of ["已确认的当前状态", "第 2 集", "作品进度", "制作参数", "内容类型：剧本正文"]) expect(html).toContain(label);
    expect(html).not.toContain("sourceFormat=script");
});

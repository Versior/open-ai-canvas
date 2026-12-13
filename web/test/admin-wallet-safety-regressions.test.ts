import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";

function compactSource(source: string) {
    return source.replace(/\s+/g, " ").trim();
}

function readWebSource(relativePath: string) {
    return Bun.file(new URL(`../src/${relativePath}`, import.meta.url)).text();
}

test("banner status toggle preserves sortOrder and locks only the toggling row switch", async () => {
    const source = compactSource(await readWebSource("pages/admin/components/admin-banner-announcements-panel.tsx"));

    expect(source).toContain("togglingIds");
    expect(source).toContain("togglingIdsRef");
    expect(source).toContain("sortOrder: banner.sortOrder");
    expect(source).toContain("loading={toggling}");
    expect(source).toContain("disabled={toggling}");
});

test("confirm modals report errors via message.error and rethrow to keep dialogs open", async () => {
    const [systemUpdate, userStorage, channelModels] = await Promise.all([
        readWebSource("pages/admin/settings/system-update-page.tsx"),
        readWebSource("pages/admin/components/admin-user-storage-panel.tsx"),
        readWebSource("pages/admin/channels/all-channel-models-panel.tsx"),
    ]);

    for (const [source, actionCall] of [
        [systemUpdate, "await rollbackSystemUpdate(reason.trim())"],
        [userStorage, "await revokeAdminStorageGrant(item.id, reason.trim())"],
        [channelModels, "await saveModelGroupOrder([...groupNames, group])"],
    ] as const) {
        const start = source.indexOf(actionCall);
        expect(start).toBeGreaterThan(-1);
        const snippet = compactSource(source.slice(Math.max(0, start - 60), start + 650));
        expect(snippet).toContain("try {");
        expect(snippet).toContain("catch (error)");
        expect(snippet).toContain("message.error(");
        expect(snippet).toContain("throw error;");
    }
});

test("credit gift stop requires confirmation and credit inputs enforce the 1B single-operation cap with re-entry guards", async () => {
    const [creditOps, redeemModals, userAdjust] = await Promise.all([
        readWebSource("pages/admin/components/credit-operations-panel.tsx"),
        readWebSource("pages/admin/components/redemption-codes-modals.tsx"),
        readWebSource("pages/admin/users/user-credit-adjust-modal.tsx"),
    ]);

    const compactCreditOps = compactSource(creditOps);
    expect(compactCreditOps).toContain('title="确认停止注册和签到赠送？"');
    expect(compactCreditOps).toContain("onConfirm={() => void stopGiftsNow()}");
    expect(compactCreditOps).toContain("min={-1_000_000_000} max={1_000_000_000}");
    expect(compactCreditOps).toContain("if (!pendingAdjustment || adjusting || adjustingRef.current) return;");

    const compactRedeem = compactSource(redeemModals);
    expect(compactRedeem).toContain("numberValue <= 1_000_000_000");
    expect(compactRedeem).toContain("max={1_000_000_000}");

    const compactUserAdjust = compactSource(userAdjust);
    expect(compactUserAdjust).toContain("min={-1_000_000_000} max={1_000_000_000}");
    expect(compactUserAdjust).toContain("values = await form.validateFields();");
    expect(compactUserAdjust).toContain("deltaMicrocredits = toMicrocredits(amount);");
    expect(compactUserAdjust).toContain("if (!user || !pending || saving || savingRef.current) return;");
});

test("admin plugins page confirms disable actions and tracks concurrent toggles per plugin id", async () => {
    const source = compactSource(await readWebSource("pages/admin/plugins/plugins-page.tsx"));

    expect(source).toContain("savingIds");
    expect(source).toContain("savingIdsRef");
    expect(source).not.toContain("setSavingId(");
    expect(source).toContain("modal.confirm({");
    expect(source).toContain("onOk: () => changeAvailability(item, false)");
    expect(source).toContain("loading={saving} disabled={saving}");
});

test("payments drawers lock closing while saving and feedback drawer confirms archiving with loading state", async () => {
    const [payments, feedbacks] = await Promise.all([readWebSource("pages/admin/payments/payments-page.tsx"), readWebSource("pages/admin/feedbacks/feedbacks-page.tsx")]);

    const compactPayments = compactSource(payments);
    expect(compactPayments).toContain("if (!providerDrawer || providerSaving || providerSavingRef.current) return;");
    expect(compactPayments).toContain("if (productDrawer === undefined || productSaving || productSavingRef.current) return;");
    expect(compactPayments).toContain("values = await providerForm.validateFields();");
    expect(compactPayments).toContain("values = await productForm.validateFields();");
    expect(compactPayments).toContain("onClose={() => !providerSaving && setProviderDrawer(undefined)} mask={{ closable: !providerSaving }} closable={!providerSaving} keyboard={!providerSaving}");
    expect(compactPayments).toContain("onClose={() => !productSaving && setProductDrawer(undefined)} mask={{ closable: !productSaving }} closable={!productSaving} keyboard={!productSaving}");

    const compactFeedbacks = compactSource(feedbacks);
    expect(compactFeedbacks).toContain("const [archiving, setArchiving] = useState(false);");
    expect(compactFeedbacks).toContain("loading={archiving}");
    expect(compactFeedbacks).toContain("onConfirm={() => void handleArchive(selectedItem.id, !selectedItem.archived)}");
});

test("payment order flow confirms order closure, guards concurrent actions, and pauses polling while busy", async () => {
    const source = compactSource(await readWebSource("components/payment/use-payment-order-flow.tsx"));

    expect(source).toContain("const inFlightRef = useRef(false);");
    expect(source).toContain("<Popconfirm");
    expect(source).toContain("onConfirm={() => void cancel()}");
    expect(source).toContain('if (!open || !order || creating || querying || !["created", "pending", "closing"].includes(order.status)) return;');
    expect(source).toContain("if (!order || inFlightRef.current) return;");
    expect(source).toContain("if (!orderId || inFlightRef.current) return;");
});

test("admin channels directory uses AntD v6 mask.closable instead of deprecated maskClosable", async () => {
    const channelsDir = resolve(import.meta.dir, "../src/pages/admin/channels");
    const files = readdirSync(channelsDir).filter((name) => name.endsWith(".ts") || name.endsWith(".tsx"));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
        const content = await readWebSource(`pages/admin/channels/${file}`);
        expect(content).not.toContain("maskClosable");
    }
});

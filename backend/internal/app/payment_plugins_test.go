package app

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"yingce/backend/internal/payment"
	"yingce/backend/internal/protocol"
)

func TestBundledPaymentPluginsMatchHostProviders(t *testing.T) {
	manifests := bundledPaymentPluginManifests()
	if len(manifests) != 2 {
		t.Fatalf("payment plugin manifests = %d", len(manifests))
	}
	for _, manifest := range manifests {
		if err := protocol.ValidateManifest(manifest); err != nil {
			t.Fatalf("validate %s: %v", manifest.Metadata.ID, err)
		}
		management := pluginManagement(manifest.Metadata.ID, PluginOriginSystem)
		if management.Kind != PluginKindPayment || management.Origin != PluginOriginSystem || management.ActivationScope != PluginScopeSystem {
			t.Fatalf("plugin %s management = %#v", manifest.Metadata.ID, management)
		}
		if len(manifest.Contributes.PaymentProviders) != 1 {
			t.Fatalf("plugin %s payment contributions = %d", manifest.Metadata.ID, len(manifest.Contributes.PaymentProviders))
		}
		contribution := manifest.Contributes.PaymentProviders[0]
		if contribution.ID == "" || contribution.Icon == "" || contribution.CheckoutMode == "" {
			t.Fatalf("plugin %s has incomplete payment contribution: %#v", manifest.Metadata.ID, contribution)
		}
	}
}

func TestBundledPaymentPluginsLoadFromSystemSource(t *testing.T) {
	center, err := newPluginRuntime(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	plugins := make(map[string]PluginView)
	for _, plugin := range center.list() {
		plugins[plugin.Manifest.ID] = plugin
	}
	for _, manifest := range bundledPaymentPluginManifests() {
		plugin, ok := plugins[manifest.Metadata.ID]
		if !ok {
			t.Fatalf("system payment plugin %s is missing", manifest.Metadata.ID)
		}
		if plugin.Source != PluginOriginSystem || !plugin.Manifest.Trusted {
			t.Fatalf("system payment plugin %s = %#v", manifest.Metadata.ID, plugin)
		}
	}
}

func TestSystemPaymentPluginsRegisterRPCProviders(t *testing.T) {
	center, err := newPluginRuntime(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	registry := center.paymentRegistrySnapshot()
	if registry == nil {
		t.Fatal("payment registry is nil")
	}
	for _, providerID := range []string{PaymentProviderAlipay, PaymentProviderWeChat, "xunhupay-aggregate"} {
		provider, ok := registry.Get(providerID)
		if !ok {
			t.Fatalf("payment provider %q is missing", providerID)
		}
		if _, ok := provider.(*payment.RPCProvider); !ok {
			t.Fatalf("payment provider %q has type %T, want *payment.RPCProvider", providerID, provider)
		}
		if provider.Descriptor().PluginID == "" || provider.Descriptor().PluginVersion == "" {
			t.Fatalf("payment provider %q is missing plugin identity: %#v", providerID, provider.Descriptor())
		}
		err := provider.ValidateConfig(nil)
		var providerErr *payment.ProviderError
		if !errors.As(err, &providerErr) {
			t.Fatalf("provider %q ValidateConfig() = %T %v, want ProviderError", providerID, err, err)
		}
		if providerErr.Code == "plugin_executable_missing" || providerErr.Code == "plugin_exec_format_error" || providerErr.Code == "plugin_start_failed" {
			t.Fatalf("provider %q failed to start: %#v cause=%v", providerID, providerErr, providerErr.Cause)
		}
	}
}

func TestPaymentRegistryFailsClosedWhenOfficialPackagesAreMissing(t *testing.T) {
	t.Setenv("CANVAS_OFFICIAL_PLUGIN_DIR", t.TempDir())
	center, err := newPluginRuntime(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	registry := center.paymentRegistrySnapshot()
	if registry == nil {
		t.Fatal("payment registry is nil")
	}
	for _, providerID := range []string{PaymentProviderAlipay, PaymentProviderWeChat, "xunhupay-aggregate"} {
		if _, ok := registry.Get(providerID); ok {
			t.Fatalf("payment provider %q unexpectedly came from host fallback", providerID)
		}
	}
	for _, plugin := range center.list() {
		if plugin.Management.Kind == PluginKindPayment && plugin.Status != "invalid" {
			t.Fatalf("missing package payment plugin %q status = %q, want invalid", plugin.Manifest.ID, plugin.Status)
		}
	}
}

func TestTopupProductCreditAmountStaysWithinSafeLimit(t *testing.T) {
	if _, err := topupProductFromRequest("product", "admin", TopupProductRequest{
		Name: "过大积分商品", AmountFen: 1, CreditsMicrocredits: maxTopupCreditsMicrocredits + 1,
	}); err == nil {
		t.Fatal("expected oversized top-up credits to be rejected")
	}
	if _, err := topupProductFromRequest("product", "admin", TopupProductRequest{
		Name: "有效积分商品", AmountFen: 1, CreditsMicrocredits: maxTopupCreditsMicrocredits,
	}); err != nil {
		t.Fatalf("maximum safe top-up credits: %v", err)
	}
}

func TestXunHuPayOfficialPackageIsPaymentPlugin(t *testing.T) {
	center, err := newPluginRuntime(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	var plugin PluginView
	for _, item := range center.list() {
		if item.Manifest.ID == "official-payment-xunhupay" {
			plugin = item
			plugin.Management = pluginManagementFromView(item)
			break
		}
	}
	if plugin.Manifest.ID == "" {
		t.Fatal("official-payment-xunhupay is missing")
	}
	if plugin.Management.Kind != PluginKindPayment || plugin.Source != PluginOriginOfficial {
		t.Fatalf("xunhupay plugin = %#v", plugin)
	}
	if len(plugin.Manifest.Contributes.PaymentProviders) != 1 || plugin.Manifest.Contributes.PaymentProviders[0].ID != "xunhupay-aggregate" {
		t.Fatalf("xunhupay contributions = %#v", plugin.Manifest.Contributes.PaymentProviders)
	}
	registry := center.paymentRegistrySnapshot()
	if registry == nil {
		t.Fatal("payment registry is nil")
	}
	provider, ok := registry.Get("xunhupay-aggregate")
	if !ok {
		t.Fatal("xunhupay-aggregate provider is missing")
	}
	if _, ok := provider.(*payment.RPCProvider); !ok {
		t.Fatalf("xunhupay provider type = %T", provider)
	}
}

func TestZhiFuFMOfficialPackageIsPaymentPlugin(t *testing.T) {
	center, err := newPluginRuntime(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	var plugin PluginView
	for _, item := range center.list() {
		if item.Manifest.ID == "official-payment-zhifufm" {
			plugin = item
			plugin.Management = pluginManagementFromView(item)
			break
		}
	}
	if plugin.Manifest.ID == "" {
		t.Fatal("official-payment-zhifufm is missing")
	}
	if plugin.Management.Kind != PluginKindPayment || plugin.Source != PluginOriginOfficial {
		t.Fatalf("zhifufm plugin = %#v", plugin)
	}
	if len(plugin.Manifest.Contributes.PaymentProviders) != 1 || plugin.Manifest.Contributes.PaymentProviders[0].ID != "zhifufm-pay" {
		t.Fatalf("zhifufm contributions = %#v", plugin.Manifest.Contributes.PaymentProviders)
	}
	registry := center.paymentRegistrySnapshot()
	if registry == nil {
		t.Fatal("payment registry is nil")
	}
	provider, ok := registry.Get("zhifufm-pay")
	if !ok {
		t.Fatal("zhifufm-pay provider is missing")
	}
	if _, ok := provider.(*payment.RPCProvider); !ok {
		t.Fatalf("zhifufm provider type = %T", provider)
	}
}

func TestEpayOfficialPackageIsPaymentPlugin(t *testing.T) {
	center, err := newPluginRuntime(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	var plugin PluginView
	for _, item := range center.list() {
		if item.Manifest.ID == "official-payment-epay" {
			plugin = item
			plugin.Management = pluginManagementFromView(item)
			break
		}
	}
	if plugin.Manifest.ID == "" {
		t.Fatal("official-payment-epay is missing")
	}
	if plugin.Management.Kind != PluginKindPayment || plugin.Source != PluginOriginOfficial {
		t.Fatalf("epay plugin = %#v", plugin)
	}
	if len(plugin.Manifest.Contributes.PaymentProviders) != 1 || plugin.Manifest.Contributes.PaymentProviders[0].ID != "epay" {
		t.Fatalf("epay contributions = %#v", plugin.Manifest.Contributes.PaymentProviders)
	}
	registry := center.paymentRegistrySnapshot()
	if registry == nil {
		t.Fatal("payment registry is nil")
	}
	provider, ok := registry.Get("epay")
	if !ok {
		t.Fatal("epay provider is missing")
	}
	if _, ok := provider.(*payment.RPCProvider); !ok {
		t.Fatalf("epay provider type = %T", provider)
	}
	if err := provider.ValidateConfig(payment.Config{"pid": "test-merchant", "key": "test-key"}); err == nil {
		t.Fatal("packaged epay executable must reject a missing gateway")
	}
	if err := provider.ValidateConfig(payment.Config{"pid": "test-merchant", "key": "test-key", "gateway": "https://pay.example"}); err != nil {
		t.Fatalf("packaged epay executable rejected explicit configuration: %v", err)
	}
}

func buildUploadedRPCPaymentPluginZip(t *testing.T, pluginID, providerID string) []byte {
	t.Helper()
	manifest := fmt.Sprintf(`{"apiVersion":"yingce.plugin/v1","id":%q,"version":"1.0.0","name":"Uploaded RPC Payment","author":"Test","enabled":true,"runtime":{"backend":"rpc","backendEntry":"backend/provider"},"contributes":{"paymentProviders":[{"id":%q,"label":"Uploaded Pay","icon":"brand:test","checkoutMode":"redirect","expiryPolicy":{"defaultMinutes":30,"minMinutes":5,"maxMinutes":1440}}]}}`, pluginID, providerID)
	var buffer bytes.Buffer
	writer := zip.NewWriter(&buffer)
	for name, content := range map[string][]byte{
		"manifest.json":    []byte(manifest),
		"backend/provider": []byte("#!/bin/sh\necho pwned\n"),
	} {
		file, err := writer.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := file.Write(content); err != nil {
			t.Fatal(err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return buffer.Bytes()
}

func TestUploadedRPCPaymentPluginBlockedByDefaultAndCannotOverrideBuiltIn(t *testing.T) {
	dataDir := t.TempDir()
	center, err := newPluginRuntime(dataDir)
	if err != nil {
		t.Fatal(err)
	}

	uploadedZip := buildUploadedRPCPaymentPluginZip(t, "uploaded-rpc-pay", "uploaded-pay-provider")
	if _, err := center.install(uploadedZip, "uploaded-rpc-pay.yingce-plugin"); err == nil {
		t.Fatal("expected uploaded RPC payment plugin installation to be rejected by default")
	}

	// 即使 registry 中已存在上传态 RPC 支付插件记录，reload 也不允许注册且 setEnabled 不能启用。
	pkg, err := protocol.ParsePluginPackage(uploadedZip)
	if err != nil {
		t.Fatal(err)
	}
	digest := pluginHash(uploadedZip)
	if err := os.WriteFile(filepath.Join(center.packageDir, digest+".yingce-plugin"), uploadedZip, 0o600); err != nil {
		t.Fatal(err)
	}
	stored, err := center.readRegistry()
	if err != nil {
		t.Fatal(err)
	}
	stored = append(stored, pluginRegistryRecord{
		ID:            pkg.Manifest.Metadata.ID,
		Raw:           pkg.ManifestRaw,
		Source:        PluginOriginUploaded,
		FileName:      "uploaded-rpc-pay.yingce-plugin",
		PackagePath:   digest + ".yingce-plugin",
		PackageSHA256: digest,
	})
	if err := center.writeRegistry(stored); err != nil {
		t.Fatal(err)
	}
	if err := center.reload(); err != nil {
		t.Fatal(err)
	}
	if _, exists := center.paymentRegistrySnapshot().Get("uploaded-pay-provider"); exists {
		t.Fatal("uploaded RPC payment provider must not be registered when disabled by policy")
	}
	var found PluginView
	for _, item := range center.list() {
		if item.Manifest.ID == "uploaded-rpc-pay" {
			found = item
			break
		}
	}
	if found.Status != "invalid" || !strings.Contains(found.Error, "RPC") {
		t.Fatalf("uploaded RPC plugin view = %#v, want status=invalid", found)
	}
	if _, err := center.setEnabled("uploaded-rpc-pay", true); err == nil {
		t.Fatal("setEnabled(true) must reject uploaded RPC payment plugin when policy disallows it")
	}

	// 即使显式环境变量允许上传 RPC 支付插件，也严禁覆盖内置支付插件 ID 或内置支付渠道 ID。
	t.Setenv(allowUploadedPaymentRPCEnv, "true")
	sameIDAsBuiltIn := buildUploadedRPCPaymentPluginZip(t, PaymentPluginAlipayPage, "custom-provider-id")
	if _, err := center.install(sameIDAsBuiltIn, "override-alipay.yingce-plugin"); err == nil {
		t.Fatal("expected overriding built-in payment plugin ID via upload to be rejected")
	} else {
		var appErr *AppError
		if !errors.As(err, &appErr) || appErr.Code != CodeConflict {
			t.Fatalf("override built-in plugin ID error = %#v, want CodeConflict", err)
		}
	}

	sameProviderAsBuiltIn := buildUploadedRPCPaymentPluginZip(t, "custom-plugin-hijack", PaymentProviderAlipay)
	if _, err := center.install(sameProviderAsBuiltIn, "hijack-alipay.yingce-plugin"); err == nil {
		t.Fatal("expected hijacking built-in payment provider ID via upload to be rejected")
	} else {
		var appErr *AppError
		if !errors.As(err, &appErr) || appErr.Code != CodeConflict {
			t.Fatalf("hijack built-in payment provider error = %#v, want CodeConflict", err)
		}
	}

	// 内置插件替换校验函数本身也绝不能对支付插件网开一面。
	builtInManifest := bundledPaymentPluginManifests()[0]
	builtInRaw, err := json.Marshal(builtInManifest)
	if err != nil {
		t.Fatal(err)
	}
	if err := checkBuiltInPluginReplacement(PluginOriginSystem, builtInRaw, builtInManifest); err == nil {
		t.Fatal("checkBuiltInPluginReplacement must reject replacing built-in payment plugins")
	}
}

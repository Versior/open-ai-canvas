package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"yingce/backend/internal/model"
	"yingce/backend/internal/protocol"
	"yingce/backend/internal/providercatalog"
)

// Real save, bulk-edit, import and catalog paths; the registry and the SQLite
// database are isolated. Neither the setup nor an assertion calls a provider.
func strictRegionTestRegistry(t *testing.T) (*protocol.Registry, string, string) {
	t.Helper()
	registry, _ := protocol.NewRegistry()
	first, second := strings.Repeat("1", 64), strings.Repeat("2", 64)
	for _, id := range []string{"region-a", "region-b"} {
		adapter, err := protocol.LoadManifest([]byte(fmt.Sprintf(`{"apiVersion":"yingce.plugin/v1","id":%[1]q,"version":"1.0.0","name":"Fixture","author":"Test","documentation":"# Fixture","contributes":{"providers":[{"id":%[1]q,"label":"Fixture","capabilities":["image"],"scopes":["admin.system-channel","canvas"],"create":{"method":"POST","path":"/images"},"response":{"resultKind":"image","resultPaths":["url"]}}]}}`, id)))
		if err != nil {
			t.Fatal(err)
		}
		if err := registry.Register(adapter); err != nil {
			t.Fatal(err)
		}
		for i, digest := range []string{first, second} {
			if err := registry.RegisterRelease(id, fmt.Sprintf("%d.0.0", i+1), digest, i == 1, true, []protocol.Adapter{adapter}, nil); err != nil {
				t.Fatal(err)
			}
		}
	}
	return registry, first, second
}

func strictRegionTestRequest(key, digest string) ChannelModelRequest {
	cfg := &ModelCapabilityConfig{Version: 1, Image: DefaultImageCapabilityConfig("region-a", key)}
	cfg.Image.Size = ImageSizeConfig{Parameter: "size", Values: []string{"1024x1024"}, Default: "1024x1024"}
	cfg.Image.References.StrictRegionVerified = true
	return ChannelModelRequest{ModelKey: key, ProviderModelKey: key, Protocol: "region-a", ProtocolRelease: digest, Capability: "image", CapabilityConfig: cfg, BillingMode: "fixed_request", PriceConfigured: true, UnitPriceMicrocredits: 1}
}

func TestStrictRegionChannelBinding(t *testing.T) {
	s, db, admin := seedBatchUpdates(t)
	registry, first, second := strictRegionTestRegistry(t)
	s.pluginRuntime = &pluginRuntime{registry: registry}
	request := func(key string) ChannelModelRequest { return strictRegionTestRequest(key, first) }
	save := func(t *testing.T, item *model.ChannelModel, req ChannelModelRequest) *model.ChannelModel {
		t.Helper()
		id := ""
		if item != nil {
			id, req.ExpectedUpdatedAt, req.ExpectedPriceVersion = item.ID, item.UpdatedAt, item.PriceVersion
		}
		row, err := s.SaveAdminChannelModel(admin, "channel", id, req)
		if err != nil {
			t.Fatal(err)
		}
		return row
	}
	assertState := func(t *testing.T, item *model.ChannelModel, want bool) {
		t.Helper()
		row, err := s.repo.ChannelModelByID(item.ChannelID, item.ID)
		if err != nil {
			t.Fatal(err)
		}
		cfg, err := DecodeModelCapabilityConfig(row.CapabilityConfigJSON)
		if err != nil || cfg == nil || cfg.Image == nil {
			t.Fatalf("missing stored image profile: %v", err)
		}
		spec, err := CapabilitySpecFromModelCapabilityConfig(cfg, "image")
		if err != nil || !cfg.Image.References.MaskSupported || cfg.Image.References.StrictRegionVerified != want || (spec.Inputs["strictmask"].Max == 1) != want {
			t.Errorf("stored verification=%v, routed strictmask=%d; want %v, mask support retained (err=%v)", cfg.Image.References.StrictRegionVerified, spec.Inputs["strictmask"].Max, want, err)
		}
	}
	for _, mode := range []string{"new", "metadata", "revoke", "single-protocol", "single-release", "single-upstream", "bulk-protocol", "bulk-contract", "bulk-release", "bulk-template", "copy", "similar-import", "file-import", "export", "catalog"} {
		t.Run(mode, func(t *testing.T) {
			req := request("sample-" + mode)
			row := save(t, nil, req)
			if mode == "new" {
				assertState(t, row, false)
				return
			}
			if mode != "bulk-template" && mode != "file-import" {
				row = save(t, row, request(req.ModelKey)) // administrator accepts this exact saved binding
				assertState(t, row, true)
			} else {
				req.CapabilityConfig.Image.References.StrictRegionVerified = false
				row = save(t, row, req)
				req = request(req.ModelKey)
			}
			switch mode {
			case "metadata", "revoke", "single-protocol", "single-release", "single-upstream":
				switch mode {
				case "metadata":
					req.Description = "仅修改备注"
				case "revoke":
					req.CapabilityConfig.Image.References.StrictRegionVerified = false
				case "single-protocol":
					req.Protocol = "region-b"
				case "single-release":
					req.ProtocolRelease = second
				case "single-upstream":
					req.ProviderModelKey += "-variant"
				}
				assertState(t, save(t, row, req), mode == "metadata")
			case "bulk-protocol":
				if _, err := s.UpdateAdminChannelModelsProtocol(admin, "channel", []string{row.ID}, "region-b"); err != nil {
					t.Fatal(err)
				}
				assertState(t, row, false)
			case "bulk-contract", "bulk-release", "bulk-template":
				var change BatchChannelModelChanges
				switch mode {
				case "bulk-contract":
					change.Protocol = batchText("region-b")
				case "bulk-release":
					change.ProtocolRelease = &second
				case "bulk-template":
					change.CapabilityTemplate = &BatchModelCapabilityTemplate{CapabilityConfig: req.CapabilityConfig}
				}
				if _, err := s.BatchUpdateAdminChannelModels(admin, "channel", []BatchChannelModelUpdate{batchRequest(t, s, row.ID, change)}); err != nil {
					t.Fatal(err)
				}
				assertState(t, row, false)
			case "copy":
				ch, err := s.DuplicateSystemChannel(admin, "channel")
				if err != nil {
					t.Fatal(err)
				}
				copy, err := s.repo.ChannelModelByKeyIncludingDisabled(ch.ID, row.ModelKey)
				if err != nil {
					t.Fatal(err)
				}
				assertState(t, copy, false)
				assertState(t, row, true)
			case "similar-import":
				key := strings.ReplaceAll(row.ModelKey, "-", "_")
				allowLoopbackProviderTest(t)
				catalog := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { fmt.Fprintf(w, `{"data":[{"id":%q}]}`, key) }))
				defer catalog.Close()
				if err := db.Model(&model.ModelChannel{}).Where("id = ?", "channel").Updates(map[string]any{"base_url": catalog.URL, "api_format": "openai", "api_key": "fixture"}).Error; err != nil {
					t.Fatal(err)
				}
				if result, err := s.ImportAdminChannelModels(t.Context(), admin, "channel", []string{key}); err != nil || result.Added != 1 {
					t.Fatalf("import fixture: %v, %v", result, err)
				}
				copy, err := s.repo.ChannelModelByKeyIncludingDisabled("channel", key)
				if err != nil {
					t.Fatal(err)
				}
				assertState(t, copy, false)
			case "file-import":
				if err := s.importChannelModel(admin, "channel", SystemChannelExportModel{ChannelModelRequest: req}); err != nil {
					t.Fatal(err)
				}
				assertState(t, row, false)
			case "export":
				exported, err := exportChannelModel(*row)
				if err != nil || exported.CapabilityConfig.Image.References.StrictRegionVerified {
					t.Fatalf("export contains local acceptance: %v", err)
				}
			case "catalog":
				cfg, err := catalogCapabilityConfig(providercatalog.Model{Capability: "image", CapabilityConfig: []byte(row.CapabilityConfigJSON)}, req.Protocol)
				if err != nil || cfg.Image.References.StrictRegionVerified {
					t.Fatalf("catalog supplied local acceptance: %v", err)
				}
			}
		})
	}
}

func TestStrictRegionConnectionAndSKUBinding(t *testing.T) {
	registry, digest, _ := strictRegionTestRegistry(t)
	for _, change := range []string{"channel-address", "channel-key", "channel-secret", "channel-headers", "channel-proxy", "website-address", "website-name", "channel-name", "tier-same", "tier-other", "disabled-tier", "unverified-open-editor"} {
		t.Run(change, func(t *testing.T) {
			allowLoopbackProviderTest(t)
			s, _, admin := seedBatchUpdates(t)
			s.pluginRuntime = &pluginRuntime{registry: registry}
			siteReq := ChannelWebsiteRequest{Name: "Fixture", BaseURL: "http://127.0.0.1:18486/v1", APIFormat: "openai"}
			site, err := s.SaveAdminChannelWebsite(admin, "", siteReq)
			if err != nil {
				t.Fatal(err)
			}
			ch, err := s.CreateSystemChannel(admin, ChannelRequest{WebsiteID: site.ID, Name: "Fixture", APIKey: "fixture", Enabled: batchBool(true)})
			if err != nil {
				t.Fatal(err)
			}
			req := strictRegionTestRequest("fixture-image", digest)
			row, err := s.SaveAdminChannelModel(admin, ch.ID, "", req)
			if err != nil {
				t.Fatal(err)
			}
			req.ExpectedUpdatedAt, req.ExpectedPriceVersion = row.UpdatedAt, row.PriceVersion
			if change != "unverified-open-editor" {
				row, err = s.SaveAdminChannelModel(admin, ch.ID, row.ID, req)
				if err != nil {
					t.Fatal(err)
				}
				req.ExpectedUpdatedAt, req.ExpectedPriceVersion = row.UpdatedAt, row.PriceVersion
			}
			input := func() map[string]any {
				return map[string]any{"mode": "image", "prompt": "fixture", "referenceImages": []any{map[string]any{}}, "mask": map[string]any{}, "metadata": map[string]any{"edit": strictRegionEdit}, "config": map[string]any{"channelId": ch.ID, "model": req.ModelKey}}
			}
			assertCatalogAndAdmission := func(want bool) {
				t.Helper()
				fresh, err := s.repo.ChannelModelByID(ch.ID, row.ID)
				if err != nil {
					t.Fatal(err)
				}
				public, err := s.sanitizeChannelModel(fresh)
				if err != nil {
					t.Fatal(err)
				}
				refs := public.CapabilityConfig["image"].(map[string]any)["references"].(map[string]any)
				flag, _ := refs["strictRegionVerified"].(bool)
				if flag != want || !public.Available {
					t.Errorf("catalog verified=%t, available=%t; want %t, true", flag, public.Available, want)
				}
				access := &userGroupAccess{group: &resolvedUserGroup{channels: map[string]bool{ch.ID: true}}}
				resolved, err := s.resolveSystemChannelModelSelection(access, input(), "canvas_image", "image")
				if err == nil {
					err = s.ValidateTaskCapability(resolved)
				}
				if (err == nil) != want {
					t.Errorf("strict task admission err=%v; want allowed=%t", err, want)
				}
				ordinary := input()
				delete(ordinary, "metadata")
				if _, err := s.resolveSystemChannelModelSelection(access, ordinary, "canvas_image", "image"); err != nil {
					t.Fatalf("ordinary image selection was broken: %v", err)
				}
			}
			assertCatalogAndAdmission(change != "unverified-open-editor")
			var snapshot string
			var selectedInput map[string]any
			if change != "unverified-open-editor" {
				access := &userGroupAccess{group: &resolvedUserGroup{channels: map[string]bool{ch.ID: true}}}
				selectedInput, err = s.resolveSystemChannelModelSelection(access, input(), "canvas_image", "image")
				if err == nil {
					snapshot, err = s.captureTaskProtocolBinding(selectedInput, row)
				}
				if err != nil || snapshot == "" {
					t.Fatalf("capture accepted binding: %v", err)
				}
			}
			channel, err := s.repo.AdminSystemChannel(ch.ID)
			if err != nil {
				t.Fatal(err)
			}
			edit := ChannelRequest{ExpectedUpdatedAt: channel.UpdatedAt}
			want := false
			switch change {
			case "channel-address":
				edit.BaseURL = siteReq.BaseURL + "/other"
			case "channel-key", "unverified-open-editor":
				edit.APIKey = "new-fixture"
			case "channel-secret":
				edit.SecretKey = "new-fixture"
			case "channel-headers":
				edit.Headers = []OutboundHeader{{Name: "X-Fixture", Value: "other"}}
			case "channel-proxy":
				edit.ProxyURL = batchText("http://127.0.0.1:18487")
			case "channel-name":
				edit.Name, want = "Renamed", true
			case "website-address", "website-name":
				siteReq.ExpectedUpdatedAt = site.UpdatedAt
				if change == "website-name" {
					siteReq.Name, want = "Renamed", true
				} else {
					siteReq.BaseURL += "/other"
				}
				_, err = s.SaveAdminChannelWebsite(admin, site.ID, siteReq)
			case "tier-same", "tier-other", "disabled-tier":
				base := ChannelModelPriceTierRequest{Resolution: "*", ProviderModelKey: req.ModelKey, BillingMode: "fixed_request", PriceConfigured: true, Enabled: batchBool(true), UnitPriceMicrocredits: 1}
				req.PriceTiers = []ChannelModelPriceTierRequest{base}
				if change == "tier-other" {
					req.PriceTiers[0].ProviderModelKey += "-other"
				} else {
					want = true
				}
				if change == "disabled-tier" {
					base.Selector = map[string]string{"size": "1024x1024"}
					base.Enabled = batchBool(false)
					base.ProviderModelKey += "-other"
					req.PriceTiers = append(req.PriceTiers, base)
				}
				_, err = s.SaveAdminChannelModel(admin, ch.ID, row.ID, req)
			}
			if strings.HasPrefix(change, "channel-") || change == "unverified-open-editor" {
				_, err = s.UpdateSystemChannel(admin, ch.ID, edit)
			}
			if err != nil {
				t.Fatal(err)
			}
			assertCatalogAndAdmission(want)
			if snapshot != "" && !want {
				if _, err := s.captureTaskProtocolBinding(selectedInput, row); err == nil {
					t.Error("cached route captured a superseded acceptance")
				}
				if _, err := s.resolveProviderConfig(providerConfig{ChannelID: ch.ID, ChannelModelKey: req.ModelKey}, &model.Task{ProtocolBindingJSON: snapshot}); err == nil {
					t.Error("pending strict task dispatched using superseded acceptance")
				}
				if change == "tier-other" {
					// Before strictRegion was captured, an image task had an ordinary-looking binding.
					var legacy map[string]any
					if err := json.Unmarshal([]byte(snapshot), &legacy); err != nil {
						t.Fatal(err)
					}
					delete(legacy, "strictRegion")
					binding, _ := json.Marshal(legacy)
					raw, _ := json.Marshal(selectedInput)
					task := model.Task{ProtocolBindingJSON: string(binding), InputJSON: string(raw)}
					ctx := context.WithValue(context.Background(), mediaExecutionTaskKey{}, task)
					if _, err := s.processCanvasGenerationTask(ctx, "fixture", "", "canvas_image", "fixture", string(raw)); err == nil || !strings.Contains(err.Error(), "缺少严格局改验收绑定") {
						t.Errorf("legacy strict dispatch was not stopped at the binding gate: %v", err)
					}
				}
			}
			if (strings.HasPrefix(change, "channel-") || strings.HasPrefix(change, "website-") || change == "unverified-open-editor") && !want {
				if _, err := s.SaveAdminChannelModel(admin, ch.ID, row.ID, req); err == nil {
					t.Error("editor opened on the previous connection could record acceptance")
				}
			}
		})
	}
}

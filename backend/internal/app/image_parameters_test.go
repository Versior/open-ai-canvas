package app

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"yingce/backend/internal/model"
	"yingce/backend/internal/protocol"
)

func imageParameterTestAdapter(t *testing.T, packageID, providerID string) protocol.Adapter {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "plugin-packages", packageID+".yingce-plugin"))
	if err != nil {
		t.Fatal(err)
	}
	pkg, err := protocol.ParsePluginPackage(data)
	if err != nil {
		t.Fatal(err)
	}
	adapters, err := protocol.LoadInstalledProviders(pkg.ManifestRaw, nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, a := range adapters {
		if a.Metadata().ID == providerID {
			return a
		}
	}
	t.Fatal("provider missing")
	return nil
}

// 插件声明大写档位时，小写输入也应通过，并在服务端与价格档里回填声明写法。
func TestImageParameterResolutionCanonicalizesDeclaredCasing(t *testing.T) {
	parameters := []protocol.ImageParameter{{Name: "imageResolution", Label: "分辨率", Type: "string", Values: []any{"1K", "2K", "4K"}, Default: "1K", Pricing: true}}
	resolved, err := resolveImageParameterValues(parameters, map[string]any{"imageResolution": "2k"})
	if err != nil {
		t.Fatal(err)
	}
	if resolved["imageResolution"] != "2K" {
		t.Fatalf("resolved value = %#v, want declared 2K", resolved["imageResolution"])
	}
	config := providerConfig{ImageResolution: "4k"}
	if err := applyImageParameterValues(&config, &ImageCapabilityConfig{Parameters: parameters}); err != nil {
		t.Fatal(err)
	}
	if config.ImageResolution != "4K" || config.ImageParameters["imageResolution"] != "4K" {
		t.Fatalf("outbound config kept lowercase: %+v", config)
	}
	selector := map[string]string{"imageResolution": "2k"}
	if err := validateImageParameterPriceSelector(parameters, selector); err != nil {
		t.Fatal(err)
	}
	if selector["imageResolution"] != "2K" {
		t.Fatalf("price selector kept lowercase: %v", selector)
	}
}

func TestImageParameterRatioUsesDeclaredPixelPreset(t *testing.T) {
	profile := DefaultModelCapabilityConfigForModel("openai-image", "GPT Image 2.5")
	profile.Image.Parameters = []protocol.ImageParameter{{
		Name: "size", Label: "画幅 / 尺寸", Type: "string",
		Values: []any{"auto", "1824x1024", "1024x1824", "1024x1024"}, Default: "1824x1024",
		Binding: "aspectRatio", Encoding: "pixels", Pricing: true,
	}}
	profile.Image.Size = ImageSizeConfig{
		Parameter: "size", Values: []string{"auto", "1824x1024", "1024x1824", "1024x1024"}, Default: "1824x1024",
		Presets: []ImageSizePreset{
			{Tier: "1k", Ratio: "16:9", Size: "1824x1024"},
			{Tier: "1k", Ratio: "9:16", Size: "1024x1824"},
			{Tier: "1k", Ratio: "1:1", Size: "1024x1024"},
		},
	}
	if got := imageSizeValueForDeclaredPreset(profile.Image, "16:9", ""); got != "1824x1024" {
		t.Fatalf("ratio was not encoded by the declared preset: %q", got)
	}
	if got := imageSizeValueForDeclaredPreset(profile.Image, "1024x1824", ""); got != "1024x1824" {
		t.Fatalf("pixel preset was not preserved: %q", got)
	}
	values := map[string]any{"size": imageSizeValueForDeclaredPreset(profile.Image, "16:9", "")}
	if _, err := resolveImageParameterValues(profile.Image.Parameters, values); err != nil {
		t.Fatalf("encoded preset was rejected by image parameter admission: %v", err)
	}
	if _, err := resolveImageParameterValues(profile.Image.Parameters, map[string]any{"size": "16:9"}); err == nil || !strings.Contains(err.Error(), "支持值") || !strings.Contains(err.Error(), "imageSize.presets") {
		t.Fatalf("unsupported ratio error lacks actionable correction guidance: %v", err)
	}
}

func TestImageParametersCustomValuesPersistAndReachProvider(t *testing.T) {
	svc, db := newChannelModelTestService(t)
	admin := &model.User{ID: "admin", Role: model.UserRoleAdmin}
	channel := model.ModelChannel{ID: "custom-parameters", UserID: admin.ID, Scope: model.ChannelScopeSystem, Name: "Test", APIFormat: "openai", ModelsJSON: `[]`}
	if err := db.Create(&channel).Error; err != nil {
		t.Fatal(err)
	}
	profile := DefaultModelCapabilityConfigForModel("gemini-image", "custom-image")
	adapterMetadata := imageParameterTestAdapter(t, "google-gemini-image", "gemini-image").Metadata()
	if err := resolveImageCapabilityParameters(profile.Image, adapterMetadata.ImageParameters, "custom-image", adapterMetadata.Create); err != nil {
		t.Fatal(err)
	}
	for i := range profile.Image.Parameters {
		field := &profile.Image.Parameters[i]
		enabled := true
		if field.Name == "imageResolution" {
			field.Values, field.Default = []any{"8k"}, "8k"
			field.Enabled = &enabled
		}
		if field.Name == "size" {
			field.Values, field.Default = []any{"17:11"}, "17:11"
			field.Enabled = &enabled
		}
	}
	profile.Image.Size.Presets = nil
	saved, err := svc.SaveAdminChannelModel(admin, channel.ID, "", ChannelModelRequest{ModelKey: "custom-image", Capability: "image", Protocol: "gemini-image", CapabilityConfig: profile, PriceTiers: []ChannelModelPriceTierRequest{{BillingMode: "fixed_request", UnitPriceMicrocredits: 123, PriceConfigured: true}}})
	if err != nil {
		t.Fatal(err)
	}
	stored, err := svc.repo.ChannelModelByID(channel.ID, saved.ID)
	if err != nil {
		t.Fatal(err)
	}
	reopened, err := normalizedChannelModelCapability(stored, svc.protocolRegistry())
	if err != nil {
		t.Fatal(err)
	}
	if reopened.Image.Resolution.Default != "8k" || reopened.Image.Size.Default != "17:11" {
		t.Fatal("custom specification lost after persistence")
	}
	input := canvasGenerationInput{Mode: "image", Config: providerConfig{Model: "custom-image", InterfaceType: "gemini-image", ImageParameters: map[string]any{"imageResolution": "8k", "size": "17:11"}}, ImageCapability: reopened.Image}
	if err := applyImageParameterValues(&input.Config, reopened.Image); err != nil {
		t.Fatal(err)
	}
	adapter := imageParameterTestAdapter(t, "google-gemini-image", "gemini-image")
	spec, err := adapter.BuildCreate(context.Background(), protocol.RequestContext{Request: protocolRequestFromInput(input)})
	if err != nil {
		t.Fatal(err)
	}
	body, _ := json.Marshal(spec.Body)
	if !strings.Contains(string(body), `"8K"`) || !strings.Contains(string(body), `"17:11"`) {
		t.Fatalf("custom specification missing from provider body: %s", body)
	}
}

func TestImageParametersResolutionOnlyAndLogicalReconciliation(t *testing.T) {
	a := imageParameterTestAdapter(t, "google-gemini-image", "gemini-image")
	registry, err := protocol.NewRegistry(a)
	if err != nil {
		t.Fatal(err)
	}
	config := DefaultModelCapabilityConfigForModel("gemini-image", "arbitrary-model")
	config.Image.Quality = ImageQualityConfig{Supported: true, Values: []string{"2k"}, Default: "2k"}
	config.Image.Size.Presets = nil
	resolved, err := NormalizeModelCapabilityConfigForModel("image", "gemini-image", "arbitrary-model", config, registry)
	if err != nil {
		t.Fatal(err)
	}
	if resolved.Image.Quality.Supported || !resolved.Image.Resolution.Supported || resolved.Image.Resolution.Default != "2k" {
		t.Fatalf("resolution contract = %#v", resolved.Image)
	}
	if config.Image.Parameters != nil || !config.Image.Quality.Supported {
		t.Fatal("resolving a channel model changed the shared image template")
	}
	route, err := CapabilitySpecFromModelCapabilityConfig(resolved, "image")
	if err != nil {
		t.Fatal(err)
	}
	old := CapabilitySpec{Version: 1, Capability: "image", Options: map[string]OptionConstraint{"quality": {Values: []any{"2k"}}}}
	current := capabilitySpecWithRoutePresets(old, []CapabilitySpec{route})
	if _, exists := current.Options["quality"]; exists {
		t.Fatal("stale quality leaked into public model")
	}
	if _, exists := current.Options["imageResolution"]; !exists {
		t.Fatal("resolution lost")
	}
	defaults, err := decodeLogicalDefaults(`{"quality":"2k"}`, current)
	if err != nil || defaults["imageResolution"] != "2k" || defaults["quality"] != nil {
		t.Fatalf("defaults = %#v, err=%v", defaults, err)
	}
}

func TestImageParametersAdmissionPricingAndProviderUseSameValues(t *testing.T) {
	minimum, maximum := 0.0, 100.0
	parameters := []protocol.ImageParameter{
		{Name: "imageResolution", Label: "Resolution", Type: "string", Values: []any{"small", "large"}, Default: "small", Pricing: true, Binding: "resolution"},
		{Name: "novelAmount", Label: "Novel amount", Type: "number", Min: &minimum, Max: &maximum, Default: 0, Binding: "providerOptions.example.amount"},
		{Name: "rawMode", Label: "Raw mode", Type: "boolean", Default: false, Binding: "providerOptions.example.raw"},
	}
	profile := DefaultModelCapabilityConfigForModel("example", "model")
	profile.Image.Parameters = parameters
	profile.Image.Size = ImageSizeConfig{Parameter: "none", Default: "auto"}
	projectImageParameters(profile.Image)
	spec, err := CapabilitySpecFromModelCapabilityConfig(profile, "image")
	if err != nil {
		t.Fatal(err)
	}
	intent := ModelRequestIntent{Capability: "image", Options: map[string]any{"imageResolution": "large", "novelAmount": float64(0), "rawMode": false}}
	if match := MatchCapability(spec, intent); !match.Matched {
		t.Fatal(match.Reasons)
	}
	for _, invalid := range []map[string]any{{"novelAmount": 101}, {"quality": "4k"}, {"rawMode": 0}} {
		if _, err := resolveImageParameterValues(parameters, invalid); err == nil {
			t.Fatalf("invalid values accepted: %#v", invalid)
		}
	}
	if err := validateImageParameterPriceSelector(parameters, map[string]string{"novelAmount": "1"}); err == nil {
		t.Fatal("nonpricing parameter accepted for billing")
	}
	if err := validateImageParameterPriceSelector(parameters, map[string]string{"imageResolution": "large"}); err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(profile)
	cm := model.ChannelModel{Capability: "image", Protocol: "example", CapabilityConfigJSON: string(raw), PriceTiers: []model.ChannelModelPriceTier{newSelectionPriceTier("large", `{"imageResolution":"large"}`, "model", "fixed_request")}}
	if tier := channelModelPriceTierForIntent(cm, intent); tier == nil || tier.ID != "large" {
		t.Fatal("typed intent failed price matching")
	}
	request := protocolRequestFromInput(canvasGenerationInput{Mode: "image", Config: providerConfig{Model: "model", InterfaceType: "example", ImageParameters: intent.Options}, Metadata: map[string]any{"providerOptions": map[string]any{"example": map[string]any{"amount": 999}}}})
	request, err = protocol.ApplyImageParameters(request, parameters)
	if err != nil {
		t.Fatal(err)
	}
	if request.Resolution != "large" || request.ProviderOptions["example"]["amount"] != float64(0) || request.ProviderOptions["example"]["raw"] != false {
		t.Fatalf("provider request drifted: %#v", request)
	}
}

func TestImageParametersPublicIntentDoesNotOverwriteEncodedPixelSize(t *testing.T) {
	adapter := imageParameterTestAdapter(t, "openai-images", "openai-image")
	request := protocolRequestFromInput(canvasGenerationInput{Mode: "image", Config: providerConfig{
		Model: "arbitrary-model", InterfaceType: "openai-image", Size: "2496x1664", ImageResolution: "2k", Quality: "max",
		ImageParameters: map[string]any{"size": "3:2", "imageResolution": "2k", "quality": "max"},
	}})
	spec, err := adapter.BuildCreate(context.Background(), protocol.RequestContext{Request: request})
	if err != nil {
		t.Fatal(err)
	}
	body, ok := spec.Body.(map[string]any)
	if !ok {
		encoded, _ := json.Marshal(spec.Body)
		_ = json.Unmarshal(encoded, &body)
	}
	if body["size"] != "2496x1664" || body["quality"] != "max" || body["resolution"] != nil {
		t.Fatalf("encoded request = %#v", body)
	}
}

func TestImageParametersLegacyChannelUsesLiveContractForRouteAndBilling(t *testing.T) {
	profile := DefaultModelCapabilityConfigForModel("gemini-image", "opaque-model")
	profile.Image.Quality = ImageQualityConfig{Supported: true, Values: []string{"2k"}, Default: "2k"}
	profile.Image.Resolution = ImageResolutionConfig{}
	svc, db, _, channelModel := createSystemChannelSelectionFixture(t, "image", model.ChannelInterfaceGeminiImage, profile, []model.ChannelModelPriceTier{
		newSelectionPriceTier("resolution", `{"imageResolution":"2k"}`, "opaque-model", "fixed_request"),
	})
	if err := db.AutoMigrate(&model.SystemSetting{}); err != nil {
		t.Fatal(err)
	}
	stored, err := svc.repo.ChannelModel(channelModel.ID)
	if err != nil {
		t.Fatal(err)
	}
	spec, err := channelModelCapabilitySpec(*stored, svc.protocolRegistry())
	if err != nil {
		t.Fatal(err)
	}
	if imagePriceParametersForChannel(*stored) != nil {
		t.Fatal("fixture must retain legacy persisted config")
	}
	svc.routeCatalogTTL = time.Hour
	svc.routeCatalog = &routeCatalogSnapshot{LoadedAt: time.Now(), Models: map[string]cachedLogicalModel{
		"logical": {Model: model.LogicalModel{ID: "logical", Capability: "image", PricePolicy: "channel"}, ProductSpec: spec, Defaults: imageParameterDefaults(spec.ImageParameters), Routes: []cachedLogicalRoute{
			{Route: model.LogicalModelRoute{ID: "route", Enabled: true, Weight: 1}, CapabilitySpec: spec, ChannelModel: *stored},
		}},
	}}
	routed, err := svc.ResolveLogicalModel(nil, "logical", ModelRequestIntent{Capability: "image", Options: map[string]any{"imageResolution": "2k"}})
	if err != nil {
		t.Fatal(err)
	}
	input := applyRoutedProviderSelection(map[string]any{"mode": "image", "config": map[string]any{"quality": "stale", "transparentBackground": "true"}}, routed)
	if err := svc.ValidateTaskCapability(input); err != nil {
		t.Fatal(err)
	}
	config := input["config"].(map[string]any)
	parameters := config["imageParameters"].(map[string]any)
	if parameters["imageResolution"] != "2k" || parameters["quality"] != nil || config["quality"] != "" {
		t.Fatalf("execution projection = %#v", config)
	}
	tier, err := svc.channelModelPriceTierForBilling(*stored, "resolution", "image", routed.Intent)
	if err != nil || tier == nil || tier.ID != routed.PriceTier.ID {
		t.Fatalf("billing projection = %#v, %v", tier, err)
	}
	quote, err := svc.QuoteLogicalModel(testGroupUserID(svc), "logical", ModelRequestIntent{Capability: "image", Options: map[string]any{"imageResolution": "2k"}})
	if err != nil || quote == nil || quote.AmountMicrocredits != tier.UnitPriceMicrocredits {
		t.Fatalf("quote drift: %#v, %v", quote, err)
	}
	if _, err := svc.channelModelPriceTierForBilling(*stored, "resolution", "image", ModelRequestIntent{Capability: "image", Options: map[string]any{"imageResolution": "4k"}}); err == nil {
		t.Fatal("mismatched billing parameters accepted")
	}
}

func TestImageParametersCustomChannelRejectsForgedOrOutOfRangeValues(t *testing.T) {
	profile := DefaultModelCapabilityConfigForModel("gemini-image", "opaque-model")
	enabled, minimum, maximum := true, 0.0, 2.0
	profile.Image.Parameters = []protocol.ImageParameter{{Name: "temperature", Enabled: &enabled, Min: &minimum, Max: &maximum}}
	svc := &Service{}
	for _, values := range []map[string]any{{"temperature": 3}, {"providerSecret": "value"}, {"temperature": []any{1}}} {
		input := map[string]any{"mode": "image", "config": map[string]any{"interfaceType": "gemini-image", "model": "opaque-model", "capabilityConfig": profile, "imageParameters": values}}
		if err := svc.ValidateTaskCapability(input); err == nil {
			t.Fatalf("invalid values accepted: %#v", values)
		}
	}
}

func TestImageParametersDeclaredResolutionNamesAndPixelsAreNotFixedTiers(t *testing.T) {
	profile := DefaultModelCapabilityConfigForModel("opaque-provider", "opaque-model")
	profile.Image.Parameters = []protocol.ImageParameter{
		{Name: "size", Label: "Frame", Type: "string", Values: []any{"2:1"}, Default: "2:1", Binding: "aspectRatio", Encoding: "pixels"},
		{Name: "imageResolution", Label: "Resolution", Type: "string", Values: []any{"panorama"}, Default: "panorama", Binding: "resolution"},
	}
	profile.Image.Size.Presets = []ImageSizePreset{{Tier: "panorama", Ratio: "2:1", Width: 8192, Height: 4096, Size: "8192x4096"}}
	projectImageParameters(profile.Image)
	if err := validateImageCapabilityConfig(profile.Image); err != nil {
		t.Fatal(err)
	}
	config := providerConfig{InterfaceType: "opaque-provider", ImageParameters: map[string]any{"size": "2:1", "imageResolution": "panorama"}}
	if err := applyImageParameterValues(&config, profile.Image); err != nil {
		t.Fatal(err)
	}
	if config.Size != "8192x4096" || config.ImageParameters["size"] != "2:1" {
		t.Fatalf("pixel mapping = %#v", config)
	}
}

func TestImageParametersSaveDifferentRatiosPerResolution(t *testing.T) {
	profile := DefaultModelCapabilityConfigForModel("opaque-provider", "opaque-model")
	profile.Image.Parameters = []protocol.ImageParameter{
		{Name: "size", Label: "Frame", Type: "string", Values: []any{"1:1", "16:9"}, Default: "1:1", Binding: "aspectRatio", Encoding: "pixels"},
		{Name: "imageResolution", Label: "Resolution", Type: "string", Values: []any{"1k", "2k"}, Default: "1k", Binding: "resolution"},
	}
	profile.Image.Size.Presets = []ImageSizePreset{
		{Tier: "1k", Ratio: "1:1", Width: 1024, Height: 1024, Size: "1024x1024"},
		{Tier: "2k", Ratio: "16:9", Width: 2560, Height: 1440, Size: "2560x1440"},
	}
	projectImageParameters(profile.Image)
	if err := validateImageSizePresetRequirement("image", "opaque-provider", profile); err != nil {
		t.Fatal(err)
	}
	if err := validateImagePresetSelection(profile.Image, "2k", "1:1"); err == nil {
		t.Fatal("unsupported combination accepted")
	}
	if got := resolveImageTaskSize(profile.Image, "opaque-provider", "16:9", "2k"); got != "2560x1440" {
		t.Fatal(got)
	}
	profile.Image.Size.Presets = profile.Image.Size.Presets[:1]
	if err := validateImageSizePresetRequirement("image", "opaque-provider", profile); err == nil {
		t.Fatal("unmapped ratio accepted")
	}
}

func TestSaveImageChannelModelSizeContract(t *testing.T) {
	svc, db := newChannelModelTestService(t)
	admin := &model.User{ID: "admin", Role: model.UserRoleAdmin}
	channel := model.ModelChannel{ID: "size-contract", UserID: admin.ID, Scope: model.ChannelScopeSystem, Name: "Test", APIFormat: "openai", ModelsJSON: `[]`}
	if err := db.Create(&channel).Error; err != nil {
		t.Fatal(err)
	}
	for _, mappedTier := range []string{"1K", "Wide"} {
		t.Run(mappedTier, func(t *testing.T) {
			key := "mixed-" + strings.ToLower(mappedTier)
			profile := DefaultModelCapabilityConfigForModel("openai-image", key)
			profile.Image.Parameters = []protocol.ImageParameter{
				{Name: "size", Type: "string", Values: []any{"16:9", "1920x1080"}, Default: "1920x1080", Encoding: "pixels"},
				{Name: "imageResolution", Type: "string", Values: []any{mappedTier, "2K"}, Default: "2K"},
			}
			profile.Image.Size.Presets = []ImageSizePreset{{Tier: strings.ToUpper(mappedTier), Ratio: "16:9", Width: 1824, Height: 1024, Size: "1824x1024"}}
			req := ChannelModelRequest{ModelKey: key, Capability: "image", Protocol: "openai-image", CapabilityConfig: profile, PriceTiers: []ChannelModelPriceTierRequest{{BillingMode: "fixed_request", UnitPriceMicrocredits: 123, PriceConfigured: true}}}
			saved, err := svc.SaveAdminChannelModel(admin, channel.ID, "", req)
			if err != nil {
				t.Fatal(err)
			}
			stored, err := svc.repo.ChannelModelByID(channel.ID, saved.ID)
			if err != nil {
				t.Fatal(err)
			}
			for _, tc := range []struct{ tier, size, want string }{{mappedTier, "16:9", "1824x1024"}, {"2K", "1920x1080", "1920x1080"}, {"2K", "16:9", ""}, {mappedTier, "1920x1080", ""}} {
				config := map[string]any{"channelId": channel.ID, "model": key, "size": tc.size, "imageResolution": strings.ToLower(tc.tier)}
				err := svc.ValidateTaskCapability(map[string]any{"mode": "image", "prompt": "fixture", "config": config})
				if tc.want == "" {
					if err == nil {
						t.Errorf("accepted unmapped selection %s / %s", tc.tier, tc.size)
					}
				} else if err != nil || config["size"] != tc.want || config["imageResolution"] != tc.tier {
					t.Errorf("admission %s / %s: got %v / %v, err=%v", tc.tier, tc.size, config["imageResolution"], config["size"], err)
				}
			}
			req.ExpectedUpdatedAt, req.ExpectedPriceVersion = stored.UpdatedAt, stored.PriceVersion
			req.PriceTiers[0].UnitPriceMicrocredits = 456
			profile.Image.Parameters[1].Values = append(profile.Image.Parameters[1].Values, "4K")
			if _, err := svc.SaveAdminChannelModel(admin, channel.ID, stored.ID, req); err == nil || !strings.Contains(err.Error(), "4K") {
				t.Fatalf("unmapped tier update: %v", err)
			}
			profile.Image.Parameters[1].Values = profile.Image.Parameters[1].Values[:2]
			profile.Image.Size.Presets = nil
			if _, err := svc.SaveAdminChannelModel(admin, channel.ID, stored.ID, req); err == nil || !strings.Contains(err.Error(), "16:9") {
				t.Fatalf("unmapped ratio update: %v", err)
			}
			after, err := svc.repo.ChannelModelByID(channel.ID, stored.ID)
			if err != nil || after.CapabilityConfigJSON != stored.CapabilityConfigJSON || after.PriceVersion != stored.PriceVersion || !after.UpdatedAt.Equal(stored.UpdatedAt) || len(after.PriceTiers) != 1 || after.PriceTiers[0].UnitPriceMicrocredits != 123 {
				t.Fatalf("rejected update changed the saved model or price: %v", err)
			}
		})
	}
	for _, tc := range []struct {
		name, protocolID, size string
		values                 []any
	}{{"ratio-only", "gemini-image", "16:9", []any{"16:9"}}, {"pixels-only", "openai-image", "1920x1080", []any{"1920x1080"}}, {"free-pixels", "openai-image", "1920x1080", nil}} {
		t.Run(tc.name, func(t *testing.T) {
			profile := DefaultModelCapabilityConfigForModel(tc.protocolID, tc.name)
			profile.Image.Parameters = []protocol.ImageParameter{{Name: "size", Type: "string", Default: tc.size, Values: tc.values}}
			profile.Image.Size.Presets = nil
			_, err := svc.SaveAdminChannelModel(admin, channel.ID, "", ChannelModelRequest{ModelKey: tc.name, Capability: "image", Protocol: tc.protocolID, CapabilityConfig: profile})
			if err != nil {
				t.Fatal(err)
			}
			config := map[string]any{"channelId": channel.ID, "model": tc.name, "size": tc.size}
			if err := svc.ValidateTaskCapability(map[string]any{"mode": "image", "config": config}); err != nil || config["size"] != tc.size {
				t.Fatalf("direct size %s: got %v, err=%v", tc.size, config["size"], err)
			}
		})
	}
}

func TestImageParametersFreePixelEncodingReachesAdapterParameters(t *testing.T) {
	profile := DefaultModelCapabilityConfigForModel("opaque-provider", "opaque-model")
	profile.Image.Parameters = []protocol.ImageParameter{{Name: "size", Label: "Size", Type: "string", Default: "1024x1024", Binding: "aspectRatio", Encoding: "pixels"}}
	profile.Image.Size.Presets = []ImageSizePreset{{Tier: "1k", Ratio: "16:9", Width: 1824, Height: 1024, Size: "1824x1024"}}
	projectImageParameters(profile.Image)
	config := providerConfig{InterfaceType: "opaque-provider", Size: "1824x1024", ImageParameters: map[string]any{"size": "16:9"}}
	if err := applyImageParameterValues(&config, profile.Image); err != nil {
		t.Fatal(err)
	}
	if config.Size != "1824x1024" || config.ImageParameters["size"] != config.Size {
		t.Fatalf("adapter parameters differ from encoded size: %#v", config)
	}
}

func TestImageParametersUnboundedQualityUsesDeclaredContract(t *testing.T) {
	profile := DefaultModelCapabilityConfigForModel("opaque-provider", "opaque-model")
	profile.Image.Parameters = []protocol.ImageParameter{{Name: "quality", Label: "Quality", Type: "string", Default: "custom", Binding: "quality"}}
	projectImageParameters(profile.Image)
	input := canvasGenerationInput{Config: providerConfig{Quality: "custom", ImageParameters: map[string]any{"quality": "custom"}}}
	if err := validateImageTask(profile.Image, input); err != nil {
		t.Fatalf("unbounded quality rejected: %v", err)
	}
	profile.Image.Parameters[0].Values = []any{"standard"}
	if err := validateImageTask(profile.Image, input); err == nil {
		t.Fatal("declared quality restrictions ignored")
	}
}

func TestImageParametersPixelSelectionKeepsExactSizeWithoutResolution(t *testing.T) {
	profile := DefaultModelCapabilityConfigForModel("opaque-provider", "opaque-model")
	profile.Image.Parameters = []protocol.ImageParameter{{Name: "size", Label: "Size", Type: "string", Values: []any{"1024x1024", "2048x2048"}, Default: "1024x1024", Binding: "aspectRatio", Encoding: "pixels"}}
	profile.Image.Size.Presets = []ImageSizePreset{{Tier: "1k", Ratio: "1:1", Width: 1024, Height: 1024, Size: "1024x1024"}, {Tier: "2k", Ratio: "1:1", Width: 2048, Height: 2048, Size: "2048x2048"}}
	projectImageParameters(profile.Image)
	spec, err := CapabilitySpecFromModelCapabilityConfig(profile, "image")
	if err != nil || spec.ImageSize == nil || len(spec.ImageSize.Presets) != 2 {
		t.Fatalf("pixel-only public projection lost configured groups: %#v %v", spec.ImageSize, err)
	}
	config := providerConfig{InterfaceType: "opaque-provider", Size: "2048x2048", ImageParameters: map[string]any{"size": "2048x2048"}}
	if err := applyImageParameterValues(&config, profile.Image); err != nil {
		t.Fatal(err)
	}
	if config.Size != "2048x2048" || config.ImageResolution != "" || config.Quality != "" {
		t.Fatalf("unexpected encoding: %#v", config)
	}
	for _, size := range []string{"1024x1024", "2048x2048"} {
		input := canvasGenerationInput{Config: providerConfig{Size: size}}
		if err := validateImageTaskWithResolvedSize(map[string]any{}, &input, profile.Image); err != nil || input.Config.Size != size {
			t.Fatalf("pixel-only admission for %s: size=%s err=%v", size, input.Config.Size, err)
		}
	}
}

func TestImagePresetAdmissionUsesExactSizeAndDeclaredTier(t *testing.T) {
	for _, parameter := range []string{"aspect_ratio", "size"} {
		for _, custom := range []bool{false, true} {
			profile := DefaultImageCapabilityConfig("openai-image", "fixture")
			profile.Resolution = ImageResolutionConfig{Supported: true, Values: []string{"Wide", "Tall"}, Default: "Wide"}
			profile.Size = ImageSizeConfig{Parameter: parameter, AllowCustom: custom, Default: "1920x1080", Values: []string{"1920x1080", "2:1", "1:1", "1600x800", "1024x1024"}, Presets: []ImageSizePreset{
				{Tier: "WIDE", Ratio: "2:1", Size: "1600x800", Width: 1600, Height: 800},
				{Tier: "tall", Ratio: "1:1", Size: "1024x1024", Width: 1024, Height: 1024},
			}}
			if err := validateImageCapabilityConfig(profile); err != nil {
				t.Fatal(err)
			}
			for _, tc := range []struct {
				size, tier string
				ok         bool
			}{{"1600x800", "wide", true}, {"1600x800", "Tall", false}, {"1920x1080", "WIDE", true}, {"1920x1080", "Tall", false}, {"1:1", "Wide", custom}, {"2:1", "wide", true}} {
				input := canvasGenerationInput{Config: providerConfig{Size: tc.size, ImageResolution: tc.tier}}
				if err := validateImageTask(profile, input); (err == nil) != tc.ok {
					t.Errorf("%s custom=%t size=%s tier=%s: %v", parameter, custom, tc.size, tc.tier, err)
				}
			}
		}
	}
}

func TestMixedPixelDefaultKeepsExactSizeAndTier(t *testing.T) {
	adapter := imageParameterTestAdapter(t, "openai-images", "openai-image")
	registry, err := protocol.NewRegistry(adapter)
	if err != nil {
		t.Fatal(err)
	}
	profile := DefaultModelCapabilityConfigForModel("openai-image", "fixture")
	profile.Image.Parameters = []protocol.ImageParameter{
		{Name: "size", Type: "string", Encoding: "pixels", Values: []any{"auto", "1:1", "1024x1024", "1088x1088", "2048x2048"}, Default: "1088x1088"},
		{Name: "imageResolution", Type: "string", Values: []any{"1k", "2k"}, Default: "1k"},
	}
	profile.Image.Size.Presets = []ImageSizePreset{{Tier: "1k", Ratio: "1:1", Size: "1024x1024", Width: 1024, Height: 1024}, {Tier: "2k", Ratio: "1:1", Size: "2048x2048", Width: 2048, Height: 2048}}
	saved, err := NormalizeModelCapabilityConfigForModel("image", "openai-image", "fixture", profile, registry)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Image.Size.Default != "1088x1088" || len(saved.Image.Size.Presets) != 2 {
		t.Fatal("exact default or other tier changed")
	}
	for _, tc := range []struct{ size, tier, want string }{{"", "", "1088x1088"}, {"1088x1088", "1k", "1088x1088"}, {"1:1", "1k", "1024x1024"}, {"1:1", "2k", "2048x2048"}, {"1088x1088", "2k", ""}, {"2048x2048", "1k", ""}} {
		input := canvasGenerationInput{Mode: "image", Prompt: "fixture", Config: providerConfig{Model: "fixture", InterfaceType: "openai-image", Size: tc.size, ImageResolution: tc.tier}}
		err := validateImageTaskWithResolvedSize(map[string]any{"config": map[string]any{}}, &input, saved.Image)
		if tc.want == "" {
			if err == nil {
				t.Fatal("pixels from a different tier accepted")
			}
			continue
		}
		if err != nil {
			t.Fatal(err)
		}
		request, err := adapter.BuildCreate(context.Background(), protocol.RequestContext{Request: protocolRequestFromInput(input)})
		if err != nil || request.Body.(map[string]any)["size"] != tc.want {
			t.Fatalf("outbound size should be %s: %v", tc.want, err)
		}
	}
	profile.Image.Parameters[0].Default = "2048x2048"
	if _, err := NormalizeModelCapabilityConfigForModel("image", "openai-image", "fixture", profile, registry); err == nil {
		t.Fatal("saved default from the wrong tier")
	}
	profile.Image.Parameters[0].Default = "1024x1024"
	if _, err := NormalizeModelCapabilityConfigForModel("image", "openai-image", "fixture", profile, registry); err != nil {
		t.Fatalf("mapped exact default at its own tier: %v", err)
	}
	profile.Image.Parameters[0].Values = append(profile.Image.Parameters[0].Values, "1:1x1024")
	profile.Image.Parameters[0].Default = "1:1x1024"
	if _, err := NormalizeModelCapabilityConfigForModel("image", "openai-image", "fixture", profile, registry); err == nil {
		t.Fatal("mixed ratio and pixel syntax was saved as an exact size")
	}
}

func TestImageParametersOptionalPixelSizeOmissionIsNotAuto(t *testing.T) {
	for _, values := range [][]any{nil, {"auto", "1024x1024"}} {
		for _, initial := range []any{nil, "auto"} {
			profile := DefaultModelCapabilityConfigForModel("openai-image", "fixture").Image
			profile.Parameters = []protocol.ImageParameter{{Name: "size", Type: "string", Encoding: "pixels", Values: values, Default: initial}}
			projectImageParameters(profile)
			config := providerConfig{InterfaceType: "openai-image"}
			if err := applyImageParameterValues(&config, profile); err != nil {
				t.Fatal(err)
			}
			if value, present := config.ImageParameters["size"]; present != (initial != nil) || value != initial {
				t.Fatalf("optional pixel size: got %v (present=%t), default %v", value, present, initial)
			}
		}
	}
}

func TestImageParametersDisabledResolutionUsesDefaultAndPreservesGroups(t *testing.T) {
	profile := DefaultModelCapabilityConfigForModel("opaque-provider", "opaque-model")
	disabled := false
	profile.Image.Parameters = []protocol.ImageParameter{
		{Name: "size", Label: "Frame", Type: "string", Values: []any{"1:1"}, Default: "1:1", Binding: "aspectRatio", Encoding: "pixels"},
		{Name: "imageResolution", Label: "Resolution", Type: "string", Values: []any{"1k", "2k"}, Default: "2k", Binding: "resolution", Enabled: &disabled},
	}
	profile.Image.Size.DefaultTier = "2k"
	profile.Image.Size.Presets = []ImageSizePreset{{Tier: "1k", Ratio: "1:1", Width: 1024, Height: 1024, Size: "1024x1024"}, {Tier: "2k", Ratio: "1:1", Width: 2048, Height: 2048, Size: "2048x2048"}}
	encoded, err := json.Marshal(profile)
	if err != nil {
		t.Fatal(err)
	}
	var reopened ModelCapabilityConfig
	if err := json.Unmarshal(encoded, &reopened); err != nil {
		t.Fatal(err)
	}
	projectImageParameters(reopened.Image)
	if err := validateImageSizePresetRequirement("image", "opaque-provider", &reopened); err != nil {
		t.Fatal(err)
	}
	config := providerConfig{InterfaceType: "opaque-provider", Size: "1:1"}
	if err := applyImageParameterValues(&config, reopened.Image); err != nil {
		t.Fatal(err)
	}
	if config.Size != "2048x2048" || config.ImageResolution != "" {
		t.Fatalf("disabled resolution changed output: %#v", config)
	}
	if len(reopened.Image.Size.Presets) != 2 || len(activeImageSizePresets(reopened.Image)) != 1 {
		t.Fatal("stored and active presets not separated")
	}
	reopened.Image.Parameters[1].Enabled = nil
	projectImageParameters(reopened.Image)
	if len(activeImageSizePresets(reopened.Image)) != 2 {
		t.Fatal("enabling lost presets")
	}
}

func TestImageParametersDisabledResolutionRejectsAmbiguousPixels(t *testing.T) {
	profile := DefaultModelCapabilityConfigForModel("opaque-provider", "opaque-model")
	profile.Image.Parameters = []protocol.ImageParameter{{Name: "size", Label: "Frame", Type: "string", Values: []any{"1:1"}, Default: "1:1", Binding: "aspectRatio", Encoding: "pixels"}}
	profile.Image.Size.Presets = []ImageSizePreset{{Tier: "1k", Ratio: "1:1", Width: 1024, Height: 1024, Size: "1024x1024"}, {Tier: "2k", Ratio: "1:1", Width: 2048, Height: 2048, Size: "2048x2048"}}
	projectImageParameters(profile.Image)
	if err := validateImageSizePresetRequirement("image", "opaque-provider", profile); err == nil {
		t.Fatal("ambiguous pixels accepted")
	}
	config := providerConfig{InterfaceType: "opaque-provider", Size: "1:1"}
	if err := applyImageParameterValues(&config, profile.Image); err == nil {
		t.Fatal("runtime selected first preset")
	}
}

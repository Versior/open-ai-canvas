package app

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"yingce/backend/internal/model"
	"yingce/backend/internal/platform"
)

func TestRegionPickerRequiresUsableFrame(t *testing.T) {
	m := &model.ChannelModel{Protocol: model.ChannelInterfaceOpenAIImage, ProtocolRelease: "pinned"}
	for _, tc := range []struct {
		name   string
		size   ImageSizeConfig
		usable bool
	}{
		{"automatic only", ImageSizeConfig{Parameter: "size", Default: "auto", Values: []string{"auto"}}, false},
		{"over budget", ImageSizeConfig{Parameter: "size", Values: []string{"4096x4096"}}, false},
		{"explicit pixels", ImageSizeConfig{Parameter: "size", Values: []string{"auto", "1024x1024"}}, true},
		{"mapped ratio", ImageSizeConfig{Parameter: "aspect_ratio", Values: []string{"1:1"}, Presets: []ImageSizePreset{{Ratio: "1:1", Size: "1024x1024"}}}, true},
		{"open pixel field", ImageSizeConfig{Parameter: "size", AllowCustom: true}, true},
	} {
		p := &ModelCapabilityConfig{Image: &ImageCapabilityConfig{Size: tc.size, References: ImageReferenceConfig{MaxImages: 1}}}
		if got := supportsCropRedraw(m, p, nil); got != tc.usable {
			t.Errorf("%s: advertised=%t; want %t", tc.name, got, tc.usable)
		}
	}
}

func TestRegionCatalogAndAdmissionUseSameTransport(t *testing.T) {
	s, _, admin := seedBatchUpdates(t)
	registry, pin, _ := strictRegionTestRegistry(t)
	s.pluginRuntime = &pluginRuntime{registry: registry}
	req := strictRegionTestRequest("verified-fixture", pin)
	row, err := s.SaveAdminChannelModel(admin, "channel", "", req)
	if err != nil {
		t.Fatal(err)
	}
	req.ExpectedUpdatedAt, req.ExpectedPriceVersion = row.UpdatedAt, row.PriceVersion
	if _, err := s.SaveAdminChannelModel(admin, "channel", row.ID, req); err != nil {
		t.Fatal(err)
	}
	access := testGroupAccess(s)
	for _, tc := range []struct {
		mode   string
		usable bool
	}{{"protocol", true}, {"url", false}, {"protocol", true}} {
		if err := saveChannelMediaTransport(s.repo, "channel", admin.ID, &ReferenceMediaTransport{Image: tc.mode}); err != nil {
			t.Fatal(err)
		}
		catalog, err := s.publicSystemChannelCatalog(access, nil)
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, ch := range catalog {
			for _, m := range ch.Models {
				if m.ID == row.ID {
					found = true
					refs := m.CapabilityConfig["image"].(map[string]any)["references"].(map[string]any)
					if (refs["strictRegionVerified"] == true) != tc.usable || !m.Available {
						t.Errorf("%s: incorrect verified flag or ordinary model unavailable", tc.mode)
					}
				}
			}
		}
		if !found {
			t.Fatal("ordinary model missing")
		}
		input := map[string]any{"mode": "image", "config": map[string]any{"channelId": "channel", "model": req.ModelKey}, "referenceImages": []any{map[string]any{}}, "mask": map[string]any{}, "metadata": map[string]any{"edit": strictRegionEdit, "regionCrop": map[string]int{"x": 1, "y": 1, "width": 4, "height": 4}}}
		if err := s.ValidateTaskCapability(input); (err == nil) != tc.usable {
			t.Errorf("%s: admission=%v; want allowed=%t", tc.mode, err, tc.usable)
		}
	}
}

// One admitted, leased task goes through the installed multipart adapter and the final private file reader.
func TestStrictRegionMultipartDelivery(t *testing.T) {
	for _, tc := range []struct {
		name, edit        string
		masked, wrongSize bool
	}{
		{"verified-mask", strictRegionEdit, true, false},
		{"reference-crop", "region-crop", false, false},
		{"reference-crop-wrong-size", "region-crop", false, true},
	} {
		t.Run(tc.name, func(t *testing.T) { testRegionMultipartDelivery(t, tc.edit, tc.masked, tc.wrongSize) })
	}
}

func testRegionMultipartDelivery(t *testing.T, edit string, masked, wrongSize bool) {
	allowLoopbackProviderTest(t)
	s, db, _, _ := ecommerceCreationTestService(t)
	s.coordinator = platform.NewCoordinatorWithRedis(nil, t.Name())
	s.platform = platform.New(s.repo, s.coordinator, platformHost{svc: s})
	runtime, err := newPluginRuntime(s.dataDir)
	if err != nil {
		t.Fatal(err)
	}
	s.pluginRuntime = runtime
	const owner, key, channel = "user", "gpt-image-2", "crop-channel"
	release, err := selectModelRelease(s.protocolRegistry(), "openai-image", "", true)
	if err != nil || release.SHA256 == "" {
		t.Fatal("no pinned image plugin", err)
	}
	const frame = 1024
	cropColor, outside, candidate := color.NRGBA{R: 201, A: 255}, color.NRGBA{R: 17, G: 6, A: 70}, color.NRGBA{B: 212, A: 255}
	makePNG := func(w, h int, pixel func(int, int) color.NRGBA) []byte {
		im := image.NewNRGBA(image.Rect(0, 0, w, h))
		for y := 0; y < h; y++ {
			for x := 0; x < w; x++ {
				im.SetNRGBA(x, y, pixel(x, y))
			}
		}
		var b bytes.Buffer
		if err := png.Encode(&b, im); err != nil {
			t.Fatal(err)
		}
		return b.Bytes()
	}
	ref := func(data []byte) map[string]any {
		r, _, err := s.storeResource(owner, "image", "input.png", "image/png", int64(len(data)), 0, 0, 0, bytes.NewReader(data), nil, true)
		if err != nil {
			t.Fatal(err)
		}
		return map[string]any{"storageKey": "resource:" + r.ID, "bytes": 1}
	}
	window := image.Rect(8, 4, 24, 20)
	original := ref(makePNG(32, 24, func(x, y int) color.NRGBA {
		if image.Pt(x, y).In(window) {
			return cropColor
		}
		return outside
	}))
	mask := ref(makePNG(16, 16, func(x, y int) color.NRGBA {
		if x < 8 && y < 8 {
			return color.NRGBA{A: 255}
		}
		return color.NRGBA{}
	}))
	candidateWidth := frame
	if wrongSize {
		candidateWidth--
	}
	encoded := base64.StdEncoding.EncodeToString(makePNG(candidateWidth, frame, func(int, int) color.NRGBA { return candidate }))
	filesExpected := []string{"image"}
	if masked {
		filesExpected = append(filesExpected, "mask")
	}
	var requests atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		if r.Method != "POST" || r.URL.RequestURI() != "/v1/images/edits" || r.ParseMultipartForm(1<<20) != nil {
			t.Error("expected a multipart image edit")
			w.WriteHeader(400)
			return
		}
		defer r.MultipartForm.RemoveAll()
		if r.FormValue("size") != "1024x1024" || r.FormValue("model") != key || len(r.MultipartForm.File) != len(filesExpected) {
			t.Error("incorrect wire frame, model or file count")
		}
		for k, vs := range r.MultipartForm.Value {
			for _, v := range vs {
				if strings.Contains(v, "resource:") || strings.Contains(v, "/api/resources") || strings.Contains(v, "://") || strings.Contains(v, "data:image") {
					t.Errorf("unexpected reference in field %q", k)
				}
			}
		}
		for _, k := range filesExpected {
			files := r.MultipartForm.File[k]
			if len(files) != 1 {
				t.Errorf("expected one %s file", k)
				continue
			}
			f, err := files[0].Open()
			if err != nil {
				t.Error(err)
				continue
			}
			im, err := strictPNG(f)
			f.Close()
			if err != nil || im.Bounds().Size() != image.Pt(frame, frame) {
				t.Errorf("incorrect %s frame: %v", k, err)
				continue
			}
			for y := 0; y < frame; y++ {
				for x := 0; x < frame; x++ {
					px := im.NRGBAAt(x, y)
					if k == "image" && px != cropColor || k == "mask" && ((x < frame/2 && y < frame/2 && px.A != 255) || ((x >= frame/2 || y >= frame/2) && px.A != 0)) {
						t.Errorf("wrong %s pixel at %d,%d", k, x, y)
						return
					}
				}
			}
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"data": []map[string]string{{"b64_json": encoded}}})
	}))
	defer server.Close()
	ch := model.ModelChannel{ID: channel, Name: "Loopback", Scope: model.ChannelScopeSystem, Enabled: true, BaseURL: server.URL + "/v1", APIKey: "loopback-fixture", APIFormat: "openai"}
	p := DefaultModelCapabilityConfigForModel("openai-image", key)
	p.Image.Size.DefaultTier = "1k"
	p.Image.References.StrictRegionVerified, p.Image.References.MaskSupported = masked, masked
	p.Image.References.MaxImageBytes = 256
	m := model.ChannelModel{ID: "crop-model", ChannelID: channel, ModelKey: key, ProviderModelKey: key, Capability: "image", Protocol: model.ChannelInterfaceOpenAIImage, ProtocolRelease: release.SHA256, Enabled: true, PriceConfigured: true, CapabilityConfigJSON: mustEncodeModelCapabilityConfig(t, p)}
	tier := newSelectionPriceTier("crop-tier", "{}", key, "fixed_request")
	tier.ChannelModelID = m.ID
	for _, row := range []any{&ch, &m, &tier} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	create := func(metadata map[string]any, selection map[string]any) (*model.Task, error) {
		return s.CreateTask(owner, CreateTaskRequest{Type: "canvas_image", Operation: "image", Prompt: "recolor", Model: key, Input: map[string]any{
			"mode": "image", "prompt": "recolor", "config": map[string]any{"channelId": channel, "model": key, "size": "1024x1024", "count": 1}, "referenceImages": []map[string]any{original}, "mask": selection, "metadata": metadata}})
	}
	windowMetadata := map[string]int{"x": 8, "y": 4, "width": 16, "height": 16}
	metadata := map[string]any{"edit": edit, "regionCrop": windowMetadata}
	if task, err := create(metadata, mask); task != nil || err == nil || !strings.Contains(err.Error(), "字节限制") {
		t.Fatalf("outbound limit not enforced before queue: %v", err)
	}
	fullMask := ref(makePNG(32, 24, func(x, y int) color.NRGBA {
		if image.Pt(x, y).In(window) {
			return color.NRGBA{}
		}
		return color.NRGBA{A: 255}
	}))
	if task, err := create(map[string]any{"edit": edit}, fullMask); task != nil || err == nil || !strings.Contains(err.Error(), "裁片") {
		t.Fatalf("missing crop not rejected at admission: %v", err)
	}
	if !masked {
		for _, bad := range []map[string]any{
			{"edit": strictRegionEdit, "regionCrop": windowMetadata},
			{"edit": edit, "regionCrop": map[string]int{"x": 0, "y": 0, "width": 32, "height": 24}},
			{"edit": edit, "regionCrop": windowMetadata, "modelTryOn": true, "tryOnRightsConfirmed": true},
		} {
			if task, err := create(bad, mask); task != nil || err == nil {
				t.Fatalf("unsafe edit admitted: %v", bad)
			}
		}
	}
	for _, row := range []any{&model.Task{}, &model.BillingOrder{}} {
		var n int64
		if err := db.Model(row).Count(&n).Error; err != nil || n != 0 {
			t.Fatalf("rejected request wrote %T: %d %v", row, n, err)
		}
	}
	p.Image.References.MaxImageBytes = 1 << 20
	if err := db.Model(&m).Update("capability_config_json", mustEncodeModelCapabilityConfig(t, p)).Error; err != nil {
		t.Fatal(err)
	}
	created, err := create(metadata, mask)
	if err != nil {
		t.Fatal(err)
	}
	job, err := s.repo.ClaimNextTask("crop-worker", time.Minute)
	if err != nil || job == nil || job.ID != created.ID {
		t.Fatal("worker claim", err)
	}
	result, _, err := s.processTask(context.Background(), *job)
	if wrongSize {
		if err == nil || !strings.Contains(err.Error(), "未交付候选") || result != nil || requests.Load() != 1 {
			t.Fatalf("bad candidate not rejected: result=%t err=%v", result != nil, err)
		}
		var n int64
		if err := db.Model(&model.Resource{}).Where("upload_key = ?", *strictRegionUploadKey(job.ID)).Count(&n).Error; err != nil || n != 0 {
			t.Fatalf("unexpected composed resource: %d %v", n, err)
		}
		return
	}
	if err != nil {
		t.Fatal(err)
	}
	if requests.Load() != 1 {
		t.Fatalf("got %d edit requests", requests.Load())
	}
	images, ok := result["images"].([]any)
	if !ok || len(images) != 1 {
		t.Fatal("wrong delivered image count")
	}
	id := images[0].(map[string]any)["resourceId"].(string)
	file, err := s.OpenResourceRange(owner, id, "")
	if err != nil {
		t.Fatal(err)
	}
	defer file.Body.Close()
	im, err := strictPNG(file.Body)
	if err != nil || im.Bounds().Size() != image.Pt(32, 24) {
		t.Fatal("unexpected delivered PNG", err)
	}
	for y := 0; y < 24; y++ {
		for x := 0; x < 32; x++ {
			want := outside
			if image.Pt(x, y).In(window) {
				// For this 16x16 crop only the first two allowed rings blend.
				edge := min(x-7, 24-x, y-3, 20-y, max(x-15, y-11))
				want = candidate
				if edge <= 1 {
					want = cropColor
				} else if edge == 2 {
					want = color.NRGBA{R: 100, B: 106, A: 255}
				}
			}
			if im.NRGBAAt(x, y) != want {
				t.Fatalf("delivered pixel %d,%d", x, y)
			}
		}
	}
}

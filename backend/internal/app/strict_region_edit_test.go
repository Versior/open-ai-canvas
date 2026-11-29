package app

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"hash/crc32"
	"image"
	"image/color"
	"image/png"
	"strings"
	"testing"
	"time"

	"yingce/backend/internal/model"
	"yingce/backend/internal/protocol"
)

func regionFixture(t *testing.T, width int, colors ...color.NRGBA) []byte {
	t.Helper()
	im := image.NewNRGBA(image.Rect(0, 0, width, len(colors)/width))
	for i, c := range colors {
		im.SetNRGBA(i%width, i/width, c)
	}
	var data bytes.Buffer
	if err := png.Encode(&data, im); err != nil {
		t.Fatal(err)
	}
	return data.Bytes()
}

func TestStrictRegionColorSpace(t *testing.T) {
	base := regionFixture(t, 1, color.NRGBA{R: 128, A: 255})
	for _, tc := range []struct {
		chunk string
		data  []byte
		allow bool
	}{
		{"sRGB", []byte{0}, true},
		{"gAMA", binary.BigEndian.AppendUint32(nil, 100000), false}, // linear light: the same sample displays differently
		{"cICP", []byte{9, 16, 0, 1}, false},                        // BT.2020 + PQ
	} {
		t.Run(tc.chunk, func(t *testing.T) {
			chunk := binary.BigEndian.AppendUint32(nil, uint32(len(tc.data)))
			chunk = append(append(chunk, tc.chunk...), tc.data...)
			chunk = binary.BigEndian.AppendUint32(chunk, crc32.ChecksumIEEE(chunk[4:]))
			data := append(append(append([]byte{}, base[:33]...), chunk...), base[33:]...)
			if _, err := png.Decode(bytes.NewReader(data)); err != nil {
				t.Fatal(err)
			}
			_, err := strictPNG(bytes.NewReader(data))
			if tc.allow != (err == nil) || err != nil && !strings.Contains(err.Error(), "sRGB") {
				t.Fatalf("color space acceptance: %v", err)
			}
		})
	}
}

func TestStrictRegionRequiresImageModeAndSystemChannel(t *testing.T) {
	s, _ := newMediaRecoveryTestService(t)
	for _, tc := range []struct{ name, mode string }{{"missing mode", ""}, {"unrecognized mode", "other"}, {"video", "video"}, {"custom image channel", "image"}} {
		t.Run(tc.name, func(t *testing.T) {
			in := map[string]any{"mode": tc.mode, "metadata": map[string]any{"edit": strictRegionEdit}, "config": map[string]any{"interfaceType": "openai-image"}}
			if err := s.ValidateTaskCapability(in); err == nil || !strings.Contains(err.Error(), "严格局改") {
				t.Fatalf("expected an explicit strict edit rejection, got %v", err)
			}
		})
	}
}

func TestStrictRegionRejectsTextReplayBeforeAdmission(t *testing.T) {
	s, db := newMediaRecoveryTestService(t)
	for _, replay := range []any{true, "true"} {
		job, err := s.CreateTask(testGroupUserID(s), CreateTaskRequest{Type: "canvas_image", Prompt: "换裤子颜色", Input: map[string]any{
			"mode": "image", "replay": replay, "metadata": map[string]any{"edit": strictRegionEdit},
			"config": map[string]any{"baseUrl": "https://example.invalid", "apiKey": "YOUR_API_KEY_HERE"},
		}})
		if job != nil || err == nil || !strings.Contains(err.Error(), "严格局改") {
			t.Fatalf("strict image accepted as replay or rejected for an unrelated reason: %v", err)
		}
	}
	for _, row := range []any{&model.Task{}, &model.BillingOrder{}} {
		var n int64
		if err := db.Model(row).Count(&n).Error; err != nil || n != 0 {
			t.Fatalf("unexpected persisted %T: %d (%v)", row, n, err)
		}
	}
}

func TestStrictRegionEditRecoveryPublishesOnlyProtectedPNG(t *testing.T) {
	face := color.NRGBA{R: 57, G: 101, B: 187, A: 95}
	hidden := color.NRGBA{R: 79, G: 13, B: 46}
	pants := color.NRGBA{B: 210, A: 255}
	changed := color.NRGBA{R: 190, A: 127}
	protected := color.NRGBA{A: 255}
	edit := color.NRGBA{}
	source := regionFixture(t, 3, face, pants, hidden)
	candidate := regionFixture(t, 3, changed, changed, changed)
	for _, tc := range []struct {
		name            string
		mask, candidate []byte
		ok              bool
	}{
		{"pants-only", regionFixture(t, 3, protected, edit, protected), candidate, true},
		{"empty", regionFixture(t, 3, protected, protected, protected), candidate, false},
		{"whole-image", regionFixture(t, 3, edit, edit, edit), candidate, false},
		{"misaligned-mask", regionFixture(t, 2, edit, protected), candidate, false},
		{"misaligned-result", regionFixture(t, 3, protected, edit, protected), regionFixture(t, 1, changed), false},
		{"corrupt-result", regionFixture(t, 3, protected, edit, protected), []byte("not a picture"), false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, db := newMediaRecoveryTestService(t)
			task := seedMediaTask(t, db, providerConfig{})
			ref := func(data []byte) providerMedia {
				t.Helper()
				r, _, err := s.storeResource(task.UserID, "image", "input.png", "image/png", int64(len(data)), 0, 0, 0, bytes.NewReader(data), nil, true)
				if err != nil {
					t.Fatal(err)
				}
				return providerMedia{StorageKey: "resource:" + r.ID}
			}
			original, mask := ref(source), ref(tc.mask)
			input, _ := json.Marshal(canvasGenerationInput{Mode: "image", ReferenceImages: []providerMedia{original}, Mask: &mask, Metadata: map[string]any{"edit": "region-strict"}})
			task.InputJSON = string(input)
			if err := db.Model(task).Update("input_json", task.InputJSON).Error; err != nil {
				t.Fatal(err)
			}
			staged, err := s.stageInlineMedia(tc.candidate)
			if err != nil {
				t.Fatal(err)
			}
			if err := s.saveMediaCheckpoint(task, &mediaCheckpoint{Mode: "image", StartedAt: time.Now(), Items: []mediaCheckpointItem{{TempName: staged, MIMEType: "image/png"}}}, "local_save"); err != nil {
				t.Fatal(err)
			}
			// No live page, cached mask or in-memory generation context after a restart.
			restarted := &Service{repo: s.repo, dataDir: s.dataDir, activeCancels: make(map[string]context.CancelFunc)}
			out, err := restarted.resumeTaskMedia(context.Background(), task)
			if !tc.ok {
				if err == nil || out != nil {
					t.Fatal("invalid edit released a candidate")
				}
				r, err := s.resourceForUploadKey(task.UserID, strictRegionUploadKey(task.ID))
				if err != nil || r != nil {
					t.Fatalf("invalid output was registered: %v", err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if err := restarted.finishTaskMediaRecovery(task, out, nil); err != nil {
				t.Fatal(err)
			}
			r, err := s.resourceForUploadKey(task.UserID, strictRegionUploadKey(task.ID))
			if err != nil || r == nil || r.Status != model.ResourceStatusReady || r.MimeType != "image/png" {
				t.Fatalf("missing final PNG: %v", err)
			}
			stream, err := s.OpenResourceRange(task.UserID, r.ID, "")
			if err != nil {
				t.Fatal(err)
			}
			defer stream.Body.Close()
			im, err := png.Decode(stream.Body)
			if err != nil {
				t.Fatal(err)
			}
			for x, want := range []color.NRGBA{face, changed, hidden} {
				if got := color.NRGBAModel.Convert(im.At(x, 0)); got != want {
					t.Errorf("delivered pixel %d: got %v, want %v", x, got, want)
				}
			}
		})
	}
}

func TestStrictRegionNeedsExplicitChannelAcceptance(t *testing.T) {
	profile := DefaultImageCapabilityConfig("openai-image", "gpt-image-1")
	input := canvasGenerationInput{Mode: "image", Config: providerConfig{ChannelID: "catalog", InterfaceType: "openai-image"}, Mask: &providerMedia{}, ReferenceImages: []providerMedia{{}}, Metadata: map[string]any{"edit": "region-strict"}}
	if err := validateImageTask(profile, input); err == nil {
		t.Fatal("mask support alone advertised a tested strict channel")
	}
	intent := ModelRequestIntentFromTaskInput(map[string]any{"mode": "image", "metadata": map[string]any{"edit": "region-strict"}}, "canvas_image", "image")
	if intent.Inputs["strictmask"] != 1 {
		t.Fatal("routing could select a channel without strict acceptance")
	}
	profile.References.StrictRegionVerified = true
	if err := validateImageTask(profile, input); err != nil {
		t.Fatalf("verified system channel rejected: %v", err)
	}
	input.Config.Count = "2"
	if err := validateImageTask(profile, input); err == nil {
		t.Fatal("multiple provider results must not pass admission for a single strict task")
	}
}

func TestModelTryOnRequiresStrictOwnedGarmentAndConsent(t *testing.T) {
	s, db := newMediaRecoveryTestService(t)
	userID := seedMediaTask(t, db, providerConfig{}).UserID
	keep, editable := color.NRGBA{A: 255}, color.NRGBA{}
	ref := func(owner string, c color.NRGBA) providerMedia {
		data := regionFixture(t, 2, keep, c)
		r, _, err := s.storeResource(owner, "image", "original.png", "image/png", int64(len(data)), 0, 0, 0, bytes.NewReader(data), nil, true)
		if err != nil {
			t.Fatal(err)
		}
		return providerMedia{ID: r.ID, StorageKey: "resource:" + r.ID}
	}
	person, garment, mask := ref(userID, keep), ref(userID, color.NRGBA{B: 12, A: 255}), ref(userID, editable)
	foreign := ref("other-model-owner", color.NRGBA{R: 21, A: 255})
	for _, tc := range []struct {
		name    string
		refs    []providerMedia
		consent bool
		want    bool
	}{
		{"valid", []providerMedia{person, garment}, true, true}, {"no-consent", []providerMedia{person, garment}, false, false},
		{"missing", []providerMedia{person}, true, false}, {"duplicate", []providerMedia{person, person}, true, false},
		{"mask-as-person", []providerMedia{mask, garment}, true, false}, {"mask-as-garment", []providerMedia{person, mask}, true, false},
		{"other-owner", []providerMedia{person, foreign}, true, false}, {"preview-only", []providerMedia{person, {URL: "https://example.invalid/preview.png"}}, true, false},
		{"extra", []providerMedia{person, garment, garment}, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			input := canvasGenerationInput{Mode: "image", ReferenceImages: tc.refs, Mask: &mask, Metadata: map[string]any{"edit": strictRegionEdit, "modelTryOn": true, "tryOnRightsConfirmed": tc.consent}}
			_, err := s.loadStrictRegionInputs(userID, input)
			if (err == nil) != tc.want {
				t.Fatalf("换装准入不符合预期：%v", err)
			}
		})
	}
	job, err := s.CreateTask(testGroupUserID(s), CreateTaskRequest{Type: "canvas_image", Prompt: "模拟换装", Input: map[string]any{"mode": "image", "metadata": map[string]any{"modelTryOn": true, "edit": "region-reference"}}})
	if job != nil || err == nil || !strings.Contains(err.Error(), "换装") {
		t.Fatalf("没有按换装合同拒绝普通重绘: %v", err)
	}
}

func TestModelTryOnPublishesOnlyClothingRectangle(t *testing.T) {
	t.Run("without-protection", func(t *testing.T) { checkPairedDeliveredPixels(t, false, image.Rectangle{}) })
	t.Run("hand-over-trousers", func(t *testing.T) { checkPairedDeliveredPixels(t, false, image.Rect(24, 27, 30, 34)) })
}

func TestObjectTransferProtectsOcclusionAndOutsidePixels(t *testing.T) {
	checkPairedDeliveredPixels(t, true, image.Rect(24, 27, 30, 34))
}

func checkPairedDeliveredPixels(t *testing.T, transfer bool, protected image.Rectangle) {
	t.Helper()
	s, db := newMediaRecoveryTestService(t)
	task := seedMediaTask(t, db, providerConfig{})
	const w, h = 64, 48
	clothes := image.Rect(20, 23, 42, 45)
	person, response, mask := make([]color.NRGBA, w*h), make([]color.NRGBA, w*h), make([]color.NRGBA, w*h)
	for i := range person {
		x, y := i%w, i/w
		// Include hidden RGB and semi-transparent edges outside the clothing area.
		person[i] = color.NRGBA{R: uint8(x), G: uint8(3 * y), B: 98, A: [3]uint8{0, 113, 255}[(x+y)%3]}
		response[i] = color.NRGBA{R: 203, G: uint8(3 * x), B: uint8(y), A: 255}
		if !image.Pt(x, y).In(clothes) || image.Pt(x, y).In(protected) {
			mask[i].A = 255
		}
	}
	ref := func(name string, data []byte) providerMedia {
		t.Helper()
		r, _, err := s.storeResource(task.UserID, "image", name+".png", "image/png", int64(len(data)), 0, 0, 0, bytes.NewReader(data), nil, true)
		if err != nil {
			t.Fatal(err)
		}
		return providerMedia{ID: name, StorageKey: "resource:" + r.ID}
	}
	original := ref("person", regionFixture(t, w, person...))
	garment := ref("garment", regionFixture(t, 2, color.NRGBA{R: 203, A: 255}, color.NRGBA{B: 177, A: 255}))
	selection := ref("mask", regionFixture(t, w, mask...))
	input := canvasGenerationInput{Mode: "image", ReferenceImages: []providerMedia{original, garment}, Mask: &selection, Metadata: map[string]any{"edit": strictRegionEdit, "modelTryOn": true, "tryOnRightsConfirmed": true}}
	if transfer {
		input.ReferenceImages[0].Name, input.ReferenceImages[1].Name, input.Mask.Name = "original.png", "transfer-source", "mask.png"
		input.Metadata = map[string]any{"edit": strictRegionEdit, "objectTransfer": true, "transferRightsConfirmed": true}
	}
	raw, err := json.Marshal(input)
	if err != nil {
		t.Fatal(err)
	}
	task.InputJSON = string(raw)
	if err := db.Model(task).Update("input_json", task.InputJSON).Error; err != nil {
		t.Fatal(err)
	}
	ctx := context.WithValue(withProviderAnalytics(t.Context(), s, *task), mediaExecutionTaskKey{}, *task)
	result := &protocol.Result{Images: []protocol.MediaReference{{DataURL: dataURL("image/png", regionFixture(t, w, response...))}}}
	out, err := finishProtocolAdapterResult(ctx, input, protocol.UnavailableAdapter{}, protocol.GenerationRequest{}, "", result, videoPollPolicy{})
	if err != nil {
		t.Fatal(err)
	}
	id := out["images"].([]any)[0].(map[string]any)["resourceId"].(string)
	stream, err := s.OpenResourceRange(task.UserID, id, "")
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Body.Close()
	im, err := png.Decode(stream.Body)
	if err != nil || im.Bounds() != image.Rect(0, 0, w, h) {
		t.Fatalf("delivered file is not the original-size PNG: %v", err)
	}
	for i, want := range person {
		x, y := i%w, i/w
		if image.Pt(x, y).In(clothes) && !image.Pt(x, y).In(protected) {
			want = response[i]
		}
		if got := color.NRGBAModel.Convert(im.At(x, y)); got != want {
			t.Fatalf("delivered pixel (%d,%d): got %v, want %v", x, y, got, want)
		}
	}
}

func TestStrictRegionLiveAndResumedDelivery(t *testing.T) {
	s, db := newMediaRecoveryTestService(t)
	task := seedMediaTask(t, db, providerConfig{})
	keep, edit := color.NRGBA{G: 70, A: 255}, color.NRGBA{R: 135, A: 255}
	ref := func(owner string, data []byte) providerMedia {
		t.Helper()
		r, _, err := s.storeResource(owner, "image", "sample.png", "image/png", int64(len(data)), 0, 0, 0, bytes.NewReader(data), nil, true)
		if err != nil {
			t.Fatal(err)
		}
		return providerMedia{StorageKey: "resource:" + r.ID}
	}
	source := ref(task.UserID, regionFixture(t, 2, keep, keep))
	mask := ref(task.UserID, regionFixture(t, 2, color.NRGBA{A: 255}, color.NRGBA{}))
	input := canvasGenerationInput{Mode: "image", ReferenceImages: []providerMedia{source}, Mask: &mask, Metadata: map[string]any{"edit": strictRegionEdit}}
	if _, err := s.loadStrictRegionInputs("other-owner", input); err == nil {
		t.Fatal("foreign original was accepted")
	}
	foreignMask := ref("other-owner", regionFixture(t, 2, color.NRGBA{A: 255}, color.NRGBA{}))
	input.Mask = &foreignMask
	if _, err := s.loadStrictRegionInputs(task.UserID, input); err == nil {
		t.Fatal("foreign mask was accepted")
	}
	input.Mask = &mask
	raw, _ := json.Marshal(input)
	task.InputJSON = string(raw)
	if err := db.Model(task).Update("input_json", task.InputJSON).Error; err != nil {
		t.Fatal(err)
	}
	candidate := regionFixture(t, 2, edit, edit)
	// An ordinary ready image with the same task/index is not proof of composition.
	if _, _, err := s.storeResource(task.UserID, "image", "ordinary.png", "image/png", int64(len(candidate)), 2, 1, 0, bytes.NewReader(candidate), mediaUploadKey(task.ID, 0), true); err != nil {
		t.Fatal(err)
	}
	order := &model.BillingOrder{ID: "usage-test", UserID: task.UserID, IdempotencyKey: task.ID, Capability: "image", BillingMode: "image_usage", Status: model.BillingStatusRunning}
	if err := db.Create(order).Error; err != nil {
		t.Fatal(err)
	}
	task.BillingOrderID = order.ID
	result := &protocol.Result{Images: []protocol.MediaReference{{DataURL: dataURL("image/png", candidate), Name: "raw-candidate", Metadata: map[string]any{"preview": "raw-candidate"}}}, Usage: map[string]any{"generated_images": 1, "input_images": 1, "extra": map[string]any{"preview": "raw-candidate"}}}
	request := protocol.GenerationRequest{Images: []protocol.MediaReference{{Name: "original"}}}
	live, err := finishProtocolAdapterResult(context.WithValue(withProviderAnalytics(context.Background(), s, *task), mediaExecutionTaskKey{}, *task), input, protocol.UnavailableAdapter{}, request, "", result, videoPollPolicy{})
	if err != nil {
		t.Fatalf("live delivery: %v", err)
	}
	bill, err := s.repo.BillingOrder(order.ID)
	if err != nil || bill.ImageUsage == nil || bill.ImageUsage.InputImages != 1 || len(bill.ImageUsage.Outputs) != 1 {
		t.Fatalf("usage was not recorded: %v", err)
	}
	if raw, err := finishProtocolAdapterResult(context.Background(), input, protocol.UnavailableAdapter{}, request, "", result, videoPollPolicy{}); err == nil || raw != nil {
		t.Error("strict image without a composition context returned the provider candidate")
	}
	loaded, err := s.repo.Task(task.ID)
	if err != nil {
		t.Fatal(err)
	}
	restarted := &Service{repo: s.repo, dataDir: s.dataDir}
	// A completed, locally verified PNG must not need the original channel to be usable.
	loaded.ProtocolBindingJSON = `{"pluginId":"withdrawn","providerId":"old","packageSHA256":"retired","upstreamModel":"old","channelId":"deleted","channelModelId":"deleted"}`
	resumed, err := restarted.resumeTaskMedia(context.Background(), loaded)
	if err != nil {
		t.Fatal(err)
	}
	a, _ := json.Marshal(live)
	b, _ := json.Marshal(resumed)
	if !bytes.Equal(a, b) || strings.Contains(string(a), "raw-candidate") || strings.Contains(string(a), "base64,") {
		t.Fatalf("result exposes a candidate or changed on resume: %s", a)
	}
	item := live["images"].([]any)[0].(map[string]any)
	stream, err := s.OpenResourceRange(task.UserID, item["resourceId"].(string), "")
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Body.Close()
	im, err := png.Decode(stream.Body)
	if err != nil || color.NRGBAModel.Convert(im.At(0, 0)) != keep || color.NRGBAModel.Convert(im.At(1, 0)) != edit {
		t.Fatal("stored download and preview are not the composed result")
	}
	// A stale or wrong-mode checkpoint must never fall back to ordinary media.
	bad := &mediaCheckpoint{Mode: "video", Items: []mediaCheckpointItem{{ResourceID: item["resourceId"].(string)}}}
	if out, err := s.materializeTaskMedia(context.Background(), loaded, providerConfig{}, bad); err == nil || out != nil {
		t.Fatal("wrong-mode checkpoint exposed a strict task as ordinary media")
	}
}

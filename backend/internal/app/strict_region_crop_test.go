package app

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"math/rand"
	"strings"
	"testing"
	"time"
)

func TestStrictRegionMissingCropStopsBeforeAdmissionAndHydration(t *testing.T) {
	s, _ := newMediaRecoveryTestService(t)
	user := testGroupUserID(s)
	store := func(pixels ...color.NRGBA) providerMedia {
		t.Helper()
		b := regionFixture(t, 2, pixels...)
		r, _, err := s.storeResource(user, "image", "owned.png", "image/png", int64(len(b)), 2, 1, 0, bytes.NewReader(b), nil, true)
		if err != nil {
			t.Fatal(err)
		}
		return providerMedia{ID: r.ID, StorageKey: "resource:" + r.ID}
	}
	original := store(color.NRGBA{R: 33, A: 255}, color.NRGBA{B: 42, A: 255})
	mask := store(color.NRGBA{A: 255}, color.NRGBA{})
	profile := DefaultImageCapabilityConfig("openai-image", "fixture")
	for _, refs := range [][]providerMedia{{original}, {original, original}} {
		in := canvasGenerationInput{Mode: "image", ReferenceImages: refs, Mask: &mask, ImageCapability: profile, Metadata: map[string]any{"edit": strictRegionEdit}}
		if err := s.validateStrictRegionAdmission(user, in, profile); err == nil || !strings.Contains(err.Error(), "裁片") {
			t.Errorf("admission did not require a crop: %v", err)
		}
		if err := s.hydrateGenerationMedia(user, &in, providerMediaHydrationPolicy{}); err == nil || !strings.Contains(err.Error(), "裁片") {
			t.Errorf("dispatch did not require a crop: %v", err)
		}
		if refs[0].URL != "" || refs[0].DataURL != "" || mask.DataURL != "" {
			t.Error("original files were prepared for dispatch")
		}
	}
}

func TestStrictRegionCropLimitsUseOutboundPNGs(t *testing.T) {
	s, _ := newMediaRecoveryTestService(t)
	user := testGroupUserID(s)
	store := func(im *image.NRGBA) providerMedia {
		t.Helper()
		var b bytes.Buffer
		if err := png.Encode(&b, im); err != nil {
			t.Fatal(err)
		}
		r, _, err := s.storeResource(user, "image", "input.png", "image/png", int64(b.Len()), 0, 0, 0, &b, nil, true)
		if err != nil {
			t.Fatal(err)
		}
		return providerMedia{ID: r.ID, StorageKey: "resource:" + r.ID, Bytes: r.Size}
	}
	const edge = 96
	rng := rand.New(rand.NewSource(42))
	base, mask := image.NewNRGBA(image.Rect(0, 0, edge*2, edge)), image.NewNRGBA(image.Rect(0, 0, edge, edge))
	for y := 0; y < edge; y++ {
		for x := 0; x < edge*2; x++ {
			c := color.NRGBA{A: 255}
			if x >= edge {
				c.R, c.G, c.B = uint8(rng.Intn(256)), uint8(rng.Intn(256)), uint8(rng.Intn(256))
			}
			base.SetNRGBA(x, y, c)
		}
	}
	original, plainMask := store(base), store(mask)
	for i := 3; i < len(mask.Pix); i += 4 {
		mask.Pix[i] = uint8(rng.Intn(2) * 255)
	}
	noisyMask := store(mask)
	const limit = 512
	if original.Bytes <= limit || plainMask.Bytes > limit || noisyMask.Bytes <= limit {
		t.Fatal("bad byte-limit fixtures")
	}
	profile := DefaultImageCapabilityConfig("openai-image", "fixture")
	profile.References.StrictRegionVerified = true
	profile.References.MaxImageBytes = limit
	for _, tc := range []struct {
		name      string
		x         int
		mask      providerMedia
		wantError bool
	}{{"small crop of large original", 0, plainMask, false}, {"encoded source over limit", edge, plainMask, true}, {"encoded mask over limit", 0, noisyMask, true}} {
		t.Run(tc.name, func(t *testing.T) {
			in := canvasGenerationInput{Mode: "image", Config: providerConfig{ChannelID: "fixture", InterfaceType: "openai-image", Size: "96x96"}, ImageCapability: profile, ReferenceImages: []providerMedia{original}, Mask: &tc.mask, Metadata: map[string]any{"edit": strictRegionEdit, "regionCrop": map[string]int{"x": tc.x, "y": 0, "width": edge, "height": edge}}}
			if err := validateImageTask(profile, in); err != nil {
				t.Errorf("recovery file mistaken for outbound bytes: %v", err)
			}
			// Even if the request understates both sizes, check the *encoded* files that leave the server.
			in.ReferenceImages[0].Bytes, in.Mask.Bytes = 1, 1
			if err := s.validateStrictRegionAdmission(user, in, profile); (err != nil) != tc.wantError || err != nil && !strings.Contains(err.Error(), "字节限制") {
				t.Errorf("admission: %v", err)
			}
			if err := s.hydrateGenerationMedia(user, &in, providerMediaHydrationPolicy{}); (err != nil) != tc.wantError || err != nil && !strings.Contains(err.Error(), "字节限制") {
				t.Errorf("dispatch: %v", err)
			}
		})
	}
	for _, meta := range []map[string]any{nil, {"edit": strictRegionEdit}, {"edit": strictRegionEdit, "modelTryOn": true, "regionCrop": map[string]int{}}, {"edit": strictRegionEdit, "objectTransfer": true, "regionCrop": map[string]int{}}, {"regionCrop": map[string]int{}}} {
		in := canvasGenerationInput{Mode: "image", Config: providerConfig{ChannelID: "fixture"}, ReferenceImages: []providerMedia{original}, Mask: &plainMask, Metadata: meta}
		if err := validateImageTask(profile, in); err == nil {
			t.Fatal("ordinary or paired image bypassed the byte limit")
		}
	}
}

func TestStrictRegionCropRequiresResolvedPixelFrame(t *testing.T) {
	in := canvasGenerationInput{Config: providerConfig{InterfaceType: "openai-image"}, Metadata: map[string]any{"regionCrop": map[string]int{"x": 0, "y": 0, "width": 16, "height": 8}}}
	for _, size := range []string{"auto", "1:1", "4:3", "1024×1024", "100000x100000"} {
		in.Config.Size = size
		if _, err := strictRegionWindow(image.Rect(0, 0, 40, 40), in); err == nil {
			t.Errorf("crop accepted ambiguous or unsendable frame %q", size)
		}
	}
	in.Mode = "image"
	in.Config.Size = "1152x896"
	w, err := strictRegionWindow(image.Rect(0, 0, 40, 40), in)
	if err != nil || w.frame.Size() != image.Pt(1152, 896) || protocolRequestFromInput(in).AspectRatio != in.Config.Size {
		t.Fatal("frame disagrees with outbound protocol", err)
	}
}

func TestStrictRegionCropRequestAndRecoveredPNG(t *testing.T) {
	s, db := newMediaRecoveryTestService(t)
	task := seedMediaTask(t, db, providerConfig{})
	const w, h = 4000, 3000
	crop := image.Rect(1268, 1068, 2940, 2805)
	pants, hand := image.Rect(1300, 1100, 2908, 2773), image.Rect(1320, 1150, 1441, 1289)
	base, mask := image.NewNRGBA(image.Rect(0, 0, w, h)), image.NewNRGBA(image.Rect(0, 0, crop.Dx(), crop.Dy()))
	outside, fabric, blue := color.NRGBA{R: 99, G: 19, B: 211}, color.NRGBA{R: 142, G: 22, B: 33, A: 255}, color.NRGBA{G: 20, B: 211, A: 255}
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			p := image.Pt(x, y)
			if !p.In(crop) {
				base.SetNRGBA(x, y, outside)
				continue
			}
			base.SetNRGBA(x, y, fabric)
			if !p.In(pants) || p.In(hand) {
				mask.SetNRGBA(x-crop.Min.X, y-crop.Min.Y, color.NRGBA{A: 255})
			}
		}
	}
	store := func(im *image.NRGBA) providerMedia {
		t.Helper()
		var b bytes.Buffer
		if err := png.Encode(&b, im); err != nil {
			t.Fatal(err)
		}
		r, _, err := s.storeResource(task.UserID, "image", "in.png", "image/png", int64(b.Len()), 0, 0, 0, &b, nil, true)
		if err != nil {
			t.Fatal(err)
		}
		return providerMedia{ID: r.ID, StorageKey: "resource:" + r.ID, Name: "in.png"}
	}
	orig, m := store(base), store(mask)
	meta := map[string]any{"edit": strictRegionEdit, "regionCrop": map[string]any{"x": crop.Min.X, "y": crop.Min.Y, "width": crop.Dx(), "height": crop.Dy()}}
	in := canvasGenerationInput{Mode: "image", Metadata: meta, Config: providerConfig{InterfaceType: "openai-image", Size: "1024x1024"}, ImageCapability: DefaultImageCapabilityConfig("openai-image", "fixture"), ReferenceImages: []providerMedia{orig}, Mask: &m}
	raw, _ := json.Marshal(in)
	if err := db.Model(task).Update("input_json", string(raw)).Error; err != nil {
		t.Fatal(err)
	}
	if err := s.hydrateGenerationMedia(task.UserID, &in, providerMediaHydrationPolicy{}); err != nil {
		t.Fatal(err)
	}
	request := protocolRequestFromInput(in)
	if len(request.Images) != 2 || request.Images[1].Role != "mask" {
		t.Fatal("expected crop and mask")
	}
	for i, r := range request.Images {
		if r.URL != "" || !strings.HasPrefix(r.DataURL, "data:image/png;base64,") || r.Metadata["storageKey"] != "" {
			t.Fatal("outbound reference leaked a full resource")
		}
		_, b, err := decodeProviderDataURL(r.DataURL)
		if err != nil {
			t.Fatal(err)
		}
		im, err := strictPNG(bytes.NewReader(b))
		if err != nil || im.Bounds().Size() != image.Pt(1024, 1024) {
			t.Fatal("unexpected outbound shape", err)
		}
		if i == 0 {
			for p := 0; p < len(im.Pix); p += 4 {
				if im.Pix[p] == outside.R && im.Pix[p+2] == outside.B {
					t.Fatal("sent a pixel outside the crop")
				}
			}
		} else if im.NRGBAAt(512, 512).A != 0 || im.NRGBAAt(0, 512).A != 255 || im.NRGBAAt(85, 85).A != 255 {
			t.Fatal("wrong polarity, protection or letterbox")
		}
	}
	candidate := image.NewNRGBA(image.Rect(0, 0, 1024, 1024))
	for y := 0; y < 1024; y++ {
		for x := 0; x < 1024; x++ {
			candidate.SetNRGBA(x, y, color.NRGBA{R: uint8(x), G: uint8(y), B: blue.B, A: 255})
		}
	}
	var b bytes.Buffer
	if err := png.Encode(&b, candidate); err != nil {
		t.Fatal(err)
	}
	staged, err := s.stageInlineMedia(b.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	if err := s.saveMediaCheckpoint(task, &mediaCheckpoint{Mode: "image", StartedAt: time.Now(), Items: []mediaCheckpointItem{{TempName: staged, MIMEType: "image/png"}}}, "local_save"); err != nil {
		t.Fatal(err)
	}
	restarted := &Service{repo: s.repo, dataDir: s.dataDir}
	stored, err := s.repo.Task(task.ID)
	if err != nil {
		t.Fatal(err)
	}
	out, err := restarted.resumeTaskMedia(context.Background(), stored)
	if err != nil {
		t.Fatal(err)
	}
	item := out["images"].([]any)[0].(map[string]any)
	stream, err := s.OpenResourceRange(task.UserID, item["resourceId"].(string), "")
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Body.Close()
	result, err := png.Decode(stream.Body)
	if err != nil || result.Bounds() != base.Bounds() {
		t.Fatal("not an original-size PNG", err)
	}
	allowed, blended := 0, 0
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			p := image.Pt(x, y)
			want := base.NRGBAAt(x, y)
			got := color.NRGBAModel.Convert(result.At(x, y)).(color.NRGBA)
			if p.In(pants) && !p.In(hand) {
				// Independently computed letterbox: 986x1024 content, 19px horizontal padding.
				sx := 19 + int((float64(x-crop.Min.X)+0.5)*986/1672)
				sy := int((float64(y-crop.Min.Y) + 0.5) * 1024 / 1737)
				c := color.NRGBA{R: uint8(sx), G: uint8(sy), B: blue.B, A: 255}
				outer := min(x-pants.Min.X+1, pants.Max.X-x, y-pants.Min.Y+1, pants.Max.Y-y)
				hole := max(hand.Min.X-x, x-hand.Max.X+1, hand.Min.Y-y, y-hand.Max.Y+1)
				edge := min(outer, hole)
				allowed++
				if edge > 32 {
					want = c
				} else if edge > 1 {
					if got.A != 255 || got.R < min(want.R, c.R) || got.R > max(want.R, c.R) || got.G < min(want.G, c.G) || got.G > max(want.G, c.G) || got.B < want.B || got.B > c.B {
						t.Fatalf("invalid recovered transition at %v: %v", p, got)
					}
					if got.B > want.B && got.B < c.B {
						blended++
					}
					continue
				}
			}
			if got != want {
				t.Fatalf("wrong delivered pixel %d,%d", x, y)
			}
		}
	}
	if allowed != 2673365 || blended == 0 {
		t.Fatalf("allowed=%d blended=%d", allowed, blended)
	}
}

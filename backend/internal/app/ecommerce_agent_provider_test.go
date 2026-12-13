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
	"testing"
	"time"
)

func TestEcommerceAgentImageEditSendsReferenceAndSupportedSize(t *testing.T) {
	t.Setenv("CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS", "127.0.0.1")
	pixel := image.NewRGBA(image.Rect(0, 0, 1, 1))
	pixel.Set(0, 0, color.RGBA{R: 255, A: 255})
	wantSize := "1024x1536"
	var pngBody bytes.Buffer
	if err := png.Encode(&pngBody, pixel); err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if (r.URL.Path != "/images/edits" && r.URL.Path != "/v1/images/edits") || r.Header.Get("Authorization") != "Bearer server-key" {
			t.Errorf("request target/auth: %s %s", r.URL.Path, r.Header.Get("Authorization"))
		}
		if err := r.ParseMultipartForm(2 << 20); err != nil {
			t.Error(err)
			return
		}
		if r.FormValue("size") != wantSize || r.FormValue("model") != "gpt-image-1" || r.FormValue("prompt") != "faithful product" {
			t.Errorf("form fields: %v", r.MultipartForm.Value)
		}
		file, _, err := r.FormFile("image")
		if err != nil {
			t.Error(err)
			return
		}
		defer file.Close()
		var received bytes.Buffer
		_, _ = received.ReadFrom(file)
		if !bytes.Equal(received.Bytes(), pngBody.Bytes()) {
			t.Error("source product pixels were not sent")
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"data": []map[string]string{{"b64_json": base64.StdEncoding.EncodeToString(pngBody.Bytes())}}})
	}))
	defer server.Close()
	cfg := ecommerceProviderConfig{ImageBaseURL: server.URL, ImageKey: "server-key", ImageModel: "gpt-image-1", ImageTimeout: time.Second}
	got, upstreamURL, err := ecommerceImage(context.Background(), cfg, "test-task", "faithful product", "9:16", "image/png", pngBody.Bytes(), 32000)
	if err != nil || upstreamURL != "" || !bytes.Equal(got, pngBody.Bytes()) {
		t.Fatalf("image result bytes=%d url=%q err=%v", len(got), upstreamURL, err)
	}
	cfg.ImageProvider = &providerConfig{BaseURL: server.URL + "/v1", APIKey: "server-key", APIFormat: "openai", Model: "gpt-image-1"}
	got, upstreamURL, err = ecommerceImage(context.Background(), cfg, "test-task", "faithful product", "9:16", "image/png", pngBody.Bytes(), 32000)
	if err != nil || upstreamURL != "" || !bytes.Equal(got, pngBody.Bytes()) {
		t.Fatalf("existing provider transport: bytes=%d url=%q err=%v", len(got), upstreamURL, err)
	}
	wantSize = "1024x1824"
	cfg.ImageProvider.CapabilityConfig = &ModelCapabilityConfig{Image: &ImageCapabilityConfig{Size: ImageSizeConfig{Presets: []ImageSizePreset{{Tier: "1k", Ratio: "9:16", Size: wantSize, Width: 1024, Height: 1824}}, DefaultTier: "1k"}}}
	got, upstreamURL, err = ecommerceImage(context.Background(), cfg, "test-task", "faithful product", "9:16", "image/png", pngBody.Bytes(), 32000)
	if err != nil || upstreamURL != "" || !bytes.Equal(got, pngBody.Bytes()) {
		t.Fatalf("channel size preset: bytes=%d url=%q err=%v", len(got), upstreamURL, err)
	}
	if _, _, err := ecommerceImage(context.Background(), cfg, "test-task", "faithful product", "16:9", "image/png", pngBody.Bytes(), 32000); err == nil {
		t.Fatal("unsupported channel aspect ratio was sent upstream")
	}
}

// 本 Fork 未设置 AI_MODE 时按 live 处理；上游默认 disabled 会让 /ecommerce 的创意方向拿到未经服务端改写的原始回复。
func TestEcommerceConfigDefaultsToLiveMode(t *testing.T) {
	t.Setenv("AI_MODE", "")
	if mode := ecommerceConfig().Mode; mode != "live" {
		t.Fatalf("default AI_MODE = %q, want live", mode)
	}
	t.Setenv("AI_MODE", " Disabled ")
	if mode := ecommerceConfig().Mode; mode != "disabled" {
		t.Fatalf("explicit AI_MODE = %q, want disabled", mode)
	}
}

func TestEcommerceRequestUsesOutboundHTTPClientSSRFPolicy(t *testing.T) {
	for _, env := range []string{"HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"} {
		t.Setenv(env, "")
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer server.Close()

	t.Setenv("CANVAS_ALLOW_PRIVATE_UPSTREAMS", "false")
	t.Setenv("CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS", "")
	if _, _, err := ecommerceRequest(context.Background(), server.URL, "k", time.Second, []byte(`{}`), "application/json", 1); err == nil {
		t.Fatal("ecommerceRequest should block loopback address when private upstreams are not allowlisted")
	}

	t.Setenv("CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS", "127.0.0.1")
	data, status, err := ecommerceRequest(context.Background(), server.URL, "k", time.Second, []byte(`{}`), "application/json", 1)
	if err != nil || status != http.StatusOK || string(data) != `{"ok":true}` {
		t.Fatalf("allowlisted ecommerceRequest got status=%d data=%q err=%v", status, string(data), err)
	}
}

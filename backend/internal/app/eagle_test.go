package app

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestNormalizeEagleItemCollectionsKeepsEmptyArrays(t *testing.T) {
	item := &EagleItem{}
	normalizeEagleItemCollections(item)

	if item.FolderIDs == nil || len(item.FolderIDs) != 0 {
		t.Fatalf("folder IDs = %#v, want a non-nil empty slice", item.FolderIDs)
	}
	if item.Tags == nil || len(item.Tags) != 0 {
		t.Fatalf("tags = %#v, want a non-nil empty slice", item.Tags)
	}
}

func TestEagleHTTPClientUsesSingletonDirectTransport(t *testing.T) {
	if eagleHTTPClient == nil || eagleHTTPClient.Transport != eagleDirectTransport {
		t.Fatal("eagleHTTPClient should reuse singleton eagleDirectTransport")
	}
	if eagleDirectTransport.Proxy != nil {
		t.Fatal("eagleDirectTransport must bypass proxy for loopback requests")
	}
}

func TestEagleJSONRequestWithContextHonorsCancellation(t *testing.T) {
	started := make(chan struct{})
	release := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(started)
		select {
		case <-r.Context().Done():
		case <-release:
		}
	}))
	defer func() {
		close(release)
		server.Close()
	}()

	baseURL, err := url.Parse(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	errCh := make(chan error, 1)
	go func() {
		var out map[string]any
		errCh <- eagleJSONRequestWithContext(ctx, http.MethodGet, baseURL, "/api/library/info", nil, &out)
	}()

	<-started
	cancel()
	if err := <-errCh; !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v, want context.Canceled", err)
	}
}

func TestEagleJSONRequestWithContextLimitsResponseBody(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"status":"success","pad":"`))
		chunk := strings.Repeat("a", 64<<10)
		for written := 0; written < eagleMaxResponseBytes+(256<<10); written += len(chunk) {
			if _, err := w.Write([]byte(chunk)); err != nil {
				return
			}
		}
		_, _ = w.Write([]byte(`"}`))
	}))
	defer server.Close()

	baseURL, err := url.Parse(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	var out map[string]any
	if err := eagleJSONRequestWithContext(context.Background(), http.MethodGet, baseURL, "/api/library/info", nil, &out); err == nil {
		t.Fatal("oversized Eagle response should fail decoding under 8MiB LimitReader")
	}
}

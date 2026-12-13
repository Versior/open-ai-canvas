package app

import (
	"context"
	"errors"
	"io"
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

type eagleRoundTripFunc func(*http.Request) (*http.Response, error)

func (fn eagleRoundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) {
	return fn(req)
}

func TestEagleServiceMethodsPropagateContext(t *testing.T) {
	type ctxKey struct{}
	const marker = "eagle-ctx-marker"

	svc := &Service{}
	prevClient := eagleHTTPClient
	t.Cleanup(func() { eagleHTTPClient = prevClient })

	makeJSONResponse := func(body string) *http.Response {
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": []string{"application/json"}},
			Body:       io.NopCloser(strings.NewReader(body)),
		}
	}

	singleHopCases := []struct {
		name     string
		wantPath string
		invoke   func(ctx context.Context) error
	}{
		{
			name:     "EagleLibrary",
			wantPath: "/api/library/info",
			invoke: func(ctx context.Context) error {
				_, err := svc.EagleLibrary(ctx, "")
				return err
			},
		},
		{
			name:     "EagleItems",
			wantPath: "/api/item/list",
			invoke: func(ctx context.Context) error {
				_, err := svc.EagleItems(ctx, "", EagleItemQuery{Limit: 10})
				return err
			},
		},
		{
			name:     "AddEagleItem",
			wantPath: "/api/item/addFromURL",
			invoke: func(ctx context.Context) error {
				_, err := svc.AddEagleItem(ctx, "", EagleAddItemRequest{
					URL:  "data:image/png;base64,iVBORw0KGgo=",
					Name: "sample.png",
				})
				return err
			},
		},
		{
			name:     "CreateEagleFolder",
			wantPath: "/api/folder/create",
			invoke: func(ctx context.Context) error {
				return svc.CreateEagleFolder(ctx, "", "Shots", "")
			},
		},
	}

	for _, tc := range singleHopCases {
		t.Run(tc.name, func(t *testing.T) {
			var gotPath string
			var gotMarker any
			eagleHTTPClient = &http.Client{Transport: eagleRoundTripFunc(func(req *http.Request) (*http.Response, error) {
				gotPath = req.URL.Path
				gotMarker = req.Context().Value(ctxKey{})
				<-req.Context().Done()
				return nil, req.Context().Err()
			})}

			ctx, cancel := context.WithCancel(context.WithValue(context.Background(), ctxKey{}, marker))
			cancel()

			err := tc.invoke(ctx)
			if !errors.Is(err, context.Canceled) {
				t.Fatalf("err = %v, want context.Canceled", err)
			}
			if gotPath != tc.wantPath {
				t.Fatalf("path = %q, want %q", gotPath, tc.wantPath)
			}
			if gotMarker != marker {
				t.Fatalf("context marker = %v, want %q", gotMarker, marker)
			}
		})
	}

	twoHopCases := []struct {
		name   string
		invoke func(ctx context.Context) error
	}{
		{
			name: "OpenEagleItemFile",
			invoke: func(ctx context.Context) error {
				_, err := svc.OpenEagleItemFile(ctx, "", "item-123")
				return err
			},
		},
		{
			name: "OpenEagleItemThumbnail",
			invoke: func(ctx context.Context) error {
				_, err := svc.OpenEagleItemThumbnail(ctx, "", "item-123")
				return err
			},
		},
	}

	for _, tc := range twoHopCases {
		t.Run(tc.name, func(t *testing.T) {
			var paths []string
			var markers []any
			ctx, cancel := context.WithCancel(context.WithValue(context.Background(), ctxKey{}, marker))
			defer cancel()

			eagleHTTPClient = &http.Client{Transport: eagleRoundTripFunc(func(req *http.Request) (*http.Response, error) {
				paths = append(paths, req.URL.Path)
				markers = append(markers, req.Context().Value(ctxKey{}))
				if req.URL.Path == "/api/library/info" {
					return makeJSONResponse(`{"status":"success","data":{"applicationVersion":"4.0","folders":[],"library":{"name":"demo","path":"/tmp/demo.library"}}}`), nil
				}
				cancel()
				<-req.Context().Done()
				return nil, req.Context().Err()
			})}

			err := tc.invoke(ctx)
			if !errors.Is(err, context.Canceled) {
				t.Fatalf("err = %v, want context.Canceled", err)
			}
			if len(paths) != 2 || paths[0] != "/api/library/info" || paths[1] != "/api/item/thumbnail" {
				t.Fatalf("paths = %#v, want [/api/library/info /api/item/thumbnail]", paths)
			}
			if len(markers) != 2 || markers[0] != marker || markers[1] != marker {
				t.Fatalf("markers = %#v, want [%q %q]", markers, marker, marker)
			}
		})
	}
}

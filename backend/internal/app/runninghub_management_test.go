package app

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRunningHubManagementRejectsSSRFAndInsecureBaseURL(t *testing.T) {
	svc := &Service{}
	// Even with the global private-upstream toggle enabled, RunningHub management
	// must apply the stricter CustomRelay policy (ignoring global bypass).
	t.Setenv("CANVAS_ALLOW_PRIVATE_UPSTREAMS", "true")
	t.Setenv("CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS", "")

	blockedURLs := []string{
		"http://127.0.0.1:8080",
		"https://127.0.0.1:8080",
		"http://169.254.169.254",
		"https://169.254.169.254/latest/meta-data",
		"https://10.0.0.1",
		"https://100.64.0.1",
		"http://example.com",
		"https://user:pass@www.runninghub.cn",
		"https://www.runninghub.cn#frag",
	}

	for _, baseURL := range blockedURLs {
		if _, err := svc.FetchRunningHubWorkflowInfo(context.Background(), RunningHubWorkflowFetchRequest{
			BaseURL:    baseURL,
			APIKey:     "rh-test-key",
			WorkflowID: "wf-1",
		}); err == nil {
			t.Errorf("FetchRunningHubWorkflowInfo(%q) succeeded, want SSRF/policy rejection", baseURL)
		}
		if _, err := svc.FetchRunningHubAppInfo(context.Background(), RunningHubWorkflowFetchRequest{
			BaseURL:  baseURL,
			APIKey:   "rh-test-key",
			WebappID: "app-1",
		}); err == nil {
			t.Errorf("FetchRunningHubAppInfo(%q) succeeded, want SSRF/policy rejection", baseURL)
		}
	}
}

func TestRunningHubManagementRejectsRedirects(t *testing.T) {
	targetHit := false
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		targetHit = true
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"code":0,"data":{"prompt":"{}"}}`))
	}))
	defer target.Close()

	redirector := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, target.URL+"/secret", http.StatusFound)
	}))
	defer redirector.Close()

	t.Setenv("CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS", "127.0.0.1")
	svc := &Service{}

	_, err := svc.FetchRunningHubWorkflowInfo(context.Background(), RunningHubWorkflowFetchRequest{
		BaseURL:    redirector.URL,
		APIKey:     "rh-test-key",
		WorkflowID: "wf-redirect",
	})
	if err == nil {
		t.Fatal("FetchRunningHubWorkflowInfo() followed redirect, want rejection")
	}
	if !strings.Contains(err.Error(), "不允许重定向") {
		t.Fatalf("FetchRunningHubWorkflowInfo() error = %v, want redirect rejection", err)
	}
	if targetHit {
		t.Fatal("redirect target was unexpectedly contacted")
	}

	_, err = svc.FetchRunningHubAppInfo(context.Background(), RunningHubWorkflowFetchRequest{
		BaseURL:  redirector.URL,
		APIKey:   "rh-test-key",
		WebappID: "app-redirect",
	})
	if err == nil {
		t.Fatal("FetchRunningHubAppInfo() followed redirect, want rejection")
	}
	if !strings.Contains(err.Error(), "不允许重定向") {
		t.Fatalf("FetchRunningHubAppInfo() error = %v, want redirect rejection", err)
	}
	if targetHit {
		t.Fatal("redirect target was unexpectedly contacted")
	}
}

func TestRunningHubManagementFetchesAllowlistedUpstream(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/openapi/getJsonApiFormat":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 0,
				"data": map[string]any{
					"prompt": `{"1":{"class_type":"CLIPTextEncode","inputs":{"text":"hello"}}}`,
				},
			})
		case "/api/webapp/apiCallDemo":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 0,
				"data": map[string]any{
					"nodeInfoList": []map[string]any{
						{"nodeId": "10", "fieldName": "prompt", "fieldValue": "hi", "fieldType": "STRING"},
					},
				},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer upstream.Close()

	t.Setenv("CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS", "127.0.0.1")
	svc := &Service{}

	workflowResult, err := svc.FetchRunningHubWorkflowInfo(context.Background(), RunningHubWorkflowFetchRequest{
		BaseURL:    upstream.URL,
		APIKey:     "rh-test-key",
		WorkflowID: "wf-123",
	})
	if err != nil {
		t.Fatalf("FetchRunningHubWorkflowInfo() error = %v", err)
	}
	if workflowResult["workflowId"] != "wf-123" || workflowResult["kind"] != "workflow" {
		t.Fatalf("unexpected workflow result: %#v", workflowResult)
	}

	appResult, err := svc.FetchRunningHubAppInfo(context.Background(), RunningHubWorkflowFetchRequest{
		BaseURL:  upstream.URL,
		APIKey:   "rh-test-key",
		WebappID: "app-456",
	})
	if err != nil {
		t.Fatalf("FetchRunningHubAppInfo() error = %v", err)
	}
	if appResult["webappId"] != "app-456" || appResult["kind"] != "app" {
		t.Fatalf("unexpected app result: %#v", appResult)
	}
}

package handler

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"yingce/backend/internal/auth"
	"yingce/backend/internal/database"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
	"yingce/backend/internal/service"

	"github.com/gin-gonic/gin"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func newRunningHubTestRouter(t *testing.T) (*gin.Engine, *service.Service, *gorm.DB) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = sqlDB.Close() })
	if err := database.MigrateSchema(db); err != nil {
		t.Fatal(err)
	}
	dataDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dataDir, ".settings-key"), []byte("0123456789abcdef0123456789abcdef"), 0o600); err != nil {
		t.Fatal(err)
	}
	svc := service.New(repository.New(db), dataDir)
	previous := runtimeService
	ConfigureRuntime(svc)
	t.Cleanup(func() {
		ConfigureRuntime(previous)
		svc.Close()
	})
	router := gin.New()
	api := router.Group("/api")
	RegisterRunningHubRoutes(api, svc)
	return router, svc, db
}

func runningHubSessionCookie(t *testing.T, db *gorm.DB, userID string) *http.Cookie {
	t.Helper()
	sessionID := "rh-sess-" + userID
	token := "rh-token-" + userID
	session := model.AuthSession{
		ID:        sessionID,
		UserID:    userID,
		TokenHash: auth.HashToken(token),
		ExpiresAt: time.Now().Add(time.Hour),
	}
	if err := db.Create(&session).Error; err != nil {
		t.Fatalf("create auth session: %v", err)
	}
	return &http.Cookie{Name: service.SessionCookieName, Value: sessionID + "." + token}
}

func TestRunningHubRoutesEnforceRateLimitAndSSRFGuard(t *testing.T) {
	router, svc, db := newRunningHubTestRouter(t)

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/openapi/getJsonApiFormat":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 0,
				"data": map[string]any{"prompt": `{}`},
			})
		case "/api/webapp/apiCallDemo":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 0,
				"data": map[string]any{"nodeInfoList": []any{}},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer upstream.Close()
	t.Setenv("CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS", "127.0.0.1")

	userA := &model.User{ID: "rh-user-a", Username: "rh_user_a", Role: model.UserRoleUser, Status: model.UserStatusActive}
	userB := &model.User{ID: "rh-user-b", Username: "rh_user_b", Role: model.UserRoleUser, Status: model.UserStatusActive}
	for _, u := range []*model.User{userA, userB} {
		if err := db.Create(u).Error; err != nil {
			t.Fatal(err)
		}
		if _, err := svc.SetUserPluginEnabled(u, "runninghub-workflow-provider", true); err != nil {
			t.Fatalf("enable runninghub plugin for %s: %v", u.ID, err)
		}
	}
	cookieA := runningHubSessionCookie(t, db, userA.ID)
	cookieB := runningHubSessionCookie(t, db, userB.ID)

	postJSON := func(path string, cookie *http.Cookie, payload map[string]any) *httptest.ResponseRecorder {
		raw, err := json.Marshal(payload)
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(raw))
		req.Header.Set("Content-Type", "application/json")
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec
	}

	// 1. Metadata SSRF target is rejected with 400 Bad Request (counts as request #1 for userA).
	ssrfRes := postJSON("/api/runninghub/workflow-info", cookieA, map[string]any{
		"baseUrl":    "http://169.254.169.254",
		"apiKey":     "rh-key",
		"workflowId": "wf-ssrf",
	})
	if ssrfRes.Code != http.StatusBadRequest {
		t.Fatalf("SSRF status = %d, want 400, body = %s", ssrfRes.Code, ssrfRes.Body.String())
	}

	// 2. Remaining quota up to runningHubInfoRateLimitPerMinute succeeds across both routes.
	for i := 1; i < runningHubInfoRateLimitPerMinute; i++ {
		var rec *httptest.ResponseRecorder
		if i%2 == 0 {
			rec = postJSON("/api/runninghub/workflow-info", cookieA, map[string]any{
				"baseUrl":    upstream.URL,
				"apiKey":     "rh-key",
				"workflowId": "wf-1",
			})
		} else {
			rec = postJSON("/api/runninghub/app-info", cookieA, map[string]any{
				"baseUrl":  upstream.URL,
				"apiKey":   "rh-key",
				"webappId": "app-1",
			})
		}
		if rec.Code != http.StatusOK {
			t.Fatalf("request %d status = %d, want 200, body = %s", i+1, rec.Code, rec.Body.String())
		}
	}

	// 3. Next request for userA on either endpoint hits 429 Too Many Requests.
	limitedWorkflow := postJSON("/api/runninghub/workflow-info", cookieA, map[string]any{
		"baseUrl":    upstream.URL,
		"apiKey":     "rh-key",
		"workflowId": "wf-1",
	})
	if limitedWorkflow.Code != http.StatusTooManyRequests || limitedWorkflow.Header().Get("Retry-After") == "" {
		t.Fatalf("workflow-info over-limit status = %d, Retry-After = %q, body = %s", limitedWorkflow.Code, limitedWorkflow.Header().Get("Retry-After"), limitedWorkflow.Body.String())
	}
	limitedApp := postJSON("/api/runninghub/app-info", cookieA, map[string]any{
		"baseUrl":  upstream.URL,
		"apiKey":   "rh-key",
		"webappId": "app-1",
	})
	if limitedApp.Code != http.StatusTooManyRequests {
		t.Fatalf("app-info over-limit status = %d, want 429, body = %s", limitedApp.Code, limitedApp.Body.String())
	}

	// 4. Separate user (userB) has an independent per-user quota and still succeeds.
	otherUserRes := postJSON("/api/runninghub/app-info", cookieB, map[string]any{
		"baseUrl":  upstream.URL,
		"apiKey":   "rh-key",
		"webappId": "app-1",
	})
	if otherUserRes.Code != http.StatusOK {
		t.Fatalf("userB status = %d, want 200, body = %s", otherUserRes.Code, otherUserRes.Body.String())
	}
}

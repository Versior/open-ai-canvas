package handler

import (
	"bytes"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"yingce/backend/internal/service"

	"github.com/gin-gonic/gin"
)

func TestDefaultBodyLimitMiddleware(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	api := router.Group("/api")
	api.Use(DefaultBodyLimitMiddleware(DefaultAPIBodyLimit))

	echo := func(c *gin.Context) {
		body, err := io.ReadAll(c.Request.Body)
		if err != nil {
			var maxErr *http.MaxBytesError
			if errors.As(err, &maxErr) {
				c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "too_large"})
				return
			}
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		c.JSON(http.StatusOK, gin.H{"size": len(body)})
	}

	api.POST("/regular/json", echo)
	api.PUT("/regular/item", echo)
	api.PATCH("/regular/item", echo)
	api.POST("/regular/upload-spoof", echo)
	api.GET("/regular/read", echo)
	api.POST("/resources", echo)
	api.POST("/teams/:teamId/workspace/resources", echo)
	api.PUT("/resources/uploads/:id/chunks/:index", echo)
	api.PUT("/teams/:teamId/workspace/resources/uploads/:id/chunks/:index", echo)
	api.PUT("/auth/profile/avatar", echo)
	api.POST("/admin/settings/appearance/assets/:slot", echo)
	api.POST("/admin/settings/appearance/avatar-bundles", echo)
	api.POST("/appearance/avatar-bundles", echo)
	api.POST("/admin/settings/appearance/live2d", echo)
	api.POST("/appearance/live2d", echo)
	api.POST("/admin/agent-pets/import", echo)
	api.POST("/admin/announcement-images", echo)
	api.POST("/admin/ecommerce/skills/install", echo)
	api.POST("/feedbacks/attachments", echo)
	api.POST("/admin/pose-library/import", echo)
	api.POST("/admin/pose-library/items", echo)
	api.POST("/admin/studio-models/import", echo)
	api.POST("/skills/install", echo)
	api.PUT("/skills/:id/files", echo)
	api.PUT("/admin/skills/:id/files", echo)
	api.POST("/plugins", echo)
	api.POST("/plugins/eagle/items", echo)
	api.POST("/admin/channels/import", echo)
	api.POST("/ai/custom", echo)
	api.POST("/ai/system/:channelId/*path", echo)
	api.PATCH("/canvas-projects/:id/operations", echo)
	api.PATCH("/teams/:teamId/workspace/canvas-projects/:id/operations", echo)
	api.POST("/canvas-transfers/exports", echo)
	api.POST("/canvas-transfers/imports", echo)
	api.POST("/canvas-transfers/imports/:id/files/:fileId", echo)
	api.POST("/tasks", echo)
	api.POST("/teams/:teamId/workspace/tasks/quote", echo)
	api.POST("/workbench/tasks", echo)
	api.POST("/timeline/renders", echo)
	api.PUT("/assets/:id", echo)
	api.POST("/dramas", echo)
	api.PUT("/dramas/:id/draft", echo)
	api.POST("/projects/:id/units/import", echo)
	api.POST("/creation-runs/:id/canvas-commit", echo)

	overPayload := bytes.Repeat([]byte("a"), int(DefaultAPIBodyLimit)+1024)
	smallPayload := []byte(`{"ok":true}`)

	// 1. 常规 JSON 写路由超限被拒（带 Content-Length 与 chunked 两种模式）。
	for _, method := range []string{http.MethodPost, http.MethodPut, http.MethodPatch} {
		path := "/api/regular/item"
		if method == http.MethodPost {
			path = "/api/regular/json"
		}
		req := httptest.NewRequest(method, path, bytes.NewReader(overPayload))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != http.StatusRequestEntityTooLarge {
			t.Fatalf("%s %s with Content-Length > 4MiB: got %d, want 413", method, path, rec.Code)
		}

		chunkedReq := httptest.NewRequest(method, path, io.NopCloser(bytes.NewReader(overPayload)))
		chunkedReq.ContentLength = -1
		chunkedReq.Header.Set("Content-Type", "application/json")
		chunkedRec := httptest.NewRecorder()
		router.ServeHTTP(chunkedRec, chunkedReq)
		if chunkedRec.Code != http.StatusRequestEntityTooLarge {
			t.Fatalf("%s %s chunked > 4MiB: got %d, want 413", method, path, chunkedRec.Code)
		}

		okReq := httptest.NewRequest(method, path, bytes.NewReader(smallPayload))
		okReq.Header.Set("Content-Type", "application/json")
		okRec := httptest.NewRecorder()
		router.ServeHTTP(okRec, okReq)
		if okRec.Code != http.StatusOK {
			t.Fatalf("%s %s small payload: got %d, want 200", method, path, okRec.Code)
		}
	}

	// 2. 普通路由伪造 multipart/form-data 或包含 /upload 字样不能绕过 4MiB 默认保护。
	for _, tc := range []struct {
		method      string
		path        string
		contentType string
	}{
		{http.MethodPost, "/api/regular/json", "multipart/form-data; boundary=abc"},
		{http.MethodPut, "/api/regular/item", "multipart/form-data; boundary=abc"},
		{http.MethodPatch, "/api/regular/item", "multipart/form-data; boundary=abc"},
		{http.MethodPost, "/api/regular/upload-spoof", "application/json"},
		{http.MethodPost, "/api/regular/upload-spoof", "multipart/form-data; boundary=abc"},
	} {
		req := httptest.NewRequest(tc.method, tc.path, bytes.NewReader(overPayload))
		req.Header.Set("Content-Type", tc.contentType)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != http.StatusRequestEntityTooLarge {
			t.Fatalf("spoofed %s %s (%s) with Content-Length > 4MiB: got %d, want 413", tc.method, tc.path, tc.contentType, rec.Code)
		}

		chunkedReq := httptest.NewRequest(tc.method, tc.path, io.NopCloser(bytes.NewReader(overPayload)))
		chunkedReq.ContentLength = -1
		chunkedReq.Header.Set("Content-Type", tc.contentType)
		chunkedRec := httptest.NewRecorder()
		router.ServeHTTP(chunkedRec, chunkedReq)
		if chunkedRec.Code != http.StatusRequestEntityTooLarge {
			t.Fatalf("spoofed %s %s (%s) chunked > 4MiB: got %d, want 413", tc.method, tc.path, tc.contentType, chunkedRec.Code)
		}
	}

	// 3. 明确登记的 multipart 上传与大载荷豁免路由不受 4MiB 限制误伤。
	exemptCalls := []struct {
		method      string
		path        string
		contentType string
	}{
		{http.MethodPost, "/api/resources", "multipart/form-data; boundary=abc"},
		{http.MethodPost, "/api/teams/t1/workspace/resources", "multipart/form-data; boundary=abc"},
		{http.MethodPut, "/api/resources/uploads/s1/chunks/0", "application/octet-stream"},
		{http.MethodPut, "/api/teams/t1/workspace/resources/uploads/s1/chunks/0", "application/octet-stream"},
		{http.MethodPut, "/api/auth/profile/avatar", "multipart/form-data; boundary=abc"},
		{http.MethodPost, "/api/admin/settings/appearance/assets/logo", "multipart/form-data; boundary=abc"},
		{http.MethodPost, "/api/admin/settings/appearance/avatar-bundles", "multipart/form-data; boundary=abc"},
		{http.MethodPost, "/api/appearance/avatar-bundles", "multipart/form-data; boundary=abc"},
		{http.MethodPost, "/api/admin/settings/appearance/live2d", "multipart/form-data; boundary=abc"},
		{http.MethodPost, "/api/appearance/live2d", "multipart/form-data; boundary=abc"},
		{http.MethodPost, "/api/admin/agent-pets/import", "multipart/form-data; boundary=abc"},
		{http.MethodPost, "/api/admin/announcement-images", "multipart/form-data; boundary=abc"},
		{http.MethodPost, "/api/admin/ecommerce/skills/install", "multipart/form-data; boundary=abc"},
		{http.MethodPost, "/api/feedbacks/attachments", "multipart/form-data; boundary=abc"},
		{http.MethodPost, "/api/admin/pose-library/import", "multipart/form-data; boundary=abc"},
		{http.MethodPost, "/api/admin/pose-library/items", "multipart/form-data; boundary=abc"},
		{http.MethodPost, "/api/admin/studio-models/import", "multipart/form-data; boundary=abc"},
		{http.MethodPost, "/api/skills/install", "multipart/form-data; boundary=abc"},
		{http.MethodPut, "/api/skills/skill-1/files", "application/json"},
		{http.MethodPut, "/api/admin/skills/skill-1/files", "application/json"},
		{http.MethodPost, "/api/plugins", "multipart/form-data; boundary=abc"},
		{http.MethodPost, "/api/plugins/eagle/items", "application/json"},
		{http.MethodPost, "/api/admin/channels/import", "application/json"},
		{http.MethodPost, "/api/ai/custom", "application/json"},
		{http.MethodPost, "/api/ai/system/ch1/v1/chat/completions", "application/json"},
		{http.MethodPatch, "/api/canvas-projects/p1/operations", "application/json"},
		{http.MethodPatch, "/api/teams/t1/workspace/canvas-projects/p1/operations", "application/json"},
		{http.MethodPost, "/api/canvas-transfers/exports", "application/json"},
		{http.MethodPost, "/api/canvas-transfers/imports", "application/json"},
		{http.MethodPost, "/api/canvas-transfers/imports/imp1/files/f1", "multipart/form-data; boundary=abc"},
		{http.MethodPost, "/api/tasks", "application/json"},
		{http.MethodPost, "/api/teams/t1/workspace/tasks/quote", "application/json"},
		{http.MethodPost, "/api/workbench/tasks", "application/json"},
		{http.MethodPost, "/api/timeline/renders", "application/json"},
		{http.MethodPut, "/api/assets/a1", "application/json"},
		{http.MethodPost, "/api/dramas", "application/json"},
		{http.MethodPut, "/api/dramas/d1/draft", "application/json"},
		{http.MethodPost, "/api/projects/p1/units/import", "application/json"},
		{http.MethodPost, "/api/creation-runs/r1/canvas-commit", "application/json"},
	}
	for _, tc := range exemptCalls {
		req := httptest.NewRequest(tc.method, tc.path, bytes.NewReader(overPayload))
		req.Header.Set("Content-Type", tc.contentType)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("exempt route %s %s rejected: got %d, want 200", tc.method, tc.path, rec.Code)
		}
	}
}

func TestRegisterCanvasAPIMountsDefaultBodyLimit(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	RegisterCanvasAPI(router.Group("/api"), &service.Service{})

	over := strings.Repeat("x", int(DefaultAPIBodyLimit)+1024)
	for _, contentType := range []string{"application/json", "multipart/form-data; boundary=spoof"} {
		req := httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader(over))
		req.Header.Set("Content-Type", contentType)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != http.StatusRequestEntityTooLarge {
			t.Fatalf("POST /api/auth/login (%s) > 4MiB: got %d, want 413 (body=%s)", contentType, rec.Code, rec.Body.String())
		}
	}

	// 技能包文件编辑路由超过 4MiB 时应穿透默认限体中间件，交由各自 handler（此处未登录返回 401，而非 413）。
	for _, path := range []string{"/api/skills/skill-1/files", "/api/admin/skills/skill-1/files"} {
		req := httptest.NewRequest(http.MethodPut, path, strings.NewReader(over))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code == http.StatusRequestEntityTooLarge {
			t.Fatalf("PUT %s > 4MiB should bypass default 4MiB limit, got 413", path)
		}
	}

	// 确认白名单中的每条精确路由都真实注册在 RegisterCanvasAPI 中，避免路由改名后遗留僵尸豁免。
	registered := make(map[string]struct{})
	for _, info := range router.Routes() {
		route := strings.TrimPrefix(info.Path, "/api")
		if idx := strings.Index(route, "/workspace/"); idx >= 0 && strings.HasPrefix(route, "/teams/") {
			route = route[idx+len("/workspace"):]
		}
		registered[route] = struct{}{}
	}
	for exempt := range defaultBodyLimitExemptRoutes {
		if _, ok := registered[exempt]; !ok {
			t.Fatalf("exempt route %q is not registered in RegisterCanvasAPI", exempt)
		}
	}

	getRec := httptest.NewRecorder()
	router.ServeHTTP(getRec, httptest.NewRequest(http.MethodGet, "/api/openapi.yaml", nil))
	if getRec.Code != http.StatusOK {
		t.Fatalf("GET /api/openapi.yaml: got %d, want 200", getRec.Code)
	}
}

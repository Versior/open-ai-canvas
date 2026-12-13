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
	api.GET("/regular/read", echo)
	api.POST("/resources/upload", echo)
	api.PUT("/resources/uploads/:id/chunks/:index", echo)
	api.POST("/upload", echo)
	api.POST("/ai/custom", echo)
	api.POST("/ai/system/:channelId/*path", echo)
	api.PATCH("/canvas-projects/:id/operations", echo)
	api.PATCH("/teams/:teamId/workspace/canvas-projects/:id/operations", echo)
	api.POST("/tasks", echo)
	api.POST("/timeline/renders", echo)
	api.POST("/dramas", echo)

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

	// 2. multipart/form-data 在常规路径上也跳过默认 4MiB 限制。
	mpReq := httptest.NewRequest(http.MethodPost, "/api/regular/json", bytes.NewReader(overPayload))
	mpReq.Header.Set("Content-Type", "multipart/form-data; boundary=abc")
	mpRec := httptest.NewRecorder()
	router.ServeHTTP(mpRec, mpReq)
	if mpRec.Code != http.StatusOK {
		t.Fatalf("multipart payload should bypass default limit: got %d", mpRec.Code)
	}

	// 3. 大载荷豁免路由不受 4MiB 限制误伤。
	exemptCalls := []struct {
		method string
		path   string
	}{
		{http.MethodPost, "/api/resources/upload"},
		{http.MethodPut, "/api/resources/uploads/s1/chunks/0"},
		{http.MethodPost, "/api/upload"},
		{http.MethodPost, "/api/ai/custom"},
		{http.MethodPost, "/api/ai/system/ch1/v1/chat/completions"},
		{http.MethodPatch, "/api/canvas-projects/p1/operations"},
		{http.MethodPatch, "/api/teams/t1/workspace/canvas-projects/p1/operations"},
		{http.MethodPost, "/api/tasks"},
		{http.MethodPost, "/api/timeline/renders"},
		{http.MethodPost, "/api/dramas"},
	}
	for _, tc := range exemptCalls {
		req := httptest.NewRequest(tc.method, tc.path, bytes.NewReader(overPayload))
		req.Header.Set("Content-Type", "application/json")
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
	req := httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader(over))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("POST /api/auth/login > 4MiB: got %d, want 413 (body=%s)", rec.Code, rec.Body.String())
	}

	getRec := httptest.NewRecorder()
	router.ServeHTTP(getRec, httptest.NewRequest(http.MethodGet, "/api/openapi.yaml", nil))
	if getRec.Code != http.StatusOK {
		t.Fatalf("GET /api/openapi.yaml: got %d, want 200", getRec.Code)
	}
}

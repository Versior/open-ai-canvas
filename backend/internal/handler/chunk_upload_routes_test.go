package handler

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"yingce/backend/internal/auth"
	"yingce/backend/internal/database"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
	"yingce/backend/internal/service"

	"github.com/gin-gonic/gin"
)

func TestChunkedUploadRoutesAreRegistered(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	group := router.Group("/api")
	RegisterChunkedUploadRoutes(group, &service.Service{})
	wanted := map[string]bool{
		"POST /api/resources/uploads":                  false,
		"PUT /api/resources/uploads/:id/chunks/:index": false,
		"POST /api/resources/uploads/:id/complete":     false,
	}
	for _, route := range router.Routes() {
		key := route.Method + " " + route.Path
		if _, exists := wanted[key]; exists {
			wanted[key] = true
		}
	}
	for route, found := range wanted {
		if !found {
			t.Errorf("route %s is not registered", route)
		}
	}
}

func TestSweepExpiredChunkUploadDirs(t *testing.T) {
	tempDir := t.TempDir()
	now := time.Now()

	expiredDir := filepath.Join(tempDir, chunkUploadTempDirPrefix+"expired")
	freshDir := filepath.Join(tempDir, chunkUploadTempDirPrefix+"fresh")
	unrelatedDir := filepath.Join(tempDir, "other-prefix-old")
	for _, dir := range []string{expiredDir, freshDir, unrelatedDir} {
		if err := os.Mkdir(dir, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	oldTime := now.Add(-chunkUploadTTL - time.Minute)
	if err := os.Chtimes(expiredDir, oldTime, oldTime); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(unrelatedDir, oldTime, oldTime); err != nil {
		t.Fatal(err)
	}

	sweepExpiredChunkUploadDirs(tempDir, chunkUploadTTL, now)

	if _, err := os.Stat(expiredDir); !os.IsNotExist(err) {
		t.Fatalf("expected expired chunk dir to be removed, stat err = %v", err)
	}
	if _, err := os.Stat(freshDir); err != nil {
		t.Fatalf("expected fresh chunk dir to be preserved: %v", err)
	}
	if _, err := os.Stat(unrelatedDir); err != nil {
		t.Fatalf("expected unrelated dir to be preserved: %v", err)
	}
}

type blockingReader struct {
	started chan struct{}
	release chan struct{}
	data    []byte
	offset  int
}

func (r *blockingReader) Read(p []byte) (int, error) {
	if r.offset == 0 {
		close(r.started)
		<-r.release
	}
	if r.offset >= len(r.data) {
		return 0, io.EOF
	}
	n := copy(p, r.data[r.offset:])
	r.offset += n
	return n, nil
}

func newChunkUploadTestRouter(t *testing.T) (*gin.Engine, *service.Service, string) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	db, err := database.Open(database.Config{Driver: "sqlite", DSN: ":memory:"})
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
	user := &model.User{ID: "chunk-user", Username: "chunk-user", Role: model.UserRoleUser, Status: model.UserStatusActive}
	sess := &model.AuthSession{ID: "chunk-sess", UserID: user.ID, TokenHash: auth.HashToken("chunk-token"), ExpiresAt: time.Now().Add(time.Hour)}
	for _, row := range []any{user, sess} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	svc := service.New(repository.New(db), t.TempDir())
	prev := runtimeService
	ConfigureRuntime(svc)
	t.Cleanup(func() { ConfigureRuntime(prev) })
	router := gin.New()
	RegisterChunkedUploadRoutes(router.Group("/api"), svc)
	return router, svc, "chunk-sess.chunk-token"
}

func TestChunkUploadPutDoesNotHoldLockDuringStreamAndCleansMergedOnError(t *testing.T) {
	router, _, cookieVal := newChunkUploadTestRouter(t)
	dir := t.TempDir()
	sessionID := newUploadSessionID()
	session := &chunkedUploadSession{
		ID:         sessionID,
		UserID:     "chunk-user",
		FileName:   "clip.mp4",
		Kind:       "video",
		Size:       chunkUploadChunkSize + 4,
		ChunkCount: 2,
		Dir:        dir,
		CreatedAt:  time.Now(),
	}
	chunkUploadSessions.Lock()
	chunkUploadSessions.m[sessionID] = session
	chunkUploadSessions.Unlock()
	t.Cleanup(func() {
		chunkUploadSessions.Lock()
		delete(chunkUploadSessions.m, sessionID)
		chunkUploadSessions.Unlock()
	})

	// Start chunk 0 upload whose body blocks mid-stream.
	slowBody := &blockingReader{
		started: make(chan struct{}),
		release: make(chan struct{}),
		data:    bytes.Repeat([]byte("a"), chunkUploadChunkSize),
	}
	done0 := make(chan int, 1)
	go func() {
		req := httptest.NewRequest(http.MethodPut, fmt.Sprintf("/api/resources/uploads/%s/chunks/0", sessionID), slowBody)
		req.AddCookie(&http.Cookie{Name: service.SessionCookieName, Value: cookieVal})
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		done0 <- w.Code
	}()

	select {
	case <-slowBody.started:
	case <-time.After(3 * time.Second):
		t.Fatal("chunk 0 stream did not start")
	}

	// While chunk 0 is still streaming, chunk 1 must complete without blocking on session.mu.
	req1 := httptest.NewRequest(http.MethodPut, fmt.Sprintf("/api/resources/uploads/%s/chunks/1", sessionID), strings.NewReader("1234"))
	req1.AddCookie(&http.Cookie{Name: service.SessionCookieName, Value: cookieVal})
	w1 := httptest.NewRecorder()
	done1 := make(chan int, 1)
	go func() {
		router.ServeHTTP(w1, req1)
		done1 <- w1.Code
	}()

	select {
	case code := <-done1:
		if code != http.StatusOK {
			t.Fatalf("chunk 1 status = %d, want 200: %s", code, w1.Body.String())
		}
	case <-time.After(3 * time.Second):
		close(slowBody.release)
		t.Fatal("chunk 1 blocked while chunk 0 was streaming body")
	}

	close(slowBody.release)
	if code := <-done0; code != http.StatusOK {
		t.Fatalf("chunk 0 status = %d, want 200", code)
	}

	// Make chunk 1 unreadable (directory at chunk-1 path? No, chmod 0o000 so os.Stat succeeds for hasAllChunks, os.Open fails during merge).
	if err := os.Chmod(session.chunkPath(1), 0o000); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(session.chunkPath(1), 0o600) })

	completeReq := httptest.NewRequest(http.MethodPost, fmt.Sprintf("/api/resources/uploads/%s/complete", sessionID), nil)
	completeReq.AddCookie(&http.Cookie{Name: service.SessionCookieName, Value: cookieVal})
	wComplete := httptest.NewRecorder()
	router.ServeHTTP(wComplete, completeReq)
	if wComplete.Code == http.StatusOK {
		t.Fatalf("expected complete to fail on unreadable chunk, got 200")
	}
	if _, err := os.Stat(filepath.Join(dir, "merged")); !os.IsNotExist(err) {
		t.Fatalf("expected merged temp file to be cleaned on early error, stat err = %v", err)
	}
}

func TestChunkUploadPutRateLimitedPerUser(t *testing.T) {
	router, _, cookieVal := newChunkUploadTestRouter(t)
	var lastCode int
	for i := 0; i <= chunkUploadPutPerMinute; i++ {
		req := httptest.NewRequest(http.MethodPut, "/api/resources/uploads/nonexistent/chunks/0", strings.NewReader("x"))
		req.AddCookie(&http.Cookie{Name: service.SessionCookieName, Value: cookieVal})
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		lastCode = w.Code
	}
	if lastCode != http.StatusTooManyRequests {
		t.Fatalf("expected 429 after exceeding %d chunk puts/min, got %d", chunkUploadPutPerMinute, lastCode)
	}
}

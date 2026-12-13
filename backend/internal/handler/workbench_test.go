package handler

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"strings"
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

func TestWorkbenchTaskBodyLimitHonors16MiB(t *testing.T) {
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
	if err := db.AutoMigrate(database.Models()...); err != nil {
		t.Fatal(err)
	}
	for _, row := range []any{
		&model.User{ID: "wb-admin", Username: "wb-admin", Role: model.UserRoleAdmin, Status: model.UserStatusActive},
		&model.AuthSession{ID: "wb-session", UserID: "wb-admin", TokenHash: auth.HashToken("wb-token"), ExpiresAt: time.Now().Add(time.Hour)},
	} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}

	svc := service.New(repository.New(db), t.TempDir())
	previous := runtimeService
	ConfigureRuntime(svc)
	t.Cleanup(func() {
		ConfigureRuntime(previous)
		svc.Close()
		_ = sqlDB.Close()
	})

	router := gin.New()
	api := router.Group("/api")
	api.Use(DefaultBodyLimitMiddleware(DefaultAPIBodyLimit))
	RegisterWorkbenchRoutes(api, svc)

	send := func(path string, body []byte) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.AddCookie(&http.Cookie{Name: service.SessionCookieName, Value: "wb-session.wb-token"})
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec
	}

	// 1. 3 MiB 请求体大于旧硬编码 2 MiB，但小于 16 MiB：必须通过 decodeWorkbenchJSON 进入业务校验，绝不能报请求体过大。
	threeMiB := []byte(`{"kind":"image","prompt":"` + strings.Repeat("a", 3<<20) + `"}`)
	rec3M := send("/api/workbench/tasks", threeMiB)
	if rec3M.Code == http.StatusRequestEntityTooLarge || strings.Contains(rec3M.Body.String(), "request body too large") {
		t.Fatalf("3 MiB /workbench/tasks payload was rejected by body limit: status=%d body=%s", rec3M.Code, rec3M.Body.String())
	}

	// 2. >16 MiB 请求体必须返回 413 Request Entity Too Large。
	over16MiB := []byte(`{"kind":"image","prompt":"` + strings.Repeat("b", (16<<20)+1024) + `"}`)
	rec16M := send("/api/workbench/tasks", over16MiB)
	if rec16M.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf(">16 MiB /workbench/tasks payload: status=%d, want 413 (body=%s)", rec16M.Code, rec16M.Body.String())
	}

	// 3. 管理员预设接口保持 1 MiB 限体。
	over1MiB := []byte(`{"toolId":"tool-1","name":"` + strings.Repeat("c", (1<<20)+1024) + `"}`)
	recPreset := send("/api/admin/workbench/tools/tool-1/presets", over1MiB)
	if recPreset.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf(">1 MiB preset payload: status=%d, want 413 (body=%s)", recPreset.Code, recPreset.Body.String())
	}
}

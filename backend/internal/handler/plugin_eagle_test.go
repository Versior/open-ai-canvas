package handler

import (
	"context"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"yingce/backend/internal/auth"
	"yingce/backend/internal/database"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
	"yingce/backend/internal/service"
)

func TestEagleRoutesPropagateRequestContext(t *testing.T) {
	dir := t.TempDir()
	db, err := database.Open(database.Config{Driver: "sqlite", DSN: filepath.Join(dir, "eagle-plugin.db")})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	if err := database.MigrateSchema(db); err != nil {
		t.Fatal(err)
	}
	admin := model.User{ID: "eagle-admin", Username: "eagle-admin", Role: model.UserRoleAdmin, Status: model.UserStatusActive}
	if err := db.Create(&admin).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.AuthSession{ID: "eagle-session", UserID: admin.ID, TokenHash: auth.HashToken("eagle-token"), ExpiresAt: time.Now().Add(time.Hour)}).Error; err != nil {
		t.Fatal(err)
	}

	svc := service.New(repository.New(db), dir)
	t.Cleanup(func() { _ = svc.Close() })
	if _, err := svc.SetPluginPlatformAvailability(&admin, service.PluginEagleAssetConnector, true); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.SetUserPluginEnabled(&admin, service.PluginEagleAssetConnector, true); err != nil {
		t.Fatal(err)
	}

	router := gin.New()
	RegisterPluginRoutes(router.Group("/api"), svc)

	cases := []struct {
		name   string
		method string
		target string
		body   string
	}{
		{name: "library", method: http.MethodGet, target: "/api/plugins/eagle/library"},
		{name: "items", method: http.MethodGet, target: "/api/plugins/eagle/items?limit=10"},
		{name: "file", method: http.MethodGet, target: "/api/plugins/eagle/items/item-1/file"},
		{name: "thumbnail", method: http.MethodGet, target: "/api/plugins/eagle/items/item-1/thumbnail"},
		{
			name:   "addItem",
			method: http.MethodPost,
			target: "/api/plugins/eagle/items",
			body:   `{"url":"data:image/png;base64,iVBORw0KGgo=","name":"shot.png"}`,
		},
		{
			name:   "createFolder",
			method: http.MethodPost,
			target: "/api/plugins/eagle/folders",
			body:   `{"name":"Storyboard"}`,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			cancel()

			req := httptest.NewRequest(tc.method, tc.target, strings.NewReader(tc.body)).WithContext(ctx)
			if tc.body != "" {
				req.Header.Set("Content-Type", "application/json")
			}
			req.AddCookie(&http.Cookie{Name: service.SessionCookieName, Value: "eagle-session.eagle-token"})
			out := httptest.NewRecorder()
			router.ServeHTTP(out, req)

			if out.Code != http.StatusInternalServerError {
				t.Fatalf("status = %d, want %d (body=%s)", out.Code, http.StatusInternalServerError, out.Body.String())
			}
		})
	}
}

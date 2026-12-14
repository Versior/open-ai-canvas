package handler

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"yingce/backend/internal/database"
	"yingce/backend/internal/repository"
	"yingce/backend/internal/service"
)

func TestBuildSitemap(t *testing.T) {
	body, err := buildSitemap("https://canvas.example", []string{"/", "/welcome"})
	if err != nil {
		t.Fatal(err)
	}
	text := string(body)
	if !strings.HasPrefix(text, "<?xml version=\"1.0\" encoding=\"UTF-8\"?>") {
		t.Fatalf("sitemap missing XML header: %q", text)
	}
	for _, want := range []string{"https://canvas.example/", "https://canvas.example/welcome", "sitemaps.org/schemas/sitemap/0.9"} {
		if !strings.Contains(text, want) {
			t.Fatalf("sitemap missing %q: %s", want, text)
		}
	}
}

func TestBuildRobots(t *testing.T) {
	text := buildRobots("https://canvas.example")
	for _, want := range []string{"Allow: /", "Disallow: /api/", "Disallow: /admin", "Disallow: /share/", "Sitemap: https://canvas.example/sitemap.xml"} {
		if !strings.Contains(text, want) {
			t.Fatalf("robots missing %q: %s", want, text)
		}
	}
}

func TestSiteMetadataRoutesSupportHead(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db, err := gorm.Open(sqlite.Open("file:site-metadata-head?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := database.MigrateSchema(db); err != nil {
		t.Fatal(err)
	}
	svc := service.New(repository.New(db), t.TempDir())
	router := gin.New()
	RegisterSiteMetadataRoutes(router, svc)

	for _, tc := range []struct {
		path string
		ct   string
	}{
		{path: "/robots.txt", ct: "text/plain; charset=utf-8"},
		{path: "/sitemap.xml", ct: "application/xml; charset=utf-8"},
	} {
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(http.MethodHead, tc.path, nil))
		if rec.Code != http.StatusOK || rec.Body.Len() != 0 || rec.Header().Get("Content-Type") != tc.ct || rec.Header().Get("Content-Length") == "" {
			t.Fatalf("HEAD %s = %d body=%d headers=%v", tc.path, rec.Code, rec.Body.Len(), rec.Header())
		}
	}
}

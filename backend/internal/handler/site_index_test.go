package handler

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"yingce/backend/internal/database"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
	"yingce/backend/internal/service"
)

func TestRenderSiteMetadataDefaults(t *testing.T) {
	block := renderSiteMetadata("https://canvas.example", "/", nil)
	for _, want := range []string{
		`<title>STAGE</title>`,
		`<meta name="description" content="STAGE，多模态 AI 创作与内容生产工作台。" />`,
		`<meta name="robots" content="index,follow" />`,
		`<link rel="canonical" href="https://canvas.example/" />`,
		`<link rel="icon" href="/favicon.ico" />`,
		`<link rel="apple-touch-icon" href="/apple-touch-icon.png" />`,
	} {
		if !strings.Contains(block, want) {
			t.Fatalf("default metadata missing %q in:\n%s", want, block)
		}
	}
	for _, forbidden := range []string{"og:image", "keywords", "canvas-site-revision", "canvas-site-dark-icon", "影策"} {
		if strings.Contains(block, forbidden) {
			t.Fatalf("default metadata must not contain %q:\n%s", forbidden, block)
		}
	}
}

func TestRenderSiteMetadataUsesConfiguredAppearance(t *testing.T) {
	appearance := &service.PublicAppearanceSetting{
		BrandName:      "蚁流",
		SEOTitle:       "蚁流工作台",
		SEODescription: "蚁流，面向短剧创作的工作台。",
		SEOKeywords:    "短剧, 影视",
		LogoConfigured: true,
		Revision:       "rev1",
	}
	appearance.ActiveSkin.Tokens.Light.Canvas = "#0f0f11"

	block := renderSiteMetadata("https://antflows.com", "/login", appearance)
	for _, want := range []string{
		`<title>登录 - 蚁流工作台</title>`,
		`<meta name="robots" content="index,follow" />`,
		`<meta name="canvas-site-revision" content="rev1" />`,
		`<meta property="og:site_name" content="蚁流" />`,
		`<meta name="keywords" content="短剧, 影视" />`,
		`<meta name="theme-color" content="#0f0f11" />`,
		`<link rel="canonical" href="https://antflows.com/login" />`,
		`<link rel="icon" href="/brand-icon?v=rev1" />`,
		`<meta property="og:image" content="https://antflows.com/brand-icon?v=rev1" />`,
	} {
		if !strings.Contains(block, want) {
			t.Fatalf("configured metadata missing %q in:\n%s", want, block)
		}
	}
	if strings.Contains(block, "canvas-site-dark-icon") {
		t.Fatalf("light-only appearance must not emit dark icon meta:\n%s", block)
	}
	if strings.Contains(block, "影策") {
		t.Fatalf("configured metadata leaked the built-in brand:\n%s", block)
	}
}

func TestRenderSiteMetadataFallsBackToBrandNameAndDarkLogo(t *testing.T) {
	appearance := &service.PublicAppearanceSetting{
		BrandName:          "星河影棚",
		DarkLogoConfigured: true,
		Revision:           "rev-dark",
	}
	block := renderSiteMetadata("https://studio.example", "/canvas", appearance)
	for _, want := range []string{
		`<title>星河影棚</title>`,
		`<meta name="robots" content="noindex,nofollow" />`,
		`<meta name="canvas-site-revision" content="rev-dark" />`,
		`<meta name="canvas-site-dark-icon" content="/brand-icon?theme=dark&amp;v=rev-dark" />`,
		`<meta property="og:title" content="星河影棚" />`,
		`<link rel="icon" href="/brand-icon?v=rev-dark" />`,
		`<link rel="apple-touch-icon" href="/brand-icon?v=rev-dark" />`,
	} {
		if !strings.Contains(block, want) {
			t.Fatalf("dark-logo/brand-name metadata missing %q in:\n%s", want, block)
		}
	}
	if strings.Contains(block, "影策") {
		t.Fatalf("configured brand name leaked default title:\n%s", block)
	}
}

func TestRenderSiteMetadataEscapesAppearanceCopy(t *testing.T) {
	appearance := &service.PublicAppearanceSetting{
		BrandName:      `"><script>alert(1)</script>`,
		SEOTitle:       `</title><script>alert(2)</script>`,
		SEODescription: `" onload="alert(3)`,
	}
	block := renderSiteMetadata("https://canvas.example", "/", appearance)
	for _, forbidden := range []string{"<script>", `onload="alert(3)`} {
		if strings.Contains(block, forbidden) {
			t.Fatalf("metadata did not escape %q:\n%s", forbidden, block)
		}
	}
	if !strings.Contains(block, "&lt;script&gt;") {
		t.Fatalf("expected escaped markup in:\n%s", block)
	}
}

func TestReplaceSiteMetadata(t *testing.T) {
	body := []byte("<head>\n" + siteMetadataStart + "\n<title>影策</title>\n" + siteMetadataEnd + "\n</head>")
	out := string(replaceSiteMetadata(body, "<title>蚁流</title>"))
	if !strings.Contains(out, "<title>蚁流</title>") {
		t.Fatalf("metadata block was not injected:\n%s", out)
	}
	if strings.Contains(out, "<title>影策</title>") {
		t.Fatalf("static default survived injection:\n%s", out)
	}
	if !strings.HasPrefix(out, "<head>") || !strings.HasSuffix(out, "</head>") {
		t.Fatalf("surrounding markup changed:\n%s", out)
	}
}

func TestReplaceSiteMetadataWithoutMarkersKeepsTemplate(t *testing.T) {
	body := []byte("<head><title>影策</title></head>")
	if out := replaceSiteMetadata(body, "<title>蚁流</title>"); string(out) != string(body) {
		t.Fatalf("template without markers must be served unchanged, got:\n%s", out)
	}
}

func TestJoinSiteOriginAndColorGuard(t *testing.T) {
	if got := joinSiteOrigin("", "/login"); got != "/login" {
		t.Fatalf("empty origin should keep relative path, got %q", got)
	}
	if got := joinSiteOrigin("https://canvas.example", "/"); got != "https://canvas.example/" {
		t.Fatalf("unexpected canonical %q", got)
	}
	for _, valid := range []string{"#fff", "#0f0f11", "#0f0f11ff"} {
		if !isSiteColor(valid) {
			t.Fatalf("expected %q to be a valid color", valid)
		}
	}
	for _, invalid := range []string{"", "red", "#12", "#gggggg", "rgb(0,0,0)"} {
		if isSiteColor(invalid) {
			t.Fatalf("expected %q to be rejected", invalid)
		}
	}
}

func TestRenderSiteMetadataPrivatePathsAndShareCanonical(t *testing.T) {
	appearance := &service.PublicAppearanceSetting{BrandName: "STAGE"}
	shareBlock := renderSiteMetadata("https://canvas.example", "/share/canvas/secret-token-xyz", appearance)
	for _, want := range []string{
		`<meta name="robots" content="noindex,nofollow" />`,
		`<meta name="canvas-site-revision" content="builtin" />`,
		`<link rel="canonical" href="https://canvas.example/share/canvas" />`,
	} {
		if !strings.Contains(shareBlock, want) {
			t.Fatalf("share metadata missing %q in:\n%s", want, shareBlock)
		}
	}
	if strings.Contains(shareBlock, "secret-token-xyz") {
		t.Fatalf("share metadata leaked private token in canonical:\n%s", shareBlock)
	}
	for _, privatePath := range []string{"/admin", "/admin/appearance", "/settings", "/settings/profile", "/projects", "/projects/p1", "/canvas/c1", "/teams/t1/workspace"} {
		block := renderSiteMetadata("https://canvas.example", privatePath, appearance)
		if !strings.Contains(block, `<meta name="robots" content="noindex,nofollow" />`) {
			t.Fatalf("private path %q did not set noindex:\n%s", privatePath, block)
		}
	}
}

func TestRenderSiteMetadataPublicRouteTitlePrefixes(t *testing.T) {
	appearance := &service.PublicAppearanceSetting{BrandName: "STAGE", SEOTitle: "STAGE Studio", Revision: "builtin"}
	cases := map[string]string{
		"/":                  `<title>STAGE Studio</title>`,
		"/welcome":           `<title>欢迎 - STAGE Studio</title>`,
		"/login":             `<title>登录 - STAGE Studio</title>`,
		"/register":          `<title>注册 - STAGE Studio</title>`,
		"/create":            `<title>创作 - STAGE Studio</title>`,
		"/studio":            `<title>电商生图台 - STAGE Studio</title>`,
		"/interior":          `<title>室内设计 - STAGE Studio</title>`,
		"/video-replication": `<title>视频创作 - STAGE Studio</title>`,
		"/packaging":         `<title>包装刀板 - STAGE Studio</title>`,
	}
	for path, wantTitle := range cases {
		block := renderSiteMetadata("https://canvas.example", path, appearance)
		if !strings.Contains(block, wantTitle) {
			t.Fatalf("path %q missing %q in:\n%s", path, wantTitle, block)
		}
		if !strings.Contains(block, `<meta name="robots" content="index,follow" />`) {
			t.Fatalf("public path %q should be index,follow:\n%s", path, block)
		}
	}
}

func TestServeSiteIndexAndBrandIconHeadThemeETagAndErrors(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db, err := gorm.Open(sqlite.Open("file:site-index-brand-icon?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := database.MigrateSchema(db); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	indexPath := filepath.Join(dir, "index.html")
	if err := os.WriteFile(indexPath, []byte("<html><head>\n"+siteMetadataStart+"\n<title>STAGE</title>\n"+siteMetadataEnd+"\n</head></html>"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CANVAS_WEB_INDEX_PATH", indexPath)

	resourcesDir := filepath.Join(dir, "resources")
	if err := os.MkdirAll(resourcesDir, 0o750); err != nil {
		t.Fatal(err)
	}
	oldLogoBytes := []byte("old-light-png")
	newLogoBytes := []byte("new-light-png")
	darkLogoBytes := []byte("dark-theme-png")
	if err := os.WriteFile(filepath.Join(resourcesDir, "old-light.png"), oldLogoBytes, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(resourcesDir, "new-light.png"), newLogoBytes, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(resourcesDir, "dark.png"), darkLogoBytes, 0o600); err != nil {
		t.Fatal(err)
	}
	older := time.Date(2026, 1, 1, 10, 0, 0, 0, time.UTC)
	newer := time.Date(2026, 1, 2, 10, 0, 0, 0, time.UTC)
	for _, res := range []model.Resource{
		{ID: "logo-old", UserID: "admin", Kind: "image", Status: model.ResourceStatusReady, Provider: "local", ObjectKey: "old-light.png", MimeType: "image/png", Size: int64(len(oldLogoBytes)), UpdatedAt: older},
		{ID: "logo-new", UserID: "admin", Kind: "image", Status: model.ResourceStatusReady, Provider: "local", ObjectKey: "new-light.png", MimeType: "image/png", Size: int64(len(newLogoBytes)), UpdatedAt: newer},
		{ID: "logo-dark", UserID: "admin", Kind: "image", Status: model.ResourceStatusReady, Provider: "local", ObjectKey: "dark.png", MimeType: "image/png", Size: int64(len(darkLogoBytes)), UpdatedAt: newer},
	} {
		if err := db.Create(&res).Error; err != nil {
			t.Fatal(err)
		}
	}

	svc := service.New(repository.New(db), dir)
	admin := &model.User{ID: "admin", Role: model.UserRoleAdmin, Status: model.UserStatusActive}
	setting, err := svc.AdminAppearance(admin)
	if err != nil {
		t.Fatal(err)
	}
	setting.LogoResourceID = "logo-new"
	setting.DarkLogoResourceID = "logo-dark"
	if _, err := svc.UpdateAppearance(admin, setting.AppearanceSetting); err != nil {
		t.Fatal(err)
	}

	router := gin.New()
	RegisterSiteIndexRoutes(router, svc)

	// HEAD / and HEAD /index.html return 200 with empty body.
	for _, target := range []string{"/", "/index.html"} {
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(http.MethodHead, target, nil))
		if rec.Code != http.StatusOK || rec.Body.Len() != 0 || rec.Header().Get("Cache-Control") != "no-cache, must-revalidate" {
			t.Fatalf("HEAD %s = %d body=%d headers=%v", target, rec.Code, rec.Body.Len(), rec.Header())
		}
	}

	// GET /brand-icon?v=... returns light logo with 1-day cache and strong ETag.
	lightRec := httptest.NewRecorder()
	router.ServeHTTP(lightRec, httptest.NewRequest(http.MethodGet, "/brand-icon?v=rev1", nil))
	if lightRec.Code != http.StatusOK || !bytes.Equal(lightRec.Body.Bytes(), newLogoBytes) || lightRec.Header().Get("Cache-Control") != "public, max-age=86400" {
		t.Fatalf("light brand-icon = %d %q %v", lightRec.Code, lightRec.Body.String(), lightRec.Header())
	}
	lightETag := lightRec.Header().Get("ETag")
	if lightETag == "" || strings.HasPrefix(lightETag, "W/") || !strings.Contains(lightETag, "logo-new:") {
		t.Fatalf("expected strong ETag with resource ID, got %q", lightETag)
	}

	// GET /brand-icon without ?v= returns public, no-cache.
	unversionedRec := httptest.NewRecorder()
	router.ServeHTTP(unversionedRec, httptest.NewRequest(http.MethodGet, "/brand-icon", nil))
	if unversionedRec.Code != http.StatusOK || unversionedRec.Header().Get("Cache-Control") != "public, no-cache" {
		t.Fatalf("unversioned brand-icon = %d %v", unversionedRec.Code, unversionedRec.Header())
	}

	// Matching If-None-Match returns 304 on both GET and HEAD.
	for _, method := range []string{http.MethodGet, http.MethodHead} {
		req := httptest.NewRequest(method, "/brand-icon?v=rev1", nil)
		req.Header.Set("If-None-Match", lightETag)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != http.StatusNotModified || rec.Body.Len() != 0 {
			t.Fatalf("%s If-None-Match = %d body=%d", method, rec.Code, rec.Body.Len())
		}
	}

	// GET /brand-icon?theme=dark serves dark logo; HEAD /brand-icon?theme=dark returns 200 without body.
	darkRec := httptest.NewRecorder()
	router.ServeHTTP(darkRec, httptest.NewRequest(http.MethodGet, "/brand-icon?theme=dark&v=rev1", nil))
	if darkRec.Code != http.StatusOK || !bytes.Equal(darkRec.Body.Bytes(), darkLogoBytes) || !strings.Contains(darkRec.Header().Get("ETag"), "logo-dark:") {
		t.Fatalf("dark brand-icon = %d %q %v", darkRec.Code, darkRec.Body.String(), darkRec.Header())
	}
	darkHead := httptest.NewRecorder()
	router.ServeHTTP(darkHead, httptest.NewRequest(http.MethodHead, "/brand-icon?theme=dark&v=rev1", nil))
	if darkHead.Code != http.StatusOK || darkHead.Body.Len() != 0 {
		t.Fatalf("HEAD dark brand-icon = %d body=%d", darkHead.Code, darkHead.Body.Len())
	}

	// Reverting to an older uploaded logo must not get stuck at 304 via Last-Modified.
	time.Sleep(2 * time.Millisecond)
	setting.LogoResourceID = "logo-old"
	setting.DarkLogoResourceID = ""
	if _, err := svc.UpdateAppearance(admin, setting.AppearanceSetting); err != nil {
		t.Fatal(err)
	}
	revertReq := httptest.NewRequest(http.MethodGet, "/brand-icon", nil)
	revertReq.Header.Set("If-None-Match", lightETag)
	revertReq.Header.Set("If-Modified-Since", newer.Format(http.TimeFormat))
	revertRec := httptest.NewRecorder()
	router.ServeHTTP(revertRec, revertReq)
	if revertRec.Code != http.StatusOK || !bytes.Equal(revertRec.Body.Bytes(), oldLogoBytes) || revertRec.Header().Get("ETag") == lightETag {
		t.Fatalf("reverted brand-icon stuck or wrong body: %d %q etag=%q", revertRec.Code, revertRec.Body.String(), revertRec.Header().Get("ETag"))
	}

	// When dark logo is absent, ?theme=dark falls back to light logo.
	fallbackDark := httptest.NewRecorder()
	router.ServeHTTP(fallbackDark, httptest.NewRequest(http.MethodGet, "/brand-icon?theme=dark", nil))
	if fallbackDark.Code != http.StatusOK || !bytes.Equal(fallbackDark.Body.Bytes(), oldLogoBytes) {
		t.Fatalf("dark fallback brand-icon = %d %q", fallbackDark.Code, fallbackDark.Body.String())
	}

	// Corrupted appearance DB record must return 503 + Cache-Control: no-store instead of 404.
	if err := db.Model(&model.SystemSetting{}).Where("key = ?", "appearance").Update("value_json", "{invalid-json").Error; err != nil {
		t.Fatal(err)
	}
	errRec := httptest.NewRecorder()
	router.ServeHTTP(errRec, httptest.NewRequest(http.MethodGet, "/brand-icon", nil))
	if errRec.Code != http.StatusServiceUnavailable || errRec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("broken appearance brand-icon = %d headers=%v", errRec.Code, errRec.Header())
	}
}

func TestOIDCStartRejectsCrossSiteWithNeutralMessage(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	registerOIDCRoutes(router.Group("/api"), &service.Service{})
	req := httptest.NewRequest(http.MethodGet, "/api/auth/oidc/start", nil)
	req.Header.Set("Sec-Fetch-Site", "cross-site")
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), "请从本站登录页发起 OIDC 登录") || strings.Contains(rec.Body.String(), "影策") {
		t.Fatalf("cross-site OIDC start = %d %s", rec.Code, rec.Body.String())
	}
}

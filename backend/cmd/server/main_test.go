package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"yingce/backend/internal/database"
	"yingce/backend/internal/repository"
	"yingce/backend/internal/service"

	"github.com/gin-gonic/gin"
)

func TestEnsureBuiltinWorkbenchCatalogStartupWiring(t *testing.T) {
	db, err := database.Open(database.Config{Driver: "sqlite", DSN: "file:workbench-startup?mode=memory&cache=shared"})
	if err != nil {
		t.Fatal(err)
	}
	if err := database.MigrateSchema(db); err != nil {
		t.Fatal(err)
	}
	svc := service.New(repository.New(db), t.TempDir())
	if err := ensureBuiltinWorkbenchCatalog(svc); err != nil {
		t.Fatal(err)
	}
	tools, err := repository.New(db).WorkbenchTools("image", true)
	if err != nil {
		t.Fatal(err)
	}
	if len(tools) == 0 {
		t.Fatal("startup initializer did not publish image workbench tools")
	}
}

func TestAllowedOriginWildcard(t *testing.T) {
	t.Setenv("CANVAS_CORS_ORIGINS", "*")
	context, _ := gin.CreateTestContext(httptest.NewRecorder())
	context.Request = httptest.NewRequest("GET", "http://backend/api/health", nil)
	if !allowedOrigin(context, "https://example.com") {
		t.Fatal("wildcard CORS should allow a valid HTTPS origin")
	}
	if allowedOrigin(context, "ftp://example.com") {
		t.Fatal("wildcard CORS should reject non-HTTP origins")
	}
}

func TestEnvironmentParsers(t *testing.T) {
	t.Setenv("CANVAS_AUTO_MIGRATE", "false")
	value, err := envBool("CANVAS_AUTO_MIGRATE", true)
	if err != nil || value {
		t.Fatalf("envBool = %v, %v", value, err)
	}
	t.Setenv("CANVAS_SHUTDOWN_TIMEOUT", "45s")
	duration, err := envDuration("CANVAS_SHUTDOWN_TIMEOUT", time.Minute)
	if err != nil || duration != 45*time.Second {
		t.Fatalf("envDuration = %v, %v", duration, err)
	}
}

func TestAllowedOriginUsesForwardedHostOnlyFromTrustedProxy(t *testing.T) {
	t.Setenv("CANVAS_CORS_ORIGINS", "")
	t.Setenv("CANVAS_TRUSTED_PROXIES", "")

	// Default trusted proxy (127.0.0.1) may forward X-Forwarded-Host.
	trustedCtx, _ := gin.CreateTestContext(httptest.NewRecorder())
	trustedCtx.Request = httptest.NewRequest(http.MethodGet, "http://backend/api/health", nil)
	trustedCtx.Request.RemoteAddr = "127.0.0.1:1234"
	trustedCtx.Request.Header.Set("X-Forwarded-Host", " canvas.example.com, proxy.internal")
	if !allowedOrigin(trustedCtx, "https://canvas.example.com") {
		t.Fatal("forwarded public host from trusted proxy should be treated as same-origin")
	}

	// Untrusted peer must NOT be allowed to spoof X-Forwarded-Host.
	untrustedCtx, _ := gin.CreateTestContext(httptest.NewRecorder())
	untrustedCtx.Request = httptest.NewRequest(http.MethodGet, "http://backend/api/health", nil)
	untrustedCtx.Request.RemoteAddr = "198.51.100.10:1234"
	untrustedCtx.Request.Header.Set("X-Forwarded-Host", "evil.example.com")
	if allowedOrigin(untrustedCtx, "https://evil.example.com") {
		t.Fatal("untrusted peer X-Forwarded-Host should not be trusted for same-origin")
	}
	if !allowedOrigin(untrustedCtx, "http://backend") {
		t.Fatal("untrusted peer should still match actual Request.Host as same-origin")
	}

	// Custom CIDR in CANVAS_TRUSTED_PROXIES should honor trusted subnet and reject others.
	t.Setenv("CANVAS_TRUSTED_PROXIES", "172.23.0.0/16")
	cidrTrustedCtx, _ := gin.CreateTestContext(httptest.NewRecorder())
	cidrTrustedCtx.Request = httptest.NewRequest(http.MethodGet, "http://backend/api/health", nil)
	cidrTrustedCtx.Request.RemoteAddr = "172.23.0.2:1234"
	cidrTrustedCtx.Request.Header.Set("X-Forwarded-Host", "canvas.example.com")
	if !allowedOrigin(cidrTrustedCtx, "https://canvas.example.com") {
		t.Fatal("forwarded host from configured trusted CIDR should be allowed")
	}

	cidrUntrustedCtx, _ := gin.CreateTestContext(httptest.NewRecorder())
	cidrUntrustedCtx.Request = httptest.NewRequest(http.MethodGet, "http://backend/api/health", nil)
	cidrUntrustedCtx.Request.RemoteAddr = "172.24.0.2:1234"
	cidrUntrustedCtx.Request.Header.Set("X-Forwarded-Host", "canvas.example.com")
	if allowedOrigin(cidrUntrustedCtx, "https://canvas.example.com") {
		t.Fatal("forwarded host outside configured trusted CIDR should be rejected")
	}
}

func TestCORSWildcardDoesNotReflectOriginWithCredentials(t *testing.T) {
	gin.SetMode(gin.TestMode)
	t.Setenv("CANVAS_CORS_ORIGINS", "*")
	t.Setenv("CANVAS_TRUSTED_PROXIES", "")

	middleware, err := cors()
	if err != nil {
		t.Fatal(err)
	}
	router := gin.New()
	router.Use(middleware)
	router.GET("/api/health", func(c *gin.Context) { c.String(http.StatusOK, "ok") })

	// Cross-origin under wildcard must return ACAO:* and MUST NOT send Allow-Credentials: true.
	crossReq := httptest.NewRequest(http.MethodGet, "http://backend/api/health", nil)
	crossReq.Header.Set("Origin", "https://evil.example.com")
	crossOut := httptest.NewRecorder()
	router.ServeHTTP(crossOut, crossReq)
	if crossOut.Code != http.StatusOK {
		t.Fatalf("wildcard cross-origin status = %d, want 200", crossOut.Code)
	}
	if got := crossOut.Header().Get("Access-Control-Allow-Origin"); got != "*" {
		t.Fatalf("wildcard cross-origin ACAO = %q, want *", got)
	}
	if got := crossOut.Header().Get("Access-Control-Allow-Credentials"); got != "" {
		t.Fatalf("wildcard cross-origin ACAC = %q, want empty", got)
	}

	// Same-origin under wildcard still keeps credentials support.
	sameReq := httptest.NewRequest(http.MethodGet, "http://backend/api/health", nil)
	sameReq.Header.Set("Origin", "http://backend")
	sameOut := httptest.NewRecorder()
	router.ServeHTTP(sameOut, sameReq)
	if sameOut.Code != http.StatusOK {
		t.Fatalf("wildcard same-origin status = %d, want 200", sameOut.Code)
	}
	if got := sameOut.Header().Get("Access-Control-Allow-Origin"); got != "http://backend" {
		t.Fatalf("wildcard same-origin ACAO = %q, want http://backend", got)
	}
	if got := sameOut.Header().Get("Access-Control-Allow-Credentials"); got != "true" {
		t.Fatalf("wildcard same-origin ACAC = %q, want true", got)
	}

	// Explicit allowlist combined with wildcard grants credentials only to allowlisted origins.
	t.Setenv("CANVAS_CORS_ORIGINS", "*,https://trusted.example.com")
	mixedMiddleware, err := cors()
	if err != nil {
		t.Fatal(err)
	}
	mixedRouter := gin.New()
	mixedRouter.Use(mixedMiddleware)
	mixedRouter.GET("/api/health", func(c *gin.Context) { c.String(http.StatusOK, "ok") })

	trustedReq := httptest.NewRequest(http.MethodGet, "http://backend/api/health", nil)
	trustedReq.Header.Set("Origin", "https://trusted.example.com")
	trustedOut := httptest.NewRecorder()
	mixedRouter.ServeHTTP(trustedOut, trustedReq)
	if got := trustedOut.Header().Get("Access-Control-Allow-Origin"); got != "https://trusted.example.com" {
		t.Fatalf("allowlisted origin ACAO = %q, want https://trusted.example.com", got)
	}
	if got := trustedOut.Header().Get("Access-Control-Allow-Credentials"); got != "true" {
		t.Fatalf("allowlisted origin ACAC = %q, want true", got)
	}
}

func TestCORSPreflightAllowsUpstreamHeaders(t *testing.T) {
	gin.SetMode(gin.TestMode)
	t.Setenv("CANVAS_CORS_ORIGINS", "https://creator.example.com")
	middleware, err := cors()
	if err != nil {
		t.Fatal(err)
	}
	router := gin.New()
	router.Use(middleware)

	req := httptest.NewRequest(http.MethodOptions, "/api/ai/custom", nil)
	req.Header.Set("Origin", "https://creator.example.com")
	req.Header.Set("Access-Control-Request-Method", http.MethodPost)
	req.Header.Set("Access-Control-Request-Headers", "X-Canvas-Upstream-Headers,Content-Type")
	out := httptest.NewRecorder()
	router.ServeHTTP(out, req)
	if out.Code != http.StatusNoContent {
		t.Fatalf("preflight status = %d, want 204", out.Code)
	}
	if got := out.Header().Get("Access-Control-Allow-Headers"); !strings.Contains(got, "X-Canvas-Upstream-Headers") {
		t.Fatalf("Access-Control-Allow-Headers = %q, missing X-Canvas-Upstream-Headers", got)
	}
}

func TestParseCORSPolicyNormalizesConfiguredOrigins(t *testing.T) {
	policy, err := parseCORSPolicy(" https://Canvas.example.com/ , http://localhost:3000 ")
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := policy.origins["https://canvas.example.com"]; !ok {
		t.Fatal("configured origin was not normalized")
	}
	if _, ok := policy.origins["http://localhost:3000"]; !ok {
		t.Fatal("configured port was not preserved")
	}
}

func TestParseCORSPolicyRejectsNonOriginValue(t *testing.T) {
	if _, err := parseCORSPolicy("https://example.com/app"); err == nil {
		t.Fatal("path-bearing CORS value should be rejected")
	}
	if _, err := parseCORSPolicy("ftp://example.com"); err == nil {
		t.Fatal("non-HTTP CORS value should be rejected")
	}
}

func TestAllowedOriginConfiguredListDoesNotFallbackToArbitraryLocalhost(t *testing.T) {
	t.Setenv("CANVAS_CORS_ORIGINS", "https://app.example.com")
	context, _ := gin.CreateTestContext(httptest.NewRecorder())
	context.Request = httptest.NewRequest("GET", "http://backend/api/health", nil)
	if allowedOrigin(context, "http://localhost:3000") {
		t.Fatal("configured CORS list should disable the implicit localhost fallback")
	}
}

func TestRedactCanvasSharePath(t *testing.T) {
	got := redactCanvasSharePath("/api/public/canvas-shares/private-token/resources/resource-1/file")
	if got != "/api/public/canvas-shares/:token/resources/resource-1/file" {
		t.Fatalf("unexpected redacted path: %s", got)
	}
	if got := redactCanvasSharePath("/api/tasks"); got != "/api/tasks" {
		t.Fatalf("unrelated path changed: %s", got)
	}
}

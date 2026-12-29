package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"yingce/backend/internal/database"
	"yingce/backend/internal/handler"
	"yingce/backend/internal/logging"
	"yingce/backend/internal/repository"
	"yingce/backend/internal/service"
	"yingce/backend/internal/updaterclient"

	"github.com/gin-gonic/gin"
)

func main() {
	logConfig, err := logging.ConfigFromEnv()
	if err != nil {
		log.Fatal(err)
	}
	logging.Setup(logConfig)
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	if err := run(ctx); err != nil {
		log.Fatal(err)
	}
}

func run(ctx context.Context) error {
	dataDir := env("CANVAS_BACKEND_DATA_DIR", "data")
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return err
	}
	db, err := database.Open(database.Config{
		Driver:  env("CANVAS_DATABASE_DRIVER", "sqlite"),
		DSN:     os.Getenv("DATABASE_URL"),
		DataDir: dataDir,
	})
	if err != nil {
		return err
	}
	if err := database.ConfigurePool(db); err != nil {
		return err
	}
	sqlDB, err := db.DB()
	if err != nil {
		return err
	}
	defer sqlDB.Close()
	autoMigrate, err := envBool("CANVAS_AUTO_MIGRATE", true)
	if err != nil {
		return err
	}
	if autoMigrate {
		err = database.MigrateSchema(db)
	} else {
		err = database.RequireSchemaVersion(db)
	}
	if err != nil {
		return err
	}

	repo := repository.New(db)
	addr := env("CANVAS_BACKEND_ADDR", ":8080")
	svc := service.New(repo, dataDir)
	if updaterToken := strings.TrimSpace(os.Getenv("CANVAS_UPDATER_TOKEN")); updaterToken != "" {
		svc.ConfigureUpdateManager(updaterclient.New(env("CANVAS_UPDATER_SOCKET", "/run/open-ai-canvas-updater/updater.sock"), updaterToken))
	}
	defer svc.Close()
	if err := svc.ValidateRuntime(); err != nil {
		return err
	}
	if err := svc.EnsureSystemChannelModels(); err != nil {
		return err
	}
	if err := svc.EnsureDefaultUserGroup(); err != nil {
		return err
	}
	if err := svc.EnsureDefaultPromptTemplates(); err != nil {
		return err
	}
	if _, err := svc.EnsureBundledEcommerceKnowledge(); err != nil {
		return err
	}
	if err := svc.EnsureBuiltinProjectWorkflowTemplate(); err != nil {
		return err
	}
	if err := svc.EnsureBuiltinSkills(); err != nil {
		return err
	}
	if err := svc.EnsureSkillPackages(); err != nil {
		return err
	}
	if err := svc.EnsureBuiltinTools(); err != nil {
		return err
	}
	if err := ensureBuiltinWorkbenchCatalog(svc); err != nil {
		return err
	}
	// Initialize the shipped domains and industry dictionary before accepting
	// requests so a failed upgrade cannot serve an incomplete knowledge catalog.
	if report, err := svc.EnsureBuiltinEcommerceKnowledge(); err != nil {
		return fmt.Errorf("initialize builtin ecommerce knowledge: %w", err)
	} else {
		slog.Info("builtin ecommerce knowledge ready", "shipped", report.Shipped, "inserted", len(report.Inserted), "updated", len(report.Updated), "unchanged", report.Unchanged, "preservedLocal", len(report.PreservedLocal))
	}
	if report, err := svc.EnsureIndustryTaxonomyKnowledge(); err != nil {
		return fmt.Errorf("initialize industry taxonomy knowledge: %w", err)
	} else {
		slog.Info("industry taxonomy ready", "shipped", report.Shipped, "inserted", report.Inserted, "installed", report.AlreadyInstalled)
	}
	// 旧存储迁移按失败关闭设计：解析或写入失败时不能写入完成标记，也不能继续对外
	// 提供仍带 data: 内联媒体的旧数据，因此这里直接拒绝启动而不是降级运行。
	if summary, err := svc.MigrateLegacyStorage(); err != nil {
		return fmt.Errorf("存储迁移失败，拒绝启动：%w", err)
	} else if summary.Backup != "" {
		slog.Info("storage migration completed", "tasks", summary.Tasks, "assets", summary.Assets, "projects", summary.Projects, "backup", summary.Backup)
	}
	r := gin.New()
	if err := configureTrustedProxies(r, os.Getenv("CANVAS_TRUSTED_PROXIES")); err != nil {
		return err
	}
	// 访问日志：成功的查询类请求只在 debug 级别输出，避免轮询和列表查询把日志打爆。
	r.Use(logging.AccessLog(redactCanvasSharePath), logging.Recovery())
	r.Use(handler.RequestCorrelationMiddleware())
	corsMiddleware, err := cors()
	if err != nil {
		return err
	}
	r.Use(corsMiddleware)
	handler.ConfigureRuntime(svc)
	api := r.Group("/api")
	status := newSystemStatus(db, svc)
	registerSystemStatusRoutes(api, status)
	handler.RegisterOAuthCallbackRoutes(r, svc)
	handler.RegisterCanvasAPI(api, svc)
	handler.RegisterSiteMetadataRoutes(r, svc)
	handler.RegisterSiteIndexRoutes(r, svc)
	r.NoRoute(handler.SystemProxyNoRouteHandler(svc))

	listener, err := net.Listen("tcp", addr)
	if err != nil {
		return err
	}
	workerTimeout, err := envDuration("CANVAS_SHUTDOWN_TIMEOUT", 10*time.Minute)
	if err != nil {
		_ = listener.Close()
		return err
	}
	httpServer := &http.Server{Handler: r, ReadHeaderTimeout: 10 * time.Second}
	svc.StartWorker()
	// 启动后回填存量视频的播放副本转码（幂等，无待处理项即退出）。回填登记在后台
	// Worker 中，随 ctx 取消、由 StopWorker 等待，panic 由 Worker 与回填自身恢复。
	svc.BackfillPlaybackTranscodes(ctx)
	// 启动后为本地存储中尺寸未知的存量视频补探测宽高（有界、幂等；对象存储视频在短剧投送时按需修复）。
	go svc.BackfillVideoResourceDimensions(ctx)
	status.markStarted()
	serveErr := make(chan error, 1)
	go func() { serveErr <- httpServer.Serve(listener) }()
	slog.Info("backend listening", "addr", addr)

	var serveFailure error
	select {
	case <-ctx.Done():
	case err := <-serveErr:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			serveFailure = fmt.Errorf("HTTP 服务异常退出：%w", err)
		}
	}

	status.beginDrain()
	var shutdownFailures []error
	if serveFailure != nil {
		shutdownFailures = append(shutdownFailures, serveFailure)
	}
	httpShutdownCtx, httpShutdownCancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer httpShutdownCancel()
	if err := httpServer.Shutdown(httpShutdownCtx); err != nil {
		_ = httpServer.Close()
		shutdownFailures = append(shutdownFailures, fmt.Errorf("关闭 HTTP 服务：%w", err))
	}
	workerCtx, workerCancel := context.WithTimeout(context.Background(), workerTimeout)
	defer workerCancel()
	if err := svc.StopWorker(workerCtx); err != nil {
		shutdownFailures = append(shutdownFailures, fmt.Errorf("等待后台任务退出：%w", err))
	}
	if err := errors.Join(shutdownFailures...); err != nil {
		return err
	}
	slog.Info("backend stopped gracefully")
	return nil
}

func ensureBuiltinWorkbenchCatalog(svc *service.Service) error {
	if err := svc.EnsureBuiltinWorkbenchCatalog(); err != nil {
		return err
	}
	// 室内设计的内置模式、风格和空间只补缺失项，管理员改过的内容不覆盖。
	if inserted, err := svc.EnsureBuiltinInteriorCatalog(); err != nil {
		return fmt.Errorf("initialize builtin interior catalog: %w", err)
	} else if inserted > 0 {
		slog.Info("builtin interior catalog ready", "inserted", inserted)
	}
	// 内置知识只补缺失项，并更新管理员没改过的条目。
	if inserted, refreshed, err := svc.EnsureBuiltinInteriorKnowledge(); err != nil {
		return fmt.Errorf("initialize builtin interior knowledge: %w", err)
	} else if inserted > 0 || refreshed > 0 {
		slog.Info("builtin interior knowledge ready", "inserted", inserted, "refreshed", refreshed)
	}
	return nil
}

func redactCanvasSharePath(path string) string {
	const prefix = "/api/public/canvas-shares/"
	if !strings.HasPrefix(path, prefix) {
		return path
	}
	remainder := strings.TrimPrefix(path, prefix)
	if index := strings.IndexByte(remainder, '/'); index >= 0 {
		return prefix + ":token" + remainder[index:]
	}
	return prefix + ":token"
}

func env(key string, fallback string) string {
	value := os.Getenv(key)
	if value == "" {
		return fallback
	}
	return value
}

func envBool(key string, fallback bool) (bool, error) {
	value := strings.TrimSpace(os.Getenv(key))
	if value == "" {
		return fallback, nil
	}
	parsed, err := strconv.ParseBool(value)
	if err != nil {
		return false, fmt.Errorf("%s 必须是 true 或 false", key)
	}
	return parsed, nil
}

func envDuration(key string, fallback time.Duration) (time.Duration, error) {
	value := strings.TrimSpace(os.Getenv(key))
	if value == "" {
		return fallback, nil
	}
	parsed, err := time.ParseDuration(value)
	if err != nil || parsed <= 0 {
		return 0, fmt.Errorf("%s 必须是正数时长，例如 10m", key)
	}
	return parsed, nil
}

const corsAllowedHeaders = "Accept, Content-Type, Authorization, X-Requested-With, X-Canvas-Scene, X-Idempotency-Key, X-Canvas-Expected-User, X-Canvas-Trace-ID, X-Canvas-Upstream-URL, X-Canvas-Upstream-Format, X-Canvas-Upstream-Base-URL, X-Canvas-Upstream-Headers"

const corsAllowedMethods = "GET, POST, PUT, PATCH, DELETE, OPTIONS"

type corsPolicy struct {
	origins        map[string]struct{}
	allowAny       bool
	trustedProxies []netip.Prefix
}

func cors() (gin.HandlerFunc, error) {
	policy, err := parseCORSPolicy(os.Getenv("CANVAS_CORS_ORIGINS"))
	if err != nil {
		return nil, err
	}
	trustedProxies, err := parseTrustedProxyPrefixes(os.Getenv("CANVAS_TRUSTED_PROXIES"))
	if err != nil {
		return nil, err
	}
	policy.trustedProxies = trustedProxies
	if policy.allowAny {
		slog.Warn("CANVAS_CORS_ORIGINS 包含 *，只有同源和明确允许的来源可携带凭证")
	}
	return func(c *gin.Context) {
		if isPublicCacheableResourceCORSRequest(c) {
			// 匿名只读媒体签名接口不依赖 Cookie 鉴权；固定输出 ACAO:* 并省略 Vary: Origin，
			// 使普通标签加载与带 Origin 的 fetch 共享同一份边缘缓存副本。
			c.Header("Access-Control-Allow-Origin", "*")
		} else {
			origin := strings.TrimSpace(c.GetHeader("Origin"))
			if origin != "" {
				allowed, allowCredentials := evaluateOriginWithPolicy(c, origin, policy)
				if !allowed {
					c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"code": http.StatusForbidden, "data": nil, "msg": "不允许的跨域来源"})
					return
				}
				if allowCredentials {
					c.Header("Access-Control-Allow-Origin", origin)
					c.Header("Access-Control-Allow-Credentials", "true")
				} else {
					c.Header("Access-Control-Allow-Origin", "*")
				}
				c.Header("Vary", "Origin, Access-Control-Request-Method, Access-Control-Request-Headers")
			}
		}
		c.Header("Access-Control-Allow-Headers", corsAllowedHeaders)
		c.Header("Access-Control-Expose-Headers", "X-Request-ID, X-Canvas-Trace-ID, X-Diagnostic-Bundle-ID, X-Diagnostic-Schema-Version")
		c.Header("Access-Control-Allow-Methods", corsAllowedMethods)
		c.Header("Access-Control-Max-Age", "86400")
		if c.Request.Method == "OPTIONS" {
			c.AbortWithStatus(204)
			return
		}
		c.Next()
	}, nil
}

func isPublicCacheableResourceCORSRequest(c *gin.Context) bool {
	if !strings.HasPrefix(c.Request.URL.Path, "/api/public/resources/") {
		return false
	}
	switch c.Request.Method {
	case http.MethodGet, http.MethodHead, http.MethodOptions:
		return true
	default:
		return false
	}
}

func allowedOrigin(c *gin.Context, origin string) bool {
	policy, err := parseCORSPolicy(os.Getenv("CANVAS_CORS_ORIGINS"))
	if err != nil {
		return false
	}
	trustedProxies, err := parseTrustedProxyPrefixes(os.Getenv("CANVAS_TRUSTED_PROXIES"))
	if err != nil {
		return false
	}
	policy.trustedProxies = trustedProxies
	return allowedOriginWithPolicy(c, origin, policy)
}

func parseTrustedProxyPrefixes(raw string) ([]netip.Prefix, error) {
	items := []string{"127.0.0.1", "::1"}
	if strings.TrimSpace(raw) != "" {
		items = nil
		for _, item := range strings.Split(raw, ",") {
			items = append(items, strings.TrimSpace(item))
		}
	}
	prefixes := make([]netip.Prefix, 0, len(items))
	for _, item := range items {
		if item == "" {
			return nil, fmt.Errorf("invalid CANVAS_TRUSTED_PROXIES: empty entry")
		}
		if strings.Contains(item, "/") {
			prefix, err := netip.ParsePrefix(item)
			if err != nil {
				return nil, fmt.Errorf("invalid CANVAS_TRUSTED_PROXIES: %w", err)
			}
			prefixes = append(prefixes, prefix.Masked())
			continue
		}
		addr, err := netip.ParseAddr(item)
		if err != nil {
			return nil, fmt.Errorf("invalid CANVAS_TRUSTED_PROXIES: %w", err)
		}
		addr = addr.Unmap()
		prefixes = append(prefixes, netip.PrefixFrom(addr, addr.BitLen()))
	}
	return prefixes, nil
}

func isTrustedProxyIP(remoteIP string, prefixes []netip.Prefix) bool {
	rawAddr, err := netip.ParseAddr(strings.TrimSpace(remoteIP))
	if err != nil {
		return false
	}
	addr := rawAddr.Unmap()
	for _, prefix := range prefixes {
		if prefix.Contains(addr) || prefix.Contains(rawAddr) {
			return true
		}
	}
	return false
}

func parseCORSPolicy(raw string) (corsPolicy, error) {
	policy := corsPolicy{origins: make(map[string]struct{})}
	for _, value := range strings.Split(raw, ",") {
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		if value == "*" {
			policy.allowAny = true
			continue
		}
		normalized, err := normalizeCORSOrigin(value)
		if err != nil {
			return corsPolicy{}, fmt.Errorf("CANVAS_CORS_ORIGINS contains invalid origin %q: %w", value, err)
		}
		policy.origins[normalized] = struct{}{}
	}
	return policy, nil
}

func normalizeCORSOrigin(raw string) (string, error) {
	value := strings.TrimSpace(raw)
	if value == "" {
		return "", fmt.Errorf("origin is empty")
	}
	parsed, err := url.Parse(value)
	if err != nil || parsed.Host == "" || parsed.User != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return "", fmt.Errorf("origin must be an http or https origin")
	}
	if parsed.Path != "" && parsed.Path != "/" || parsed.RawQuery != "" || parsed.Fragment != "" {
		return "", fmt.Errorf("origin must not contain a path, query, or fragment")
	}
	return strings.ToLower(parsed.Scheme) + "://" + strings.ToLower(parsed.Host), nil
}

func allowedOriginWithPolicy(c *gin.Context, origin string, policy corsPolicy) bool {
	allowed, _ := evaluateOriginWithPolicy(c, origin, policy)
	return allowed
}

func evaluateOriginWithPolicy(c *gin.Context, origin string, policy corsPolicy) (bool, bool) {
	normalizedOrigin, err := normalizeCORSOrigin(origin)
	if err != nil {
		return false, false
	}
	parsed, err := url.Parse(normalizedOrigin)
	if err != nil {
		return false, false
	}
	requestHost := c.Request.Host
	if isTrustedProxyIP(c.RemoteIP(), policy.trustedProxies) {
		if forwardedHost := strings.TrimSpace(c.GetHeader("X-Forwarded-Host")); forwardedHost != "" {
			requestHost = strings.TrimSpace(strings.Split(forwardedHost, ",")[0])
		}
	}
	if strings.EqualFold(parsed.Host, strings.TrimSpace(requestHost)) {
		return true, true
	}
	if _, ok := policy.origins[normalizedOrigin]; ok {
		return true, true
	}
	if policy.allowAny {
		return true, false
	}
	if len(policy.origins) > 0 {
		return false, false
	}
	host := strings.ToLower(parsed.Hostname())
	if (host == "localhost" || host == "127.0.0.1" || host == "::1") && (parsed.Scheme == "http" || parsed.Scheme == "https") {
		return true, true
	}
	return false, false
}

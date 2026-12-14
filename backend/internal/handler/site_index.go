package handler

import (
	"bytes"
	"errors"
	"fmt"
	"html"
	"log"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"yingce/backend/internal/kernel"
	"yingce/backend/internal/service"

	"github.com/gin-gonic/gin"
)

// 站点元数据由后端渲染：搜索引擎抓取首页时不执行前端 JS，静态构建产物里的
// 标题、描述、OG 和图标只能是构建时的内置值，后台「站点及外观」的配置不会生效。
// 这里按当前外观替换 index.html 中的标记块，未配置时回落到内置品牌默认值。
const (
	siteMetadataStart = "<!--site-metadata:start-->"
	siteMetadataEnd   = "<!--site-metadata:end-->"

	defaultSiteBrandName   = "STAGE"
	defaultSiteTitle       = "STAGE"
	defaultSiteDescription = "STAGE，多模态 AI 创作与内容生产工作台。"
	defaultSiteIcon        = "/favicon.ico"
	defaultSiteTouchIcon   = "/apple-touch-icon.png"
)

// indexTemplate 缓存构建产物 index.html，并依据 mtime/size 变化重载：
// 前端重新发布后无需重启后端即可拿到新的静态资源引用。
type indexTemplate struct {
	path string

	mu       sync.RWMutex
	body     []byte
	modified time.Time
	size     int64
}

func (t *indexTemplate) load() ([]byte, error) {
	info, err := os.Stat(t.path)
	if err != nil {
		return nil, err
	}
	t.mu.RLock()
	if t.body != nil && info.ModTime().Equal(t.modified) && info.Size() == t.size {
		body := t.body
		t.mu.RUnlock()
		return body, nil
	}
	t.mu.RUnlock()

	body, err := os.ReadFile(t.path)
	if err != nil {
		return nil, err
	}
	t.mu.Lock()
	t.body, t.modified, t.size = body, info.ModTime(), info.Size()
	t.mu.Unlock()
	return body, nil
}

// RegisterSiteIndexRoutes 让后端接管首页 HTML 和站点图标，nginx 以静态文件兜底。
func RegisterSiteIndexRoutes(r *gin.Engine, svc *service.Service) {
	path := strings.TrimSpace(os.Getenv("CANVAS_WEB_INDEX_PATH"))
	if path == "" {
		path = "/srv/web/index.html"
	}
	template := &indexTemplate{path: path}
	serve := func(c *gin.Context) { serveSiteIndex(c, svc, template) }
	serveIcon := func(c *gin.Context) { serveBrandIcon(c, svc) }
	r.GET("/", serve)
	r.HEAD("/", serve)
	r.GET("/index.html", serve)
	r.HEAD("/index.html", serve)
	r.GET("/brand-icon", serveIcon)
	r.HEAD("/brand-icon", serveIcon)
}

func serveSiteIndex(c *gin.Context, svc *service.Service, template *indexTemplate) {
	body, err := template.load()
	if err != nil {
		// 后端看不到前端产物时交给新的逻辑：nginx 对 5xx 回落到静态 index.html。
		c.String(http.StatusServiceUnavailable, "站点页面暂不可用")
		return
	}
	appearance, appearanceErr := svc.Appearance()
	if appearanceErr != nil {
		log.Printf("site index appearance lookup failed: %v", appearanceErr)
		appearance = nil
	}
	block := renderSiteMetadata(requestOrigin(c), siteCanonicalPath(c), appearance)
	rendered := replaceSiteMetadata(body, block)
	c.Header("Cache-Control", "no-cache, must-revalidate")
	if c.Request.Method == http.MethodHead {
		c.Header("Content-Type", "text/html; charset=utf-8")
		c.Header("Content-Length", strconv.Itoa(len(rendered)))
		c.Status(http.StatusOK)
		return
	}
	c.Data(http.StatusOK, "text/html; charset=utf-8", rendered)
}

// siteCanonicalPath 取浏览器实际请求的路径：SPA 深链经 try_files 回落到
// index.html 后仍按原路径给出 canonical，避免所有页面都声明成首页。
func siteCanonicalPath(c *gin.Context) string {
	path := strings.TrimSpace(c.GetHeader("X-Canvas-Original-Uri"))
	if path == "" {
		path = c.Request.URL.RequestURI()
	}
	if index := strings.IndexAny(path, "?#"); index >= 0 {
		path = path[:index]
	}
	if path == "" || path == "/index.html" || !strings.HasPrefix(path, "/") {
		return "/"
	}
	if len(path) > 512 {
		return "/"
	}
	return path
}

func replaceSiteMetadata(body []byte, block string) []byte {
	start := bytes.Index(body, []byte(siteMetadataStart))
	end := bytes.Index(body, []byte(siteMetadataEnd))
	if start < 0 || end < 0 || end < start {
		log.Printf("site index metadata markers missing; serving built-in markup")
		return body
	}
	var out bytes.Buffer
	out.Write(body[:start+len(siteMetadataStart)])
	out.WriteString("\n")
	out.WriteString(block)
	out.WriteString("\n        ")
	out.Write(body[end:])
	return out.Bytes()
}

type siteMetadata struct {
	title       string
	description string
	keywords    string
	siteName    string
	robots      string
	canonical   string
	revision    string
	iconURL     string
	darkIconURL string
	touchIcon   string
	themeColor  string
	imageURL    string
}

func normalizeSitePath(path string) string {
	path = strings.TrimSpace(path)
	if path == "" || path == "/" {
		return "/"
	}
	trimmed := strings.TrimRight(path, "/")
	if trimmed == "" {
		return "/"
	}
	return trimmed
}

func hasSitePathPrefix(path string, prefix string) bool {
	return path == prefix || strings.HasPrefix(path, prefix+"/")
}

func sanitizeCanonicalPath(path string) string {
	normalized := normalizeSitePath(path)
	if hasSitePathPrefix(normalized, "/share/canvas") {
		return "/share/canvas"
	}
	return path
}

func isNoIndexSitePath(path string) bool {
	normalized := normalizeSitePath(path)
	for _, prefix := range []string{
		"/share", "/admin", "/settings", "/projects", "/canvas", "/teams",
		"/tasks", "/assets", "/plugins", "/skills", "/wallet", "/referral", "/api",
	} {
		if hasSitePathPrefix(normalized, prefix) {
			return true
		}
	}
	return false
}

var sitePathTitlePrefixes = []struct {
	prefix string
	label  string
}{
	{prefix: "/welcome", label: "欢迎"},
	{prefix: "/login", label: "登录"},
	{prefix: "/register", label: "注册"},
	{prefix: "/create", label: "创作"},
	{prefix: "/studio", label: "电商生图台"},
	{prefix: "/interior", label: "室内设计"},
	{prefix: "/video-replication", label: "视频创作"},
	{prefix: "/packaging", label: "包装刀板"},
	{prefix: "/inspirations", label: "灵感广场"},
}

func sitePathTitlePrefix(path string) string {
	normalized := normalizeSitePath(path)
	for _, entry := range sitePathTitlePrefixes {
		if hasSitePathPrefix(normalized, entry.prefix) {
			return entry.label
		}
	}
	return ""
}

func renderSiteMetadata(origin string, path string, appearance *service.PublicAppearanceSetting) string {
	robots := "index,follow"
	if isNoIndexSitePath(path) {
		robots = "noindex,nofollow"
	}
	meta := siteMetadata{
		title:       defaultSiteTitle,
		description: defaultSiteDescription,
		siteName:    defaultSiteBrandName,
		robots:      robots,
		canonical:   joinSiteOrigin(origin, sanitizeCanonicalPath(path)),
		iconURL:     defaultSiteIcon,
		touchIcon:   defaultSiteTouchIcon,
	}
	if appearance != nil {
		revision := strings.TrimSpace(appearance.Revision)
		if revision == "" {
			revision = "builtin"
		}
		meta.revision = revision
		if value := strings.TrimSpace(appearance.BrandName); value != "" {
			meta.siteName = value
			meta.title = value
			meta.description = value + "，多模态 AI 创作与内容生产工作台。"
		}
		if value := strings.TrimSpace(appearance.SEOTitle); value != "" {
			meta.title = value
		}
		if value := strings.TrimSpace(appearance.SEODescription); value != "" {
			meta.description = value
		}
		meta.keywords = strings.TrimSpace(appearance.SEOKeywords)
		meta.themeColor = strings.TrimSpace(appearance.ActiveSkin.Tokens.Light.Canvas)
		if appearance.LogoConfigured || appearance.DarkLogoConfigured {
			// 图标走专用公开路径而不是 /api：robots.txt 屏蔽了 /api/，
			// 爬虫不会去抓被 robots 规则排除的 favicon。
			icon := "/brand-icon?v=" + url.QueryEscape(revision)
			meta.iconURL = icon
			meta.touchIcon = icon
			meta.imageURL = joinSiteOrigin(origin, icon)
		}
		if appearance.DarkLogoConfigured {
			meta.darkIconURL = "/brand-icon?theme=dark&v=" + url.QueryEscape(revision)
		}
	}
	if prefix := sitePathTitlePrefix(path); prefix != "" {
		meta.title = prefix + " - " + meta.title
	}

	var builder strings.Builder
	line := func(format string, args ...any) {
		builder.WriteString("        ")
		builder.WriteString(fmt.Sprintf(format, args...))
		builder.WriteString("\n")
	}
	line(`<meta name="description" content="%s" />`, html.EscapeString(meta.description))
	line(`<meta name="robots" content="%s" />`, meta.robots)
	if meta.revision != "" {
		line(`<meta name="canvas-site-revision" content="%s" />`, html.EscapeString(meta.revision))
	}
	if meta.darkIconURL != "" {
		line(`<meta name="canvas-site-dark-icon" content="%s" />`, html.EscapeString(meta.darkIconURL))
	}
	if isSiteColor(meta.themeColor) {
		line(`<meta name="theme-color" content="%s" />`, meta.themeColor)
	}
	line(`<meta property="og:type" content="website" />`)
	line(`<meta property="og:title" content="%s" />`, html.EscapeString(meta.title))
	line(`<meta property="og:description" content="%s" />`, html.EscapeString(meta.description))
	line(`<meta property="og:site_name" content="%s" />`, html.EscapeString(meta.siteName))
	if meta.imageURL != "" {
		line(`<meta property="og:image" content="%s" />`, html.EscapeString(meta.imageURL))
	}
	line(`<meta name="twitter:card" content="%s" />`, twitterCard(meta.imageURL))
	line(`<meta name="twitter:title" content="%s" />`, html.EscapeString(meta.title))
	line(`<meta name="twitter:description" content="%s" />`, html.EscapeString(meta.description))
	if meta.keywords != "" {
		line(`<meta name="keywords" content="%s" />`, html.EscapeString(meta.keywords))
	}
	line(`<link rel="canonical" href="%s" />`, html.EscapeString(meta.canonical))
	line(`<link rel="sitemap" type="application/xml" href="/sitemap.xml" />`)
	line(`<link rel="icon" href="%s" />`, html.EscapeString(meta.iconURL))
	line(`<link rel="apple-touch-icon" href="%s" />`, html.EscapeString(meta.touchIcon))
	line(`<title>%s</title>`, html.EscapeString(meta.title))
	return strings.TrimSuffix(builder.String(), "\n")
}

func twitterCard(imageURL string) string {
	if imageURL == "" {
		return "summary"
	}
	return "summary_large_image"
}

func joinSiteOrigin(origin string, path string) string {
	if origin == "" {
		return path
	}
	return origin + path
}

// isSiteColor 只放行 #rgb/#rrggbb(#aa) 形式，外观配置已校验，这里再兜一层。
func isSiteColor(value string) bool {
	if len(value) < 4 || value[0] != '#' {
		return false
	}
	if len(value) != 4 && len(value) != 7 && len(value) != 9 {
		return false
	}
	for _, char := range value[1:] {
		if !((char >= '0' && char <= '9') || (char >= 'a' && char <= 'f') || (char >= 'A' && char <= 'F')) {
			return false
		}
	}
	return true
}

func isNotFoundAppError(err error) bool {
	var appErr *kernel.AppError
	return errors.As(err, &appErr) && appErr.Status == http.StatusNotFound
}

func serveBrandIcon(c *gin.Context, svc *service.Service) {
	appearance, err := svc.Appearance()
	if err != nil {
		// 数据库或配置读取异常时返回 503 + no-store，不落入 nginx 的 404 静态图标回退。
		log.Printf("brand icon appearance lookup failed: %v", err)
		c.Header("Cache-Control", "no-store")
		c.Status(http.StatusServiceUnavailable)
		return
	}
	if !appearance.LogoConfigured && !appearance.DarkLogoConfigured {
		c.Status(http.StatusNotFound)
		return
	}
	primarySlot, fallbackSlot := service.AppearanceAssetLogo, service.AppearanceAssetDarkLogo
	if strings.EqualFold(strings.TrimSpace(c.Query("theme")), "dark") {
		primarySlot, fallbackSlot = service.AppearanceAssetDarkLogo, service.AppearanceAssetLogo
	}
	delivery, err := svc.PrepareAppearanceAssetDelivery(primarySlot, resourceAccessOptions(c), c.GetHeader("Range"))
	if err != nil && isNotFoundAppError(err) {
		// 目标主题槽位为空时退回另一主题槽位。
		delivery, err = svc.PrepareAppearanceAssetDelivery(fallbackSlot, resourceAccessOptions(c), c.GetHeader("Range"))
	}
	if err != nil {
		if isNotFoundAppError(err) {
			c.Status(http.StatusNotFound)
			return
		}
		log.Printf("brand icon asset delivery failed: %v", err)
		c.Header("Cache-Control", "no-store")
		c.Status(http.StatusServiceUnavailable)
		return
	}
	cacheControl := "public, no-cache"
	if strings.TrimSpace(c.Query("v")) != "" {
		cacheControl = "public, max-age=86400"
	}
	resource := delivery.Resource
	if resource == nil && delivery.Stream != nil {
		resource = delivery.Stream.Resource
	}
	serveResourceDeliveryWithOptions(c, delivery, resourceDeliveryOptions{
		cacheControl: cacheControl,
		etag:         appearanceAssetETag(resource, appearance.Revision),
		modTime:      appearance.UpdatedAt,
	})
}

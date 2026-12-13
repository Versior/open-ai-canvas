package handler

import (
	"bufio"
	"bytes"
	"errors"
	"io"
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
)

func TestSystemProxyEventStreamFlushesBeforeUpstreamCompletes(t *testing.T) {
	gin.SetMode(gin.TestMode)
	release := make(chan struct{})
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
		_, _ = io.WriteString(w, "data: first\n\n")
		w.(http.Flusher).Flush()
		<-release
		_, _ = io.WriteString(w, "data: second\n\n")
	}))
	defer upstream.Close()

	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		resp, err := http.Get(upstream.URL)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadGateway)
			return
		}
		defer resp.Body.Close()
		context, _ := gin.CreateTestContext(w)
		context.Request = r
		_, _ = streamSystemProxyResponse(context, resp, 1<<20)
	}))
	defer proxy.Close()

	client := &http.Client{Timeout: 3 * time.Second}
	response, err := client.Get(proxy.URL)
	if err != nil {
		close(release)
		t.Fatal(err)
	}
	if response.Header.Get("X-Accel-Buffering") != "no" {
		close(release)
		_ = response.Body.Close()
		t.Fatalf("X-Accel-Buffering = %q", response.Header.Get("X-Accel-Buffering"))
	}
	line, err := bufio.NewReader(response.Body).ReadString('\n')
	if err != nil {
		close(release)
		_ = response.Body.Close()
		t.Fatal(err)
	}
	if line != "data: first\n" {
		close(release)
		_ = response.Body.Close()
		t.Fatalf("first streamed line = %q", line)
	}
	close(release)
	_ = response.Body.Close()
}

func TestSystemProxyEventStreamEnforcesResponseLimit(t *testing.T) {
	gin.SetMode(gin.TestMode)
	response := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(response)
	context.Request = httptest.NewRequest(http.MethodPost, "/api/ai/system/channel/responses", nil)
	upstream := &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"text/event-stream"}},
		Body:       io.NopCloser(strings.NewReader("data: too large\n\n")),
	}

	captured, err := streamSystemProxyResponse(context, upstream, 4)
	if !errors.Is(err, errSystemProxyResponseTooLarge) {
		t.Fatalf("error = %v", err)
	}
	if len(captured) != 0 || response.Body.Len() != 0 {
		t.Fatalf("captured = %q, response = %q", captured, response.Body.String())
	}
}

type chunkedBodyReader struct {
	chunks [][]byte
	index  int
}

func (r *chunkedBodyReader) Read(p []byte) (int, error) {
	if r.index >= len(r.chunks) {
		return 0, io.EOF
	}
	n := copy(p, r.chunks[r.index])
	if n < len(r.chunks[r.index]) {
		r.chunks[r.index] = r.chunks[r.index][n:]
	} else {
		r.index++
	}
	return n, nil
}

func (r *chunkedBodyReader) Close() error { return nil }

func TestSystemProxyEventStreamRedactsSplitChannelSecrets(t *testing.T) {
	gin.SetMode(gin.TestMode)
	const (
		apiKey    = "channel-stream-api-key-999"
		secretKey = "channel-stream-secret-888"
	)
	response := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(response)
	context.Request = httptest.NewRequest(http.MethodPost, "/api/ai/system/ch-1/chat/completions", nil)
	upstream := &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"text/event-stream; charset=utf-8"}},
		Body: &chunkedBodyReader{
			chunks: [][]byte{
				[]byte("data: {\"delta\":\"err key " + apiKey[:12]),
				[]byte(apiKey[12:] + " and " + secretKey[:12]),
				[]byte(secretKey[12:] + "\"}\n\n"),
			},
		},
	}

	captured, err := streamSystemProxyResponse(context, upstream, 1<<20, apiKey, secretKey)
	if err != nil {
		t.Fatalf("streamSystemProxyResponse() error = %v", err)
	}
	for label, output := range map[string]string{
		"frontend": response.Body.String(),
		"captured": string(captured),
	} {
		if strings.Contains(output, apiKey) || strings.Contains(output, secretKey) {
			t.Fatalf("%s leaked plaintext channel secret: %q", label, output)
		}
		if strings.Count(output, "[REDACTED]") != 2 {
			t.Fatalf("%s expected 2 redacted markers, got: %q", label, output)
		}
		if !strings.Contains(output, "err key [REDACTED] and [REDACTED]") {
			t.Fatalf("%s unexpected output: %q", label, output)
		}
	}
}

func TestSystemProxyNonStreamRedactsTextAndPreservesBinary(t *testing.T) {
	const apiKey = "channel-nonstream-key-777"
	secrets := normalizeSystemProxySecrets([]string{apiKey})

	jsonResp := &http.Response{
		StatusCode: http.StatusUnauthorized,
		Header:     http.Header{"Content-Type": []string{"application/json"}},
	}
	jsonBody := []byte(`{"error":{"message":"invalid api key ` + apiKey + `"}}`)
	if !shouldRedactSystemProxyResponse(jsonResp, jsonBody) {
		t.Fatal("expected JSON error response to be redacted")
	}
	redactedJSON := redactSystemProxySecrets(jsonBody, secrets)
	if bytes.Contains(redactedJSON, []byte(apiKey)) || !bytes.Contains(redactedJSON, []byte("[REDACTED]")) {
		t.Fatalf("redactedJSON = %q", redactedJSON)
	}

	pngBytes := append([]byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}, []byte(apiKey)...)
	pngResp := &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"image/png"}},
	}
	if shouldRedactSystemProxyResponse(pngResp, pngBytes) {
		t.Fatal("binary image/png response should not be redacted")
	}

	mp4Bytes := append([]byte{0x00, 0x00, 0x00, 0x18, 'f', 't', 'y', 'p', 'm', 'p', '4', '2'}, []byte(apiKey)...)
	mp4Resp := &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"video/mp4"}},
	}
	if shouldRedactSystemProxyResponse(mp4Resp, mp4Bytes) {
		t.Fatal("binary video/mp4 response should not be redacted")
	}
}

func TestSystemProxyEndToEndRedactsResponseAndPersistedLog(t *testing.T) {
	gin.SetMode(gin.TestMode)
	t.Setenv("CANVAS_ALLOW_PRIVATE_UPSTREAMS", "true")
	t.Setenv("CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS", "127.0.0.1")

	const apiKey = "channel-e2e-secret-12345"
	pngPayload := append([]byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n', 0x00, 0x00}, []byte(apiKey)...)

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Header.Get("Accept") {
		case "text/event-stream":
			w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
			flusher, _ := w.(http.Flusher)
			_, _ = io.WriteString(w, "data: {\"error\":\"bad key "+apiKey[:11])
			if flusher != nil {
				flusher.Flush()
			}
			_, _ = io.WriteString(w, apiKey[11:]+"\"}\n\n")
			if flusher != nil {
				flusher.Flush()
			}
		case "image/png":
			w.Header().Set("Content-Type", "image/png")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(pngPayload)
		default:
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = io.WriteString(w, `{"error":{"code":"auth_`+apiKey+`","message":"upstream rejected key `+apiKey+`"}}`)
		}
	}))
	defer upstream.Close()

	db, err := database.Open(database.Config{Driver: "sqlite", DSN: ":memory:"})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, _ := db.DB()
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = sqlDB.Close() })
	if err := database.MigrateSchema(db); err != nil {
		t.Fatal(err)
	}

	user := &model.User{
		ID:       "user-1",
		Username: "tester",
		Email:    "tester@example.invalid",
		Role:     model.UserRoleAdmin,
		Status:   model.UserStatusActive,
	}
	channel := &model.ModelChannel{
		ID:         "ch-1",
		Scope:      model.ChannelScopeSystem,
		Enabled:    true,
		Name:       "test-system-channel",
		BaseURL:    upstream.URL + "/v1",
		APIKey:     apiKey,
		APIFormat:  "openai",
		ModelsJSON: `["gpt-4o-mini"]`,
	}
	channelModel := &model.ChannelModel{
		ID:              "cm-1",
		ChannelID:       channel.ID,
		ModelKey:        "gpt-4o-mini",
		Capability:      "text",
		Protocol:        model.ChannelInterfaceChatCompletion,
		BillingMode:     "fixed_request",
		PriceConfigured: true,
		Enabled:         true,
	}
	priceTier := &model.ChannelModelPriceTier{
		ID:                    "tier-1",
		ChannelModelID:        channelModel.ID,
		SelectorKey:           "{}",
		SelectorJSON:          "{}",
		Resolution:            "*",
		BillingMode:           "fixed_request",
		UnitPriceMicrocredits: 0,
		PriceConfigured:       true,
		Enabled:               true,
	}
	for _, record := range []any{
		user,
		&model.AuthSession{
			ID:        "sess-1",
			UserID:    user.ID,
			TokenHash: auth.HashToken("test-token"),
			ExpiresAt: time.Now().Add(time.Hour),
		},
		channel,
		channelModel,
		priceTier,
	} {
		if err := db.Create(record).Error; err != nil {
			t.Fatal(err)
		}
	}

	svc := service.New(repository.New(db), t.TempDir())
	previousRuntimeService := runtimeService
	runtimeService = svc
	t.Cleanup(func() { runtimeService = previousRuntimeService })
	router := gin.New()
	RegisterSystemProxyRoutes(router.Group("/api"), svc)

	sendProxy := func(accept string, requestBody string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/ai/system/ch-1/chat/completions", strings.NewReader(requestBody))
		req.Header.Set("Content-Type", "application/json")
		if accept != "" {
			req.Header.Set("Accept", accept)
		}
		req.AddCookie(&http.Cookie{Name: service.SessionCookieName, Value: "sess-1.test-token"})
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		return w
	}

	// 1. 非流式上游错误回显 channel.APIKey：前端响应与落库日志均不得包含明文密钥。
	errResp := sendProxy("application/json", `{"model":"gpt-4o-mini","messages":[{"role":"user","content":"echo `+apiKey+`"}]}`)
	if errResp.Code != http.StatusUnauthorized {
		t.Fatalf("error status = %d, body = %s", errResp.Code, errResp.Body.String())
	}
	if strings.Contains(errResp.Body.String(), apiKey) || !strings.Contains(errResp.Body.String(), "[REDACTED]") {
		t.Fatalf("frontend error response leaked or missed redaction: %s", errResp.Body.String())
	}

	// 2. SSE 流式跨 chunk 回显 channel.APIKey：前端响应与落库日志均不得包含明文密钥。
	streamResp := sendProxy("text/event-stream", `{"model":"gpt-4o-mini","stream":true,"messages":[{"role":"user","content":"hi"}]}`)
	if streamResp.Code != http.StatusOK {
		t.Fatalf("stream status = %d, body = %s", streamResp.Code, streamResp.Body.String())
	}
	if strings.Contains(streamResp.Body.String(), apiKey) || !strings.Contains(streamResp.Body.String(), "[REDACTED]") {
		t.Fatalf("frontend stream response leaked or missed redaction: %s", streamResp.Body.String())
	}

	// 3. 非流式二进制响应体保持原始字节不被破坏。
	binResp := sendProxy("image/png", `{"model":"gpt-4o-mini","messages":[{"role":"user","content":"png"}]}`)
	if binResp.Code != http.StatusOK {
		t.Fatalf("binary status = %d, body = %s", binResp.Code, binResp.Body.String())
	}
	if !bytes.Equal(binResp.Body.Bytes(), pngPayload) {
		t.Fatalf("binary response was modified: got %x, want %x", binResp.Body.Bytes(), pngPayload)
	}

	// 核验前两条落库日志均不包含明文密钥，且二进制日志也没有落库明文。
	var logs []model.ApiCallLog
	if err := db.Order("created_at asc").Find(&logs).Error; err != nil {
		t.Fatal(err)
	}
	if len(logs) != 3 {
		t.Fatalf("expected 3 api call logs, got %d", len(logs))
	}
	for i, entry := range logs {
		for field, value := range map[string]string{
			"RequestBody":       entry.RequestBody,
			"ResponseBody":      entry.ResponseBody,
			"Error":             entry.Error,
			"ErrorCode":         entry.ErrorCode,
			"UpstreamURL":       entry.UpstreamURL,
			"ProviderRequestID": entry.ProviderRequestID,
		} {
			if strings.Contains(value, apiKey) {
				t.Fatalf("log[%d].%s leaked plaintext API key: %q", i, field, value)
			}
		}
	}
	for _, i := range []int{0, 1} {
		if !strings.Contains(logs[i].ResponseBody, "[REDACTED]") {
			t.Fatalf("log[%d].ResponseBody missing [REDACTED]: %q", i, logs[i].ResponseBody)
		}
	}
	if !strings.Contains(logs[0].Error, "[REDACTED]") {
		t.Fatalf("error log missing redacted upstream detail: %q", logs[0].Error)
	}
	if !strings.Contains(logs[0].RequestBody, "[REDACTED]") {
		t.Fatalf("error log RequestBody missing [REDACTED]: %q", logs[0].RequestBody)
	}
}

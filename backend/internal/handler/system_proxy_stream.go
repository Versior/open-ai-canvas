package handler

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"sort"
	"strings"
	"unicode/utf8"

	"yingce/backend/internal/model"

	"github.com/gin-gonic/gin"
)

var errSystemProxyResponseTooLarge = errors.New("系统渠道流式响应超过配置上限")

func isSystemProxyEventStream(resp *http.Response) bool {
	mediaType, _, err := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	return err == nil && strings.EqualFold(mediaType, "text/event-stream")
}

func systemProxyChannelSecrets(channel *model.ModelChannel) []string {
	if channel == nil {
		return nil
	}
	return normalizeSystemProxySecrets([]string{channel.APIKey, channel.SecretKey})
}

func normalizeSystemProxySecrets(secrets []string) []string {
	if len(secrets) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(secrets)*2)
	result := make([]string, 0, len(secrets))
	add := func(value string) {
		if value == "" {
			return
		}
		if _, exists := seen[value]; exists {
			return
		}
		seen[value] = struct{}{}
		result = append(result, value)
	}
	for _, secret := range secrets {
		add(secret)
		add(strings.TrimSpace(secret))
	}
	sort.Slice(result, func(i, j int) bool {
		if len(result[i]) != len(result[j]) {
			return len(result[i]) > len(result[j])
		}
		return result[i] < result[j]
	})
	return result
}

func redactSystemProxySecrets(body []byte, secrets []string) []byte {
	if len(body) == 0 || len(secrets) == 0 {
		return body
	}
	redacted := body
	for _, secret := range secrets {
		redacted = redactRelaySecret(redacted, secret)
	}
	return redacted
}

func redactSystemProxySecretString(value string, secrets []string) string {
	if value == "" || len(secrets) == 0 {
		return value
	}
	return string(redactSystemProxySecrets([]byte(value), secrets))
}

func shouldRedactSystemProxyResponse(resp *http.Response, body []byte) bool {
	if len(body) == 0 {
		return false
	}
	mediaType := ""
	if resp != nil {
		mediaType, _, _ = mime.ParseMediaType(resp.Header.Get("Content-Type"))
		mediaType = strings.ToLower(strings.TrimSpace(mediaType))
	}
	if mediaType == "" {
		mediaType, _, _ = mime.ParseMediaType(http.DetectContentType(body))
		mediaType = strings.ToLower(strings.TrimSpace(mediaType))
	}
	if isSystemProxyTextMediaType(mediaType) || json.Valid(body) {
		return true
	}
	if resp != nil && (resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices) {
		if !isSystemProxyBinaryMediaType(mediaType) && utf8.Valid(body) {
			return true
		}
	}
	return false
}

func shouldRedactSystemProxyPayload(body []byte) bool {
	if len(body) == 0 {
		return false
	}
	if json.Valid(body) {
		return true
	}
	mediaType, _, _ := mime.ParseMediaType(http.DetectContentType(body))
	mediaType = strings.ToLower(strings.TrimSpace(mediaType))
	return !isSystemProxyBinaryMediaType(mediaType) && mediaType != "application/octet-stream"
}

func isSystemProxyTextMediaType(mediaType string) bool {
	return strings.HasPrefix(mediaType, "text/") ||
		mediaType == "application/json" ||
		strings.HasSuffix(mediaType, "+json") ||
		mediaType == "application/xml" ||
		strings.HasSuffix(mediaType, "+xml") ||
		mediaType == "application/javascript" ||
		mediaType == "application/x-www-form-urlencoded"
}

func isSystemProxyBinaryMediaType(mediaType string) bool {
	if mediaType == "image/svg+xml" {
		return false
	}
	return strings.HasPrefix(mediaType, "image/") ||
		strings.HasPrefix(mediaType, "video/") ||
		strings.HasPrefix(mediaType, "audio/")
}

type systemProxyStreamRedactor struct {
	redactors []*relayStreamRedactor
}

func newSystemProxyStreamRedactor(secrets ...string) *systemProxyStreamRedactor {
	normalized := normalizeSystemProxySecrets(secrets)
	redactors := make([]*relayStreamRedactor, 0, len(normalized))
	for _, secret := range normalized {
		redactors = append(redactors, newRelayStreamRedactor(secret))
	}
	return &systemProxyStreamRedactor{redactors: redactors}
}

func (r *systemProxyStreamRedactor) Push(chunk []byte, final bool) []byte {
	if r == nil || len(r.redactors) == 0 {
		return chunk
	}
	data := chunk
	for _, redactor := range r.redactors {
		data = redactor.Push(data, final)
	}
	return data
}

func copySystemProxyResponseHeaders(c *gin.Context, resp *http.Response) {
	for _, key := range []string{"Content-Type", "Cache-Control", "Content-Disposition"} {
		if value := resp.Header.Get(key); value != "" {
			c.Header(key, value)
		}
	}
	c.Header("X-Content-Type-Options", "nosniff")
}

func streamSystemProxyResponse(c *gin.Context, resp *http.Response, responseLimit int64, secrets ...string) ([]byte, error) {
	copySystemProxyResponseHeaders(c, resp)
	// 同时通知镜像内和可能存在的外层 Nginx，不得重新缓冲模型事件流。
	c.Header("Cache-Control", "no-cache, no-store, no-transform")
	c.Header("X-Accel-Buffering", "no")
	c.Status(resp.StatusCode)
	c.Writer.WriteHeaderNow()
	c.Writer.Flush()

	redactor := newSystemProxyStreamRedactor(secrets...)
	var captured bytes.Buffer
	buffer := make([]byte, 32<<10)
	remaining := responseLimit
	for {
		readLimit := int64(len(buffer))
		if remaining < readLimit {
			readLimit = remaining + 1
		}
		if readLimit < 1 {
			readLimit = 1
		}
		read, readErr := resp.Body.Read(buffer[:int(readLimit)])
		if read > 0 {
			if int64(read) > remaining {
				return captured.Bytes(), errSystemProxyResponseTooLarge
			}
			chunk := redactor.Push(buffer[:read], false)
			if len(chunk) > 0 {
				_, _ = captured.Write(chunk)
				if _, writeErr := c.Writer.Write(chunk); writeErr != nil {
					return captured.Bytes(), writeErr
				}
				c.Writer.Flush()
			}
			remaining -= int64(read)
		}
		if readErr != nil {
			if errors.Is(readErr, io.EOF) {
				if tail := redactor.Push(nil, true); len(tail) > 0 {
					_, _ = captured.Write(tail)
					if _, writeErr := c.Writer.Write(tail); writeErr != nil {
						return captured.Bytes(), writeErr
					}
					c.Writer.Flush()
				}
				return captured.Bytes(), nil
			}
			if tail := redactor.Push(nil, true); len(tail) > 0 {
				_, _ = captured.Write(tail)
				_, _ = c.Writer.Write(tail)
				c.Writer.Flush()
			}
			return captured.Bytes(), readErr
		}
	}
}

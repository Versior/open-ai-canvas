package feishuintegration

import (
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestParseCallbackURLVerification(t *testing.T) {
	result, err := ParseCallback([]byte(`{"type":"url_verification","token":"verify","challenge":"challenge-value"}`), http.Header{}, Config{VerificationToken: "verify"})
	if err != nil || result.Challenge != "challenge-value" || result.Feedback != nil {
		t.Fatalf("unexpected challenge result: %+v err=%v", result, err)
	}
}

func TestParseCallbackTextMessageAndSignature(t *testing.T) {
	body := []byte(`{"schema":"2.0","header":{"event_id":"evt-1","event_type":"im.message.receive_v1","tenant_key":"tenant-1","token":"verify"},"event":{"sender":{"sender_id":{"open_id":"ou-1"}},"message":{"message_id":"om-1","chat_id":"oc-1","message_type":"text","content":"{\"text\":\"Bug: 页面打不开\"}","create_time":"1700000000"}}}`)
	stamp, nonce, key := strconv.FormatInt(time.Now().Unix(), 10), "nonce", "encrypt-key"
	h := sha256.Sum256([]byte(stamp + nonce + key + string(body)))
	headers := http.Header{}
	headers.Set("X-Lark-Request-Timestamp", stamp)
	headers.Set("X-Lark-Request-Nonce", nonce)
	headers.Set("X-Lark-Signature", hex.EncodeToString(h[:]))
	result, err := ParseCallback(body, headers, Config{VerificationToken: "verify", EncryptKey: key})
	if err != nil {
		t.Fatal(err)
	}
	if result.Feedback == nil || result.Feedback.EventID != "evt-1" || result.Feedback.Text != "Bug: 页面打不开" || result.Feedback.FeedbackType != "bug" || result.Feedback.SenderOpenID != "ou-1" {
		t.Fatalf("unexpected feedback: %+v", result.Feedback)
	}
	if result.Feedback.CreatedAtUnix != 1700000000 {
		t.Fatalf("unexpected timestamp: %d", result.Feedback.CreatedAtUnix)
	}
	if result.Feedback.TenantKey != "tenant-1" {
		t.Fatalf("unexpected tenant key: %q", result.Feedback.TenantKey)
	}
}

func TestParseCallbackRejectsBadSignatureAndOversizedText(t *testing.T) {
	body := []byte(`{"header":{"event_id":"evt-1","token":"verify"},"event":{"message":{"message_id":"om-1","chat_id":"oc-1","message_type":"text","content":"{\"text\":\"bug\"}"}}}`)
	headers := http.Header{}
	headers.Set("X-Lark-Request-Timestamp", "1")
	headers.Set("X-Lark-Request-Nonce", "n")
	headers.Set("X-Lark-Signature", "bad")
	if _, err := ParseCallback(body, headers, Config{VerificationToken: "verify", EncryptKey: "key"}); err == nil || !strings.Contains(err.Error(), "签名") {
		t.Fatalf("expected signature error, got %v", err)
	}
	longText := strings.Repeat("a", maxFeedbackRunes+1)
	longBody := []byte(`{"header":{"event_id":"evt-1","token":"verify"},"event":{"message":{"message_id":"om-1","chat_id":"oc-1","message_type":"text","content":"{\"text\":\"` + longText + `\"}"}}}`)
	freshHeaders := http.Header{}
	freshHeaders.Set("X-Lark-Request-Timestamp", strconv.FormatInt(time.Now().Unix(), 10))
	if _, err := ParseCallback(longBody, freshHeaders, Config{VerificationToken: "verify"}); err == nil || !strings.Contains(err.Error(), "超过") {
		t.Fatalf("expected size error, got %v", err)
	}
}

func TestParseUnixSecondsInvalidValue(t *testing.T) {
	if got := parseUnixSeconds("bad"); got != 0 {
		t.Fatalf("invalid timestamp = %d", got)
	}
	if got := parseUnixSeconds(strconv.FormatInt(-1, 10)); got != 0 {
		t.Fatalf("negative timestamp = %d", got)
	}
}

func TestParseCallbackTenantKeyFromHeader(t *testing.T) {
	headers := http.Header{}
	headers.Set("X-Lark-Request-Timestamp", strconv.FormatInt(time.Now().Unix(), 10))
	body := []byte(`{"header":{"event_id":"evt-1","token":"verify","tenant_key":"  tenant-1  "},"event":{"message":{"message_id":"om-1","chat_id":"oc-1","message_type":"text","content":"{\"text\":\"bug\"}"}}}`)
	result, err := ParseCallback(body, headers, Config{VerificationToken: "verify"})
	if err != nil {
		t.Fatal(err)
	}
	if result.Feedback == nil || result.Feedback.TenantKey != "tenant-1" {
		t.Fatalf("unexpected tenant key: %+v", result.Feedback)
	}
	noTenant := []byte(`{"header":{"event_id":"evt-2","token":"verify"},"event":{"message":{"message_id":"om-2","chat_id":"oc-1","message_type":"text","content":"{\"text\":\"bug\"}"}}}`)
	result, err = ParseCallback(noTenant, headers, Config{VerificationToken: "verify"})
	if err != nil {
		t.Fatal(err)
	}
	if result.Feedback == nil || result.Feedback.TenantKey != "" {
		t.Fatalf("unexpected tenant key without header: %+v", result.Feedback)
	}
}

func TestParseCallbackTimestampReplayWindow(t *testing.T) {
	fixedNow := time.Unix(1750000000, 0)
	prevNow := callbackNow
	callbackNow = func() time.Time { return fixedNow }
	t.Cleanup(func() { callbackNow = prevNow })

	body := []byte(`{"type":"url_verification","token":"verify","challenge":"ok"}`)

	// Expired timestamp without EncryptKey is rejected when header is present.
	expiredHeaders := http.Header{}
	expiredHeaders.Set("X-Lark-Request-Timestamp", strconv.FormatInt(fixedNow.Add(-6*time.Minute).Unix(), 10))
	if _, err := ParseCallback(body, expiredHeaders, Config{VerificationToken: "verify"}); err == nil {
		t.Fatal("expected expired timestamp to be rejected")
	}

	// Far-future timestamp is rejected.
	futureHeaders := http.Header{}
	futureHeaders.Set("X-Lark-Request-Timestamp", strconv.FormatInt(fixedNow.Add(6*time.Minute).Unix(), 10))
	if _, err := ParseCallback(body, futureHeaders, Config{VerificationToken: "verify"}); err == nil {
		t.Fatal("expected future timestamp beyond window to be rejected")
	}

	// Non-numeric timestamp is rejected.
	badHeaders := http.Header{}
	badHeaders.Set("X-Lark-Request-Timestamp", "not-a-timestamp")
	if _, err := ParseCallback(body, badHeaders, Config{VerificationToken: "verify"}); err == nil {
		t.Fatal("expected non-numeric timestamp to be rejected")
	}

	// Signed callback with stale timestamp is rejected even if signature matches.
	staleStamp, nonce, key := strconv.FormatInt(fixedNow.Add(-10*time.Minute).Unix(), 10), "nonce", "encrypt-key"
	staleSig := sha256.Sum256([]byte(staleStamp + nonce + key + string(body)))
	staleSigned := http.Header{}
	staleSigned.Set("X-Lark-Request-Timestamp", staleStamp)
	staleSigned.Set("X-Lark-Request-Nonce", nonce)
	staleSigned.Set("X-Lark-Signature", hex.EncodeToString(staleSig[:]))
	if _, err := ParseCallback(body, staleSigned, Config{VerificationToken: "verify", EncryptKey: key}); err == nil {
		t.Fatal("expected signed callback with stale timestamp to be rejected")
	}

	// Timestamp within +-5 minute window is accepted.
	validHeaders := http.Header{}
	validHeaders.Set("X-Lark-Request-Timestamp", strconv.FormatInt(fixedNow.Add(-4*time.Minute).Unix(), 10))
	result, err := ParseCallback(body, validHeaders, Config{VerificationToken: "verify"})
	if err != nil || result.Challenge != "ok" {
		t.Fatalf("expected valid timestamp within window to succeed, got result=%+v err=%v", result, err)
	}
}

func TestParseCallbackUnsignedAntiReplayHardening(t *testing.T) {
	fixedNow := time.Unix(1750000000, 0)
	prevNow := callbackNow
	callbackNow = func() time.Time { return fixedNow }
	t.Cleanup(func() { callbackNow = prevNow })

	eventBody := []byte(`{"header":{"event_id":"evt-1","token":"verify"},"event":{"message":{"message_id":"om-1","chat_id":"oc-1","message_type":"text","content":"{\"text\":\"bug: broken\"}"}}}`)
	schemaV2NoTime := []byte(`{"schema":"2.0","header":{"event_id":"evt-v2","event_type":"im.message.receive_v1","token":"verify"},"event":{"message":{"message_id":"om-1","chat_id":"oc-1","message_type":"text","content":"{\"text\":\"bug: broken\"}"}}}`)
	urlVerifyBody := []byte(`{"type":"url_verification","token":"verify","challenge":"ok"}`)

	// 1. 剥离 X-Lark-Request-Timestamp 但保留签名或 Nonce 头必须拒绝。
	for _, headerName := range []string{"X-Lark-Signature", "X-Lark-Request-Nonce"} {
		stripped := http.Header{}
		stripped.Set(headerName, "present")
		if _, err := ParseCallback(eventBody, stripped, Config{VerificationToken: "verify"}); err == nil {
			t.Fatalf("expected stripped timestamp with %s header to be rejected", headerName)
		}
	}

	// 2. 空值或多值 X-Lark-Request-Timestamp 头必须拒绝。
	emptyTS := http.Header{}
	emptyTS.Set("X-Lark-Request-Timestamp", "   ")
	if _, err := ParseCallback(eventBody, emptyTS, Config{VerificationToken: "verify"}); err == nil {
		t.Fatal("expected blank X-Lark-Request-Timestamp header to be rejected")
	}
	dupTS := http.Header{}
	dupTS.Add("X-Lark-Request-Timestamp", strconv.FormatInt(fixedNow.Unix(), 10))
	dupTS.Add("X-Lark-Request-Timestamp", strconv.FormatInt(fixedNow.Add(-10*time.Minute).Unix(), 10))
	if _, err := ParseCallback(eventBody, dupTS, Config{VerificationToken: "verify"}); err == nil {
		t.Fatal("expected duplicate X-Lark-Request-Timestamp headers to be rejected")
	}

	// 3. 所有无 EncryptKey 的非 url_verification 事件（无论是否声明 schema）同时缺少时间头与载荷 create_time 必须默认拒绝。
	if _, err := ParseCallback(schemaV2NoTime, http.Header{}, Config{VerificationToken: "verify"}); err == nil {
		t.Fatal("expected schema 2.0 event without any timestamp to be rejected")
	}
	if _, err := ParseCallback(eventBody, http.Header{}, Config{VerificationToken: "verify"}); err == nil {
		t.Fatal("expected schemaless event without any timestamp to be rejected by default")
	}
	freshNoSchemaBody := []byte(`{"header":{"event_id":"evt-v1-fresh","token":"verify"},"event":{"message":{"message_id":"om-v1","chat_id":"oc-1","message_type":"text","create_time":"` + strconv.FormatInt(fixedNow.Add(-time.Minute).Unix(), 10) + `","content":"{\"text\":\"bug: fresh v1\"}"}}}`)
	if res, err := ParseCallback(freshNoSchemaBody, http.Header{}, Config{VerificationToken: "verify"}); err != nil || res.Feedback == nil || res.Feedback.EventID != "evt-v1-fresh" {
		t.Fatalf("expected schemaless event with fresh message.create_time to succeed, got res=%+v err=%v", res, err)
	}

	// 4. 载荷中携带过期 header.create_time 或 message.create_time（毫秒或秒）必须拒绝。
	staleMillis := strconv.FormatInt(fixedNow.Add(-10*time.Minute).UnixMilli(), 10)
	staleHeaderBody := []byte(`{"schema":"2.0","header":{"event_id":"evt-2","create_time":"` + staleMillis + `","token":"verify"},"event":{"message":{"message_id":"om-2","chat_id":"oc-1","message_type":"text","content":"{\"text\":\"bug: stale\"}"}}}`)
	if _, err := ParseCallback(staleHeaderBody, http.Header{}, Config{VerificationToken: "verify"}); err == nil {
		t.Fatal("expected stale header.create_time to be rejected")
	}
	staleMsgBody := []byte(`{"header":{"event_id":"evt-3","token":"verify"},"event":{"message":{"message_id":"om-3","chat_id":"oc-1","message_type":"text","create_time":"` + strconv.FormatInt(fixedNow.Add(-6*time.Minute).Unix(), 10) + `","content":"{\"text\":\"bug: stale msg\"}"}}}`)
	if _, err := ParseCallback(staleMsgBody, http.Header{}, Config{VerificationToken: "verify"}); err == nil {
		t.Fatal("expected stale message.create_time to be rejected")
	}

	// 5. 飞书 2.0 无加密真实事件携带窗口内 13 位毫秒 header.create_time 正常放行。
	freshMillis := strconv.FormatInt(fixedNow.Add(-2*time.Minute).UnixMilli(), 10)
	freshV2Body := []byte(`{"schema":"2.0","header":{"event_id":"evt-4","create_time":"` + freshMillis + `","token":"verify"},"event":{"message":{"message_id":"om-4","chat_id":"oc-1","message_type":"text","create_time":"` + freshMillis + `","content":"{\"text\":\"bug: fresh\"}"}}}`)
	res, err := ParseCallback(freshV2Body, http.Header{}, Config{VerificationToken: "verify"})
	if err != nil || res.Feedback == nil || res.Feedback.EventID != "evt-4" {
		t.Fatalf("expected fresh schema 2.0 event to succeed, got res=%+v err=%v", res, err)
	}

	// 6. 策略开启 RequireTimestamp 时，无时间头的真实事件被拒，url_verification 与带时间头事件放行。
	strictCfg := Config{VerificationToken: "verify", RequireTimestamp: true}
	if _, err := ParseCallback(eventBody, http.Header{}, strictCfg); err == nil {
		t.Fatal("expected event without timestamp header to be rejected when RequireTimestamp=true")
	}
	if ch, err := ParseCallback(urlVerifyBody, http.Header{}, strictCfg); err != nil || ch.Challenge != "ok" {
		t.Fatalf("expected url_verification to succeed when RequireTimestamp=true, got %+v err=%v", ch, err)
	}
	validHeaders := http.Header{}
	validHeaders.Set("X-Lark-Request-Timestamp", strconv.FormatInt(fixedNow.Add(-time.Minute).Unix(), 10))
	if res, err := ParseCallback(eventBody, validHeaders, strictCfg); err != nil || res.Feedback == nil {
		t.Fatalf("expected event with valid timestamp header to succeed when RequireTimestamp=true, got %+v err=%v", res, err)
	}
}

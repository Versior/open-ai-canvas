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
	if string(ChallengeJSON(result.Challenge)) != `{"challenge":"challenge-value"}` {
		t.Fatalf("unexpected challenge response: %s", ChallengeJSON(result.Challenge))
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
	if _, err := ParseCallback(longBody, http.Header{}, Config{VerificationToken: "verify"}); err == nil || !strings.Contains(err.Error(), "超过") {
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

func TestDeduplicationKeyIncludesTenant(t *testing.T) {
	if got := DeduplicationKey(IncomingFeedback{TenantKey: "tenant", EventID: "event"}); got != "tenant:event" {
		t.Fatalf("deduplication key = %q", got)
	}
	if got := DeduplicationKey(IncomingFeedback{EventID: "event"}); got != "event" {
		t.Fatalf("fallback deduplication key = %q", got)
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

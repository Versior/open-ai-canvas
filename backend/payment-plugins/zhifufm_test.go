package paymentplugins

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestZhiFuFMProviderCreateOrderAndVerifyNotification(t *testing.T) {
	merchantNum := "694771317639364608"
	secretKey := "f17bc85d99c1d2b4b4d81eaba1489c7e"

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/startOrder" {
			http.NotFound(w, r)
			return
		}
		body, _ := io.ReadAll(r.Body)
		vals, _ := parseNotificationValues(body)
		if vals.Get("merchantNum") != merchantNum {
			t.Errorf("got merchantNum = %q, want %q", vals.Get("merchantNum"), merchantNum)
		}
		expectedSign := md5Hex(merchantNum + vals.Get("orderNo") + vals.Get("amount") + vals.Get("notifyUrl") + secretKey)
		if vals.Get("sign") != expectedSign {
			t.Errorf("got sign = %q, want %q", vals.Get("sign"), expectedSign)
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{
			"success": true,
			"code": 200,
			"msg": "success",
			"timestamp": 1720000000000,
			"data": {
				"id": "ZFM202609180001",
				"payUrl": "https://page.zhifu.fm/pay?id=ZFM202609180001"
			}
		}`))
	}))
	defer server.Close()

	provider := NewZhiFuFMProvider(server.Client())
	config := Config{
		"merchantNum":  merchantNum,
		"secretKey":    secretKey,
		"gateway":      server.URL,
		"checkoutMode": "redirect",
	}

	checkout, err := provider.CreateOrder(context.Background(), config, CreateRequest{
		MerchantOrderNo: "TEST_ORDER_12345",
		Description:     "充值 1000 积分",
		AmountFen:       1000, // 10.00 元
		Currency:        "CNY",
		NotifyURL:       "https://my.domain/api/payments/notify",
		ExpiresAt:       time.Now().Add(10 * time.Minute),
	})
	if err != nil {
		t.Fatalf("CreateOrder failed: %v", err)
	}
	if checkout.Mode != "redirect" || checkout.Value != "https://page.zhifu.fm/pay?id=ZFM202609180001" {
		t.Fatalf("unexpected checkout: %#v", checkout)
	}

	// 模拟异步通知回调
	// sign = md5(state + merchantNum + orderNo + amount + secretKey)
	state := "1"
	orderNo := "TEST_ORDER_12345"
	amount := "10.00"
	notifySign := md5Hex(state + merchantNum + orderNo + amount + secretKey)
	notifyForm := "merchantNum=" + merchantNum + "&orderNo=" + orderNo + "&amount=" + amount + "&state=" + state + "&platformOrderNo=ZFM202609180001&payTime=2026-09-18+12:00:00&sign=" + notifySign

	notification, err := provider.VerifyNotification(context.Background(), config, nil, []byte(notifyForm))
	if err != nil {
		t.Fatalf("VerifyNotification failed: %v", err)
	}
	if !notification.Paid || notification.AmountFen != 1000 || notification.MerchantOrderNo != "TEST_ORDER_12345" || notification.EventID != "TEST_ORDER_12345:1:10.00" {
		t.Fatalf("unexpected notification: %#v", notification)
	}
}

func TestZhiFuFMCloseOrderRefusesFakeClose(t *testing.T) {
	provider := NewZhiFuFMProvider(http.DefaultClient)
	config := Config{
		"merchantNum": "694771317639364608",
		"secretKey":   "f17bc85d99c1d2b4b4d81eaba1489c7e",
	}
	res, err := provider.CloseOrder(context.Background(), config, CloseRequest{MerchantOrderNo: "ORDER_1"})
	var providerErr *ProviderError
	if !errors.As(err, &providerErr) || providerErr.Code != "zhifufm_close_unsupported" {
		t.Fatalf("CloseOrder() err = %#v, want zhifufm_close_unsupported", err)
	}
	if res.Closed {
		t.Fatalf("CloseOrder() must not fake Closed=true: %#v", res)
	}
}

func TestZhiFuFMVerifyNotificationSecurity(t *testing.T) {
	provider := NewZhiFuFMProvider(http.DefaultClient)
	merchantNum := "694771317639364608"
	secretKey := "f17bc85d99c1d2b4b4d81eaba1489c7e"
	config := Config{
		"merchantNum": merchantNum,
		"secretKey":   secretKey,
	}
	state := "1"
	orderNo := "TEST_ORDER_SEC_1"
	amount := "10.00"
	validSign := md5Hex(state + merchantNum + orderNo + amount + secretKey)

	t.Run("invalid_signature_does_not_leak_expected_sign", func(t *testing.T) {
		form := "merchantNum=" + merchantNum + "&orderNo=" + orderNo + "&amount=" + amount + "&state=" + state + "&platformOrderNo=P1&sign=deadbeef"
		_, err := provider.VerifyNotification(context.Background(), config, nil, []byte(form))
		if err == nil {
			t.Fatal("expected signature verification error")
		}
		if strings.Contains(strings.ToLower(err.Error()), validSign) {
			t.Fatalf("error message leaked expected signature: %q", err.Error())
		}
	})

	t.Run("rejects_malformed_actual_pay_amount", func(t *testing.T) {
		form := "merchantNum=" + merchantNum + "&orderNo=" + orderNo + "&amount=" + amount + "&actualPayAmount=bad-num&state=" + state + "&platformOrderNo=P1&sign=" + validSign
		if _, err := provider.VerifyNotification(context.Background(), config, nil, []byte(form)); err == nil {
			t.Fatal("expected error for malformed actualPayAmount")
		}
	})

	t.Run("rejects_mismatched_actual_pay_amount", func(t *testing.T) {
		form := "merchantNum=" + merchantNum + "&orderNo=" + orderNo + "&amount=" + amount + "&actualPayAmount=0.01&state=" + state + "&platformOrderNo=P1&sign=" + validSign
		if _, err := provider.VerifyNotification(context.Background(), config, nil, []byte(form)); err == nil {
			t.Fatal("expected error for mismatched actualPayAmount")
		}
	})

	t.Run("accepts_matching_actual_pay_amount_and_derives_event_id_from_signed_fields", func(t *testing.T) {
		form1 := "merchantNum=" + merchantNum + "&orderNo=" + orderNo + "&amount=" + amount + "&actualPayAmount=10.00&state=" + state + "&platformOrderNo=P1&sign=" + strings.ToUpper(validSign)
		form2 := "merchantNum=" + merchantNum + "&orderNo=" + orderNo + "&amount=" + amount + "&actualPayAmount=10&state=" + state + "&platformOrderNo=FORGED_NEW_ID&sign=" + validSign
		n1, err := provider.VerifyNotification(context.Background(), config, nil, []byte(form1))
		if err != nil {
			t.Fatalf("VerifyNotification(form1) failed: %v", err)
		}
		n2, err := provider.VerifyNotification(context.Background(), config, nil, []byte(form2))
		if err != nil {
			t.Fatalf("VerifyNotification(form2) failed: %v", err)
		}
		wantEventID := orderNo + ":" + state + ":" + amount
		if n1.EventID != wantEventID || n2.EventID != wantEventID {
			t.Fatalf("event IDs = %q, %q; want stable signed event ID %q", n1.EventID, n2.EventID, wantEventID)
		}
		if n1.AmountFen != 1000 || n2.AmountFen != 1000 {
			t.Fatalf("amounts = %d, %d; want 1000", n1.AmountFen, n2.AmountFen)
		}
	})
}

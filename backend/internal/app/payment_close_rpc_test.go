package app

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"testing"

	"yingce/backend/internal/model"
	"yingce/backend/internal/payment"
	"yingce/backend/internal/repository"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

var (
	paymentCloseRPCHelperOnce  sync.Once
	paymentCloseRPCHelperBytes []byte
	paymentCloseRPCHelperErr   error
)

func compiledPaymentCloseRPCHelper(t *testing.T) []byte {
	t.Helper()
	paymentCloseRPCHelperOnce.Do(func() {
		buildDir, err := os.MkdirTemp("", "payment-close-rpc-helper-*")
		if err != nil {
			paymentCloseRPCHelperErr = err
			return
		}
		defer os.RemoveAll(buildDir)

		src := `package main

import (
	"encoding/json"
	"io"
	"os"
	"strconv"
	"strings"
)

func main() {
	_, _ = io.ReadAll(os.Stdin)
	n := 0
	if raw, err := os.ReadFile("calls"); err == nil {
		if parsed, convErr := strconv.Atoi(strings.TrimSpace(string(raw))); convErr == nil {
			n = parsed
		}
	}
	n++
	if err := os.WriteFile("calls", []byte(strconv.Itoa(n)), 0o600); err != nil {
		os.Exit(2)
	}
	rawReplies, err := os.ReadFile("replies.json")
	if err != nil {
		os.Exit(3)
	}
	var replies []string
	if err := json.Unmarshal(rawReplies, &replies); err != nil {
		os.Exit(4)
	}
	if n < 1 || n > len(replies) {
		os.Exit(1)
	}
	_, _ = os.Stdout.WriteString(replies[n-1] + "\n")
}
`
		srcPath := filepath.Join(buildDir, "main.go")
		if err := os.WriteFile(srcPath, []byte(src), 0o600); err != nil {
			paymentCloseRPCHelperErr = err
			return
		}
		outName := "helper"
		if runtime.GOOS == "windows" {
			outName += ".exe"
		}
		outPath := filepath.Join(buildDir, outName)
		cmd := exec.Command("go", "build", "-o", outPath, srcPath)
		if output, err := cmd.CombinedOutput(); err != nil {
			paymentCloseRPCHelperErr = errors.New("compile payment close rpc helper failed: " + err.Error() + ": " + string(output))
			return
		}
		paymentCloseRPCHelperBytes, paymentCloseRPCHelperErr = os.ReadFile(outPath)
	})
	if paymentCloseRPCHelperErr != nil {
		t.Fatal(paymentCloseRPCHelperErr)
	}
	return paymentCloseRPCHelperBytes
}

func TestPaymentCloseRPCRequiresConfirmedOutcome(t *testing.T) {
	helperBinary := compiledPaymentCloseRPCHelper(t)
	missing := `{"ok":false,"code":"order_not_found","message":"ORDER_NOT_EXIST"}`
	unknown := `{"ok":false,"code":"provider_error","message":"payment provider order not found"}`
	paid := `{"ok":true,"data":{"MerchantOrderNo":"merchant","Paid":true,"ProviderTradeNo":"trade","AmountFen":4900,"Currency":"CNY","ProviderStatus":"SUCCESS"}}`
	for _, tc := range []struct {
		name    string
		replies []string
		status  model.PaymentOrderStatus
		wantErr bool
		credit  int64
	}{
		{"confirmed_missing", []string{missing, missing, missing}, model.PaymentOrderClosed, false, 50000000},
		{"unknown_query", []string{unknown}, model.PaymentOrderPending, true, 50000000},
		{"unknown_recheck", []string{missing, missing, unknown}, model.PaymentOrderPending, true, 50000000},
		{"paid_during_close", []string{missing, missing, paid}, model.PaymentOrderCredited, false, 51000000},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
			if err != nil {
				t.Fatal(err)
			}
			sqlDB, err := db.DB()
			if err != nil {
				t.Fatal(err)
			}
			sqlDB.SetMaxOpenConns(1)
			t.Cleanup(func() { _ = sqlDB.Close() })
			if err := db.AutoMigrate(&model.PaymentOrder{}, &model.PaymentProviderConfig{}, &model.CreditAccount{}, &model.CreditLedgerEntry{}); err != nil {
				t.Fatal(err)
			}
			if err := db.Create(&model.CreditAccount{UserID: "member", AvailableMicrocredits: 50000000}).Error; err != nil {
				t.Fatal(err)
			}
			s := &Service{repo: repository.New(db), dataDir: t.TempDir()}
			config := model.PaymentProviderConfig{ID: "config", ProviderID: "test", PluginID: "test", Version: 1, ConfigCipher: "{}"}
			if err := db.Create(&config).Error; err != nil {
				t.Fatal(err)
			}
			order := model.PaymentOrder{ID: "payment", UserID: "member", MerchantOrderNo: "merchant", ProviderID: "test", PluginID: "test", ProviderConfigID: config.ID, ProviderConfigVersion: 1, Status: model.PaymentOrderPending, AmountFen: 4900, Currency: "CNY", ChargeAmountFen: 4900, ChargeCurrency: "CNY", CreditsMicrocredits: 1000000}
			if err := db.Create(&order).Error; err != nil {
				t.Fatal(err)
			}
			dir := t.TempDir()
			if err := os.MkdirAll(filepath.Join(dir, "backend"), 0o700); err != nil {
				t.Fatal(err)
			}
			entryName := "provider"
			if runtime.GOOS == "windows" {
				entryName += ".exe"
			}
			if err := os.WriteFile(filepath.Join(dir, "backend", entryName), helperBinary, 0o700); err != nil {
				t.Fatal(err)
			}
			repliesJSON, err := json.Marshal(tc.replies)
			if err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(dir, "replies.json"), repliesJSON, 0o600); err != nil {
				t.Fatal(err)
			}
			provider, err := payment.NewRPCProvider(payment.Descriptor{ID: "test", PluginID: "test"}, dir, "backend/provider")
			if err != nil {
				t.Fatal(err)
			}
			s.paymentRegistry, err = payment.NewRegistry(provider)
			if err != nil {
				t.Fatal(err)
			}
			_, err = s.AdminClosePaymentOrder(context.Background(), &model.User{ID: "admin", Role: model.UserRoleAdmin}, order.ID)
			if (err != nil) != tc.wantErr {
				t.Fatalf("close error = %v, want error %v", err, tc.wantErr)
			}
			saved, err := s.repo.PaymentOrder(order.ID)
			if err != nil || saved.Status != tc.status {
				t.Fatalf("payment outcome = %#v, error %v", saved, err)
			}
			var account model.CreditAccount
			if err := db.First(&account, "user_id = ?", "member").Error; err != nil || account.AvailableMicrocredits != tc.credit {
				t.Fatalf("unexpected credit balance %d, error %v", account.AvailableMicrocredits, err)
			}
			calls, err := os.ReadFile(filepath.Join(dir, "calls"))
			if err != nil || strings.TrimSpace(string(calls)) != strconv.Itoa(len(tc.replies)) {
				t.Fatalf("confirmation calls = %s, error %v", calls, err)
			}
		})
	}
}

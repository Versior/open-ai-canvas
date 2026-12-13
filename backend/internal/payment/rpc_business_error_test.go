package payment

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sync"
	"testing"
	"time"
)

var (
	rpcBusinessErrorHelperOnce  sync.Once
	rpcBusinessErrorHelperBytes []byte
	rpcBusinessErrorHelperErr   error
)

func compiledRPCBusinessErrorHelper(t *testing.T) []byte {
	t.Helper()
	rpcBusinessErrorHelperOnce.Do(func() {
		buildDir, err := os.MkdirTemp("", "payment-rpc-bizerr-helper-*")
		if err != nil {
			rpcBusinessErrorHelperErr = err
			return
		}
		defer os.RemoveAll(buildDir)

		src := `package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"time"

	paymentplugins "yingce/backend/payment-plugins"
	paymentsdk "yingce/backend/payment-sdk"
)

type stubProvider struct {
	paymentsdk.Provider
	err error
}

func (p stubProvider) QueryOrder(context.Context, paymentsdk.Config, paymentsdk.QueryRequest) (paymentsdk.Result, error) {
	return paymentsdk.Result{}, p.err
}

func (p stubProvider) CloseOrder(context.Context, paymentsdk.Config, paymentsdk.CloseRequest) (paymentsdk.Result, error) {
	return paymentsdk.Result{}, p.err
}

func (p stubProvider) DownloadTradeBill(context.Context, paymentsdk.Config, time.Time) ([]paymentsdk.BillRecord, error) {
	return nil, p.err
}

func main() {
	raw, err := os.ReadFile("scenario")
	if err != nil {
		os.Exit(2)
	}
	var targetErr error
	switch strings.TrimSpace(string(raw)) {
	case "order":
		targetErr = fmt.Errorf("%w: ORDER_NOT_EXIST", paymentsdk.ErrOrderNotFound)
	case "unpaid":
		targetErr = fmt.Errorf("provider: %w", paymentsdk.ErrOrderNotPaid)
	case "bill":
		targetErr = fmt.Errorf("%w: NO_STATEMENT_EXIST", paymentsdk.ErrTradeBillNotFound)
	case "generic":
		targetErr = errors.New(paymentsdk.ErrOrderNotFound.Error())
	default:
		os.Exit(2)
	}
	if paymentplugins.RunRPC(stubProvider{err: targetErr}, os.Stdin, os.Stdout) != nil {
		os.Exit(3)
	}
}
`
		srcPath := filepath.Join(buildDir, "main.go")
		if err := os.WriteFile(srcPath, []byte(src), 0o600); err != nil {
			rpcBusinessErrorHelperErr = err
			return
		}
		outName := "helper"
		if runtime.GOOS == "windows" {
			outName += ".exe"
		}
		outPath := filepath.Join(buildDir, outName)
		moduleRoot, err := filepath.Abs(filepath.Join("..", ".."))
		if err != nil {
			rpcBusinessErrorHelperErr = err
			return
		}
		cmd := exec.Command("go", "build", "-o", outPath, srcPath)
		cmd.Dir = moduleRoot
		if output, err := cmd.CombinedOutput(); err != nil {
			rpcBusinessErrorHelperErr = errors.New("compile rpc business error helper failed: " + err.Error() + ": " + string(output))
			return
		}
		rpcBusinessErrorHelperBytes, rpcBusinessErrorHelperErr = os.ReadFile(outPath)
	})
	if rpcBusinessErrorHelperErr != nil {
		t.Fatal(rpcBusinessErrorHelperErr)
	}
	return rpcBusinessErrorHelperBytes
}

func TestRPCProviderPreservesBusinessErrorsAcrossProcess(t *testing.T) {
	helperBinary := compiledRPCBusinessErrorHelper(t)
	for _, tc := range []struct {
		name, scenario, operation string
		want                      error
	}{
		{"missing_query", "order", "query", ErrOrderNotFound},
		{"missing_close", "order", "close", ErrOrderNotFound},
		{"unpaid", "unpaid", "query", ErrOrderNotPaid},
		{"missing_bill", "bill", "bill", ErrTradeBillNotFound},
		{"generic_not_promoted", "generic", "query", nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			entryName := "provider"
			if runtime.GOOS == "windows" {
				entryName += ".exe"
			}
			entry := filepath.Join(dir, "backend", entryName)
			if err := os.MkdirAll(filepath.Dir(entry), 0o700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(entry, helperBinary, 0o700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(dir, "scenario"), []byte(tc.scenario), 0o600); err != nil {
				t.Fatal(err)
			}
			provider, err := NewRPCProvider(Descriptor{ID: "test", PluginID: "test"}, dir, "backend/provider")
			if err != nil {
				t.Fatal(err)
			}
			switch tc.operation {
			case "query":
				_, err = provider.QueryOrder(context.Background(), Config{}, QueryRequest{MerchantOrderNo: "order-1"})
			case "close":
				_, err = provider.CloseOrder(context.Background(), Config{}, CloseRequest{MerchantOrderNo: "order-1"})
			case "bill":
				_, err = provider.DownloadTradeBill(context.Background(), Config{}, time.Date(2026, 10, 19, 0, 0, 0, 0, time.UTC))
			}
			if tc.want != nil {
				if !errors.Is(err, tc.want) {
					t.Fatalf("business meaning lost across RPC: got %T %v, want %v", err, err, tc.want)
				}
			} else if err == nil || errors.Is(err, ErrOrderNotFound) || errors.Is(err, ErrOrderNotPaid) || errors.Is(err, ErrTradeBillNotFound) {
				t.Fatalf("generic provider failure changed meaning: %v", err)
			}
		})
	}
}

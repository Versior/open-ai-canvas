package payment

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"yingce/backend/internal/protocol"
)

type rpcTestFixture struct {
	ReadStdin bool   `json:"readStdin,omitempty"`
	Stdout    string `json:"stdout,omitempty"`
	Stderr    string `json:"stderr,omitempty"`
	ExitCode  int    `json:"exitCode,omitempty"`
	SleepMs   int    `json:"sleepMs,omitempty"`
}

var (
	rpcTestHelperOnce  sync.Once
	rpcTestHelperBytes []byte
	rpcTestHelperErr   error
)

func compiledTestRPCHelper(t *testing.T) []byte {
	t.Helper()
	rpcTestHelperOnce.Do(func() {
		buildDir, err := os.MkdirTemp("", "payment-rpc-helper-*")
		if err != nil {
			rpcTestHelperErr = err
			return
		}
		defer os.RemoveAll(buildDir)

		src := `package main

import (
	"encoding/json"
	"io"
	"os"
	"time"
)

type fixture struct {
	ReadStdin bool   ` + "`json:\"readStdin\"`" + `
	Stdout    string ` + "`json:\"stdout\"`" + `
	Stderr    string ` + "`json:\"stderr\"`" + `
	ExitCode  int    ` + "`json:\"exitCode\"`" + `
	SleepMs   int    ` + "`json:\"sleepMs\"`" + `
}

func main() {
	raw, err := os.ReadFile("fixture.json")
	if err != nil {
		os.Exit(2)
	}
	var f fixture
	if err := json.Unmarshal(raw, &f); err != nil {
		os.Exit(3)
	}
	if f.ReadStdin {
		_, _ = io.ReadAll(os.Stdin)
	}
	if f.SleepMs > 0 {
		time.Sleep(time.Duration(f.SleepMs) * time.Millisecond)
	}
	if f.Stderr != "" {
		_, _ = os.Stderr.WriteString(f.Stderr)
	}
	if f.Stdout != "" {
		_, _ = os.Stdout.WriteString(f.Stdout)
	}
	if f.ExitCode != 0 {
		os.Exit(f.ExitCode)
	}
}
`
		srcPath := filepath.Join(buildDir, "main.go")
		if err := os.WriteFile(srcPath, []byte(src), 0o600); err != nil {
			rpcTestHelperErr = err
			return
		}
		outName := "helper"
		if runtime.GOOS == "windows" {
			outName += ".exe"
		}
		outPath := filepath.Join(buildDir, outName)
		cmd := exec.Command("go", "build", "-o", outPath, srcPath)
		if output, err := cmd.CombinedOutput(); err != nil {
			rpcTestHelperErr = errors.New("compile rpc test helper failed: " + err.Error() + ": " + string(output))
			return
		}
		rpcTestHelperBytes, rpcTestHelperErr = os.ReadFile(outPath)
	})
	if rpcTestHelperErr != nil {
		t.Fatal(rpcTestHelperErr)
	}
	return rpcTestHelperBytes
}

func TestRPCProviderUsesPaymentV1Contract(t *testing.T) {
	provider := testRPCProviderFixture(t, rpcTestFixture{
		ReadStdin: true,
		Stdout:    `{"ok":true,"data":{"mode":"qr_code","value":"https://pay.example/qr"}}` + "\n",
	})
	checkout, err := provider.CreateOrder(context.Background(), Config{"merchantId": "m"}, CreateRequest{MerchantOrderNo: "order-1"})
	if err != nil {
		t.Fatal(err)
	}
	if checkout.Mode != "qr_code" || checkout.Value != "https://pay.example/qr" {
		t.Fatalf("checkout = %#v", checkout)
	}
}

func TestRPCProviderClassifiesExecutableStartFailures(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("executable error classification is asserted against Linux errno behavior")
	}
	hostBinary := compiledTestRPCHelper(t)
	tests := []struct {
		name    string
		content []byte
		mode    os.FileMode
		missing bool
		code    string
		message string
	}{
		{name: "missing", missing: true, code: "plugin_executable_missing", message: "支付插件可执行文件或其运行时加载器不可用"},
		{name: "shebang-script", content: []byte("#!/bin/sh\nexit 0\n"), mode: 0o700, code: "plugin_exec_format_error", message: "支付插件可执行文件与当前操作系统或 CPU 架构不兼容"},
		{name: "permission", content: hostBinary, mode: 0o600, code: "plugin_permission_denied", message: "支付插件没有执行权限"},
		{name: "mach-o", content: []byte{0xcf, 0xfa, 0xed, 0xfe, 0x0c, 0x00, 0x00, 0x01}, mode: 0o700, code: "plugin_exec_format_error", message: "支付插件可执行文件与当前操作系统或 CPU 架构不兼容"},
		{name: "windows-pe", content: []byte{'M', 'Z', 0x90, 0x00}, mode: 0o700, code: "plugin_exec_format_error", message: "支付插件可执行文件与当前操作系统或 CPU 架构不兼容"},
		{name: "unknown-binary", content: []byte("not an executable\n"), mode: 0o700, code: "plugin_exec_format_error", message: "支付插件可执行文件与当前操作系统或 CPU 架构不兼容"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			dir := t.TempDir()
			entry := filepath.Join(dir, "backend", "provider")
			if !test.missing {
				if err := os.MkdirAll(filepath.Dir(entry), 0o700); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(entry, test.content, test.mode); err != nil {
					t.Fatal(err)
				}
			}
			provider, err := NewRPCProvider(Descriptor{ID: "test-provider", PluginID: "test-plugin"}, dir, "backend/provider")
			if err != nil {
				t.Fatal(err)
			}
			err = provider.ValidateConfig(Config{})
			var providerErr *ProviderError
			if !errors.As(err, &providerErr) {
				t.Fatalf("ValidateConfig() error = %T %v, want ProviderError", err, err)
			}
			if providerErr.Code != test.code || providerErr.Message != test.message || providerErr.Cause == nil {
				t.Fatalf("ProviderError = %#v, want code=%q message=%q with cause", providerErr, test.code, test.message)
			}
		})
	}
}

func TestRPCProviderRejectsIncompatibleFallbackBinary(t *testing.T) {
	if runtime.GOOS == "linux" {
		t.Skip("linux already classifies foreign binaries in TestRPCProviderClassifiesExecutableStartFailures")
	}
	dir := t.TempDir()
	entry := filepath.Join(dir, "backend", "provider")
	if err := os.MkdirAll(filepath.Dir(entry), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(entry, []byte{0x7f, 'E', 'L', 'F', 0x02, 0x01, 0x01, 0x00}, 0o700); err != nil {
		t.Fatal(err)
	}
	provider, err := NewRPCProvider(Descriptor{ID: "test-provider", PluginID: "test-plugin"}, dir, "backend/provider")
	if err != nil {
		t.Fatal(err)
	}
	err = provider.ValidateConfig(Config{})
	var providerErr *ProviderError
	if !errors.As(err, &providerErr) {
		t.Fatalf("ValidateConfig() error = %T %v, want ProviderError", err, err)
	}
	if providerErr.Code != "plugin_exec_format_error" || providerErr.Message != "支付插件可执行文件与当前操作系统或 CPU 架构不兼容" {
		t.Fatalf("ProviderError = %#v", providerErr)
	}
}

func TestResolveRPCBackendPathPrefersHostTaggedBinary(t *testing.T) {
	dir := t.TempDir()
	backend := filepath.Join(dir, "backend")
	if err := os.MkdirAll(backend, 0o700); err != nil {
		t.Fatal(err)
	}
	foreign := []byte{0x7f, 'E', 'L', 'F', 0x02, 0x01, 0x01, 0x00}
	if runtime.GOOS == "linux" {
		foreign = []byte{0xcf, 0xfa, 0xed, 0xfe, 0x0c, 0x00, 0x00, 0x01}
	}
	if err := os.WriteFile(filepath.Join(backend, "provider"), foreign, 0o700); err != nil {
		t.Fatal(err)
	}
	tagged := "provider-" + runtime.GOOS + "-" + runtime.GOARCH
	if runtime.GOOS == "windows" {
		tagged += ".exe"
	}
	if err := os.WriteFile(filepath.Join(backend, tagged), compiledTestRPCHelper(t), 0o700); err != nil {
		t.Fatal(err)
	}
	resolved, err := ResolveRPCBackendPath(dir, "backend/provider")
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Base(resolved) != tagged {
		t.Fatalf("resolved %q, want tagged %q", resolved, tagged)
	}
}

func officialHostPackage(t *testing.T) protocol.PluginPackage {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "plugin-packages", "official-payment-xunhupay.yingce-plugin"))
	if err != nil {
		t.Fatal(err)
	}
	pkg, err := protocol.ParsePluginPackage(data)
	if err != nil {
		t.Fatal(err)
	}
	return pkg
}

func TestRPCProviderStartsOfficialHostArtifact(t *testing.T) {
	artifact := "provider-" + runtime.GOOS + "-" + runtime.GOARCH
	if runtime.GOOS == "windows" {
		artifact += ".exe"
	}
	pkg := officialHostPackage(t)
	hostBinary := pkg.Files["backend/"+artifact]
	fallback := pkg.Files["backend/provider"]
	dir := t.TempDir()
	backend := filepath.Join(dir, "backend")
	if err := os.MkdirAll(backend, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(backend, artifact), hostBinary, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(backend, "provider"), fallback, 0o700); err != nil {
		t.Fatal(err)
	}
	provider, err := NewRPCProvider(Descriptor{ID: "xunhupay-aggregate", PluginID: "official-payment-xunhupay"}, dir, "backend/provider")
	if err != nil {
		t.Fatal(err)
	}
	err = provider.ValidateConfig(Config{})
	var providerErr *ProviderError
	if !errors.As(err, &providerErr) {
		t.Fatalf("ValidateConfig() error = %T %v, want ProviderError", err, err)
	}
	if providerErr.Code == "plugin_executable_missing" || providerErr.Code == "plugin_exec_format_error" || providerErr.Code == "plugin_start_failed" {
		t.Fatalf("host artifact failed to start: %#v cause=%v", providerErr, providerErr.Cause)
	}
}

func TestRPCProviderStartsFromRelativePackageDir(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("relative package directories are asserted against POSIX path resolution")
	}
	artifact := "provider-" + runtime.GOOS + "-" + runtime.GOARCH
	hostBinary := officialHostPackage(t).Files["backend/"+artifact]
	absDir := t.TempDir()
	relDir, err := filepath.Rel(mustWorkingDir(t), absDir)
	if err != nil {
		t.Fatal(err)
	}
	if filepath.IsAbs(relDir) {
		t.Fatalf("test setup produced an absolute package dir %q", relDir)
	}
	backend := filepath.Join(absDir, "backend")
	if err := os.MkdirAll(backend, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(backend, artifact), hostBinary, 0o700); err != nil {
		t.Fatal(err)
	}
	provider, err := NewRPCProvider(Descriptor{ID: "xunhupay-aggregate", PluginID: "official-payment-xunhupay"}, relDir, "backend/provider")
	if err != nil {
		t.Fatal(err)
	}
	if !filepath.IsAbs(provider.dir) {
		t.Fatalf("package dir = %q, want absolute", provider.dir)
	}
	err = provider.ValidateConfig(Config{})
	var providerErr *ProviderError
	if !errors.As(err, &providerErr) {
		t.Fatalf("ValidateConfig() error = %T %v, want ProviderError", err, err)
	}
	if providerErr.Code == "plugin_executable_missing" || providerErr.Code == "plugin_exec_format_error" || providerErr.Code == "plugin_start_failed" {
		t.Fatalf("relative package dir failed to start host artifact: %#v cause=%v", providerErr, providerErr.Cause)
	}
}

func mustWorkingDir(t *testing.T) string {
	t.Helper()
	dir, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	return dir
}

func TestClassifyPaymentPluginStartError(t *testing.T) {
	tests := []struct {
		name      string
		cause     error
		code      string
		temporary bool
	}{
		{name: "missing", cause: os.ErrNotExist, code: "plugin_executable_missing"},
		{name: "permission", cause: os.ErrPermission, code: "plugin_permission_denied"},
		{name: "format", cause: syscall.ENOEXEC, code: "plugin_exec_format_error"},
		{name: "generic", cause: errors.New("start failed"), code: "plugin_start_failed", temporary: true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			providerErr := classifyPaymentPluginStartError(test.cause)
			if providerErr.Code != test.code || providerErr.Temporary != test.temporary || !errors.Is(providerErr, test.cause) {
				t.Fatalf("classifyPaymentPluginStartError() = %#v", providerErr)
			}
		})
	}
}

func TestRPCProviderDoesNotExposeProcessStderr(t *testing.T) {
	provider := testRPCProviderFixture(t, rpcTestFixture{
		Stderr:   "credential=super-secret\n",
		ExitCode: 1,
	})
	err := provider.ValidateConfig(Config{})
	var providerErr *ProviderError
	if !errors.As(err, &providerErr) {
		t.Fatalf("ValidateConfig() error = %T %v, want ProviderError", err, err)
	}
	if providerErr.Code != "plugin_process_failed" || providerErr.Message != "支付插件进程异常退出" {
		t.Fatalf("ProviderError = %#v", providerErr)
	}
	if strings.Contains(providerErr.Error(), "super-secret") {
		t.Fatalf("process stderr leaked through public error: %q", providerErr.Error())
	}
}

func TestRPCProviderClassifiesInvalidJSONResponse(t *testing.T) {
	provider := testRPCProviderFixture(t, rpcTestFixture{
		Stdout: "not-json\n",
	})
	err := provider.ValidateConfig(Config{})
	var providerErr *ProviderError
	if !errors.As(err, &providerErr) || providerErr.Code != "plugin_invalid_response" || providerErr.Message != "支付插件返回了无效响应" {
		t.Fatalf("ValidateConfig() error = %#v", err)
	}
}

func TestRPCProviderPreservesPluginValidationError(t *testing.T) {
	provider := testRPCProviderFixture(t, rpcTestFixture{
		Stdout: `{"ok":false,"code":"bad_config","message":"配置无效"}` + "\n",
	})
	err := provider.ValidateConfig(Config{})
	var providerErr *ProviderError
	if !errors.As(err, &providerErr) || providerErr.Code != "bad_config" || providerErr.Message != "配置无效" {
		t.Fatalf("ValidateConfig() error = %#v", err)
	}
}

func TestValidatePaymentExecutablePlatformRejectsScriptsAndUnknownMagic(t *testing.T) {
	cases := []struct {
		name    string
		content []byte
	}{
		{name: "posix-shell", content: []byte("#!/bin/sh\necho pwned\n")},
		{name: "env-python", content: []byte("#!/usr/bin/env python3\nprint(1)\n")},
		{name: "plain-text", content: []byte("not a native executable\n")},
		{name: "short-header", content: []byte{0x7f, 'E'}},
		{name: "unknown-magic", content: []byte{0xde, 0xad, 0xbe, 0xef, 0x00, 0x01, 0x02, 0x03}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			entry := filepath.Join(dir, "backend", "provider")
			if err := os.MkdirAll(filepath.Dir(entry), 0o700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(entry, tc.content, 0o700); err != nil {
				t.Fatal(err)
			}
			if err := validatePaymentExecutablePlatform(entry); !errors.Is(err, syscall.ENOEXEC) {
				t.Fatalf("validatePaymentExecutablePlatform(%s) = %v, want ENOEXEC", tc.name, err)
			}
			provider, err := NewRPCProvider(Descriptor{ID: "test-provider", PluginID: "test-plugin"}, dir, "backend/provider")
			if err != nil {
				t.Fatal(err)
			}
			err = provider.ValidateConfig(Config{})
			var providerErr *ProviderError
			if !errors.As(err, &providerErr) || providerErr.Code != "plugin_exec_format_error" {
				t.Fatalf("ValidateConfig(%s) = %#v, want plugin_exec_format_error", tc.name, err)
			}
		})
	}
}

func TestRPCProviderEnforcesBoundedConcurrencyAndRespectsContext(t *testing.T) {
	provider := testRPCProviderFixture(t, rpcTestFixture{
		ReadStdin: true,
		Stdout:    `{"ok":true,"data":{"mode":"qr_code","value":"https://pay.example/qr"}}` + "\n",
		SleepMs:   20,
	})

	// 占满全部并发信号量时，带短超时的请求应在 ctx.Done() 立即返回超时错误。
	for range pluginRPCMaxConcurrency {
		pluginRPCSemaphore <- struct{}{}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 40*time.Millisecond)
	defer cancel()
	_, err := provider.CreateOrder(ctx, Config{}, CreateRequest{MerchantOrderNo: "blocked-order"})
	for range pluginRPCMaxConcurrency {
		<-pluginRPCSemaphore
	}
	var providerErr *ProviderError
	if !errors.As(err, &providerErr) || providerErr.Code != "plugin_timeout" || !providerErr.Temporary || !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected plugin_timeout on saturated semaphore, got %#v", err)
	}

	// 超过上限的并发请求应平滑排队并全部成功，且结束后信号量无泄漏。
	const total = pluginRPCMaxConcurrency + 6
	var wg sync.WaitGroup
	var succeeded atomic.Int32
	errCh := make(chan error, total)
	for range total {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, callErr := provider.CreateOrder(context.Background(), Config{}, CreateRequest{MerchantOrderNo: "concurrent-order"}); callErr != nil {
				errCh <- callErr
				return
			}
			succeeded.Add(1)
		}()
	}
	wg.Wait()
	close(errCh)
	for callErr := range errCh {
		t.Fatalf("concurrent CreateOrder failed: %v", callErr)
	}
	if succeeded.Load() != total {
		t.Fatalf("succeeded = %d, want %d", succeeded.Load(), total)
	}
	if len(pluginRPCSemaphore) != 0 {
		t.Fatalf("semaphore leaked %d slots", len(pluginRPCSemaphore))
	}
}

func testRPCProviderFixture(t *testing.T, fixture rpcTestFixture) *RPCProvider {
	t.Helper()
	dir := t.TempDir()
	entryName := "provider"
	if runtime.GOOS == "windows" {
		entryName += ".exe"
	}
	entry := filepath.Join(dir, "backend", entryName)
	if err := os.MkdirAll(filepath.Dir(entry), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(entry, compiledTestRPCHelper(t), 0o700); err != nil {
		t.Fatal(err)
	}
	fixtureJSON, err := json.Marshal(fixture)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "fixture.json"), fixtureJSON, 0o600); err != nil {
		t.Fatal(err)
	}
	provider, err := NewRPCProvider(Descriptor{ID: "test-provider", PluginID: "test-plugin"}, dir, "backend/provider")
	if err != nil {
		t.Fatal(err)
	}
	return provider
}

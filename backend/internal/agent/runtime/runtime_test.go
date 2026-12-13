package runtime

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// fakeRuntime 用一个假的 agent-runtime.mjs 替换真实运行时，只验证 Go 侧的进程与输出处理。
func fakeRuntime(t *testing.T, script string) {
	t.Helper()
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("node is not installed")
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "agent-runtime.mjs"), []byte(script), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CANVAS_PI_RUNTIME_DIR", dir)
	t.Setenv("YINGCE_AGENT_TEMP_DIR", filepath.Join(t.TempDir(), "runs"))
}

func TestSetProcessLimitDoesNotStopActiveWork(t *testing.T) {
	t.Cleanup(func() { SetProcessLimit(defaultAgentProcessLimit) })
	release, err := acquireAgentProcess(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	active, limit := SetProcessLimit(1)
	if active != 1 || limit != 1 {
		t.Fatalf("active=%d limit=%d, want active 1 and limit 1", active, limit)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
	defer cancel()
	if _, err := acquireAgentProcess(ctx); err == nil {
		t.Fatal("lowered limit still admitted another process")
	}
	release()
	SetProcessLimit(defaultAgentProcessLimit)
}

func TestProcessQueueIsBoundedAndCancellationReleasesWaiter(t *testing.T) {
	t.Setenv("YINGCE_AGENT_MAX_QUEUE", "1")
	SetProcessLimit(1)
	t.Cleanup(func() { SetProcessLimit(defaultAgentProcessLimit) })
	release, err := acquireAgentProcess(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	waited := make(chan error, 1)
	go func() {
		permit, err := acquireAgentProcess(ctx)
		if permit != nil {
			permit()
		}
		waited <- err
	}()
	deadline := time.Now().Add(time.Second)
	for {
		processGate.mu.Lock()
		waiting := processGate.waiting
		processGate.mu.Unlock()
		if waiting == 1 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("first waiter did not enter the queue")
		}
		time.Sleep(time.Millisecond)
	}
	if permit, err := acquireAgentProcess(context.Background()); err == nil || !strings.Contains(err.Error(), "queue is full") {
		if permit != nil {
			permit()
		}
		t.Fatalf("full queue accepted another request: %v", err)
	}
	cancel()
	if err := <-waited; err != context.Canceled {
		t.Fatalf("queued cancellation returned %v", err)
	}
	processGate.mu.Lock()
	waiting := processGate.waiting
	processGate.mu.Unlock()
	if waiting != 0 {
		t.Fatalf("cancelled request leaked a queue slot: %d", waiting)
	}
}

func TestProcessDeploymentCapBoundsConfiguredConcurrency(t *testing.T) {
	t.Setenv("YINGCE_AGENT_SESSION_CAP", "2")
	t.Setenv("CANVAS_AGENT_MAX_PROCESSES", "30")
	gate := newAgentProcessGate()
	if gate.limit != 2 || gate.hardCap != 2 {
		t.Fatalf("deployment cap was ignored: limit=%d cap=%d", gate.limit, gate.hardCap)
	}
}

func noopBridge() Bridge {
	handler := func(context.Context, map[string]json.RawMessage) (any, error) { return map[string]any{"ok": true}, nil }
	return Bridge{Model: handler, Tool: handler, Event: handler}
}

func TestReadOutputRequiresExplicitSettlement(t *testing.T) {
	for _, unfinished := range []string{"", `{"event":"progress"}`, `{"event":"approval_wait"}`} {
		if err := ReadOutput(strings.NewReader(unfinished)); !errors.Is(err, io.ErrUnexpectedEOF) {
			t.Errorf("%q: want premature EOF, got %v", unfinished, err)
		}
	}
	for _, prefix := range []string{"", "{\"event\":\"approval_wait\"}\n"} {
		if err := ReadOutput(strings.NewReader(prefix + `{"event":"settled"}`)); err != nil {
			t.Errorf("confirmed settlement: %v", err)
		}
	}
	for _, failure := range []string{`{"event":"runtime_error","message":"bad reply"}`, `{"event":"bridge_error"}`, `{`} {
		if err := ReadOutput(strings.NewReader(failure + "\n" + `{"event":"settled"}`)); err == nil || errors.Is(err, io.ErrUnexpectedEOF) {
			t.Errorf("settled hid prior failure: %q: %v", failure, err)
		}
	}
}

// 回归：Wait 早于读完 stdout 时，大量输出后正常退出会被判成
// "read |0: file already closed"。
func TestRunDrainsStdoutBeforeWait(t *testing.T) {
	fakeRuntime(t, `
const line = JSON.stringify({ event: "progress", pad: "x".repeat(2048) }) + "\n";
for (let i = 0; i < 2000; i++) process.stdout.write(line);
process.stdout.write(JSON.stringify({ event: "settled" }) + "\n");
`)
	for i := 0; i < 5; i++ {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		err := Run(ctx, ProcessRequest{Model: map[string]any{"id": "m"}}, noopBridge())
		cancel()
		if err != nil {
			t.Fatalf("attempt %d: normal exit reported as failure: %v", i, err)
		}
	}
}

// runtime_error 之后仍要读到 EOF，并把该错误作为运行结果返回。
func TestRunReportsRuntimeErrorAfterDrainingOutput(t *testing.T) {
	fakeRuntime(t, `
process.stdout.write(JSON.stringify({ event: "runtime_error", message: "boom" }) + "\n");
const line = JSON.stringify({ event: "progress", pad: "x".repeat(2048) }) + "\n";
for (let i = 0; i < 500; i++) process.stdout.write(line);
process.exitCode = 1;
`)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	err := Run(ctx, ProcessRequest{Model: map[string]any{"id": "m"}}, noopBridge())
	if err == nil || err.Error() != "boom" {
		t.Fatalf("want runtime_error message, got %v", err)
	}
}

func TestRunPassesWritableTempDirectory(t *testing.T) {
	tempRoot := t.TempDir()
	t.Setenv("TMPDIR", tempRoot)
	t.Setenv("TEMP", tempRoot)
	t.Setenv("TMP", tempRoot)
	fakeRuntime(t, `
import * as os from "node:os";
import { access, mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";

const tempRoot = os.tmpdir();
let dir = "";
try {
  dir = await mkdtemp(join(tempRoot, "agent-runtime-test-"));
  for (const name of ["TMPDIR", "TEMP", "TMP"]) {
    if (!process.env[name] || resolve(process.env[name]) !== resolve(tempRoot)) {
      throw new Error(name + " does not point to os.tmpdir()");
    }
  }
  await rm(dir, { recursive: true });
  try {
    await access(dir);
    throw new Error("temporary directory was not removed");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  dir = "";
  process.stdout.write('{"event":"settled"}\n');
} catch (error) {
  if (dir) await rm(dir, { recursive: true, force: true });
  process.stdout.write(JSON.stringify({ event: "runtime_error", message: String(error.message || error) }) + "\n");
  process.exitCode = 1;
}
`)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := Run(ctx, ProcessRequest{Model: map[string]any{"id": "m"}}, noopBridge()); err != nil {
		t.Fatal(err)
	}
}

// 子进程只能拿到白名单环境变量，拿不到数据库连接等密钥。
func TestRunDoesNotLeakBackendEnvironment(t *testing.T) {
	t.Setenv("DATABASE_URL", "postgres://secret")
	fakeRuntime(t, `
if (process.env.DATABASE_URL) {
  process.stdout.write(JSON.stringify({ event: "runtime_error", message: "leaked" }) + "\n");
  process.exitCode = 1;
} else {
  process.stdout.write('{"event":"settled"}\n');
}
`)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := Run(ctx, ProcessRequest{Model: map[string]any{"id": "m"}}, noopBridge()); err != nil {
		if strings.Contains(err.Error(), "leaked") {
			t.Fatal("backend environment leaked into the Agent runtime")
		}
		t.Fatal(err)
	}
}

func TestStartBridgePropagatesParentCancelAndClosesPromptly(t *testing.T) {
	parentCtx, cancelParent := context.WithCancel(context.Background())
	defer cancelParent()

	modelEntered := make(chan struct{})
	modelCancelled := make(chan struct{})
	toolEntered := make(chan struct{})
	toolCancelled := make(chan struct{})

	server, err := StartBridgeWithContext(parentCtx, "127.0.0.1:0", "127.0.0.1", Bridge{
		Model: func(ctx context.Context, _ map[string]json.RawMessage) (any, error) {
			close(modelEntered)
			<-ctx.Done()
			close(modelCancelled)
			return nil, ctx.Err()
		},
		Tool: func(ctx context.Context, _ map[string]json.RawMessage) (any, error) {
			close(toolEntered)
			<-ctx.Done()
			close(toolCancelled)
			return nil, ctx.Err()
		},
		Event: func(context.Context, map[string]json.RawMessage) (any, error) {
			return map[string]any{"ok": true}, nil
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()

	// 1. 校验父 ctx 取消穿透到在途 /model 请求。
	reqDone := make(chan struct{})
	go func() {
		defer close(reqDone)
		req, _ := http.NewRequest(http.MethodPost, server.URL+"/model", strings.NewReader(`{}`))
		req.Header.Set("Authorization", "Bearer "+server.Token)
		resp, reqErr := http.DefaultClient.Do(req)
		if reqErr == nil {
			_ = resp.Body.Close()
		}
	}()
	select {
	case <-modelEntered:
	case <-time.After(2 * time.Second):
		t.Fatal("/model handler did not start")
	}
	cancelParent()
	select {
	case <-modelCancelled:
	case <-time.After(2 * time.Second):
		t.Fatal("parent context cancellation did not propagate to bridge handler")
	}
	<-reqDone

	// 2. 校验 Close() 会先取消 bridgeCtx 再 Shutdown，不会等 5 秒超时挂死。
	server2, err := StartBridge("127.0.0.1:0", "127.0.0.1", Bridge{
		Model: func(context.Context, map[string]json.RawMessage) (any, error) { return map[string]any{"ok": true}, nil },
		Tool: func(ctx context.Context, _ map[string]json.RawMessage) (any, error) {
			close(toolEntered)
			<-ctx.Done()
			close(toolCancelled)
			return nil, ctx.Err()
		},
		Event: func(context.Context, map[string]json.RawMessage) (any, error) { return map[string]any{"ok": true}, nil },
	})
	if err != nil {
		t.Fatal(err)
	}
	toolDone := make(chan struct{})
	go func() {
		defer close(toolDone)
		req, _ := http.NewRequest(http.MethodPost, server2.URL+"/tool", strings.NewReader(`{}`))
		req.Header.Set("Authorization", "Bearer "+server2.Token)
		resp, reqErr := http.DefaultClient.Do(req)
		if reqErr == nil {
			_ = resp.Body.Close()
		}
	}()
	select {
	case <-toolEntered:
	case <-time.After(2 * time.Second):
		t.Fatal("/tool handler did not start")
	}
	start := time.Now()
	server2.Close()
	if elapsed := time.Since(start); elapsed > time.Second {
		t.Fatalf("bridge Close blocked too long: %s", elapsed)
	}
	select {
	case <-toolCancelled:
	case <-time.After(time.Second):
		t.Fatal("bridge Close did not cancel active handler context")
	}
	<-toolDone
}

func TestBridgeCallConstantTimeTokenAuth(t *testing.T) {
	expected := "0123456789abcdef0123456789abcdef"
	cases := []struct {
		name   string
		header string
		status int
	}{
		{name: "valid", header: "Bearer " + expected, status: http.StatusOK},
		{name: "missing", header: "", status: http.StatusUnauthorized},
		{name: "wrong_same_len", header: "Bearer 0123456789abcdef0123456789abcdee", status: http.StatusUnauthorized},
		{name: "wrong_short", header: "Bearer short", status: http.StatusUnauthorized},
		{name: "wrong_scheme", header: "Basic " + expected, status: http.StatusUnauthorized},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, "/event", strings.NewReader(`{"ok":true}`))
			if tc.header != "" {
				req.Header.Set("Authorization", tc.header)
			}
			rec := httptest.NewRecorder()
			BridgeCall(rec, req, expected, func(context.Context, map[string]json.RawMessage) (any, error) {
				return map[string]any{"ok": true}, nil
			})
			if rec.Code != tc.status {
				t.Fatalf("status=%d, want %d (body=%s)", rec.Code, tc.status, rec.Body.String())
			}
		})
	}
}

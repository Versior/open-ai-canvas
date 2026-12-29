package payment

import (
	"strings"
	"sync"
	"testing"
	"time"
)

func TestRPCProviderExecutableConcurrent(t *testing.T) {
	provider := testRPCProviderFixture(t, rpcTestFixture{})

	var wg sync.WaitGroup
	errCh := make(chan error, 64)
	pathCh := make(chan string, 640)
	for i := 0; i < 32; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 20; j++ {
				command, err := provider.executable()
				if err != nil {
					select {
					case errCh <- err:
					default:
					}
					return
				}
				pathCh <- command
			}
		}()
	}
	wg.Wait()
	close(errCh)
	close(pathCh)
	for err := range errCh {
		t.Fatalf("concurrent executable failed: %v", err)
	}
	var first string
	for command := range pathCh {
		if first == "" {
			first = command
		}
		if command != first {
			t.Fatalf("inconsistent executable path: %q vs %q", first, command)
		}
	}
}

func TestRPCProviderDrainsStderr(t *testing.T) {
	// Writes ~1MB to stderr before emitting stdout; if stderr is drained only after
	// stdout EOF the child blocks on a full pipe and times out after 30 seconds.
	provider := testRPCProviderFixture(t, rpcTestFixture{ReadStdin: true, Stderr: strings.Repeat("x", 1<<20), Stdout: `{"ok":true}` + "\n"})
	start := time.Now()
	err := provider.ValidateConfig(Config{})
	elapsed := time.Since(start)
	if err != nil {
		t.Fatalf("ValidateConfig failed with chatty stderr: %v (elapsed %s)", err, elapsed)
	}
	if elapsed > 5*time.Second {
		t.Fatalf("stderr backpressure stalled call for %s", elapsed)
	}
}

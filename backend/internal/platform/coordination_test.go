package platform

import (
	"context"
	"fmt"
	"testing"
	"time"
)

func TestRuntimeCoordinatorLeaseRenewsAndCannotResurrect(t *testing.T) {
	c := &Coordinator{instanceID: "test", localSlots: map[string]map[string]time.Time{}}
	lease, acquired, err := c.AcquireLease(context.Background(), "workers", 1, time.Minute)
	if err != nil || !acquired {
		t.Fatalf("acquire: %v %v", acquired, err)
	}
	c.localSlots["workers"][lease.Token()] = time.Now().Add(10 * time.Second)
	if err := lease.Renew(context.Background()); err != nil {
		t.Fatal(err)
	}
	if time.Until(c.localSlots["workers"][lease.Token()]) < 50*time.Second {
		t.Fatal("lease was not extended")
	}
	if _, ok, err := c.AcquireLease(context.Background(), "workers", 1, time.Minute); err != nil || ok {
		t.Fatalf("capacity exceeded: %v %v", ok, err)
	}
	c.localSlots["workers"][lease.Token()] = time.Now().Add(-time.Second)
	if err := lease.Renew(context.Background()); err == nil {
		t.Fatal("expired lease resurrected")
	}
	replacement, acquired, err := c.AcquireLease(context.Background(), "workers", 1, time.Minute)
	if err != nil || !acquired {
		t.Fatalf("abandoned slot not recovered: %v %v", acquired, err)
	}
	lease.Release()
	lease.Release()
	if err := replacement.Renew(context.Background()); err != nil {
		t.Fatalf("old release removed new lease: %v", err)
	}
	replacement.Release()
	if len(c.localSlots) != 0 {
		t.Fatal("empty local slot scopes retained")
	}
}

func TestRuntimeCoordinatorWaitsUntilChannelSlotIsReleased(t *testing.T) {
	coordinator := &Coordinator{instanceID: "test", localRate: map[string]localRateEntry{}, localSlots: map[string]map[string]time.Time{}}
	releaseFirst, acquired, err := coordinator.Acquire(context.Background(), "channel:one", 1, time.Minute)
	if err != nil || !acquired {
		t.Fatalf("first acquire = (%v, %v), want acquired", acquired, err)
	}

	result := make(chan error, 1)
	go func() {
		releaseSecond, waitErr := coordinator.AcquireWithWait(context.Background(), "channel:one", 1, time.Minute)
		if waitErr == nil {
			releaseSecond()
		}
		result <- waitErr
	}()

	select {
	case err := <-result:
		t.Fatalf("second acquire returned before release: %v", err)
	case <-time.After(50 * time.Millisecond):
	}
	releaseFirst()
	select {
	case err := <-result:
		if err != nil {
			t.Fatalf("second acquire after release: %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("second acquire did not resume after release")
	}
}

func TestRuntimeCoordinatorStopsWaitingWhenContextIsCancelled(t *testing.T) {
	coordinator := &Coordinator{instanceID: "test", localRate: map[string]localRateEntry{}, localSlots: map[string]map[string]time.Time{}}
	release, acquired, err := coordinator.Acquire(context.Background(), "channel:one", 1, time.Minute)
	if err != nil || !acquired {
		t.Fatalf("first acquire = (%v, %v), want acquired", acquired, err)
	}
	defer release()

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := coordinator.AcquireWithWait(ctx, "channel:one", 1, time.Minute); err == nil {
		t.Fatal("acquireWithWait() error = nil after cancellation")
	}
}

func TestChannelSlotRetryDelayStaysWithinBackoffWindow(t *testing.T) {
	for _, base := range []time.Duration{200 * time.Millisecond, 400 * time.Millisecond, 800 * time.Millisecond, 1600 * time.Millisecond, 2 * time.Second} {
		for range 100 {
			if got := channelSlotRetryDelay(base); got < base/2 || got > base {
				t.Fatalf("delay %s outside [%s, %s]", got, base/2, base)
			}
		}
	}
}

func TestLocalRateEvictsExpiredByWindowAndThreshold(t *testing.T) {
	c := &Coordinator{instanceID: "test", localRate: map[string]localRateEntry{}, localSlots: map[string]map[string]time.Time{}}

	// 1. 超过窗口后惰性清扫过期条目，同时保留更长窗口的未过期条目。
	if ok, err := c.Allow(context.Background(), "long-window", 5, time.Hour); err != nil || !ok {
		t.Fatalf("long-window allow = (%v, %v)", ok, err)
	}
	if ok, err := c.Allow(context.Background(), "short-1", 5, 20*time.Millisecond); err != nil || !ok {
		t.Fatalf("short-1 allow = (%v, %v)", ok, err)
	}
	if ok, err := c.Allow(context.Background(), "short-2", 5, 20*time.Millisecond); err != nil || !ok {
		t.Fatalf("short-2 allow = (%v, %v)", ok, err)
	}
	time.Sleep(30 * time.Millisecond)
	if ok, err := c.Allow(context.Background(), "short-3", 5, 20*time.Millisecond); err != nil || !ok {
		t.Fatalf("short-3 allow = (%v, %v)", ok, err)
	}
	c.localMu.Lock()
	if _, exists := c.localRate["short-1"]; exists {
		c.localMu.Unlock()
		t.Fatal("expired key short-1 was not evicted after window")
	}
	if _, exists := c.localRate["short-2"]; exists {
		c.localMu.Unlock()
		t.Fatal("expired key short-2 was not evicted after window")
	}
	if _, exists := c.localRate["long-window"]; !exists {
		c.localMu.Unlock()
		t.Fatal("unexpired long-window key was erroneously evicted")
	}
	c.localMu.Unlock()

	// 2. 条目数超过清理阈值（2048）时，触发清扫回收全部过期条目。
	expiredAt := time.Now().Add(-time.Minute)
	c.localMu.Lock()
	c.localRateLastSweep = time.Now()
	c.localRateNextSweep = localRateCleanupThreshold
	for i := 0; i < localRateCleanupThreshold+50; i++ {
		c.localRate[fmt.Sprintf("stale-%d", i)] = localRateEntry{
			started:   expiredAt.Add(-time.Minute),
			expiresAt: expiredAt,
			count:     1,
		}
	}
	c.localMu.Unlock()

	if ok, err := c.Allow(context.Background(), "fresh-after-threshold", 5, time.Minute); err != nil || !ok {
		t.Fatalf("fresh-after-threshold allow = (%v, %v)", ok, err)
	}
	c.localMu.Lock()
	gotLen := len(c.localRate)
	c.localMu.Unlock()
	if gotLen > 5 {
		t.Fatalf("expired entries not cleaned above threshold: len=%d", gotLen)
	}
}

func TestLocalRateEnforcesHardLimitDeterministicEviction(t *testing.T) {
	c := &Coordinator{instanceID: "test", localRate: map[string]localRateEntry{}, localSlots: map[string]map[string]time.Time{}}
	base := time.Now()
	c.localMu.Lock()
	c.localRateLastSweep = base
	c.localRateNextSweep = localRateHardLimit
	for i := 0; i < localRateHardLimit; i++ {
		started := base.Add(time.Duration(i) * time.Microsecond)
		c.localRate[fmt.Sprintf("active-%05d", i)] = localRateEntry{
			started:   started,
			expiresAt: started.Add(time.Hour),
			count:     1,
		}
	}
	c.localMu.Unlock()

	for i := 0; i < 10; i++ {
		if ok, err := c.Allow(context.Background(), fmt.Sprintf("overflow-%02d", i), 5, time.Hour); err != nil || !ok {
			t.Fatalf("overflow-%02d allow = (%v, %v)", i, ok, err)
		}
	}

	c.localMu.Lock()
	defer c.localMu.Unlock()
	if len(c.localRate) != localRateHardLimit {
		t.Fatalf("localRate len = %d, want %d", len(c.localRate), localRateHardLimit)
	}
	for i := 0; i < 10; i++ {
		if _, exists := c.localRate[fmt.Sprintf("active-%05d", i)]; exists {
			t.Fatalf("oldest entry active-%05d should have been evicted", i)
		}
		if _, exists := c.localRate[fmt.Sprintf("overflow-%02d", i)]; !exists {
			t.Fatalf("new entry overflow-%02d missing", i)
		}
	}
}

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

func TestLocalRateHardLimitProtectsThrottledKeysFromEviction(t *testing.T) {
	c := &Coordinator{instanceID: "test", localRate: map[string]localRateEntry{}, localSlots: map[string]map[string]time.Time{}}
	ctx := context.Background()

	// 先通过正常 Allow 让两个目标 key 达到限流上限（成为最老的黑名单键）。
	if ok, err := c.Allow(ctx, "blocked-limit-1", 1, time.Hour); err != nil || !ok {
		t.Fatalf("blocked-limit-1 initial allow = (%v, %v)", ok, err)
	}
	if ok, err := c.Allow(ctx, "blocked-limit-1", 1, time.Hour); err != nil || ok {
		t.Fatalf("blocked-limit-1 second allow = (%v, %v), want denied", ok, err)
	}
	for i := 0; i < 3; i++ {
		if ok, err := c.Allow(ctx, "blocked-limit-3", 3, time.Hour); err != nil || !ok {
			t.Fatalf("blocked-limit-3 attempt %d = (%v, %v)", i, ok, err)
		}
	}
	if ok, err := c.Allow(ctx, "blocked-limit-3", 3, time.Hour); err != nil || ok {
		t.Fatalf("blocked-limit-3 over limit = (%v, %v), want denied", ok, err)
	}

	// 将两个黑名单键的时间调为全表最早，再以较新的未超限空闲键填满至硬上限。
	base := time.Now()
	c.localMu.Lock()
	for _, k := range []string{"blocked-limit-1", "blocked-limit-3"} {
		e := c.localRate[k]
		e.started = base.Add(-10 * time.Minute)
		e.expiresAt = base.Add(30 * time.Minute)
		c.localRate[k] = e
	}
	c.localRateLastSweep = base
	c.localRateNextSweep = localRateHardLimit
	for i := 0; i < localRateHardLimit-2; i++ {
		started := base.Add(time.Duration(i+1) * time.Microsecond)
		c.localRate[fmt.Sprintf("idle-%05d", i)] = localRateEntry{
			started:   started,
			expiresAt: started.Add(time.Hour),
			count:     1,
			limit:     5,
		}
	}
	c.localMu.Unlock()

	// 攻击者灌入新 key 尝试通过满载驱逐黑名单键。
	for i := 0; i < 20; i++ {
		if ok, err := c.Allow(ctx, fmt.Sprintf("flood-%02d", i), 5, time.Hour); err != nil || !ok {
			t.Fatalf("flood-%02d allow = (%v, %v), want allowed by evicting idle key", i, ok, err)
		}
	}

	// 黑名单键必须毫发无损，继续拒绝后续请求。
	if ok, err := c.Allow(ctx, "blocked-limit-1", 1, time.Hour); err != nil || ok {
		t.Fatalf("blocked-limit-1 bypassed after flood: (%v, %v)", ok, err)
	}
	if ok, err := c.Allow(ctx, "blocked-limit-3", 3, time.Hour); err != nil || ok {
		t.Fatalf("blocked-limit-3 bypassed after flood: (%v, %v)", ok, err)
	}

	c.localMu.Lock()
	defer c.localMu.Unlock()
	if len(c.localRate) != localRateHardLimit {
		t.Fatalf("localRate len = %d, want %d", len(c.localRate), localRateHardLimit)
	}
	for i := 0; i < 20; i++ {
		if _, exists := c.localRate[fmt.Sprintf("idle-%05d", i)]; exists {
			t.Fatalf("oldest idle entry idle-%05d should have been evicted", i)
		}
	}
}

func TestLocalRateHardLimitFailClosedWhenAllKeysThrottled(t *testing.T) {
	c := &Coordinator{instanceID: "test", localRate: map[string]localRateEntry{}, localSlots: map[string]map[string]time.Time{}}
	ctx := context.Background()
	base := time.Now()

	c.localMu.Lock()
	c.localRateLastSweep = base
	c.localRateNextSweep = localRateHardLimit
	for i := 0; i < localRateHardLimit; i++ {
		started := base.Add(time.Duration(i) * time.Microsecond)
		c.localRate[fmt.Sprintf("throttled-%05d", i)] = localRateEntry{
			started:   started,
			expiresAt: started.Add(time.Hour),
			count:     2,
			limit:     2,
		}
	}
	c.localMu.Unlock()

	// 全表均为已触发限流的黑名单键时，未记录的新 key 必须 fail-closed 拒绝，且绝不驱逐任何已有键。
	for i := 0; i < 10; i++ {
		if ok, err := c.Allow(ctx, fmt.Sprintf("attacker-new-%02d", i), 5, time.Hour); err != nil || ok {
			t.Fatalf("attacker-new-%02d = (%v, %v), want fail-closed (false, nil)", i, ok, err)
		}
	}
	if ok, err := c.Allow(ctx, "throttled-00000", 2, time.Hour); err != nil || ok {
		t.Fatalf("throttled-00000 = (%v, %v), want still throttled", ok, err)
	}

	c.localMu.Lock()
	gotLen := len(c.localRate)
	_, oldestPresent := c.localRate["throttled-00000"]
	_, newPresent := c.localRate["attacker-new-00"]
	c.localMu.Unlock()
	if gotLen != localRateHardLimit || !oldestPresent || newPresent {
		t.Fatalf("unexpected state after fail-closed: len=%d oldestPresent=%v newPresent=%v", gotLen, oldestPresent, newPresent)
	}

	// 短窗口全黑名单过期后应自动清扫并恢复接受新 key。
	shortCoord := &Coordinator{instanceID: "short", localRate: map[string]localRateEntry{}, localSlots: map[string]map[string]time.Time{}}
	shortCoord.localMu.Lock()
	for i := 0; i < localRateHardLimit; i++ {
		shortCoord.localRate[fmt.Sprintf("short-throttled-%05d", i)] = localRateEntry{
			count: 1,
			limit: 1,
		}
	}
	// 在完成 16384 条目填充后再计算短窗口起止时间，避免 -race 模式下建表耗时导致未测先过期。
	shortBase := time.Now()
	shortWindow := 80 * time.Millisecond
	shortCoord.localRateLastSweep = shortBase
	shortCoord.localRateNextSweep = localRateHardLimit
	for k, e := range shortCoord.localRate {
		e.started = shortBase
		e.expiresAt = shortBase.Add(shortWindow)
		shortCoord.localRate[k] = e
	}
	shortCoord.localMu.Unlock()

	if ok, err := shortCoord.Allow(ctx, "during-window", 5, time.Minute); err != nil || ok {
		t.Fatalf("during-window = (%v, %v), want fail-closed", ok, err)
	}
	if ok, err := shortCoord.Allow(ctx, "during-window-fast-path", 5, time.Minute); err != nil || ok {
		t.Fatalf("during-window-fast-path = (%v, %v), want fail-closed", ok, err)
	}
	time.Sleep(shortWindow + 20*time.Millisecond)
	if ok, err := shortCoord.Allow(ctx, "after-window", 5, time.Minute); err != nil || !ok {
		t.Fatalf("after-window = (%v, %v), want recovered (true, nil)", ok, err)
	}
}

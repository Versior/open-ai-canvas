package app

import (
	"context"
	"testing"
	"time"
)

func TestJoinCancelContextPropagatesBothParentAndCallCancel(t *testing.T) {
	t.Run("parent_cancel_propagates", func(t *testing.T) {
		parent, cancelParent := context.WithCancel(context.Background())
		defer cancelParent()
		callCtx, cancelCall := context.WithCancel(context.Background())
		defer cancelCall()

		merged, release := joinCancelContext(parent, callCtx)
		defer release()
		if merged.Err() != nil {
			t.Fatalf("unexpected early err: %v", merged.Err())
		}
		cancelParent()
		select {
		case <-merged.Done():
		case <-time.After(time.Second):
			t.Fatal("parent cancellation did not propagate")
		}
	})

	t.Run("call_cancel_propagates", func(t *testing.T) {
		parent, cancelParent := context.WithCancel(context.Background())
		defer cancelParent()
		callCtx, cancelCall := context.WithCancel(context.Background())

		merged, release := joinCancelContext(parent, callCtx)
		defer release()
		cancelCall()
		select {
		case <-merged.Done():
		case <-time.After(time.Second):
			t.Fatal("call cancellation did not propagate")
		}
	})

	t.Run("already_cancelled_parent_is_immediate", func(t *testing.T) {
		parent, cancelParent := context.WithCancel(context.Background())
		cancelParent()

		merged, release := joinCancelContext(parent, context.Background())
		defer release()
		if merged.Err() == nil {
			t.Fatal("expected already-cancelled parent to cancel merged context immediately")
		}
	})
}

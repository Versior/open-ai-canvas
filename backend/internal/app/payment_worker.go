// 支付后台 worker：消费异步通知、关闭过期订单、补查待支付订单。
//
// 通知与补查走同一条 applyPaymentResult 幂等入账路径，重复通知不会重复加积分。

package app

import (
	"context"
	"errors"
	"fmt"
	"log"
	"math"
	"time"

	"yingce/backend/internal/payment"
	"yingce/backend/internal/repository"
)

var (
	errPaymentNotificationNotPaid        = errors.New("支付通知不是成功状态")
	errPaymentNotificationCorruptPayload = errors.New("支付通知载荷无效")
)

func (s *Service) startPaymentWorker(ctx context.Context) {
	s.runWorkerLoop(func(ctx context.Context) {
		s.drainPaymentNotifications()
		notificationTicker := time.NewTicker(15 * time.Second)
		defer notificationTicker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-notificationTicker.C:
				s.drainPaymentNotifications()
			}
		}
	})
	s.runWorkerLoop(func(ctx context.Context) {
		s.reconcileExpiredPaymentOrders(ctx)
		orderTicker := time.NewTicker(15 * time.Second)
		defer orderTicker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-orderTicker.C:
				s.reconcileExpiredPaymentOrders(ctx)
				s.queryPendingPaymentOrders(ctx)
			}
		}
	})
	s.runWorkerLoop(func(ctx context.Context) {
		s.maybeRunDailyPaymentReconciliation(ctx)
		reconciliationTicker := time.NewTicker(30 * time.Minute)
		defer reconciliationTicker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-reconciliationTicker.C:
				s.maybeRunDailyPaymentReconciliation(ctx)
			}
		}
	})
}

func (s *Service) drainPaymentNotifications() {
	items, err := s.repo.PendingPaymentNotifications(32)
	if err != nil {
		log.Printf("payment notification query failed: %v", err)
		return
	}
	for index := range items {
		item := &items[index]
		if err := s.processPaymentNotification(item); err != nil {
			s.recordPaymentNotificationFailure(item.ID, item.Attempts, err)
		}
	}
}

func (s *Service) recordPaymentNotificationFailure(id string, attempts int, err error) {
	code := safePaymentError(err)
	if isTerminalPaymentNotificationError(err) {
		_ = s.repo.FailPaymentNotification(id, code)
		return
	}
	delay := time.Duration(math.Pow(2, math.Min(float64(attempts), 8))) * 5 * time.Second
	_ = s.repo.RetryPaymentNotification(id, code, time.Now().Add(delay))
}

func isTerminalPaymentNotificationError(err error) bool {
	return errors.Is(err, repository.ErrPaymentClosedOrderManualRefund) ||
		errors.Is(err, repository.ErrPaymentEvidenceMismatch) ||
		errors.Is(err, repository.ErrPaymentTradeNoConflict) ||
		errors.Is(err, repository.ErrPaymentCreditOverflow) ||
		errors.Is(err, errPaymentNotificationNotPaid) ||
		errors.Is(err, errPaymentNotificationCorruptPayload)
}

func (s *Service) reconcileExpiredPaymentOrders(ctx context.Context) {
	orders, err := s.repo.ClaimExpiredPaymentOrders(32)
	if err != nil {
		log.Printf("expired payment order claim failed: %v", err)
		return
	}
	for index := range orders {
		order := &orders[index]
		operationContext, cancel := context.WithTimeout(ctx, 45*time.Second)
		err := s.closePaymentOrder(operationContext, order, false)
		cancel()
		if err != nil {
			_ = s.repo.RestoreClosingPaymentOrder(order.ID, safePaymentError(err))
		}
	}
}

func (s *Service) queryPendingPaymentOrders(ctx context.Context) {
	orders, err := s.repo.PaymentOrdersNeedingQuery(time.Now().Add(-30*time.Second), 32)
	if err != nil {
		log.Printf("pending payment order query failed: %v", err)
		return
	}
	for index := range orders {
		operationContext, cancel := context.WithTimeout(ctx, 20*time.Second)
		err := s.queryPaymentOrder(operationContext, &orders[index])
		cancel()
		if err != nil {
			log.Printf("payment order compensation query failed: order=%s error_type=%T", orders[index].ID, err)
		}
	}
}

func safePaymentError(err error) string {
	if err == nil {
		return ""
	}
	switch {
	case errors.Is(err, repository.ErrPaymentClosedOrderManualRefund):
		return "CLOSED_ORDER_MANUAL_REFUND"
	case errors.Is(err, repository.ErrPaymentEvidenceMismatch):
		return "PAYMENT_EVIDENCE_MISMATCH"
	case errors.Is(err, repository.ErrPaymentTradeNoConflict):
		return "PAYMENT_TRADE_NO_CONFLICT"
	case errors.Is(err, repository.ErrPaymentCreditOverflow):
		return "PAYMENT_CREDIT_OVERFLOW"
	case errors.Is(err, repository.ErrPaymentOrderStateConflict):
		return "PAYMENT_ORDER_STATE_CONFLICT"
	case errors.Is(err, errPaymentNotificationNotPaid):
		return "NOTIFICATION_NOT_PAID"
	case errors.Is(err, errPaymentNotificationCorruptPayload):
		return "NOTIFICATION_CORRUPT_PAYLOAD"
	}
	var providerErr *payment.ProviderError
	if errors.As(err, &providerErr) && providerErr.Code != "" {
		return truncateRunes(providerErr.Code, 1000)
	}
	return truncateRunes(fmt.Sprintf("%T", err), 1000)
}

package repository

import (
	"errors"
	"testing"
	"time"

	"yingce/backend/internal/model"
)

func paymentLimitTestOrder(id, productID string) *model.PaymentOrder {
	return &model.PaymentOrder{
		ID: id, UserID: "user-1", IdempotencyKey: "idem-" + id, MerchantOrderNo: "merchant-" + id,
		ProductID: productID, ProductName: "周卡", ProviderID: "wechat-native", PluginID: "plugin-1",
		ProviderConfigID: "config-1", ProviderConfigVersion: 1, AmountFen: 100, Currency: "CNY", ChargeAmountFen: 100, ChargeCurrency: "CNY",
		CreditsMicrocredits: 100_000_000, Status: model.PaymentOrderCreated, ExpiresAt: time.Now().Add(time.Hour),
	}
}

// 周期限购必须把未关闭的待付款订单计入名额，否则先建多笔再逐笔付款可以全部入账。
func TestPeriodicPurchaseLimitCountsUnpaidOrders(t *testing.T) {
	db := openPaymentTestDB(t)
	repo := New(db)
	product := model.TopupProduct{ID: "weekly", Name: "周卡", AmountFen: 100, CreditsMicrocredits: 100_000_000, Enabled: true, SaleStrategy: model.TopupSaleStrategyPeriodic, PeriodDays: 7, PeriodPurchaseLimit: 1}
	if err := db.Create(&product).Error; err != nil {
		t.Fatal(err)
	}
	first := paymentLimitTestOrder("order-1", product.ID)
	if _, created, err := repo.CreatePaymentOrderWithProductReservation(first); err != nil || !created {
		t.Fatalf("first order created=%v err=%v", created, err)
	}
	if _, _, err := repo.CreatePaymentOrderWithProductReservation(paymentLimitTestOrder("order-2", product.ID)); !errors.Is(err, ErrTopupUnavailable) {
		t.Fatalf("second unpaid order error = %v, want %v", err, ErrTopupUnavailable)
	}

	// 同一幂等键重试拿回原订单，不被限购拦下。
	retry := paymentLimitTestOrder("order-retry", product.ID)
	retry.IdempotencyKey = first.IdempotencyKey
	existing, created, err := repo.CreatePaymentOrderWithProductReservation(retry)
	if err != nil || created || existing.ID != first.ID {
		t.Fatalf("idempotent retry = %#v created=%v err=%v", existing, created, err)
	}

	// 关单后名额释放。
	if err := repo.MarkPaymentOrderClosed(first.ID, "CLOSED"); err != nil {
		t.Fatal(err)
	}
	if _, created, err := repo.CreatePaymentOrderWithProductReservation(paymentLimitTestOrder("order-3", product.ID)); err != nil || !created {
		t.Fatalf("order after close created=%v err=%v", created, err)
	}
}

// 商品更新在锁内按最新库存计算，不能把并发下单扣减的库存写回旧值。
func TestUpdateTopupProductKeepsConcurrentStockReservation(t *testing.T) {
	db := openPaymentTestDB(t)
	repo := New(db)
	product := model.TopupProduct{ID: "stock", Name: "限量", AmountFen: 100, CreditsMicrocredits: 100_000_000, Enabled: true, SaleStrategy: model.TopupSaleStrategyInventory, StockTotal: 5, StockRemaining: 5}
	if err := db.Create(&product).Error; err != nil {
		t.Fatal(err)
	}
	// 管理员先读到剩余 5，随后用户下单把库存扣成 4，管理员再保存（只改名称）。
	stale, err := repo.TopupProduct(product.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, created, err := repo.CreatePaymentOrderWithProductReservation(paymentLimitTestOrder("order-1", product.ID)); err != nil || !created {
		t.Fatalf("reserve stock created=%v err=%v", created, err)
	}
	err = repo.UpdateTopupProduct(product.ID, func(existing *model.TopupProduct) (*model.TopupProduct, error) {
		next := *stale
		next.Name = "限量（改名）"
		next.StockRemaining = existing.StockRemaining
		return &next, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	updated, err := repo.TopupProduct(product.ID)
	if err != nil {
		t.Fatal(err)
	}
	if updated.Name != "限量（改名）" || updated.StockRemaining != 4 {
		t.Fatalf("updated product = name %q remaining %d, want renamed with remaining 4", updated.Name, updated.StockRemaining)
	}
}

// 关单退库存后再收到迟到支付回调，库存不足时绝不能跳过库存校验直接入账导致超卖，
// 必须拒绝入账并标记人工退款核对；库存充足时必须原子重扣库存后再入账。
func TestCompletePaymentOrderOnClosedInventoryOrderPreventsOversell(t *testing.T) {
	db := openPaymentTestDB(t)
	repo := New(db)
	product := model.TopupProduct{
		ID: "limited-1", Name: "限量商品", AmountFen: 100, Currency: "CNY",
		CreditsMicrocredits: 100_000_000, Enabled: true,
		SaleStrategy: model.TopupSaleStrategyInventory, StockTotal: 1, StockRemaining: 1,
	}
	if err := db.Create(&product).Error; err != nil {
		t.Fatal(err)
	}
	order1 := paymentLimitTestOrder("inv-order-1", product.ID)
	if _, created, err := repo.CreatePaymentOrderWithProductReservation(order1); err != nil || !created {
		t.Fatalf("create order1: created=%v err=%v", created, err)
	}
	// order1 关单释放 1 个库存，随后 order2 抢占这唯一的库存。
	if err := repo.MarkPaymentOrderClosed(order1.ID, "CLOSED"); err != nil {
		t.Fatal(err)
	}
	order2 := paymentLimitTestOrder("inv-order-2", product.ID)
	order2.UserID = "user-2"
	if _, created, err := repo.CreatePaymentOrderWithProductReservation(order2); err != nil || !created {
		t.Fatalf("create order2: created=%v err=%v", created, err)
	}

	// order1 收到迟到支付回调：此时库存为 0，必须拒绝入账并标记异常供人工退款。
	evidence := PaymentEvidence{ProviderTradeNo: "late-trade-1", ProviderStatus: "SUCCESS", AmountFen: 100, Currency: "CNY", PaidAt: time.Now()}
	failedOrder, granted, err := repo.CompletePaymentOrder(order1.ProviderID, order1.MerchantOrderNo, evidence)
	if !errors.Is(err, ErrPaymentClosedOrderManualRefund) || !errors.Is(err, ErrPaymentOrderStateConflict) {
		t.Fatalf("expected closed-order manual refund conflict error, got %v", err)
	}
	if granted {
		t.Fatal("oversold closed order must not grant credits")
	}
	if failedOrder.Status != model.PaymentOrderClosed || failedOrder.ProviderStatus != paymentOrderManualRefundStatus || failedOrder.LastError == "" {
		t.Fatalf("failed order anomaly marker missing: %#v", failedOrder)
	}
	if failedOrder.ProviderTradeNo == nil || *failedOrder.ProviderTradeNo != "late-trade-1" {
		t.Fatalf("failed order should record provider_trade_no for manual refund: %#v", failedOrder)
	}
	var ledgerCount int64
	if err := db.Model(&model.CreditLedgerEntry{}).Where("payment_order_id = ?", order1.ID).Count(&ledgerCount).Error; err != nil {
		t.Fatal(err)
	}
	if ledgerCount != 0 {
		t.Fatalf("oversold closed order created %d ledger entries", ledgerCount)
	}
	savedProduct, err := repo.TopupProduct(product.ID)
	if err != nil || savedProduct.StockRemaining != 0 {
		t.Fatalf("stock remaining = %d err=%v, want 0", savedProduct.StockRemaining, err)
	}

	// 即使后续人工补库存，已标记人工退款核对的订单重试回调仍不能自动入账。
	if err := db.Model(&model.TopupProduct{}).Where("id = ?", product.ID).Update("stock_remaining", 5).Error; err != nil {
		t.Fatal(err)
	}
	if _, granted, err := repo.CompletePaymentOrder(order1.ProviderID, order1.MerchantOrderNo, evidence); !errors.Is(err, ErrPaymentClosedOrderManualRefund) || granted {
		t.Fatalf("already-flagged closed order must stay blocked for manual refund: granted=%v err=%v", granted, err)
	}

	// 另一笔已关单订单在库存充足时收到迟到回调，应原子重扣 1 库存后再入账。
	order3 := paymentLimitTestOrder("inv-order-3", product.ID)
	if _, created, err := repo.CreatePaymentOrderWithProductReservation(order3); err != nil || !created {
		t.Fatalf("create order3: created=%v err=%v", created, err)
	}
	if err := repo.MarkPaymentOrderClosed(order3.ID, "CLOSED"); err != nil {
		t.Fatal(err)
	}
	completed, granted, err := repo.CompletePaymentOrder(order3.ProviderID, order3.MerchantOrderNo, PaymentEvidence{
		ProviderTradeNo: "late-trade-3", ProviderStatus: "SUCCESS", AmountFen: 100, Currency: "CNY", PaidAt: time.Now(),
	})
	if err != nil || !granted || completed.Status != model.PaymentOrderCredited {
		t.Fatalf("closed order with available stock should re-reserve and credit: order=%#v granted=%v err=%v", completed, granted, err)
	}
	savedProduct, err = repo.TopupProduct(product.ID)
	if err != nil || savedProduct.StockRemaining != 4 {
		t.Fatalf("stock after re-deduct = %d err=%v, want 4", savedProduct.StockRemaining, err)
	}
}

// 关单释放周期限购名额后，用户又另下新单占满名额，此时旧单迟到回调必须被拦截并标记异常。
func TestCompletePaymentOrderOnClosedPeriodicOrderEnforcesLimit(t *testing.T) {
	db := openPaymentTestDB(t)
	repo := New(db)
	product := model.TopupProduct{
		ID: "weekly-limit", Name: "周限购", AmountFen: 100, Currency: "CNY",
		CreditsMicrocredits: 100_000_000, Enabled: true,
		SaleStrategy: model.TopupSaleStrategyPeriodic, PeriodDays: 7, PeriodPurchaseLimit: 1,
	}
	if err := db.Create(&product).Error; err != nil {
		t.Fatal(err)
	}
	order1 := paymentLimitTestOrder("per-order-1", product.ID)
	if _, created, err := repo.CreatePaymentOrderWithProductReservation(order1); err != nil || !created {
		t.Fatalf("create order1: created=%v err=%v", created, err)
	}
	if err := repo.MarkPaymentOrderClosed(order1.ID, "CLOSED"); err != nil {
		t.Fatal(err)
	}
	// 关单后用户再下新单占满周期限额。
	order2 := paymentLimitTestOrder("per-order-2", product.ID)
	if _, created, err := repo.CreatePaymentOrderWithProductReservation(order2); err != nil || !created {
		t.Fatalf("create order2: created=%v err=%v", created, err)
	}

	// 旧已关单收到迟到回调：周期名额已满，必须拒绝入账并标记人工退款。
	failed, granted, err := repo.CompletePaymentOrder(order1.ProviderID, order1.MerchantOrderNo, PaymentEvidence{
		ProviderTradeNo: "periodic-late-1", ProviderStatus: "SUCCESS", AmountFen: 100, Currency: "CNY", PaidAt: time.Now(),
	})
	if !errors.Is(err, ErrPaymentClosedOrderManualRefund) || !errors.Is(err, ErrPaymentOrderStateConflict) || granted {
		t.Fatalf("expected periodic limit conflict on closed order: granted=%v err=%v", granted, err)
	}
	if failed.Status != model.PaymentOrderClosed || failed.ProviderStatus != paymentOrderManualRefundStatus || failed.LastError == "" {
		t.Fatalf("periodic conflict anomaly marker missing: %#v", failed)
	}
	var ledgerCount int64
	if err := db.Model(&model.CreditLedgerEntry{}).Where("payment_order_id = ?", order1.ID).Count(&ledgerCount).Error; err != nil {
		t.Fatal(err)
	}
	if ledgerCount != 0 {
		t.Fatalf("rejected periodic closed order created %d ledger entries", ledgerCount)
	}

	// 未知非法订单状态也必须被拒绝入账。
	badStatus := paymentLimitTestOrder("bad-status-order", product.ID)
	badStatus.Status = model.PaymentOrderStatus("corrupted_state")
	if err := db.Create(badStatus).Error; err != nil {
		t.Fatal(err)
	}
	if _, granted, err := repo.CompletePaymentOrder(badStatus.ProviderID, badStatus.MerchantOrderNo, PaymentEvidence{
		ProviderTradeNo: "bad-status-trade", ProviderStatus: "SUCCESS", AmountFen: 100, Currency: "CNY",
	}); !errors.Is(err, ErrPaymentOrderStateConflict) || granted {
		t.Fatalf("unexpected result for unknown status: granted=%v err=%v", granted, err)
	}
}

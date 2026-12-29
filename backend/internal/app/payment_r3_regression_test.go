package app

import (
	"context"
	"crypto/md5"
	"encoding/hex"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"yingce/backend/internal/model"
	"yingce/backend/internal/payment"
	"yingce/backend/internal/repository"
	paymentplugins "yingce/backend/payment-plugins"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

type failingCloseStubProvider struct {
	id string
}

func (p *failingCloseStubProvider) Descriptor() payment.Descriptor {
	return payment.Descriptor{ID: p.id, PluginID: "plugin-" + p.id, PluginVersion: "1.0.0", Name: "故障渠道"}
}
func (p *failingCloseStubProvider) ValidateConfig(payment.Config) error { return nil }
func (p *failingCloseStubProvider) CreateOrder(context.Context, payment.Config, payment.CreateRequest) (payment.Checkout, error) {
	return payment.Checkout{}, errors.New("not used")
}
func (p *failingCloseStubProvider) QueryOrder(_ context.Context, _ payment.Config, req payment.QueryRequest) (payment.Result, error) {
	return payment.Result{MerchantOrderNo: req.MerchantOrderNo, Currency: "CNY"}, nil
}
func (p *failingCloseStubProvider) CloseOrder(context.Context, payment.Config, payment.CloseRequest) (payment.Result, error) {
	return payment.Result{}, &payment.ProviderError{Code: "gateway_timeout", Message: "upstream timeout", Temporary: true}
}
func (p *failingCloseStubProvider) VerifyNotification(context.Context, payment.Config, http.Header, []byte) (payment.Notification, error) {
	return payment.Notification{}, errors.New("not used")
}
func (p *failingCloseStubProvider) DownloadTradeBill(context.Context, payment.Config, time.Time) ([]payment.BillRecord, error) {
	return nil, errors.New("not used")
}

func newZhiFuFMTestService(t *testing.T, extraProviders ...payment.Provider) (*Service, *gorm.DB, *model.PaymentProviderConfig, string, string) {
	t.Helper()
	t.Setenv("CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS", "127.0.0.1")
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
	if err := db.AutoMigrate(
		&model.User{},
		&model.CreditAccount{},
		&model.CreditLedgerEntry{},
		&model.TopupProduct{},
		&model.PaymentProviderConfig{},
		&model.PaymentOrder{},
		&model.PaymentNotification{},
		&model.SystemSetting{},
	); err != nil {
		t.Fatal(err)
	}

	merchantNum := "694771317639364608"
	secretKey := "test-zhifufm-secret-key"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"success":true,"code":200,"msg":"success","data":{"id":"ZFM1","payUrl":"https://pay.example/zfm"}}`))
	}))
	t.Cleanup(server.Close)

	zhifuProvider := paymentplugins.NewZhiFuFMProvider(server.Client())
	providers := append([]payment.Provider{zhifuProvider}, extraProviders...)
	registry, err := payment.NewRegistry(providers...)
	if err != nil {
		t.Fatal(err)
	}
	s := &Service{repo: repository.New(db), dataDir: t.TempDir(), paymentRegistry: registry}
	cipher, err := s.encryptSettingSecret(`{"merchantNum":"` + merchantNum + `","secretKey":"` + secretKey + `","gateway":"` + server.URL + `","checkoutMode":"redirect","publicBaseUrl":"https://app.example"}`)
	if err != nil {
		t.Fatal(err)
	}
	cfg := &model.PaymentProviderConfig{
		ID:                "cfg-zhifufm",
		ProviderID:        paymentplugins.ProviderZhiFuFM,
		PluginID:          paymentplugins.PluginZhiFuFM,
		PluginVersion:     "1.0.0",
		Version:           1,
		Enabled:           true,
		CloseAfterMinutes: 15,
		ConfigCipher:      cipher,
	}
	if err := db.Create(cfg).Error; err != nil {
		t.Fatal(err)
	}
	return s, db, cfg, merchantNum, secretKey
}

func zhifuFMSign(raw string) string {
	sum := md5.Sum([]byte(raw))
	return hex.EncodeToString(sum[:])
}

func TestZhiFuFMCloseOrderLifecycleAndQuotaRelease(t *testing.T) {
	brokenProvider := &failingCloseStubProvider{id: "broken-gateway"}
	s, db, cfg, _, _ := newZhiFuFMTestService(t, brokenProvider)

	brokenCfg := &model.PaymentProviderConfig{
		ID: "cfg-broken", ProviderID: brokenProvider.id, PluginID: "plugin-" + brokenProvider.id, PluginVersion: "1.0.0",
		Version: 1, Enabled: true, CloseAfterMinutes: 15, ConfigCipher: "{}",
	}
	if err := db.Create(brokenCfg).Error; err != nil {
		t.Fatal(err)
	}

	user := &model.User{ID: "u-zfm", Username: "zfm_user", Role: model.UserRoleUser, Status: model.UserStatusActive}
	admin := &model.User{ID: "u-admin", Username: "admin", Role: model.UserRoleAdmin, Status: model.UserStatusActive}
	product := &model.TopupProduct{
		ID: "prod-zfm-inv", Name: "限量积分包", Kind: model.TopupProductKindCredits,
		AmountFen: 1000, Currency: "CNY", CreditsMicrocredits: 10_000_000, Enabled: true,
		SaleStrategy: model.TopupSaleStrategyInventory, StockTotal: 1, StockRemaining: 1,
	}
	for _, row := range []any{user, admin, product, &model.CreditAccount{UserID: user.ID}} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}

	// 1. 创建未过期的支付FM订单并占满唯一库存。
	order1 := &model.PaymentOrder{
		ID: "zfm-order-1", UserID: user.ID, IdempotencyKey: "idem-1", MerchantOrderNo: "M_ZFM_1",
		ProductID: product.ID, ProductName: product.Name, ProductKind: product.Kind,
		ProviderID: cfg.ProviderID, PluginID: cfg.PluginID, PluginVersion: cfg.PluginVersion,
		ProviderConfigID: cfg.ID, ProviderConfigVersion: cfg.Version,
		AmountFen: 1000, Currency: "CNY", ChargeAmountFen: 1000, ChargeCurrency: "CNY",
		CreditsMicrocredits: product.CreditsMicrocredits, Status: model.PaymentOrderPending,
		ExpiresAt: time.Now().Add(10 * time.Minute),
	}
	if _, created, err := s.repo.CreatePaymentOrderWithProductReservation(order1); err != nil || !created {
		t.Fatalf("create order1: created=%v err=%v", created, err)
	}

	// 2. 订单未过期时，普通用户手动关单必须被安全拒绝（防止提前退库存再付款套利）。
	_, err := s.ClosePaymentOrder(context.Background(), user, order1.ID)
	var appErr *AppError
	if !errors.As(err, &appErr) || appErr.Status != http.StatusConflict {
		t.Fatalf("unexpired user ClosePaymentOrder err = %#v, want 409 Conflict", err)
	}
	var providerErr *payment.ProviderError
	if !errors.As(err, &providerErr) || providerErr.Code != "zhifufm_close_unsupported" {
		t.Fatalf("expected wrapped zhifufm_close_unsupported, got %#v", err)
	}
	saved, _ := s.repo.PaymentOrder(order1.ID)
	savedProduct, _ := s.repo.TopupProduct(product.ID)
	if saved.Status != model.PaymentOrderPending || savedProduct.StockRemaining != 0 {
		t.Fatalf("unexpired user close mutated state: status=%s stock=%d", saved.Status, savedProduct.StockRemaining)
	}

	// 3. 管理员对未过期订单可触发本地强制关单，释放库存与活跃订单配额。
	closedByAdmin, err := s.AdminClosePaymentOrder(context.Background(), admin, order1.ID)
	if err != nil || closedByAdmin.Status != model.PaymentOrderClosed || closedByAdmin.ProviderStatus != "LOCAL_CLOSED_ADMIN" {
		t.Fatalf("AdminClosePaymentOrder = %#v err=%v", closedByAdmin, err)
	}
	savedProduct, _ = s.repo.TopupProduct(product.ID)
	if savedProduct.StockRemaining != 1 {
		t.Fatalf("stock after admin force close = %d, want 1", savedProduct.StockRemaining)
	}

	// 4. 再下一笔订单并令其过期，同时制造 1 笔更早过期的故障渠道订单；Worker 必须成功关闭过期的支付FM订单并释放库存与配额。
	brokenOrder := &model.PaymentOrder{
		ID: "broken-order-1", UserID: user.ID, IdempotencyKey: "idem-broken", MerchantOrderNo: "M_BROKEN_1",
		ProductID: "other-prod", ProductName: "其他商品", ProductKind: model.TopupProductKindCredits,
		ProviderID: brokenCfg.ProviderID, PluginID: brokenCfg.PluginID, PluginVersion: brokenCfg.PluginVersion,
		ProviderConfigID: brokenCfg.ID, ProviderConfigVersion: brokenCfg.Version,
		AmountFen: 1000, Currency: "CNY", ChargeAmountFen: 1000, ChargeCurrency: "CNY",
		CreditsMicrocredits: 1_000_000, Status: model.PaymentOrderPending,
		ExpiresAt: time.Now().Add(-30 * time.Minute),
	}
	if err := db.Create(brokenOrder).Error; err != nil {
		t.Fatal(err)
	}

	order2 := &model.PaymentOrder{
		ID: "zfm-order-2", UserID: user.ID, IdempotencyKey: "idem-2", MerchantOrderNo: "M_ZFM_2",
		ProductID: product.ID, ProductName: product.Name, ProductKind: product.Kind,
		ProviderID: cfg.ProviderID, PluginID: cfg.PluginID, PluginVersion: cfg.PluginVersion,
		ProviderConfigID: cfg.ID, ProviderConfigVersion: cfg.Version,
		AmountFen: 1000, Currency: "CNY", ChargeAmountFen: 1000, ChargeCurrency: "CNY",
		CreditsMicrocredits: product.CreditsMicrocredits, Status: model.PaymentOrderPending,
		ExpiresAt: time.Now().Add(-2 * time.Minute),
	}
	if _, created, err := s.repo.CreatePaymentOrderWithProductReservation(order2); err != nil || !created {
		t.Fatalf("create order2: created=%v err=%v", created, err)
	}

	s.reconcileExpiredPaymentOrders(context.Background())

	savedOrder2, err := s.repo.PaymentOrder(order2.ID)
	if err != nil || savedOrder2.Status != model.PaymentOrderClosed || savedOrder2.ProviderStatus != "LOCAL_CLOSED_EXPIRED" {
		t.Fatalf("expired ZhiFuFM order after worker = %#v err=%v, want closed(LOCAL_CLOSED_EXPIRED)", savedOrder2, err)
	}
	savedProduct, _ = s.repo.TopupProduct(product.ID)
	if savedProduct.StockRemaining != 1 {
		t.Fatalf("stock after expired worker close = %d, want 1", savedProduct.StockRemaining)
	}
	// 故障渠道订单应被退回 pending 且进入冷却退避，下一轮 claim 不应立即再次抢占。
	savedBroken, _ := s.repo.PaymentOrder(brokenOrder.ID)
	if savedBroken.Status != model.PaymentOrderPending || savedBroken.LastError != "gateway_timeout" {
		t.Fatalf("broken order after worker = %#v", savedBroken)
	}
	reclaimed, err := s.repo.ClaimExpiredPaymentOrders(32)
	if err != nil || len(reclaimed) != 0 {
		t.Fatalf("broken order should be backed off, got reclaimed=%#v err=%v", reclaimed, err)
	}
}

func TestPaymentNotificationTerminatesImmediatelyOnManualRefundConflict(t *testing.T) {
	s, db, cfg, merchantNum, secretKey := newZhiFuFMTestService(t)

	user1 := &model.User{ID: "u-late-1", Username: "late1", Role: model.UserRoleUser, Status: model.UserStatusActive}
	user2 := &model.User{ID: "u-late-2", Username: "late2", Role: model.UserRoleUser, Status: model.UserStatusActive}
	product := &model.TopupProduct{
		ID: "prod-late-inv", Name: "孤品积分包", Kind: model.TopupProductKindCredits,
		AmountFen: 1000, Currency: "CNY", CreditsMicrocredits: 10_000_000, Enabled: true,
		SaleStrategy: model.TopupSaleStrategyInventory, StockTotal: 1, StockRemaining: 1,
	}
	for _, row := range []any{user1, user2, product, &model.CreditAccount{UserID: user1.ID}, &model.CreditAccount{UserID: user2.ID}} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}

	// 用户1下单 -> 过期被 Worker 关闭退库存 -> 用户2抢走唯一库存。
	order1 := &model.PaymentOrder{
		ID: "late-order-1", UserID: user1.ID, IdempotencyKey: "late-idem-1", MerchantOrderNo: "M_LATE_1",
		ProductID: product.ID, ProductName: product.Name, ProductKind: product.Kind,
		ProviderID: cfg.ProviderID, PluginID: cfg.PluginID, PluginVersion: cfg.PluginVersion,
		ProviderConfigID: cfg.ID, ProviderConfigVersion: cfg.Version,
		AmountFen: 1000, Currency: "CNY", ChargeAmountFen: 1000, ChargeCurrency: "CNY",
		CreditsMicrocredits: product.CreditsMicrocredits, Status: model.PaymentOrderPending,
		ExpiresAt: time.Now().Add(-time.Minute),
	}
	if _, created, err := s.repo.CreatePaymentOrderWithProductReservation(order1); err != nil || !created {
		t.Fatalf("create order1: created=%v err=%v", created, err)
	}
	s.reconcileExpiredPaymentOrders(context.Background())

	order2 := &model.PaymentOrder{
		ID: "late-order-2", UserID: user2.ID, IdempotencyKey: "late-idem-2", MerchantOrderNo: "M_LATE_2",
		ProductID: product.ID, ProductName: product.Name, ProductKind: product.Kind,
		ProviderID: cfg.ProviderID, PluginID: cfg.PluginID, PluginVersion: cfg.PluginVersion,
		ProviderConfigID: cfg.ID, ProviderConfigVersion: cfg.Version,
		AmountFen: 1000, Currency: "CNY", ChargeAmountFen: 1000, ChargeCurrency: "CNY",
		CreditsMicrocredits: product.CreditsMicrocredits, Status: model.PaymentOrderPending,
		ExpiresAt: time.Now().Add(10 * time.Minute),
	}
	if _, created, err := s.repo.CreatePaymentOrderWithProductReservation(order2); err != nil || !created {
		t.Fatalf("create order2: created=%v err=%v", created, err)
	}

	// 收到用户1已关闭订单的迟到支付成功通知：触发 ErrPaymentClosedOrderManualRefund。
	state := "1"
	amount := "10.00"
	sign := zhifuFMSign(state + merchantNum + order1.MerchantOrderNo + amount + secretKey)
	rawBody := []byte("merchantNum=" + merchantNum + "&orderNo=" + order1.MerchantOrderNo + "&amount=" + amount + "&state=" + state + "&platformOrderNo=ZFM_TRADE_LATE_1&sign=" + sign)
	if err := s.AcceptPaymentNotification(context.Background(), cfg.ProviderID, cfg.ID, http.Header{}, rawBody); err != nil {
		t.Fatalf("AcceptPaymentNotification failed: %v", err)
	}

	var notifications []model.PaymentNotification
	if err := db.Find(&notifications).Error; err != nil || len(notifications) != 1 {
		t.Fatalf("notifications = %#v err=%v, want 1", notifications, err)
	}
	notif := notifications[0]
	if notif.Status != model.PaymentNotificationFailed || notif.Attempts != 1 || notif.ProcessedAt == nil || notif.LastError != "CLOSED_ORDER_MANUAL_REFUND" {
		t.Fatalf("notification not immediately terminated cleanly: %#v", notif)
	}

	// Worker 轮询不应再捞出或重试该终态通知。
	pending, err := s.repo.PendingPaymentNotifications(32)
	if err != nil || len(pending) != 0 {
		t.Fatalf("expected 0 pending notifications, got %#v err=%v", pending, err)
	}
	s.drainPaymentNotifications()
	var afterDrain model.PaymentNotification
	if err := db.First(&afterDrain, "id = ?", notif.ID).Error; err != nil {
		t.Fatal(err)
	}
	if afterDrain.Attempts != 1 {
		t.Fatalf("terminal notification was retried: attempts=%d, want 1", afterDrain.Attempts)
	}

	// 再验证 Worker 直接处理一条待消费的冲突通知时同样一次终结。
	workerNotif := &model.PaymentNotification{
		ID: "worker-manual-refund-notif", ProviderID: cfg.ProviderID, ProviderEventID: "evt-worker-late-1",
		ProviderConfigID: cfg.ID, MerchantOrderNo: order1.MerchantOrderNo, PaymentOrderID: order1.ID,
		NormalizedJSON: notif.NormalizedJSON, Status: model.PaymentNotificationPending,
		NextAttemptAt: time.Now().Add(-time.Second),
	}
	if _, err := s.repo.SaveVerifiedPaymentNotification(workerNotif); err != nil {
		t.Fatal(err)
	}
	s.drainPaymentNotifications()
	var savedWorkerNotif model.PaymentNotification
	if err := db.First(&savedWorkerNotif, "id = ?", workerNotif.ID).Error; err != nil {
		t.Fatal(err)
	}
	if savedWorkerNotif.Status != model.PaymentNotificationFailed || savedWorkerNotif.Attempts != 1 || savedWorkerNotif.ProcessedAt == nil || savedWorkerNotif.LastError != "CLOSED_ORDER_MANUAL_REFUND" {
		t.Fatalf("worker notification not immediately terminated cleanly: %#v", savedWorkerNotif)
	}
	if pendingAfter, err := s.repo.PendingPaymentNotifications(32); err != nil || len(pendingAfter) != 0 {
		t.Fatalf("expected 0 pending notifications after worker drain, got %#v err=%v", pendingAfter, err)
	}
}

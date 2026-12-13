package repository

import (
	"errors"
	"math"
	"testing"

	"yingce/backend/internal/model"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func openFinanceRedeemTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.CreditAccount{}, &model.CreditLedgerEntry{}, &model.RedeemBatch{}, &model.RedeemCode{}); err != nil {
		t.Fatal(err)
	}
	return db
}

func TestAdjustCreditsPreventsBalanceOverflow(t *testing.T) {
	db := openFinanceRedeemTestDB(t)
	repo := New(db)
	if err := db.Create(&model.CreditAccount{UserID: "user-1", AvailableMicrocredits: maxPaymentCreditBalance - 50}).Error; err != nil {
		t.Fatal(err)
	}

	if _, err := repo.AdjustCredits("user-1", "admin-1", 100, "overflow"); !errors.Is(err, ErrPaymentCreditOverflow) {
		t.Fatalf("AdjustCredits(+100) err = %v, want ErrPaymentCreditOverflow", err)
	}
	if _, err := repo.AdjustCredits("user-1", "admin-1", maxPaymentCreditBalance+1, "huge"); !errors.Is(err, ErrPaymentCreditOverflow) {
		t.Fatalf("AdjustCredits(huge) err = %v, want ErrPaymentCreditOverflow", err)
	}
	if _, err := repo.AdjustCredits("user-1", "admin-1", math.MinInt64, "min-int64"); !errors.Is(err, ErrInsufficientCredits) {
		t.Fatalf("AdjustCredits(MinInt64) err = %v, want ErrInsufficientCredits", err)
	}

	var account model.CreditAccount
	if err := db.First(&account, "user_id = ?", "user-1").Error; err != nil {
		t.Fatal(err)
	}
	if account.AvailableMicrocredits != maxPaymentCreditBalance-50 {
		t.Fatalf("balance modified on failed adjustments: %d", account.AvailableMicrocredits)
	}
	var ledgerCount int64
	if err := db.Model(&model.CreditLedgerEntry{}).Count(&ledgerCount).Error; err != nil {
		t.Fatal(err)
	}
	if ledgerCount != 0 {
		t.Fatalf("unexpected ledger entries after failed adjustments: %d", ledgerCount)
	}

	// 精确达到上限应允许入账。
	updated, err := repo.AdjustCredits("user-1", "admin-1", 50, "exact-cap")
	if err != nil {
		t.Fatalf("AdjustCredits(+50) err = %v", err)
	}
	if updated.AvailableMicrocredits != maxPaymentCreditBalance {
		t.Fatalf("balance = %d, want %d", updated.AvailableMicrocredits, maxPaymentCreditBalance)
	}
}

func TestRedeemCodePreventsBalanceOverflowAcrossPools(t *testing.T) {
	cases := []struct {
		name       string
		capability string
		initAcct   func(userID string) model.CreditAccount
		balanceOf  func(a model.CreditAccount) int64
	}{
		{
			name:       "general",
			capability: model.RedeemCapabilityAll,
			initAcct: func(userID string) model.CreditAccount {
				return model.CreditAccount{UserID: userID, AvailableMicrocredits: maxPaymentCreditBalance - 50}
			},
			balanceOf: func(a model.CreditAccount) int64 { return a.AvailableMicrocredits },
		},
		{
			name:       "image",
			capability: model.RedeemCapabilityImage,
			initAcct: func(userID string) model.CreditAccount {
				return model.CreditAccount{UserID: userID, ImageAvailableMicrocredits: maxPaymentCreditBalance - 50}
			},
			balanceOf: func(a model.CreditAccount) int64 { return a.ImageAvailableMicrocredits },
		},
		{
			name:       "video",
			capability: model.RedeemCapabilityVideo,
			initAcct: func(userID string) model.CreditAccount {
				return model.CreditAccount{UserID: userID, VideoAvailableMicrocredits: maxPaymentCreditBalance - 50}
			},
			balanceOf: func(a model.CreditAccount) int64 { return a.VideoAvailableMicrocredits },
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			db := openFinanceRedeemTestDB(t)
			repo := New(db)
			userID := "user-" + tc.name
			acct := tc.initAcct(userID)
			if err := db.Create(&acct).Error; err != nil {
				t.Fatal(err)
			}
			batch := model.RedeemBatch{ID: "batch-" + tc.name, AmountMicrocredits: 100, Count: 1, AllowedCapability: tc.capability}
			code := model.RedeemCode{ID: "code-" + tc.name, BatchID: batch.ID, CodeHash: "hash-" + tc.name, CodeSuffix: "0001", AmountMicrocredits: 100, Status: model.RedeemCodeUnused}
			if err := repo.CreateRedeemBatch(&batch, []model.RedeemCode{code}); err != nil {
				t.Fatal(err)
			}

			if _, err := repo.RedeemCode(userID, code.CodeHash, "127.0.0.1"); !errors.Is(err, ErrPaymentCreditOverflow) {
				t.Fatalf("RedeemCode(%s) err = %v, want ErrPaymentCreditOverflow", tc.name, err)
			}

			// 事务回滚后：兑换码仍为 unused、余额不变、无流水。
			var savedCode model.RedeemCode
			if err := db.First(&savedCode, "id = ?", code.ID).Error; err != nil {
				t.Fatal(err)
			}
			if savedCode.Status != model.RedeemCodeUnused {
				t.Fatalf("redeem code status = %q, want unused after rollback", savedCode.Status)
			}
			var savedAcct model.CreditAccount
			if err := db.First(&savedAcct, "user_id = ?", userID).Error; err != nil {
				t.Fatal(err)
			}
			if tc.balanceOf(savedAcct) != maxPaymentCreditBalance-50 {
				t.Fatalf("pool balance changed = %d, want %d", tc.balanceOf(savedAcct), maxPaymentCreditBalance-50)
			}
			var ledgerCount int64
			if err := db.Model(&model.CreditLedgerEntry{}).Count(&ledgerCount).Error; err != nil {
				t.Fatal(err)
			}
			if ledgerCount != 0 {
				t.Fatalf("unexpected ledger entries = %d", ledgerCount)
			}
		})
	}
}

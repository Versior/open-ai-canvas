package app

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func newTestFeedbackService(t *testing.T) (*Service, *gorm.DB, *model.User, *model.User) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("db handle: %v", err)
	}
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = sqlDB.Close() })
	if err := db.AutoMigrate(&model.User{}, &model.UserFeedback{}, &model.Resource{}); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	repo := repository.New(db)
	svc := &Service{repo: repo}

	admin := &model.User{ID: "admin_1", Username: "admin", Role: "admin", Status: "active", CreatedAt: time.Now()}
	user := &model.User{ID: "user_1", Username: "testuser", Email: "test@example.com", Role: "user", Status: "active", CreatedAt: time.Now()}

	if err := db.Create(admin).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(user).Error; err != nil {
		t.Fatal(err)
	}

	return svc, db, admin, user
}

func TestFeedbackSubmitAndList(t *testing.T) {
	svc, db, admin, user := newTestFeedbackService(t)
	if err := db.Create(&model.Resource{
		ID: "res_1", UserID: user.ID, Kind: "image", Status: model.ResourceStatusReady,
		MimeType: "image/png", Size: 1024, ObjectKey: "res_1.png",
	}).Error; err != nil {
		t.Fatal(err)
	}

	// 1. Submit feedback as user
	req := SubmitFeedbackRequest{
		Type:        model.FeedbackTypeBug,
		Title:       "视频下载按钮未响应",
		Content:     "在生成视频后，点击卡片右上角的下载按钮无反应。",
		Contact:     "test@example.com",
		Attachments: `[{"id":"res_1","name":"screen.png","type":"image","url":"/api/resources/res_1/file","size":1024}]`,
		Environment: `{"browser":"Chrome 120","os":"macOS"}`,
	}

	fb, err := svc.SubmitFeedback(user, req)
	if err != nil {
		t.Fatalf("SubmitFeedback failed: %v", err)
	}
	if fb.ID == "" || fb.Status != model.FeedbackStatusPending {
		t.Fatalf("unexpected feedback created: %+v", fb)
	}

	// 2. User view their own feedbacks
	myList, err := svc.MyFeedbacks(user)
	if err != nil {
		t.Fatalf("MyFeedbacks failed: %v", err)
	}
	if len(myList) != 1 || myList[0].Title != req.Title {
		t.Fatalf("expected 1 feedback, got %d", len(myList))
	}

	// 3. Admin view feedbacks
	adminList, err := svc.AdminListFeedbacks(admin, repository.FeedbackFilter{Status: "pending"})
	if err != nil {
		t.Fatalf("AdminListFeedbacks failed: %v", err)
	}
	if adminList.Total != 1 || len(adminList.List) != 1 {
		t.Fatalf("admin expected 1 feedback, got total=%d", adminList.Total)
	}

	// 4. Admin reply and resolve
	updated, err := svc.AdminUpdateFeedback(admin, fb.ID, AdminUpdateFeedbackRequest{
		Status:     model.FeedbackStatusResolved,
		AdminReply: "已修复该问题，感谢您的反馈！",
	})
	if err != nil {
		t.Fatalf("AdminUpdateFeedback failed: %v", err)
	}
	if updated.Status != model.FeedbackStatusResolved || updated.AdminReply == "" || updated.RepliedAt == nil {
		t.Fatalf("AdminUpdateFeedback not updated properly: %+v", updated)
	}

	// 5. User checks inbox again
	myList2, err := svc.MyFeedbacks(user)
	if err != nil {
		t.Fatalf("MyFeedbacks 2 failed: %v", err)
	}
	if myList2[0].Status != model.FeedbackStatusResolved || myList2[0].AdminReply != "已修复该问题，感谢您的反馈！" {
		t.Fatalf("user inbox did not reflect admin reply: %+v", myList2[0])
	}

	// 6. Admin archives feedback
	archived, err := svc.AdminArchiveFeedback(admin, fb.ID, true)
	if err != nil {
		t.Fatalf("AdminArchiveFeedback failed: %v", err)
	}
	if !archived.Archived || archived.ArchivedAt == nil {
		t.Fatalf("expected feedback to be archived: %+v", archived)
	}

	// 7. Verify admin filter by archived
	archivedFilter := true
	adminArchivedList, err := svc.AdminListFeedbacks(admin, repository.FeedbackFilter{Archived: &archivedFilter})
	if err != nil || adminArchivedList.Total != 1 {
		t.Fatalf("expected 1 archived feedback, got %d", adminArchivedList.Total)
	}

	notArchivedFilter := false
	adminActiveList, err := svc.AdminListFeedbacks(admin, repository.FeedbackFilter{Archived: &notArchivedFilter})
	if err != nil || adminActiveList.Total != 0 {
		t.Fatalf("expected 0 active feedbacks, got %d", adminActiveList.Total)
	}
}

func TestSubmitFeedbackValidatesAttachmentsAndEnvironment(t *testing.T) {
	svc, db, _, user := newTestFeedbackService(t)
	otherUser := &model.User{ID: "user_2", Username: "other", Role: "user", Status: "active", CreatedAt: time.Now()}
	if err := db.Create(otherUser).Error; err != nil {
		t.Fatal(err)
	}
	for i := 1; i <= 6; i++ {
		if err := db.Create(&model.Resource{
			ID: fmt.Sprintf("own_res_%d", i), UserID: user.ID, Kind: "image", Status: model.ResourceStatusReady,
			MimeType: "image/png", Size: int64(100 * i), ObjectKey: fmt.Sprintf("own_%d.png", i),
		}).Error; err != nil {
			t.Fatal(err)
		}
	}
	for _, row := range []model.Resource{
		{ID: "foreign_res", UserID: otherUser.ID, Kind: "image", Status: model.ResourceStatusReady, MimeType: "image/png", Size: 200, ObjectKey: "foreign.png"},
		{ID: "pending_res", UserID: user.ID, Kind: "image", Status: model.ResourceStatusPending, MimeType: "image/png", Size: 200, ObjectKey: "pending.png"},
	} {
		if err := db.Create(&row).Error; err != nil {
			t.Fatal(err)
		}
	}

	baseReq := func() SubmitFeedbackRequest {
		return SubmitFeedbackRequest{Type: model.FeedbackTypeBug, Title: "校验测试", Content: "详细内容"}
	}

	// 1. 超过 5 个附件必须拒绝。
	six := make([]model.FeedbackAttachment, 0, 6)
	for i := 1; i <= 6; i++ {
		six = append(six, model.FeedbackAttachment{ID: fmt.Sprintf("own_res_%d", i), Name: "a.png", Type: "image", URL: fmt.Sprintf("/api/resources/own_res_%d/file", i)})
	}
	sixJSON, _ := json.Marshal(six)
	req := baseReq()
	req.Attachments = string(sixJSON)
	if _, err := svc.SubmitFeedback(user, req); err == nil || !strings.Contains(err.Error(), "5") {
		t.Fatalf("expected >5 attachments error, got %v", err)
	}

	// 2. 伪造他人资源 ID、未知资源 ID、未就绪资源、外链 URL、不匹配 URL、重复 ID 均必须拒绝。
	badAttachments := []struct {
		name string
		raw  string
	}{
		{"foreign_resource", `[{"id":"foreign_res","name":"x.png","type":"image","url":"/api/resources/foreign_res/file"}]`},
		{"missing_resource", `[{"id":"no_such_res","name":"x.png","type":"image","url":"/api/resources/no_such_res/file"}]`},
		{"pending_resource", `[{"id":"pending_res","name":"x.png","type":"image","url":"/api/resources/pending_res/file"}]`},
		{"external_url", `[{"id":"own_res_1","name":"x.png","type":"image","url":"https://evil.example/x.png"}]`},
		{"mismatched_url", `[{"id":"own_res_1","name":"x.png","type":"image","url":"/api/resources/own_res_2/file"}]`},
		{"duplicate_id", `[{"id":"own_res_1","name":"a.png"},{"id":"own_res_1","name":"b.png"}]`},
		{"malformed_json", `not-json`},
	}
	for _, tc := range badAttachments {
		t.Run(tc.name, func(t *testing.T) {
			r := baseReq()
			r.Attachments = tc.raw
			if _, err := svc.SubmitFeedback(user, r); err == nil {
				t.Fatalf("%s: expected validation error, got nil", tc.name)
			}
		})
	}

	// 3. environment > 16 KiB 或非 JSON 对象必须拒绝。
	tooLargeEnv := fmt.Sprintf(`{"pad":"%s"}`, strings.Repeat("x", maxFeedbackEnvironmentBytes))
	rEnv := baseReq()
	rEnv.Environment = tooLargeEnv
	if _, err := svc.SubmitFeedback(user, rEnv); err == nil || !strings.Contains(err.Error(), "16 KiB") {
		t.Fatalf("expected >16KiB environment error, got %v", err)
	}
	rEnvBad := baseReq()
	rEnvBad.Environment = `["not-an-object"]`
	if _, err := svc.SubmitFeedback(user, rEnvBad); err == nil {
		t.Fatalf("expected non-object environment error, got nil")
	}

	// 4. 恰好 5 个自有就绪附件 + <=16 KiB 合法环境对象正常通过，且落库 URL 由服务端规范化。
	fiveJSON, _ := json.Marshal(six[:5])
	okReq := baseReq()
	okReq.Attachments = string(fiveJSON)
	okReq.Environment = `{"browser":"Chrome","os":"macOS"}`
	saved, err := svc.SubmitFeedback(user, okReq)
	if err != nil {
		t.Fatalf("valid 5 attachments submit failed: %v", err)
	}
	var parsed []model.FeedbackAttachment
	if err := json.Unmarshal([]byte(saved.Attachments), &parsed); err != nil || len(parsed) != 5 {
		t.Fatalf("unexpected saved attachments: %s err=%v", saved.Attachments, err)
	}
	for i, item := range parsed {
		wantID := fmt.Sprintf("own_res_%d", i+1)
		if item.ID != wantID || item.URL != "/api/resources/"+wantID+"/file" || item.Size != int64(100*(i+1)) {
			t.Fatalf("unexpected normalized attachment[%d]: %+v", i, item)
		}
	}
}

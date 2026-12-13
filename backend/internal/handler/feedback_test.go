package handler

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"yingce/backend/internal/app"
	"yingce/backend/internal/auth"
	"yingce/backend/internal/database"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"

	"github.com/gin-gonic/gin"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func newTestFeedbackHandler(t *testing.T) (*gin.Engine, *model.User, *model.User) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("db handle: %v", err)
	}
	sqlDB.SetMaxOpenConns(1)
	if err := db.AutoMigrate(database.Models()...); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	repo := repository.New(db)
	svc := app.New(repo, t.TempDir())
	previous := runtimeService
	ConfigureRuntime(svc)
	t.Cleanup(func() {
		ConfigureRuntime(previous)
		svc.Close()
		_ = sqlDB.Close()
	})

	admin := &model.User{ID: "admin_u1", Username: "admin", Role: "admin", Status: "active", CreatedAt: time.Now()}
	user := &model.User{ID: "normal_u1", Username: "normal", Email: "normal@example.com", Role: "user", Status: "active", CreatedAt: time.Now()}

	if err := db.Create(admin).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(user).Error; err != nil {
		t.Fatal(err)
	}

	// Create sessions
	db.Create(&model.AuthSession{ID: "sess_admin", UserID: admin.ID, TokenHash: auth.HashToken("admin-tok"), CreatedAt: time.Now(), ExpiresAt: time.Now().Add(24 * time.Hour)})
	db.Create(&model.AuthSession{ID: "sess_user", UserID: user.ID, TokenHash: auth.HashToken("user-tok"), CreatedAt: time.Now(), ExpiresAt: time.Now().Add(24 * time.Hour)})

	r := gin.New()
	api := r.Group("/api")
	RegisterFeedbackRoutes(api, svc)

	return r, admin, user
}

func TestFeedbackHTTPEndpoints(t *testing.T) {
	r, _, _ := newTestFeedbackHandler(t)

	// 1. Submit feedback
	payload := map[string]any{
		"type":        "bug",
		"title":       "测试反馈标题",
		"content":     "测试反馈正文内容描述详细信息",
		"contact":     "test@user.com",
		"attachments": "[]",
		"environment": "{}",
	}
	body, _ := json.Marshal(payload)
	req := httptest.NewRequest(http.MethodPost, "/api/feedbacks", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.AddCookie(&http.Cookie{Name: "open_ai_canvas_session", Value: "sess_user.user-tok"})
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", w.Code, w.Body.String())
	}

	var submitResp struct {
		Code int                `json:"code"`
		Data model.UserFeedback `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &submitResp); err != nil {
		t.Fatalf("decode submit response: %v", err)
	}
	if submitResp.Data.ID == "" || submitResp.Data.Title != "测试反馈标题" {
		t.Fatalf("unexpected feedback data: %+v", submitResp.Data)
	}

	// 2. User gets my feedbacks
	reqMy := httptest.NewRequest(http.MethodGet, "/api/feedbacks/my", nil)
	reqMy.AddCookie(&http.Cookie{Name: "open_ai_canvas_session", Value: "sess_user.user-tok"})
	wMy := httptest.NewRecorder()
	r.ServeHTTP(wMy, reqMy)

	if wMy.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", wMy.Code, wMy.Body.String())
	}

	// 3. Admin gets feedbacks
	reqAdmin := httptest.NewRequest(http.MethodGet, "/api/admin/feedbacks", nil)
	reqAdmin.AddCookie(&http.Cookie{Name: "open_ai_canvas_session", Value: "sess_admin.admin-tok"})
	wAdmin := httptest.NewRecorder()
	r.ServeHTTP(wAdmin, reqAdmin)

	if wAdmin.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", wAdmin.Code, wAdmin.Body.String())
	}

	// 4. Admin reply & patch
	patchPayload := map[string]any{
		"status":     "resolved",
		"adminReply": "已处理完毕",
	}
	patchBody, _ := json.Marshal(patchPayload)
	reqPatch := httptest.NewRequest(http.MethodPatch, "/api/admin/feedbacks/"+submitResp.Data.ID, bytes.NewReader(patchBody))
	reqPatch.Header.Set("Content-Type", "application/json")
	reqPatch.AddCookie(&http.Cookie{Name: "open_ai_canvas_session", Value: "sess_admin.admin-tok"})
	wPatch := httptest.NewRecorder()
	r.ServeHTTP(wPatch, reqPatch)

	if wPatch.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", wPatch.Code, wPatch.Body.String())
	}

	// 5. Admin archive feedback
	reqArchive := httptest.NewRequest(http.MethodPost, "/api/admin/feedbacks/"+submitResp.Data.ID+"/archive", nil)
	reqArchive.AddCookie(&http.Cookie{Name: "open_ai_canvas_session", Value: "sess_admin.admin-tok"})
	wArchive := httptest.NewRecorder()
	r.ServeHTTP(wArchive, reqArchive)

	if wArchive.Code != http.StatusOK {
		t.Fatalf("expected 200 on archive, got %d: %s", wArchive.Code, wArchive.Body.String())
	}

	// 6. Admin query with archived=true
	reqArchivedList := httptest.NewRequest(http.MethodGet, "/api/admin/feedbacks?archived=true", nil)
	reqArchivedList.AddCookie(&http.Cookie{Name: "open_ai_canvas_session", Value: "sess_admin.admin-tok"})
	wArchivedList := httptest.NewRecorder()
	r.ServeHTTP(wArchivedList, reqArchivedList)

	if wArchivedList.Code != http.StatusOK {
		t.Fatalf("expected 200 on query archived list, got %d: %s", wArchivedList.Code, wArchivedList.Body.String())
	}
}

func tinyFeedbackPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 2, 2))
	img.Set(0, 0, color.RGBA{R: 255, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestFeedbackSubmitAndAttachmentRateLimits(t *testing.T) {
	r, _, _ := newTestFeedbackHandler(t)
	pngBytes := tinyFeedbackPNG(t)

	uploadAttachment := func(session string) *httptest.ResponseRecorder {
		var body bytes.Buffer
		writer := multipart.NewWriter(&body)
		part, err := writer.CreateFormFile("file", "screenshot.png")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := part.Write(pngBytes); err != nil {
			t.Fatal(err)
		}
		if err := writer.Close(); err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(http.MethodPost, "/api/feedbacks/attachments", &body)
		req.Header.Set("Content-Type", writer.FormDataContentType())
		req.AddCookie(&http.Cookie{Name: "open_ai_canvas_session", Value: session})
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		return w
	}

	// 1. 附件上传按用户维度限流，且合法上传返回的资源可直接绑定到 POST /feedbacks。
	var uploaded model.FeedbackAttachment
	for i := 0; i < feedbackAttachmentUploadPerMinute; i++ {
		w := uploadAttachment("sess_user.user-tok")
		if w.Code != http.StatusOK {
			t.Fatalf("attachment upload %d expected 200, got %d: %s", i+1, w.Code, w.Body.String())
		}
		if i == 0 {
			var resp struct {
				Data model.FeedbackAttachment `json:"data"`
			}
			if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil || resp.Data.ID == "" {
				t.Fatalf("decode attachment response failed: %s err=%v", w.Body.String(), err)
			}
			uploaded = resp.Data
		}
	}
	limitedUpload := uploadAttachment("sess_user.user-tok")
	if limitedUpload.Code != http.StatusTooManyRequests || limitedUpload.Header().Get("Retry-After") == "" {
		t.Fatalf("expected 429 with Retry-After on attachment burst, got %d body=%s", limitedUpload.Code, limitedUpload.Body.String())
	}

	// 另一用户不受影响（按用户隔离限流）。
	if otherUpload := uploadAttachment("sess_admin.admin-tok"); otherUpload.Code != http.StatusOK {
		t.Fatalf("other user attachment upload should not be limited, got %d: %s", otherUpload.Code, otherUpload.Body.String())
	}

	// 2. 反馈提交按用户维度限流，同时验证携带刚上传的自有附件能成功提交。
	attachJSON, _ := json.Marshal([]model.FeedbackAttachment{uploaded})
	submit := func(session string) *httptest.ResponseRecorder {
		payload, _ := json.Marshal(map[string]any{
			"type":        "bug",
			"title":       "限流回归测试",
			"content":     "附带刚上传的自有截图附件",
			"attachments": string(attachJSON),
			"environment": `{"browser":"Chrome"}`,
		})
		req := httptest.NewRequest(http.MethodPost, "/api/feedbacks", bytes.NewReader(payload))
		req.Header.Set("Content-Type", "application/json")
		req.AddCookie(&http.Cookie{Name: "open_ai_canvas_session", Value: session})
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		return w
	}

	for i := 0; i < feedbackSubmitPerMinute; i++ {
		w := submit("sess_user.user-tok")
		if w.Code != http.StatusOK {
			t.Fatalf("feedback submit %d expected 200, got %d: %s", i+1, w.Code, w.Body.String())
		}
	}
	limitedSubmit := submit("sess_user.user-tok")
	if limitedSubmit.Code != http.StatusTooManyRequests || limitedSubmit.Header().Get("Retry-After") == "" {
		t.Fatalf("expected 429 with Retry-After on feedback submit burst, got %d body=%s", limitedSubmit.Code, limitedSubmit.Body.String())
	}
}

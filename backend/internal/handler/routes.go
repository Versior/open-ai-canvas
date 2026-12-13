package handler

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"yingce/backend/internal/service"

	"github.com/gin-gonic/gin"
)

const DefaultAPIBodyLimit int64 = 4 << 20

var defaultBodyLimitExemptPrefixes = []string{
	// 系统渠道代理支持任意上游子路径（/ai/system/:channelId/*path），由 handler 按策略限体。
	"/ai/system",
}

// defaultBodyLimitExemptRoutes 精确登记所有真实接收 multipart/form-data 或显式自设 >4MiB MaxBytesReader 的路由。
// 严禁按 Content-Type 或宽泛路径子串无条件跳过默认限体，避免普通 JSON 写接口被伪造请求头绕过。
var defaultBodyLimitExemptRoutes = map[string]struct{}{
	"/resources":                                  {},
	"/resources/uploads/:id/chunks/:index":        {},
	"/auth/profile/avatar":                        {},
	"/admin/settings/appearance/assets/:slot":     {},
	"/admin/settings/appearance/avatar-bundles":   {},
	"/appearance/avatar-bundles":                  {},
	"/admin/settings/appearance/live2d":           {},
	"/appearance/live2d":                          {},
	"/admin/agent-pets/import":                    {},
	"/admin/announcement-images":                  {},
	"/admin/ecommerce/skills/install":             {},
	"/feedbacks/attachments":                      {},
	"/admin/pose-library/import":                  {},
	"/admin/pose-library/items":                   {},
	"/admin/studio-models/import":                 {},
	"/skills/install":                             {},
	"/skills/:id/files":                           {},
	"/admin/skills/:id/files":                     {},
	"/plugins":                                    {},
	"/plugins/eagle/items":                        {},
	"/admin/channels/import":                      {},
	"/ai/custom":                                  {},
	"/tasks":                                      {},
	"/tasks/quote":                                {},
	"/workbench/tasks":                            {},
	"/timeline/renders":                           {},
	"/assets/:id":                                 {},
	"/canvas-projects/:id/operations":             {},
	"/canvas-transfers/exports":                   {},
	"/canvas-transfers/imports":                   {},
	"/canvas-transfers/imports/:id/files/:fileId": {},
	"/dramas":                          {},
	"/dramas/:id/draft":                {},
	"/projects/:id/units/import":       {},
	"/creation-runs/:id/canvas-commit": {},
}

func hasRoutePrefix(route, prefix string) bool {
	return route == prefix || strings.HasPrefix(route, prefix+"/")
}

func shouldSkipDefaultBodyLimit(c *gin.Context) bool {
	if c == nil || c.Request == nil {
		return true
	}
	path := c.FullPath()
	if path == "" && c.Request.URL != nil {
		path = c.Request.URL.Path
	}
	route := strings.TrimPrefix(path, "/api")
	if idx := strings.Index(route, "/workspace/"); idx >= 0 && strings.HasPrefix(route, "/teams/") {
		route = route[idx+len("/workspace"):]
	}
	if _, ok := defaultBodyLimitExemptRoutes[route]; ok {
		return true
	}
	for _, prefix := range defaultBodyLimitExemptPrefixes {
		if hasRoutePrefix(route, prefix) {
			return true
		}
	}
	return false
}

// DefaultBodyLimitMiddleware 为常规业务写路由提供默认请求体上限保护，避免单次大包导致 OOM；
// 仅白名单中显式登记的上传/导入/中继/大载荷路由跳过，交由各自 handler 维护的上限处理。
func DefaultBodyLimitMiddleware(limit int64) gin.HandlerFunc {
	if limit <= 0 {
		limit = DefaultAPIBodyLimit
	}
	return func(c *gin.Context) {
		switch c.Request.Method {
		case http.MethodPost, http.MethodPut, http.MethodPatch:
		default:
			c.Next()
			return
		}
		if shouldSkipDefaultBodyLimit(c) {
			c.Next()
			return
		}
		if c.Request.ContentLength > limit {
			fail(c, http.StatusRequestEntityTooLarge, errors.New("请求体过大"))
			c.Abort()
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, limit)
		c.Next()
	}
}

func RegisterTaskRoutes(r *gin.RouterGroup, svc *service.Service) {
	r.GET("/admin/text-replay-stats", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		stats, err := svc.AdminTextReplayStats(user)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, stats)
	})
	registerTaskSubmissionRoutes(r, svc)
	registerPersonalMediaTaskRoutes(r, svc)
	registerTaskReadRoutes(r, svc)
	registerTaskTextReadRoutes(r, svc)
	registerPersonalTaskActions(r, svc)
}

func registerTaskSubmissionRoutes(r *gin.RouterGroup, svc *service.Service) {
	submit := func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		policy, available := loadRuntimePolicy(c, svc)
		if !available || !enforceRateLimit(c, "tasks:"+user.ID, policy.Request.TaskCreatePerMinute, time.Minute) {
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16<<20)
		var req service.CreateTaskRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			fail(c, http.StatusBadRequest, err)
			return
		}
		req.TraceID = TraceID(c)
		req.RequestID = RequestID(c)
		if teamID := c.Param("teamId"); teamID != "" {
			result, err := svc.TeamWorkspaceTask(user.ID, teamID, req, strings.HasSuffix(c.FullPath(), "/quote"))
			if err != nil {
				failService(c, err)
				return
			}
			ok(c, result)
			return
		}
		task, err := svc.CreateTask(user.ID, req)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, task)
	}
	r.POST("/tasks", submit)
	if strings.Contains(r.BasePath(), ":teamId") {
		r.POST("/tasks/quote", submit)
	}
}

func registerPersonalMediaTaskRoutes(r *gin.RouterGroup, svc *service.Service) {
	r.POST("/social-video/imports", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		policy, available := loadRuntimePolicy(c, svc)
		if !available || !enforceRateLimit(c, "social-video-imports:"+user.ID, policy.Request.TaskCreatePerMinute, time.Minute) {
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4<<10)
		var req service.SocialVideoImportRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			var maxBytesErr *http.MaxBytesError
			if errors.As(err, &maxBytesErr) {
				fail(c, http.StatusRequestEntityTooLarge, errors.New("请求正文不能超过 4 KiB"))
				return
			}
			fail(c, http.StatusBadRequest, err)
			return
		}
		task, err := svc.CreateSocialVideoImportTask(user.ID, c.GetHeader("X-Idempotency-Key"), req)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, task)
	})
	r.GET("/video-replication/config", func(c *gin.Context) {
		if _, err := currentUser(c, svc); err != nil {
			failService(c, err)
			return
		}
		config, err := svc.VideoReplicationConfig()
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, config)
	})
	r.POST("/video-replication/teardowns", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		policy, available := loadRuntimePolicy(c, svc)
		if !available || !enforceRateLimit(c, "video-teardowns:"+user.ID, policy.Request.TaskCreatePerMinute, time.Minute) {
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4<<10)
		var req service.VideoTeardownRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			var maxBytesErr *http.MaxBytesError
			if errors.As(err, &maxBytesErr) {
				fail(c, http.StatusRequestEntityTooLarge, errors.New("请求正文不能超过 4 KiB"))
				return
			}
			fail(c, http.StatusBadRequest, err)
			return
		}
		task, err := svc.CreateVideoTeardownTask(user.ID, c.GetHeader("X-Idempotency-Key"), req)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, task)
	})
	r.GET("/video-replication/teardowns", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		records, err := svc.VideoReplications(user.ID)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, records)
	})
	r.GET("/video-replication/teardowns/:id", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		detail, err := svc.VideoReplication(user.ID, c.Param("id"))
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, detail)
	})
	r.DELETE("/video-replication/teardowns/:id", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		if err := svc.DeleteVideoReplication(user, c.Param("id")); err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"deleted": true})
	})
	r.PUT("/video-replication/teardowns/:id/analysis", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 512<<10)
		payload, err := io.ReadAll(c.Request.Body)
		if err != nil {
			var maxBytesErr *http.MaxBytesError
			if errors.As(err, &maxBytesErr) {
				fail(c, http.StatusRequestEntityTooLarge, errors.New("分析结果不能超过 512 KiB"))
				return
			}
			fail(c, http.StatusBadRequest, err)
			return
		}
		detail, err := svc.SaveVideoReplicationAnalysis(user.ID, c.Param("id"), payload)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, detail)
	})
	r.PUT("/video-replication/teardowns/:id/plan", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 256<<10)
		payload, err := io.ReadAll(c.Request.Body)
		if err != nil {
			var maxBytesErr *http.MaxBytesError
			if errors.As(err, &maxBytesErr) {
				fail(c, http.StatusRequestEntityTooLarge, errors.New("复刻方案不能超过 256 KiB"))
				return
			}
			fail(c, http.StatusBadRequest, err)
			return
		}
		detail, err := svc.SaveVideoReplicationPlan(user.ID, c.Param("id"), payload)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, detail)
	})
	r.POST("/timeline/transcriptions", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		policy, available := loadRuntimePolicy(c, svc)
		if !available || !enforceRateLimit(c, "timeline-ts:"+user.ID, policy.Request.TaskCreatePerMinute, time.Minute) {
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1<<20)
		var req service.TimelineTranscriptionCreateRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			fail(c, http.StatusBadRequest, err)
			return
		}
		task, err := svc.CreateTimelineTranscriptionTask(user.ID, req)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, task)
	})
	r.POST("/timeline/renders", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		policy, available := loadRuntimePolicy(c, svc)
		if !available || !enforceRateLimit(c, "timeline-render:"+user.ID, policy.Request.TaskCreatePerMinute, time.Minute) {
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<20)
		var req service.TimelineRenderCreateRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			fail(c, http.StatusBadRequest, err)
			return
		}
		task, err := svc.CreateTimelineRenderTask(user.ID, req)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, task)
	})
	// 时间线导出剪映草稿：表单字段 draftRoot（本机剪映草稿目录）、name（草稿名）、timeline（与渲染同结构的 JSON）。
	// 用表单 POST 让浏览器直接下载 ZIP，本机路径不进访问日志。
	r.POST("/timeline/jianying-draft", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 512<<10)
		req := service.TimelineJianyingDraftRequest{DraftRoot: c.PostForm("draftRoot"), Name: c.PostForm("name")}
		if err := json.Unmarshal([]byte(c.PostForm("timeline")), &req.Timeline); err != nil {
			fail(c, http.StatusBadRequest, errors.New("时间线格式错误"))
			return
		}
		archive, err := svc.PrepareTimelineJianyingDraft(user.ID, req)
		if err != nil {
			failService(c, err)
			return
		}
		streamDramaArchive(c, svc, user.ID, archive)
	})
}

func registerTaskReadRoutes(r *gin.RouterGroup, svc *service.Service) {
	r.GET("/tasks", func(c *gin.Context) {
		ownerKey, err := currentContentKey(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		pageSize, err := parsePositiveQueryInt(c.Query("pageSize"), 50)
		if err != nil {
			fail(c, http.StatusBadRequest, err)
			return
		}
		tasks, err := svc.TasksWithOptions(ownerKey, service.TaskListOptions{
			Limit:      pageSize,
			ProjectID:  c.Query("projectId"),
			ActiveOnly: c.Query("activeOnly") == "true",
		})
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, tasks)
	})
	r.GET("/tasks/:id", func(c *gin.Context) {
		ownerKey, err := currentContentKey(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		task, err := svc.TaskWithBilling(ownerKey, c.Param("id"))
		if err != nil {
			fail(c, http.StatusNotFound, err)
			return
		}
		ok(c, task)
	})
}

func registerPersonalTaskActions(r *gin.RouterGroup, svc *service.Service) {
	r.POST("/tasks/:id/text-deltas", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var req struct {
			Content string `json:"content"`
		}
		if err := c.ShouldBindJSON(&req); err != nil {
			fail(c, http.StatusBadRequest, err)
			return
		}
		item, err := svc.AppendTaskTextDelta(user.ID, c.Param("id"), req.Content)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, item)
	})
	registerPersonalTaskLifecycleRoutes(r, svc)
}

func registerTaskTextReadRoutes(r *gin.RouterGroup, svc *service.Service) {
	r.GET("/tasks/:id/text-deltas", func(c *gin.Context) {
		ownerKey, err := currentContentKey(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		after, err := taskTextEventCursor(c)
		if err != nil {
			fail(c, http.StatusBadRequest, err)
			return
		}
		result, err := svc.TaskTextReplay(ownerKey, c.Param("id"), after)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, result)
	})
	r.GET("/tasks/:id/text-events", func(c *gin.Context) {
		ownerKey, err := currentContentKey(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		after, err := taskTextEventCursor(c)
		if err != nil {
			fail(c, http.StatusBadRequest, err)
			return
		}
		initial, err := svc.CachedTaskTextReplay(c.Request.Context(), ownerKey, c.Param("id"), after)
		if err != nil {
			failService(c, err)
			return
		}
		streamTaskTextEvents(c, svc, ownerKey, c.Param("id"), after, initial)
	})
}

func registerPersonalTaskLifecycleRoutes(r *gin.RouterGroup, svc *service.Service) {
	r.POST("/tasks/:id/retry", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		task, err := svc.RetryTask(user.ID, c.Param("id"))
		if err != nil {
			fail(c, http.StatusBadRequest, err)
			return
		}
		ok(c, task)
	})
	r.POST("/tasks/:id/recover-media", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		policy, available := loadRuntimePolicy(c, svc)
		if !available || !enforceRateLimit(c, "task-media-recovery:"+user.ID, policy.Request.TaskCreatePerMinute, time.Minute) {
			return
		}
		task, err := svc.RecoverTaskMedia(user.ID, c.Param("id"))
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, task)
	})
	r.POST("/tasks/:id/query-provider", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		result, err := svc.QueryFailedVideoTask(c.Request.Context(), user.ID, c.Param("id"))
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, result)
	})
	r.POST("/tasks/:id/cancel", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		task, err := svc.CancelTask(c.Request.Context(), user.ID, c.Param("id"))
		if err != nil {
			fail(c, http.StatusBadRequest, err)
			return
		}
		ok(c, task)
	})
	r.POST("/tasks/:id/text-replay-complete", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var req struct {
			Text string `json:"text"`
		}
		if err := c.ShouldBindJSON(&req); err != nil {
			fail(c, http.StatusBadRequest, err)
			return
		}
		task, err := svc.CompleteTextReplayTask(user.ID, c.Param("id"), req.Text)
		if err != nil {
			fail(c, http.StatusBadRequest, err)
			return
		}
		ok(c, task)
	})
	r.GET("/tasks/:id/logs", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		logs, err := svc.TaskLogs(user.ID, c.Param("id"))
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, logs)
	})
}

func taskTextEventCursor(c *gin.Context) (int64, error) {
	queryRaw, headerRaw := c.Query("after"), c.GetHeader("Last-Event-ID")
	var cursor int64
	for _, item := range []struct {
		name string
		raw  string
	}{
		{name: "after", raw: queryRaw},
		{name: "Last-Event-ID", raw: headerRaw},
	} {
		if item.raw == "" {
			continue
		}
		value, err := strconv.ParseInt(item.raw, 10, 64)
		if err != nil || value < 0 {
			return 0, errors.New("after 或 Last-Event-ID 必须是非负整数")
		}
		if value > cursor {
			cursor = value
		}
	}
	return cursor, nil
}

func streamTaskTextEvents(c *gin.Context, svc *service.Service, userID string, taskID string, after int64, replay *service.TextReplayResult) {
	c.Header("Content-Type", "text/event-stream; charset=utf-8")
	c.Header("Cache-Control", "no-cache, no-transform")
	c.Header("Connection", "keep-alive")
	c.Header("X-Accel-Buffering", "no")
	c.Status(http.StatusOK)
	if _, err := fmt.Fprint(c.Writer, ": connected\n\n"); err != nil {
		return
	}
	c.Writer.Flush()
	lastStatus := replay.Status
	lastStage := replay.Stage
	lastProgress := replay.Progress
	writeTaskTextSSE(c, "progress", 0, map[string]any{"status": replay.Status, "stage": replay.Stage, "progress": replay.Progress})

	pollTicker := time.NewTicker(750 * time.Millisecond)
	heartbeatTicker := time.NewTicker(15 * time.Second)
	defer pollTicker.Stop()
	defer heartbeatTicker.Stop()
	for {
		for _, delta := range replay.Deltas {
			writeTaskTextSSE(c, "delta", delta.Sequence, map[string]any{"sequence": delta.Sequence, "content": delta.Content})
			after = delta.Sequence
		}
		if replay.Complete {
			writeTaskTextSSE(c, "terminal", 0, replay)
			return
		}
		select {
		case <-c.Request.Context().Done():
			return
		case <-heartbeatTicker.C:
			if c.Param("teamId") != "" {
				if _, err := currentContentKey(c, svc); err != nil {
					return
				}
			}
			if _, err := fmt.Fprint(c.Writer, ": heartbeat\n\n"); err != nil {
				return
			}
			c.Writer.Flush()
		case <-pollTicker.C:
		}
		next, err := svc.CachedTaskTextReplay(c.Request.Context(), userID, taskID, after)
		if err != nil {
			writeTaskTextSSE(c, "error", 0, map[string]string{"message": "任务文本流不可用"})
			return
		}
		if next.Status != lastStatus || next.Stage != lastStage || next.Progress != lastProgress {
			writeTaskTextSSE(c, "progress", 0, map[string]any{"status": next.Status, "stage": next.Stage, "progress": next.Progress})
			lastStatus, lastStage, lastProgress = next.Status, next.Stage, next.Progress
		}
		replay = next
	}
}

func writeTaskTextSSE(c *gin.Context, event string, id int64, value any) {
	data, err := json.Marshal(value)
	if err != nil {
		return
	}
	if id > 0 {
		_, _ = fmt.Fprintf(c.Writer, "id: %d\n", id)
	}
	_, _ = fmt.Fprintf(c.Writer, "event: %s\ndata: %s\n\n", event, data)
	c.Writer.Flush()
}

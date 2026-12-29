package canvas

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"strings"
	"time"
	"yingce/backend/internal/assets"
	"yingce/backend/internal/kernel"

	"yingce/backend/internal/model"

	"gorm.io/gorm"
)

type CanvasShareRequest struct {
	ExpiresDays int  `json:"expiresDays"`
	Rotate      bool `json:"rotate"`
}

type CanvasShareStatus struct {
	Enabled   bool       `json:"enabled"`
	Token     string     `json:"token,omitempty"`
	ExpiresAt *time.Time `json:"expiresAt,omitempty"`
	CreatedAt *time.Time `json:"createdAt,omitempty"`
}

type PublicCanvasShare struct {
	Project   map[string]any `json:"project"`
	ExpiresAt *time.Time     `json:"expiresAt,omitempty"`
}

var publicCanvasMetadataKeys = map[string]bool{
	"content": true, "textFormat": true, "composerContent": true, "prompt": true, "status": true, "fontSize": true,
	"generationMode": true, "generationType": true, "model": true, "size": true, "quality": true, "transparentBackground": true,
	"count": true, "seconds": true, "vquality": true, "generateAudio": true, "watermark": true,
	"audioVoice": true, "audioFormat": true, "audioSpeed": true, "audioInstructions": true,
	"naturalWidth": true, "naturalHeight": true, "freeResize": true, "isBatchRoot": true,
	"batchRootId": true, "batchChildIds": true, "batchUsesReferenceImages": true, "primaryImageId": true,
	"imageBatchExpanded": true, "mimeType": true, "bytes": true, "durationMs": true, "hasAudio": true, "assetTags": true,
	"workflowKind": true, "workflowTitle": true, "workflowDescription": true, "shotIndex": true,
	"sceneId": true, "characterIds": true, "referenceSetId": true, "referenceAssetNodeIds": true, "assetBindings": true,
	"characterName": true, "characterPrompt": true, "characterAliases": true, "characterView": true, "characterViewNodeIds": true,
	"videoEditOperation": true, "videoCameraMoveId": true, "videoCameraMovePrompt": true,
	"videoStartFrameNodeId": true, "videoEndFrameNodeId": true, "versionOfNodeId": true,
	"versionLabel": true, "versionPrimary": true, "previsSceneId": true, "previsShotId": true,
	"previsPreviewNodeId": true, "previsDepthNodeId": true, "previsDepthVideoNodeId": true, "previsNormalNodeId": true,
	"skillId": true, "skillVersion": true, "skillSnapshot": true, "storyboard": true,
	"storyboardShotDuration": true, "storyboardShotCount": true, "storyboardComposerHeight": true, "frame": true,
}

var publicCanvasForbiddenKeys = map[string]bool{
	"apiKey": true, "storageKey": true, "taskId": true, "taskStatus": true, "taskProgress": true,
	"taskStage": true, "taskCreatedAt": true, "taskUpdatedAt": true,
	"errorDetails": true, "references": true,
}

func (s *Service) requireCanvasShareOwner(userID, projectID string) error {
	_, err := s.repo.CanvasProjectMetadata(userID, projectID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return kernel.NotFound("画布不存在")
	}
	return err
}

func (s *Service) CanvasShareStatus(userID string, projectID string) (CanvasShareStatus, error) {
	if err := s.requireCanvasShareOwner(userID, projectID); err != nil {
		return CanvasShareStatus{}, err
	}
	share, err := s.repo.CanvasShareForProject(userID, projectID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return CanvasShareStatus{Enabled: false}, nil
	}
	if err != nil {
		return CanvasShareStatus{}, err
	}
	return s.canvasShareStatus(share)
}

func (s *Service) CreateCanvasShare(userID string, projectID string, req CanvasShareRequest) (CanvasShareStatus, error) {
	if req.ExpiresDays < 0 || req.ExpiresDays > 365 {
		return CanvasShareStatus{}, kernel.BadAuthRequest("分享有效期必须在 0 到 365 天之间")
	}
	if err := s.requireCanvasShareOwner(userID, projectID); err != nil {
		return CanvasShareStatus{}, err
	}
	share, err := s.repo.CanvasShareForProject(userID, projectID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		share = &model.CanvasShare{ID: kernel.NewID(), UserID: userID, ProjectID: projectID}
	} else if err != nil {
		return CanvasShareStatus{}, err
	}
	if req.Rotate || strings.TrimSpace(share.TokenCipher) == "" {
		token, tokenErr := newCanvasShareToken()
		if tokenErr != nil {
			return CanvasShareStatus{}, tokenErr
		}
		share.TokenHash = canvasShareTokenHash(token)
		share.TokenCipher, err = s.host.EncryptSecret(token)
		if err != nil {
			return CanvasShareStatus{}, err
		}
	}
	share.Enabled = true
	share.ExpiresAt = nil
	if req.ExpiresDays > 0 {
		expiresAt := time.Now().Add(time.Duration(req.ExpiresDays) * 24 * time.Hour)
		share.ExpiresAt = &expiresAt
	}
	if err := s.repo.Save(share); err != nil {
		return CanvasShareStatus{}, err
	}
	return s.canvasShareStatus(share)
}

func (s *Service) DeleteCanvasShare(userID string, projectID string) error {
	if err := s.requireCanvasShareOwner(userID, projectID); err != nil {
		return err
	}
	return s.repo.DeleteCanvasShare(userID, projectID)
}

func (s *Service) PublicCanvasShare(token string) (PublicCanvasShare, error) {
	share, project, err := s.sharedCanvasProject(token)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return PublicCanvasShare{}, kernel.WrapAppError(404, "分享链接无效或已失效", err)
		}
		return PublicCanvasShare{}, err
	}
	publicProject, _, err := publicCanvasProject(project, token)
	if err != nil {
		return PublicCanvasShare{}, err
	}
	return PublicCanvasShare{Project: publicProject, ExpiresAt: share.ExpiresAt}, nil
}

func (s *Service) OpenSharedCanvasResource(token string, resourceID string) (*model.Resource, io.ReadCloser, error) {
	stream, err := s.OpenSharedCanvasResourceRange(token, resourceID, "")
	if err != nil {
		return nil, nil, err
	}
	return stream.Resource, stream.Body, nil
}

func (s *Service) OpenSharedCanvasResourceRange(token string, resourceID string, rangeHeader string) (*assets.ResourceStream, error) {
	userID, resource, _, err := s.sharedCanvasResource(token, resourceID)
	if err != nil {
		return nil, err
	}
	return s.host.OpenResourceRange(userID, resource, rangeHeader)
}

func (s *Service) PrepareSharedCanvasResourceDelivery(token string, resourceID string, options assets.AccessOptions, rangeHeader string) (*assets.ResourceDelivery, error) {
	userID, resource, share, err := s.sharedCanvasResource(token, resourceID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, kernel.WrapAppError(404, "分享资源不存在", err)
		}
		return nil, err
	}
	if share.ExpiresAt != nil {
		options.ExpiresAt = *share.ExpiresAt
	}
	return s.host.PrepareResourceDelivery(userID, resource, options, rangeHeader)
}

func (s *Service) sharedCanvasResource(token string, resourceID string) (string, *model.Resource, *model.CanvasShare, error) {
	share, project, err := s.sharedCanvasProject(token)
	if err != nil {
		return "", nil, nil, err
	}
	_, allowedResources, err := publicCanvasProject(project, token)
	if err != nil {
		return "", nil, nil, err
	}
	if !allowedResources[resourceID] {
		return "", nil, nil, gorm.ErrRecordNotFound
	}
	resource, err := s.repo.ResourceForUser(share.UserID, resourceID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		// A share grants access only to resources present in its sanitized canvas.
		// Shared official resources belong to their publisher, not the canvas owner.
		allowed, checkErr := s.repo.PublishedOfficialResource(resourceID)
		if checkErr != nil {
			return "", nil, nil, checkErr
		}
		if !allowed {
			allowed, checkErr = s.repo.RetainedCanvasOfficialResource(share.UserID, project.ID, resourceID)
			if checkErr != nil {
				return "", nil, nil, checkErr
			}
		}
		if !allowed {
			return "", nil, nil, gorm.ErrRecordNotFound
		}
		resource, err = s.repo.Resource(resourceID)
	}
	if err != nil {
		return "", nil, nil, err
	}
	return share.UserID, resource, share, nil
}

func (s *Service) sharedCanvasProject(token string) (*model.CanvasShare, *model.CanvasProject, error) {
	token = strings.TrimSpace(token)
	if len(token) < 32 || len(token) > 128 {
		return nil, nil, gorm.ErrRecordNotFound
	}
	share, err := s.repo.CanvasShareByTokenHash(canvasShareTokenHash(token))
	if err != nil {
		return nil, nil, err
	}
	if share.ExpiresAt != nil && !share.ExpiresAt.After(time.Now()) {
		return nil, nil, gorm.ErrRecordNotFound
	}
	project, err := s.repo.CanvasProjectForUser(share.UserID, share.ProjectID)
	return share, project, err
}

func (s *Service) canvasShareStatus(share *model.CanvasShare) (CanvasShareStatus, error) {
	if share == nil || !share.Enabled || (share.ExpiresAt != nil && !share.ExpiresAt.After(time.Now())) {
		return CanvasShareStatus{Enabled: false}, nil
	}
	token, err := s.host.DecryptSecret(share.TokenCipher)
	if err != nil {
		return CanvasShareStatus{}, err
	}
	createdAt := share.CreatedAt
	return CanvasShareStatus{Enabled: true, Token: token, ExpiresAt: share.ExpiresAt, CreatedAt: &createdAt}, nil
}

func newCanvasShareToken() (string, error) {
	payload := make([]byte, 32)
	if _, err := rand.Read(payload); err != nil {
		return "", fmt.Errorf("生成分享令牌失败：%w", err)
	}
	return base64.RawURLEncoding.EncodeToString(payload), nil
}

func canvasShareTokenHash(token string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(token)))
	return hex.EncodeToString(sum[:])
}

func publicCanvasProject(project *model.CanvasProject, token string) (map[string]any, map[string]bool, error) {
	return publicCanvasProjectWithBuilder(project, func(resourceID string) string {
		return sharedCanvasResourceURL(token, resourceID)
	}, false)
}

// BuildDiscoverSnapshot 从源画布提取并固化脱敏后的发现广场快照，
// 保留规范化 "resource:<id>" 引用与节点白名单元数据，剥离密钥、任务态与原资产归属。
func BuildDiscoverSnapshot(project *model.CanvasProject) (string, []string, int, error) {
	var source map[string]any
	if project == nil || json.Unmarshal([]byte(project.PayloadJSON), &source) != nil {
		return "", nil, 0, errors.New("分享画布数据格式无效")
	}
	if scenes, ok := source["previsScenes"].([]any); ok && len(scenes) > 0 {
		return "", nil, 0, errors.New("发现广场暂不支持包含预演场景的画布")
	}
	result, allowedResources, err := publicCanvasProjectWithBuilder(project, func(resourceID string) string {
		return "resource:" + resourceID
	}, true)
	if err != nil {
		return "", nil, 0, err
	}
	encoded, err := json.Marshal(result)
	if err != nil {
		return "", nil, 0, err
	}
	resourceSet := make(map[string]struct{}, len(allowedResources))
	for id := range allowedResources {
		resourceSet[id] = struct{}{}
	}
	if refs, refErr := assets.CollectDocumentResourceReferences(string(encoded)); refErr == nil {
		for _, ref := range refs {
			if ref.ResourceID != "" {
				resourceSet[ref.ResourceID] = struct{}{}
			}
		}
	}
	nodes, _ := result["nodes"].([]any)
	return string(encoded), assets.SortedIDs(resourceSet), len(nodes), nil
}

// RenderDiscoverSnapshotForPreview 将发现广场快照中的资源占位符改写为受控的公开预览 URL。
func RenderDiscoverSnapshotForPreview(discoverID string, snapshotJSON string) (map[string]any, map[string]bool, error) {
	return RenderDiscoverSnapshotWithURLBuilder(snapshotJSON, func(resourceID string) string {
		return DiscoverCanvasResourceURL(discoverID, resourceID)
	})
}

// RenderDiscoverSnapshotWithURLBuilder 允许自定义预览资源 URL（如管理员预览草稿/已下架快照）。
func RenderDiscoverSnapshotWithURLBuilder(snapshotJSON string, buildURL func(resourceID string) string) (map[string]any, map[string]bool, error) {
	var source map[string]any
	if strings.TrimSpace(snapshotJSON) == "" || json.Unmarshal([]byte(snapshotJSON), &source) != nil {
		return nil, nil, errors.New("发现画布快照格式无效")
	}
	project := &model.CanvasProject{
		ID:          kernel.StringValue(source["id"]),
		Title:       kernel.StringValue(source["title"]),
		PayloadJSON: snapshotJSON,
	}
	return publicCanvasProjectWithBuilder(project, buildURL, false)
}

func DiscoverCanvasResourceURL(discoverID string, resourceID string) string {
	return "/api/public/discover/canvases/" + discoverID + "/resources/" + resourceID + "/file"
}

func publicCanvasProjectWithBuilder(project *model.CanvasProject, buildURL func(string) string, preserveResourceKeys bool) (map[string]any, map[string]bool, error) {
	var source map[string]any
	if project == nil || json.Unmarshal([]byte(project.PayloadJSON), &source) != nil {
		return nil, nil, errors.New("分享画布数据格式无效")
	}
	allowedResources := map[string]bool{}
	result := map[string]any{
		"id":             kernel.StringValue(source["id"]),
		"title":          kernel.DefaultString(kernel.StringValue(source["title"]), project.Title),
		"createdAt":      source["createdAt"],
		"updatedAt":      source["updatedAt"],
		"backgroundMode": source["backgroundMode"],
		"showImageInfo":  source["showImageInfo"],
		"viewport":       NormalizeCanvasViewport(source["viewport"]),
		"connections":    publicCanvasConnections(source["connections"]),
		"chatSessions":   []any{},
		"activeChatId":   nil,
		"previsScenes":   []any{},
	}
	if appearance, ok := source["appearance"]; ok && appearance != nil {
		result["appearance"] = scrubPublicCanvasValue(appearance)
	}
	rawNodes, _ := source["nodes"].([]any)
	functionSources := make(map[string]string)
	for _, raw := range rawNodes {
		node, _ := raw.(map[string]any)
		kind, _ := node["type"].(string)
		if kind == "product-detail-page" || kind == "pose-variation" || kind == "multi-model" || kind == "action-variation" || kind == "print-extraction" || strings.HasPrefix(kind, "studio-") {
			if id, ok := node["id"].(string); ok && id != "" {
				functionSources[id] = kind
			}
		}
	}
	resultTitles := make(map[string]string)
	resultChildren := make(map[string]map[string]bool)
	for _, raw := range rawNodes {
		node, _ := raw.(map[string]any)
		id, _ := node["id"].(string)
		if id == "" || node["type"] != "image" {
			continue
		}
		metadata, _ := node["metadata"].(map[string]any)
		title := publicCanvasFunctionResultTitle(metadata, functionSources)
		if title == "" {
			continue
		}
		resultTitles[id] = title
		children, _ := metadata["batchChildIds"].([]any)
		if len(children) > 0 {
			resultChildren[id] = make(map[string]bool, len(children))
		}
		for _, child := range children {
			if childID, ok := child.(string); ok && childID != "" {
				resultChildren[id][childID] = true
			}
		}
	}
	nodes := make([]any, 0, len(rawNodes))
	for _, rawNode := range rawNodes {
		node, _ := rawNode.(map[string]any)
		id, _ := node["id"].(string)
		title := resultTitles[id]
		if title == "" && node["type"] == "image" {
			metadata, _ := node["metadata"].(map[string]any)
			parent, _ := metadata["batchRootId"].(string)
			if resultChildren[parent][id] {
				title = resultTitles[parent]
			}
		}
		if node, ok := publicCanvasNodeWithBuilder(node, buildURL, preserveResourceKeys, allowedResources, title); ok {
			nodes = append(nodes, node)
		}
	}
	result["nodes"] = nodes
	return result, allowedResources, nil
}

// NormalizeCanvasViewport 确保画布视图变换包含有效数值，缺省或非法时回落为 {x:0, y:0, k:1}。
func NormalizeCanvasViewport(value any) map[string]any {
	fallback := func() map[string]any {
		return map[string]any{"x": float64(0), "y": float64(0), "k": float64(1)}
	}
	raw, _ := value.(map[string]any)
	if raw == nil {
		return fallback()
	}
	x, okX := viewportFiniteNumber(raw["x"])
	y, okY := viewportFiniteNumber(raw["y"])
	k, okK := viewportFiniteNumber(raw["k"])
	if !okX || !okY || !okK || k <= 0 {
		return fallback()
	}
	return map[string]any{"x": x, "y": y, "k": k}
}

func viewportFiniteNumber(value any) (float64, bool) {
	var num float64
	switch v := value.(type) {
	case float64:
		num = v
	case float32:
		num = float64(v)
	case int:
		num = float64(v)
	case int64:
		num = float64(v)
	default:
		return 0, false
	}
	if math.IsNaN(num) || math.IsInf(num, 0) {
		return 0, false
	}
	return num, true
}

func publicCanvasConnections(value any) []any {
	rawConnections, _ := value.([]any)
	result := make([]any, 0, len(rawConnections))
	for _, raw := range rawConnections {
		connection, _ := raw.(map[string]any)
		if connection == nil {
			continue
		}
		result = append(result, map[string]any{
			"id": connection["id"], "fromNodeId": connection["fromNodeId"], "toNodeId": connection["toNodeId"],
			"fromHandleId": connection["fromHandleId"], "toHandleId": connection["toHandleId"],
		})
	}
	return result
}

func isDetailScreen(id string) bool { return id == "detail-1" || id == "detail-5" || id == "detail-6" }

// 分享只投影实际屏次与上图标题。商品事实、画面说明、快照和资源键不属于公开卡片。
func publicDetailScreens(metadata map[string]any) []map[string]string {
	table, _ := metadata["batchTable"].(map[string]any)
	rows, _ := table["rows"].([]any)
	screens := make([]map[string]string, 0, 3)
	seen := make(map[string]bool, 3)
	for _, raw := range rows {
		row, _ := raw.(map[string]any)
		id, _ := row["id"].(string)
		if seen[id] || !isDetailScreen(id) {
			continue
		}
		seen[id] = true
		cells, _ := row["cells"].(map[string]any)
		headline, _ := cells["headline"].(string)
		screens = append(screens, map[string]string{"id": id, "headline": kernel.TruncateRunes(headline, 60)})
	}
	return screens
}

// 兼容现有来源标记和旧结果，输出只保留公开成品信息。
func publicCanvasFunctionResultTitle(metadata map[string]any, functionSources map[string]string) string {
	sourceID, _ := metadata["batchSourceNodeId"].(string)
	copiedFromID, _ := metadata["copiedFromNodeId"].(string)
	rowID, _ := metadata["batchRowId"].(string)
	markedKind, _ := metadata["functionResultKind"].(string)
	owner := functionSources[sourceID]
	operation := metadata["batchOperation"]
	switch {
	case markedKind == "pose-variation" || owner == "pose-variation" || (operation == "creative" && strings.HasPrefix(rowID, "pose-variation:")):
		return "姿势结果"
	case markedKind == "action-variation" || owner == "action-variation" || (operation == "creative" && strings.HasPrefix(rowID, "action-variation:")):
		return "动作关键帧"
	case markedKind == "multi-model" || owner == "multi-model" || (operation == "try_on" && strings.HasPrefix(rowID, "multi-model:")):
		return "同款模特图"
	case markedKind == "model-try-on" || kernel.StringValue(metadata["tryOnNodeId"]) != "":
		return "模特换装结果"
	case markedKind == "object-transfer" || kernel.StringValue(metadata["transferNodeId"]) != "":
		return "万物迁移结果"
	case markedKind == "local-edit" || kernel.StringValue(metadata["strictRegionSourceId"]) != "":
		return "局部修改结果"
	case markedKind == "print-extraction" || (metadata["mimeType"] == "image/png" && functionSources[copiedFromID] == "print-extraction"):
		return "印花提取结果"
	case strings.HasPrefix(markedKind, "studio-") || strings.HasPrefix(owner, "studio-") || strings.HasPrefix(rowID, "studio-"):
		return "商品成品图"
	case markedKind == "product-detail-page" || owner == "product-detail-page" || (operation == "product" && isDetailScreen(rowID)):
		return "详情页分屏"
	case markedKind != "" || (sourceID != "" && rowID != ""):
		return "功能节点结果"
	default:
		return ""
	}
}

func publicCanvasNodeWithBuilder(node map[string]any, buildURL func(string) string, preserveResourceKeys bool, allowedResources map[string]bool, resultTitle string) (map[string]any, bool) {
	if node == nil || kernel.StringValue(node["id"]) == "" || kernel.StringValue(node["type"]) == "" {
		return nil, false
	}
	result := map[string]any{
		"id": node["id"], "type": node["type"], "title": node["title"], "position": scrubPublicCanvasValue(node["position"]),
		"width": node["width"], "height": node["height"], "parentId": node["parentId"],
	}
	metadata, _ := node["metadata"].(map[string]any)
	if node["type"] == "product-detail-page" {
		result["metadata"] = map[string]any{"sharedDetailScreens": publicDetailScreens(metadata)}
		return result, true
	}
	if strings.HasPrefix(kernel.StringValue(node["type"]), "studio-") {
		result["metadata"] = map[string]any{}
		return result, true
	}
	switch node["type"] {
	case "pose-variation", "multi-model", "action-variation", "product-variation", "model-try-on", "object-transfer", "print-vector", "local-edit", "trim-transparent", "product-palette", "product-white-check", "product-white-matte", "product-square", "detail-slices", "print-tile-proof", "print-mirror", "print-alpha-plate", "print-color-plates", "print-density-300":
		result["metadata"] = map[string]any{}
		return result, true
	}
	batchOutput := resultTitle != ""
	if batchOutput && metadata["manualTitle"] != true {
		result["title"] = resultTitle
	}
	publicMetadata := map[string]any{}
	for key, value := range metadata {
		if batchOutput && key != "naturalWidth" && key != "naturalHeight" && key != "mimeType" {
			continue
		}
		if !publicCanvasMetadataKeys[key] || (key == "audioVoice" && strings.HasPrefix(kernel.StringValue(value), "profile:")) {
			continue
		}
		publicMetadata[key] = scrubPublicCanvasValue(value)
	}
	if !batchOutput && kernel.StringValue(metadata["workflowKind"]) == "character" && (kernel.StringValue(metadata["characterAssetId"]) != "" || kernel.StringValue(metadata["officialAssetId"]) != "" || metadata["sharedCharacter"] == true) {
		publicMetadata["sharedCharacter"] = true
		for _, key := range []string{"characterVisualStatus", "characterVoiceStatus", "characterVoiceName", "characterVoiceInstructions"} {
			if value, ok := metadata[key].(string); ok {
				publicMetadata[key] = value
			}
		}
		if definition, ok := metadata["characterDefinition"].(map[string]any); ok {
			fields := map[string]any{}
			for _, key := range []string{"role", "aliases", "personality", "appearance", "physique", "clothing", "props", "consistencyPrompt", "multiViewPrompt", "voiceLanguage", "voiceAge", "voiceTimbre"} {
				if value, ok := definition[key]; ok {
					fields[key] = scrubPublicCanvasValue(value)
				}
			}
			publicMetadata["characterDefinition"] = fields
		}
		if id := assets.ResourceID(kernel.StringValue(metadata["characterCoverUrl"])); id != "" {
			allowedResources[id] = true
			publicMetadata["characterCoverUrl"] = buildURL(id)
		}
		voiceID := assets.ValidID(kernel.StringValue(metadata["characterVoiceSampleResourceId"]))
		if voiceID == "" {
			voiceID = assets.ResourceID(kernel.StringValue(metadata["characterVoiceSampleUrl"]))
		}
		if voiceID != "" {
			allowedResources[voiceID] = true
			if preserveResourceKeys {
				publicMetadata["characterVoiceSampleResourceId"] = voiceID
			} else {
				publicMetadata["characterVoiceSampleUrl"] = buildURL(voiceID)
			}
		}
	}
	if resourceID := assets.ResourceID(kernel.StringValue(metadata["storageKey"])); resourceID != "" {
		allowedResources[resourceID] = true
		if preserveResourceKeys {
			publicMetadata["storageKey"] = "resource:" + resourceID
			publicMetadata["content"] = "resource:" + resourceID
		} else {
			publicMetadata["content"] = buildURL(resourceID)
		}
	} else if resourceID := assets.ResourceID(kernel.StringValue(metadata["content"])); resourceID != "" {
		allowedResources[resourceID] = true
		if preserveResourceKeys {
			publicMetadata["storageKey"] = "resource:" + resourceID
			publicMetadata["content"] = "resource:" + resourceID
		} else {
			publicMetadata["content"] = buildURL(resourceID)
		}
	} else if nodeType := kernel.StringValue(node["type"]); nodeType == "image" || nodeType == "video" || nodeType == "audio" {
		delete(publicMetadata, "content")
	}
	if !preserveResourceKeys {
		delete(publicMetadata, "storageKey")
	}
	result["metadata"] = publicMetadata
	return result, true
}

func scrubPublicCanvasValue(value any) any {
	switch item := value.(type) {
	case map[string]any:
		result := make(map[string]any, len(item))
		for key, child := range item {
			if publicCanvasForbiddenKeys[key] {
				continue
			}
			result[key] = scrubPublicCanvasValue(child)
		}
		return result
	case []any:
		result := make([]any, len(item))
		for index, child := range item {
			result[index] = scrubPublicCanvasValue(child)
		}
		return result
	default:
		return value
	}
}

func sharedCanvasResourceURL(token string, resourceID string) string {
	return "/api/public/canvas-shares/" + token + "/resources/" + resourceID + "/file"
}

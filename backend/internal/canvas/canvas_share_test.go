package canvas

import (
	"encoding/json"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"yingce/backend/internal/assets"
	"yingce/backend/internal/repository"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"yingce/backend/internal/model"
)

func TestPublicCanvasExcludesPrivateVoiceReference(t *testing.T) {
	for _, voice := range []string{"profile:mine", "alloy"} {
		node := map[string]any{"id": "node", "type": "audio", "metadata": map[string]any{"audioVoice": voice}}
		result, ok := publicCanvasNodeWithBuilder(node, nil, false, map[string]bool{}, "")
		if !ok {
			t.Fatal("missing audio node")
		}
		_, kept := result["metadata"].(map[string]any)["audioVoice"]
		if kept != (voice == "alloy") {
			t.Fatal("unexpected voice visibility", voice)
		}
	}
}

func TestShareOfficialResourceRequiresCanvasReferenceAndOfficialAccess(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "share.db")), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := sqlDB.Close(); err != nil {
			t.Error(err)
		}
	})
	if err = db.AutoMigrate(&model.CanvasShare{}, &model.CanvasProject{}, &model.Resource{}, &model.OfficialAsset{}); err != nil {
		t.Fatal(err)
	}
	token := strings.Repeat("t", 40)
	now := time.Now()
	for _, value := range []any{
		&model.CanvasShare{ID: "share", UserID: "viewer", ProjectID: "canvas", TokenHash: canvasShareTokenHash(token), Enabled: true},
		&model.CanvasProject{ID: "canvas", UserID: "viewer", PayloadJSON: `{"nodes":[{"id":"a","type":"image","metadata":{"storageKey":"resource:shared"}},{"id":"b","type":"image","metadata":{"storageKey":"resource:private"}}]}`},
		&model.Resource{ID: "shared", UserID: "admin", Status: model.ResourceStatusReady},
		&model.Resource{ID: "private", UserID: "other", Status: model.ResourceStatusReady},
		&model.Resource{ID: "unreferenced", UserID: "admin", Status: model.ResourceStatusReady},
		&model.OfficialAsset{ID: "official", ResourceID: "shared", Status: model.OfficialAssetStatusPublished, PublishedAt: &now},
		&model.OfficialAsset{ID: "other-official", ResourceID: "unreferenced", Status: model.OfficialAssetStatusPublished},
	} {
		if err := db.Create(value).Error; err != nil {
			t.Fatal(err)
		}
	}
	svc := New(repository.New(db), nil)
	if _, _, _, err := svc.sharedCanvasResource(token, "shared"); err != nil {
		t.Fatalf("official resource rejected: %v", err)
	}
	for _, id := range []string{"private", "unreferenced"} {
		if _, _, _, err := svc.sharedCanvasResource(token, id); !errors.Is(err, gorm.ErrRecordNotFound) {
			t.Fatalf("unauthorized resource %s: %v", id, err)
		}
	}
	if err := db.Model(&model.OfficialAsset{}).Where("id = ?", "official").Update("status", model.OfficialAssetStatusUnpublished).Error; err != nil {
		t.Fatal(err)
	}
	if _, _, _, err := svc.sharedCanvasResource(token, "shared"); err != nil {
		t.Fatalf("retained official resource rejected: %v", err)
	}
}

func TestCanvasShareTokenHashDoesNotExposeToken(t *testing.T) {
	token := "example-share-token"
	first := canvasShareTokenHash(token)
	if first == token || first != canvasShareTokenHash(token) || len(first) != 64 {
		t.Fatalf("unexpected token hash: %q", first)
	}
}

func TestPublicCharacterShareRewritesOnlyExplicitMediaAndSafeDefinition(t *testing.T) {
	payload := `{"nodes":[{"id":"role","type":"text","metadata":{"workflowKind":"character","officialAssetId":"official","characterName":"林初","characterCoverUrl":"/api/resources/cover/file","characterVoiceSampleResourceId":"voice","characterVoiceName":"声音","characterDefinition":{"appearance":"青年","apiKey":"secret","unknown":"private"}}}]}`
	public, allowed, err := publicCanvasProject(&model.CanvasProject{ID: "canvas", PayloadJSON: payload}, "share-token")
	if err != nil {
		t.Fatal(err)
	}
	encoded, _ := json.Marshal(public)
	value := string(encoded)
	for _, expected := range []string{`"sharedCharacter":true`, "青年", "/api/public/canvas-shares/share-token/resources/cover/file", "/api/public/canvas-shares/share-token/resources/voice/file"} {
		if !strings.Contains(value, expected) {
			t.Fatalf("missing %s: %s", expected, value)
		}
	}
	for _, forbidden := range []string{"secret", "private", "officialAssetId", "characterVoiceSampleResourceId"} {
		if strings.Contains(value, forbidden) {
			t.Fatalf("leaked %s: %s", forbidden, value)
		}
	}
	if !allowed["cover"] || !allowed["voice"] || allowed["unrelated"] {
		t.Fatalf("unexpected allowed resources: %v", allowed)
	}
}

func TestPublicCanvasProjectScrubsSecretsAndRewritesResources(t *testing.T) {
	payload := map[string]any{
		"id": "project-1", "title": "公开画布", "chatSessions": []any{map[string]any{"secret": "chat"}},
		"nodes": []any{map[string]any{
			"id": "node-1", "type": "image", "title": "镜头", "position": map[string]any{"x": 1, "y": 2}, "width": 320, "height": 240,
			"metadata": map[string]any{
				"content": "data:image/png;base64,secret", "storageKey": "resource:resource_123", "prompt": "保留提示词",
				"apiKey": "secret", "taskId": "task-1", "skillSnapshot": map[string]any{"apiKey": "nested-secret", "name": "技能"},
			},
		}},
		"connections": []any{},
	}
	raw, _ := json.Marshal(payload)
	project := &model.CanvasProject{ID: "project-1", Title: "公开画布", PayloadJSON: string(raw)}
	public, resources, err := publicCanvasProject(project, "share-token")
	if err != nil {
		t.Fatal(err)
	}
	encoded, _ := json.Marshal(public)
	text := string(encoded)
	for _, forbidden := range []string{"data:image", "secret", "task-1", `"secret":"chat"`} {
		if strings.Contains(text, forbidden) {
			t.Fatalf("public payload leaked %q: %s", forbidden, text)
		}
	}
	if !strings.Contains(text, "保留提示词") || !strings.Contains(text, "/api/public/canvas-shares/share-token/resources/resource_123/file") {
		t.Fatalf("public payload lost expected data: %s", text)
	}
	if !resources["resource_123"] {
		t.Fatal("referenced resource was not authorized")
	}
}

func TestCanvasResourceIDRejectsInvalidValues(t *testing.T) {
	for _, value := range []string{"resource:", "resource:../secret", "/api/resources/a%2Fb/file", "resource:" + strings.Repeat("a", 81)} {
		if got := assets.ResourceID(value); got != "" {
			t.Fatalf("expected invalid resource id for %q, got %q", value, got)
		}
	}
	if got := assets.ResourceID("/api/resources/abc_123/file"); got != "abc_123" {
		t.Fatalf("unexpected resource id: %q", got)
	}
}

func TestPublicCanvasProjectDropsUnmanagedMediaURL(t *testing.T) {
	payload := `{"id":"p","nodes":[{"id":"n","type":"image","title":"image","position":{"x":0,"y":0},"width":10,"height":10,"metadata":{"content":"https://tracker.example/image.png","prompt":"public prompt"}}],"connections":[]}`
	public, _, err := publicCanvasProject(&model.CanvasProject{ID: "p", PayloadJSON: payload}, "share-token")
	if err != nil {
		t.Fatal(err)
	}
	encoded, _ := json.Marshal(public)
	if strings.Contains(string(encoded), "tracker.example") || !strings.Contains(string(encoded), "public prompt") {
		t.Fatalf("unexpected public payload: %s", encoded)
	}
}

func TestPublicPoseVariationHidesPrivateDraftAndOutputInstructions(t *testing.T) {
	payload := `{"nodes":[
		{"id":"poses","type":"pose-variation","title":"姿势裂变","metadata":{"prompt":"private-parent","storageKey":"resource:private-parent","batchTable":{"poseInputs":[{"storageKey":"resource:private-pose"}]},"generationBatches":[{"inputSnapshot":"private-draft"}]}},
		{"id":"result","type":"image","title":"private-auto-title","metadata":{"batchSourceNodeId":"poses","batchRowId":"pose-variation:1","composerContent":"private-directions","references":["resource:private-ref"],"storageKey":"resource:posed"}},
		{"id":"orphan","type":"image","title":"private-orphan-title","metadata":{"batchSourceNodeId":"deleted","batchOperation":"creative","batchRowId":"pose-variation:2","prompt":"private-instructions","storageKey":"resource:orphan"}}
	]}`
	public, allowed, err := publicCanvasProject(&model.CanvasProject{PayloadJSON: payload}, "share-token")
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(public)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), "private-") || strings.Contains(string(encoded), "batchTable") || strings.Contains(string(encoded), "generationBatches") {
		t.Fatal("姿势分享不应暴露私有设置")
	}
	if len(allowed) != 2 || !allowed["posed"] || !allowed["orphan"] || !strings.Contains(string(encoded), "/api/public/canvas-shares/share-token/resources/posed/file") {
		t.Fatal("只应授权公开结果原件")
	}
}

func TestPublicMultiModelKeepsPrivateDraftAndSourceConfirmationsOutOfOutputs(t *testing.T) {
	payload := `{"nodes":[
		{"id":"models","type":"multi-model","metadata":{"prompt":"private-parent","storageKey":"resource:private-parent","batchTable":{"multiModel":{"garmentId":"private-sku","confirmedInputs":[{"storageKey":"resource:private-portrait"}]}}}},
		{"id":"result","type":"image","title":"private-auto-title","metadata":{"batchSourceNodeId":"models","composerContent":"private-directions","storageKey":"resource:fitted"}},
		{"id":"orphan","type":"image","title":"private-orphan-title","metadata":{"batchSourceNodeId":"deleted","batchOperation":"try_on","batchRowId":"multi-model:2","prompt":"private-instructions","storageKey":"resource:orphan"}}
	]}`
	public, allowed, err := publicCanvasProject(&model.CanvasProject{PayloadJSON: payload}, "share-token")
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(public)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), "private-") || strings.Contains(string(encoded), "confirmedInputs") || len(allowed) != 2 || !allowed["fitted"] || !allowed["orphan"] {
		t.Fatal("一图多模只应公开结果，不应公开素材确认或内部参数")
	}
}

func TestPublicActionVariationKeepsStepBindingsAndDirectionsPrivate(t *testing.T) {
	payload := `{"nodes":[
		{"id":"sequence","type":"action-variation","metadata":{"prompt":"private-steps","storageKey":"resource:private-tool","batchTable":{"actionStepIds":["private-frame"]}}},
		{"id":"frame","type":"image","title":"private-auto-title","metadata":{"batchSourceNodeId":"sequence","composerContent":"private-step","storageKey":"resource:frame"}},
		{"id":"detached","type":"image","title":"private-orphan","metadata":{"batchOperation":"creative","batchRowId":"action-variation:2","prompt":"private-direction","storageKey":"resource:detached"}}
	]}`
	public, allowed, err := publicCanvasProject(&model.CanvasProject{PayloadJSON: payload}, "share-token")
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(public)
	if err != nil || strings.Contains(string(encoded), "private-") || strings.Contains(string(encoded), "actionStepIds") || strings.Count(string(encoded), "动作关键帧") != 2 || len(allowed) != 2 || !allowed["frame"] || !allowed["detached"] {
		t.Fatal("静态动作节点及其已断开结果不得公开原件绑定、私有提示或自动标题")
	}
}

func TestPublicStudioSharesOnlyFinishedResources(t *testing.T) {
	payload := `{"nodes":[
		{"id":"cutout","type":"studio-cutout","metadata":{"storageKey":"resource:private-original","prompt":"private-cutout"}},
		{"id":"outfit","type":"studio-outfit","metadata":{"composerContent":"private-style","batchTable":{"studioInputs":[{"storageKey":"resource:private-item"}],"studioOptions":{"brief":"private-brief","consent":true}}}},
		{"id":"connected","type":"image","title":"private-auto","metadata":{"batchSourceNodeId":"outfit","references":["private-reference"],"storageKey":"resource:look"}},
		{"id":"orphan","type":"image","title":"private-auto","metadata":{"batchRowId":"studio-recast:1","batchOperation":"creative","composerContent":"private-person","storageKey":"resource:portrait"}}
	]}`
	public, allowed, err := publicCanvasProject(&model.CanvasProject{PayloadJSON: payload}, "test-share")
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(public)
	if err != nil || strings.Contains(string(encoded), "private-") || strings.Contains(string(encoded), "studioOptions") || len(allowed) != 2 || !allowed["look"] || !allowed["portrait"] {
		t.Fatal("分享只能公开可见成品，不应泄漏草稿、原件、自动标题、素材授权或额外的资源权限")
	}
}

func TestPublicProductVariationDoesNotPublishExportInputs(t *testing.T) {
	payload := `{"nodes":[{"id":"scene","type":"product-variation","title":"商品裂变","metadata":{"productScenes":["white"],"prompt":"private-note","storageKey":"resource:private-cutout"}}]}`
	public, allowed, err := publicCanvasProject(&model.CanvasProject{PayloadJSON: payload}, "share-token")
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(public)
	if err != nil || strings.Contains(string(encoded), "private-") || strings.Contains(string(encoded), "productScenes") || len(allowed) != 0 {
		t.Fatal("本地换景工具的公开卡不得授予素材访问或公开导出设置")
	}
}

func TestPublicPrintVectorDoesNotPublishOriginalOrOptions(t *testing.T) {
	payload := `{"nodes":[{"id":"trace","type":"print-vector","title":"印花矢量描摹","metadata":{"printVectorDropWhite":true,"prompt":"private-note","storageKey":"resource:private-print"}}]}`
	public, allowed, err := publicCanvasProject(&model.CanvasProject{PayloadJSON: payload}, "share-token")
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(public)
	if err != nil || !strings.Contains(string(encoded), "print-vector") || strings.Contains(string(encoded), "private-") || strings.Contains(string(encoded), "printVectorDropWhite") || len(allowed) != 0 {
		t.Fatal("公开描摹节点只应保留空壳，不得授权读取原件或导出设置")
	}
}

func TestPublicLocalEditDoesNotDiscloseDraftOrOriginal(t *testing.T) {
	payload := `{"nodes":[{"id":"tool","type":"local-edit","metadata":{"storageKey":"resource:private-input","prompt":"private-note","localEditDraft":{"storageKey":"resource:private-ref","regions":[{"protect":true}]}}},{"id":"result","type":"image","title":"private-user-instruction","metadata":{"strictRegionSourceId":"private-source","prompt":"private-direction","storageKey":"resource:finished"}}]}`
	public, allowed, err := publicCanvasProject(&model.CanvasProject{PayloadJSON: payload}, "share-token")
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(public)
	if err != nil || strings.Contains(string(encoded), "private-") || strings.Contains(string(encoded), "localEditDraft") || !strings.Contains(string(encoded), "局部修改结果") || !allowed["finished"] || len(allowed) != 1 {
		t.Fatal("只可公开明确分享的成品，不公开局改原件绑定、提示词、默认结果标题或保护区草稿")
	}
}

func TestPublicPngUtilityDoesNotGrantInputAccess(t *testing.T) {
	for _, kind := range []string{"trim-transparent", "product-palette", "product-white-check", "product-white-matte", "product-square", "detail-slices", "print-tile-proof", "print-mirror", "print-alpha-plate", "print-density-300", "print-color-plates"} {
		payload := `{"nodes":[{"id":"tool","type":"` + kind + `","metadata":{"storageKey":"resource:private-input","prompt":"private-choice"}}]}`
		public, allowed, err := publicCanvasProject(&model.CanvasProject{PayloadJSON: payload}, "sample-share")
		data, marshalErr := json.Marshal(public)
		if err != nil || marshalErr != nil || len(allowed) != 0 || strings.Contains(string(data), "private-") {
			t.Errorf("public %s must not authorize an original", kind)
		}
	}
}

func TestPublicDetailPageShowsOnlyScreenCopyAndPublicResultImages(t *testing.T) {
	payload := `{"nodes":[
		{"id":"suite","type":"product-detail-page","metadata":{"sharedDetailScreens":[{"headline":"private-spoof"}],"prompt":"private-description","batchTable":{"detailSourceKey":"resource:private-source","productLock":"internal-facts","rows":[{"id":"detail-1","cells":{"headline":"实拍展示","extra":"private-cell"},"prompt":"private-direction"},{"id":"detail-1","cells":{"headline":"private-duplicate"}},{"id":"unknown","cells":{"headline":"private-unknown"}},{"id":"detail-5","cells":{"headline":{"bad":"private-object"}}}]},"generationBatches":[{"inputSnapshot":"private-snapshot"}]}},
		{"id":"result","type":"image","metadata":{"batchSourceNodeId":"suite","batchRowId":"detail-1","prompt":"internal-facts","composerContent":"private-direction","references":["resource:private-ref"],"skillSnapshot":{"name":"private-copy"},"storageKey":"resource:result","naturalWidth":750}},
		{"id":"orphan","type":"image","metadata":{"batchSourceNodeId":"deleted-suite","batchOperation":"product","batchRowId":"detail-6","composerContent":"internal-facts","storageKey":"resource:orphan"}},
		{"id":"other","type":"text","metadata":{"prompt":"普通公开提示词"}}
	]}`
	public, allowed, err := publicCanvasProject(&model.CanvasProject{PayloadJSON: payload}, "share-token")
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(public)
	if err != nil {
		t.Fatal(err)
	}
	value := string(encoded)
	for _, expected := range []string{`"sharedDetailScreens":[{"headline":"实拍展示","id":"detail-1"},{"headline":"","id":"detail-5"}]`, "/api/public/canvas-shares/share-token/resources/result/file", `"naturalWidth":750`, "普通公开提示词"} {
		if !strings.Contains(value, expected) {
			t.Errorf("missing public field %q", expected)
		}
	}
	for _, forbidden := range []string{"private-", "internal-facts", "productLock", "detailSourceKey", "batchTable", "generationBatches", "storageKey"} {
		if strings.Contains(value, forbidden) {
			t.Errorf("unexpected private field: %s", forbidden)
		}
	}
	if len(allowed) != 2 || !allowed["result"] || !allowed["orphan"] {
		t.Fatalf("unexpected public resources: %v", allowed)
	}
}

func TestPublicModelTryOnOnlySharesExplicitResult(t *testing.T) {
	payload := `{"nodes":[{"id":"tool","type":"model-try-on","title":"模特换装","metadata":{"tryOnPersonId":"private-id","storageKey":"resource:private-person","prompt":"private-note"}},{"id":"orphan","type":"image","title":"private-auto-title","metadata":{"tryOnNodeId":"deleted","prompt":"private-directions","storageKey":"resource:final"}}]}`
	public, allowed, err := publicCanvasProject(&model.CanvasProject{PayloadJSON: payload}, "share-token")
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(public)
	if err != nil || strings.Contains(string(encoded), "private-") || !strings.Contains(string(encoded), "模特换装结果") || len(allowed) != 1 || !allowed["final"] {
		t.Fatal("公开换装卡只能展示结果图，不能暴露指令、绑定或授予原件访问")
	}
}

func TestPublicObjectTransferOnlySharesExplicitResult(t *testing.T) {
	payload := `{"nodes":[{"id":"tool","type":"object-transfer","title":"万物迁移","metadata":{"transferTargetId":"private-id","transferSubject":"private-object","storageKey":"resource:private-source","prompt":"private-note"}},{"id":"orphan","type":"image","title":"private-auto-title","metadata":{"transferNodeId":"deleted","prompt":"private-placement","storageKey":"resource:final"}}]}`
	public, allowed, err := publicCanvasProject(&model.CanvasProject{PayloadJSON: payload}, "share-token")
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(public)
	if err != nil || strings.Contains(string(encoded), "private-") || !strings.Contains(string(encoded), "万物迁移结果") || len(allowed) != 1 || !allowed["final"] {
		t.Fatal("迁移工具或孤立的结果公开了私有绑定、自动标题或原件")
	}
}

func TestPublicCanvasHidesPromptsOfMarkedAndLegacyFunctionResults(t *testing.T) {
	payload := `{"nodes":[
		{"id":"table","type":"batch-table","metadata":{"batchTable":{"globalPrompt":"private-table"}}},
		{"id":"group","type":"image","title":"private-group-title","metadata":{"batchSourceNodeId":"table","batchRowId":"row-1","batchChildIds":["legacy-child","ordinary"],"prompt":"private-group-prompt","storageKey":"resource:group"}},
		{"id":"legacy-child","type":"image","title":"private-child-title","metadata":{"batchRootId":"group","composerContent":"private-child-prompt","storageKey":"resource:child","naturalWidth":640}},
		{"id":"marked","type":"image","title":"private-auto-title","metadata":{"functionResultKind":"local-edit","prompt":"private-local-prompt","storageKey":"resource:marked"}},
		{"id":"named","type":"image","title":"公开成品名称","metadata":{"functionResultKind":"print-extraction","manualTitle":true,"prompt":"private-print-prompt","storageKey":"resource:named"}},
		{"id":"ordinary","type":"image","title":"普通图片","metadata":{"batchRootId":"other","prompt":"普通公开提示词","storageKey":"resource:ordinary"}}
	]}`
	public, allowed, err := publicCanvasProject(&model.CanvasProject{PayloadJSON: payload}, "share-token")
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(public)
	if err != nil {
		t.Fatal(err)
	}
	value := string(encoded)
	if strings.Contains(value, "private-") {
		t.Fatal("功能结果的私有提示词或自动名称进入了公开项目")
	}
	for _, expected := range []string{"功能节点结果", "局部修改结果", "公开成品名称", "普通公开提示词", `"naturalWidth":640`} {
		if !strings.Contains(value, expected) {
			t.Errorf("missing public field %q", expected)
		}
	}
	for _, id := range []string{"group", "child", "marked", "named", "ordinary"} {
		if !allowed[id] || !strings.Contains(value, "/api/public/canvas-shares/share-token/resources/"+id+"/file") {
			t.Errorf("missing public resource %q", id)
		}
	}
}

func TestBuildDiscoverSnapshotRejectsPrevisScenesUntilTheyCanBeRemapped(t *testing.T) {
	project := &model.CanvasProject{ID: "previs-project", PayloadJSON: `{"id":"previs-project","nodes":[],"connections":[],"previsScenes":[{"id":"scene-1"}]}`}
	if _, _, _, err := BuildDiscoverSnapshot(project); err == nil || !strings.Contains(err.Error(), "预演场景") {
		t.Fatalf("expected previs scene rejection, got %v", err)
	}
}

package app

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"io"
	"os"
	"strings"

	"yingce/backend/internal/model"
)

const strictRegionEdit = "region-strict"
const cropRegionEdit = "region-crop"
const strictRegionPixels = 8 << 20
const strictRegionBytes = 40 << 20

var strictRegionAdmission = make(chan struct{}, 2)

func wantsStrictRegion(input map[string]any) bool {
	metadata, _ := input["metadata"].(map[string]any)
	return metadataString(metadata, "edit") == strictRegionEdit
}

// Both operations deliver a locally composed PNG. Only region-strict sends the provider a mask.
func composesRegion(metadata map[string]any) bool {
	edit := metadataString(metadata, "edit")
	return edit == strictRegionEdit || edit == cropRegionEdit
}

func validateObjectTransferIntent(metadata map[string]any) error {
	marked, hasTransfer := metadata["objectTransfer"]
	consent, hasConsent := metadata["transferRightsConfirmed"]
	if !hasTransfer && !hasConsent {
		return nil
	}
	_, tryOn := metadata["modelTryOn"]
	_, tryOnConsent := metadata["tryOnRightsConfirmed"]
	if marked != true || consent != true || tryOn || tryOnConsent || metadataString(metadata, "edit") != strictRegionEdit {
		return BadAuthRequest("万物迁移须独立确认两张原图的使用权，只支持严格局改")
	}
	return nil
}

// A strict edit uses immutable, owned resources in the same (already oriented)
// pixel grid as the selection. Never hydrate an external URL or a preview.
type strictRegionInputs struct {
	original, mask *image.NRGBA
	window         *regionWindow // nil for existing full-grid tasks and two-image workflows
}

func strictPNG(r io.Reader) (*image.NRGBA, error) {
	return strictPNGWithLimit(r, strictRegionPixels)
}

func strictPNGWithLimit(r io.Reader, pixels int) (*image.NRGBA, error) {
	data, err := io.ReadAll(io.LimitReader(r, strictRegionBytes+1))
	if err != nil {
		return nil, err
	}
	c, err := png.DecodeConfig(bytes.NewReader(data))
	if err != nil || len(data) > strictRegionBytes || c.Height < 1 || c.Width > pixels/c.Height || data[24] > 8 {
		return nil, fmt.Errorf("严格局改只接受最多 %d 像素、40 MiB 的 8 位以内 PNG", pixels)
	}
	// Refuse animation or EXIF orientation rather than assuming the browser and
	// provider displayed the encoded pixel order. The UI can normalize to PNG.
	for p := 8; p+12 <= len(data); {
		n := int64(binary.BigEndian.Uint32(data[p:]))
		if n > int64(len(data)-p-12) {
			return nil, errors.New("PNG 数据不完整")
		}
		switch string(data[p+4 : p+8]) {
		case "eXIf", "acTL":
			return nil, errors.New("请先将有方向标记或多帧的图片导出为静态 PNG")
		case "iCCP", "gAMA", "cHRM", "cICP", "mDCV", "cLLI":
			// image/png decodes samples but does not transform color spaces. Do
			// not strip a profile from protected pixels or mix two sample spaces.
			return nil, errors.New("严格局改不转换嵌入色彩配置；请先转换为标准 sRGB 静态 PNG，并移除 ICC、gamma、色度或 HDR 标记")
		}
		p += int(n) + 12
	}
	im, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	if nrgba, ok := im.(*image.NRGBA); ok {
		return nrgba, nil
	}
	out := image.NewNRGBA(im.Bounds())
	if pal, ok := im.(*image.Paletted); ok {
		// Going through premultiplied RGBA loses invisible RGB in indexed PNGs.
		for y := 0; y < c.Height; y++ {
			for x := 0; x < c.Width; x++ {
				out.SetNRGBA(x, y, color.NRGBAModel.Convert(pal.At(x, y)).(color.NRGBA))
			}
		}
	} else {
		draw.Draw(out, out.Bounds(), im, im.Bounds().Min, draw.Src)
	}
	return out, nil
}

func (s *Service) ownedRegionImage(userID string, media providerMedia) (*model.Resource, error) {
	id, ok := strings.CutPrefix(media.StorageKey, "resource:")
	if !ok || id == "" || media.URL != "" || media.DataURL != "" || media.SourceResourceID != "" {
		return nil, BadAuthRequest("严格局改需要已上传的原图和蒙版")
	}
	r, err := s.repo.ResourceForUser(userID, id)
	if err != nil || r.Status != model.ResourceStatusReady || r.Kind != "image" || r.Size > strictRegionBytes {
		return nil, BadAuthRequest("局改素材不存在、不是就绪图片或超出限制")
	}
	return r, nil
}

func (s *Service) strictRegionResource(userID string, media providerMedia, pixelLimit int) (*image.NRGBA, error) {
	r, err := s.ownedRegionImage(userID, media)
	if err != nil {
		return nil, err
	}
	f, err := s.openResourceRange(userID, r, "")
	if err != nil {
		return nil, err
	}
	defer f.Body.Close()
	return strictPNGWithLimit(f.Body, pixelLimit)
}

func (s *Service) loadStrictRegionInputs(userID string, input canvasGenerationInput) (*strictRegionInputs, error) {
	if input.Mode != "image" || input.Mask == nil || len(input.ReferenceImages) == 0 {
		return nil, BadAuthRequest("严格局改缺少原图或蒙版")
	}
	if err := validateObjectTransferIntent(input.Metadata); err != nil {
		return nil, err
	}
	transfer := input.Metadata["objectTransfer"] == true
	if marked, ok := input.Metadata["modelTryOn"]; ok {
		if marked != true || input.Metadata["tryOnRightsConfirmed"] != true || metadataString(input.Metadata, "edit") != strictRegionEdit || len(input.ReferenceImages) != 2 {
			return nil, BadAuthRequest("模特换装须确认两张原件的使用权，仅支持严格局改")
		}
	}
	if transfer || input.Metadata["modelTryOn"] == true {
		if len(input.ReferenceImages) != 2 {
			return nil, BadAuthRequest("需要目标底图和来源图两张原件")
		}
		target, source := input.ReferenceImages[0], input.ReferenceImages[1]
		if transfer && (target.Name != "original.png" || source.Name != "transfer-source" || input.Mask.Name != "mask.png") {
			return nil, BadAuthRequest("迁移图序不符：图 1 是目标底图，图 2 是来源图，另附蒙版")
		}
		if target.ID == "" || source.ID == "" || target.ID == source.ID || target.StorageKey == source.StorageKey || target.StorageKey == input.Mask.StorageKey || source.StorageKey == input.Mask.StorageKey {
			return nil, BadAuthRequest("两张原件与蒙版必须分别提供")
		}
		if _, err := s.ownedRegionImage(userID, source); err != nil {
			return nil, err
		}
	}
	_, cropped := input.Metadata["regionCrop"]
	if metadataString(input.Metadata, "edit") == cropRegionEdit && !cropped {
		return nil, BadAuthRequest("裁片重绘必须提供选区裁片，不接受整图")
	}
	limit := strictRegionPixels
	if cropped {
		if !composesRegion(input.Metadata) || transfer || input.Metadata["modelTryOn"] != nil || len(input.ReferenceImages) != 1 || len(input.ReferenceVideos)+len(input.ReferenceAudios) != 0 || input.Mask.StorageKey == input.ReferenceImages[0].StorageKey {
			return nil, BadAuthRequest("选区裁片只接受单张局改原件和独立蒙版")
		}
		limit = regionOriginalPixels
	}
	source, err := s.strictRegionResource(userID, input.ReferenceImages[0], limit)
	if err != nil {
		return nil, err
	}
	window, err := strictRegionWindow(source.Rect, input)
	if err != nil {
		return nil, err
	}
	mask, err := s.strictRegionResource(userID, *input.Mask, strictRegionPixels)
	if err != nil {
		return nil, err
	}
	expected := source.Rect.Size()
	if window != nil {
		expected = window.crop.Size()
	}
	if expected != mask.Rect.Size() {
		return nil, BadAuthRequest("原图或选区裁片与蒙版的像素尺寸不一致")
	}
	editable := 0
	for i := 3; i < len(mask.Pix); i += 4 {
		switch mask.Pix[i] {
		case 0:
			editable++
		case 255:
		default:
			return nil, BadAuthRequest("严格局改需要明确的二值蒙版")
		}
	}
	if editable == 0 || (window == nil && editable == len(mask.Pix)/4) {
		return nil, BadAuthRequest("选区不能为空或覆盖整张图")
	}
	return &strictRegionInputs{original: source, mask: mask, window: window}, nil
}

func (s *Service) storedMediaTaskInput(task *model.Task) (canvasGenerationInput, error) {
	var input canvasGenerationInput
	raw, err := s.decryptTaskInputJSON(task.InputJSON)
	if err != nil {
		return input, err
	}
	err = json.Unmarshal([]byte(raw), &input)
	return input, err
}

// Public upload identities and ordinary task keys are hex digests. A reserved
// prefix means a retry can only reuse a resource written after composition.
func strictRegionUploadKey(taskID string) *string {
	digest := *mediaUploadKey(taskID, 0)
	key := "region:" + digest[:57]
	return &key
}

func (s *Service) composeStrictRegionFile(path string, inputs *strictRegionInputs) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	candidate, err := strictPNG(f)
	f.Close()
	if err != nil {
		return "", err
	}
	limit := strictRegionPixels
	if w := inputs.window; w != nil {
		if candidate.Rect != w.frame {
			return "", errors.New("候选尺寸与提交的选区画幅不符，未发布成品")
		}
		w.merge(inputs.original, inputs.mask, candidate)
		candidate = inputs.original
		limit = regionOriginalPixels
	} else if candidate.Rect != inputs.original.Rect {
		return "", errors.New("候选图未按原图尺寸返回，未保存整图重绘")
	} else {
		for i := 0; i < len(candidate.Pix); i += 4 {
			if inputs.mask.Pix[i+3] != 0 {
				copy(candidate.Pix[i:i+4], inputs.original.Pix[i:i+4])
			}
		}
	}
	var out bytes.Buffer
	if err := png.Encode(&out, candidate); err != nil {
		return "", err
	}
	decoded, err := strictPNGWithLimit(bytes.NewReader(out.Bytes()), limit)
	if err != nil {
		return "", err
	}
	if !bytes.Equal(decoded.Pix, candidate.Pix) {
		return "", errors.New("局改成品 PNG 像素校验失败")
	}
	return s.stageInlineMedia(out.Bytes())
}

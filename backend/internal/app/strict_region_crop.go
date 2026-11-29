package app

import (
	"bytes"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/png"

	"yingce/backend/internal/model"
)

const regionOriginalPixels = 12_000_000

// Shared by admission and the public picker. This is a file transport contract, not mask verification.
func supportsCropRedraw(cm *model.ChannelModel, profile *ModelCapabilityConfig, channelTransport *ReferenceMediaTransport) bool {
	if cm.Protocol != model.ChannelInterfaceOpenAIImage || cm.ProtocolRelease == "" || profile == nil || profile.Image == nil || profile.Image.References.MaxImages < 1 || resolveReferenceMediaTransport(channelTransport, profile.MediaTransport).Image != "" {
		return false
	}
	p := profile.Image
	if !imageSizePixelOutbound(p, string(cm.Protocol)) || imageSizePresetReadyError(p, string(cm.Protocol)) != nil {
		return false
	}
	if p.Size.AllowCustom {
		return true
	}
	for _, value := range p.Size.Values {
		if _, ok := regionPixelFrame(value); ok {
			return true
		}
	}
	for _, preset := range activeImageSizePresets(p) {
		if _, ok := regionPixelFrame(preset.Size); ok && containsCapabilityString(p.Size.Values, preset.Ratio) {
			return true
		}
	}
	return false
}

// Directory and task admission must agree on the actual pinned adapter and effective image transport.
func (s *Service) regionEditModes(cm *model.ChannelModel, p *ModelCapabilityConfig, getTransport func() (*ReferenceMediaTransport, error)) (strict, crop bool, err error) {
	if p == nil || p.Image == nil || cm.ProtocolRelease == "" || !p.Image.References.StrictRegionVerified && cm.Protocol != model.ChannelInterfaceOpenAIImage {
		return false, false, nil
	}
	release, err := selectModelRelease(s.protocolRegistry(), string(cm.Protocol), cm.ProtocolRelease, false)
	if err != nil {
		return false, false, err
	}
	a, ok := release.Registry.Resolve(string(cm.Protocol))
	if !ok || a.Metadata().Execution != "declarative" || a.Metadata().RequiresPublicMediaURLs {
		return false, false, nil
	}
	parent, err := getTransport()
	if err != nil {
		return false, false, err
	}
	mode := resolveReferenceMediaTransport(parent, p.MediaTransport).Image
	// OpenAI edits use multipart. An explicit JSON transfer override cannot be used on that path.
	strict = p.Image.References.StrictRegionVerified && mode != "url" && (mode == "" || cm.Protocol != model.ChannelInterfaceOpenAIImage)
	return strict, supportsCropRedraw(cm, p, parent), nil
}

func regionPixelFrame(size string) (videoDimensions, bool) {
	d, ok := videoPixelDimensions(size)
	return d, ok && d.width <= strictRegionPixels/d.height && fmt.Sprintf("%dx%d", d.width, d.height) == size
}

// crop is in original coordinates. content is the fitted crop inside the provider frame.
// Recompute both from the persisted task on recovery, not from the browser or the candidate.
type regionWindow struct{ crop, content, frame image.Rectangle }

func strictRegionWindow(original image.Rectangle, input canvasGenerationInput) (*regionWindow, error) {
	raw, ok := input.Metadata["regionCrop"]
	if !ok {
		return nil, nil
	}
	var fields map[string]*int
	b, err := json.Marshal(raw)
	if err != nil || json.Unmarshal(b, &fields) != nil || len(fields) != 4 || fields["x"] == nil || fields["y"] == nil || fields["width"] == nil || fields["height"] == nil {
		return nil, BadAuthRequest("选区裁片需要原图内的整数坐标和宽高")
	}
	x, y, w, h := *fields["x"], *fields["y"], *fields["width"], *fields["height"]
	if x < 0 || y < 0 || w < 1 || h < 1 || w > strictRegionPixels/h || x > original.Dx()-w || y > original.Dy()-h || w == original.Dx() && h == original.Dy() {
		return nil, BadAuthRequest("选区裁片必须小于整图、位于原图内且不超过 8388608 像素")
	}
	// Admission already resolved declared pixel presets. Never guess pixels from a bare ratio.
	d, ok := regionPixelFrame(input.Config.Size)
	if !ok {
		return nil, BadAuthRequest("请在生成设置选择明确的模型输出尺寸，最多 8388608 像素；不能使用自动尺寸")
	}
	fw, fh := int(d.width), int(d.height)
	// Positive integer round-to-nearest; the same integer content rectangle is used in both directions.
	cw, ch := fw, fh
	if int64(fw)*int64(h) < int64(fh)*int64(w) {
		ch = int((int64(fw)*int64(h) + int64(w)/2) / int64(w))
	} else {
		cw = int((int64(fh)*int64(w) + int64(h)/2) / int64(h))
	}
	if cw == 0 || ch == 0 {
		return nil, BadAuthRequest("裁片与生成尺寸比例差距过大，请更换画幅")
	}
	left, top := (fw-cw)/2, (fh-ch)/2
	return &regionWindow{image.Rect(x, y, x+w, y+h), image.Rect(left, top, left+cw, top+ch), image.Rect(0, 0, fw, fh)}, nil
}

// Sample at pixel centers. Nearest-neighbor keeps a binary mask binary in either direction.
func regionSample(offset, from, to int) int {
	return int((2*int64(offset) + 1) * int64(to) / (2 * int64(from)))
}

func (w *regionWindow) merge(original, mask, candidate *image.NRGBA) {
	// Measure in original pixels, never in the provider's fitted frame. Only the
	// delivered crop is feathered; the submitted mask remains strictly binary.
	side := min(w.crop.Dx(), w.crop.Dy())
	radius := min(regionMaxFeather, side/4, max(2, side/24))
	var weights []byte
	if radius > 0 {
		weights = regionEdgeDistances(mask, w.crop, original.Rect, radius)
		regionInnerWeights(weights, w.crop.Dx(), w.crop.Dy(), radius)
	}
	for y := 0; y < w.crop.Dy(); y++ {
		sy := w.content.Min.Y + regionSample(y, w.crop.Dy(), w.content.Dy())
		for x := 0; x < w.crop.Dx(); x++ {
			if mask.NRGBAAt(x, y).A != 0 {
				continue
			}
			sx := w.content.Min.X + regionSample(x, w.crop.Dx(), w.content.Dx())
			dx, dy := w.crop.Min.X+x, w.crop.Min.Y+y
			c := candidate.NRGBAAt(sx, sy)
			if weights != nil {
				weight := weights[y*w.crop.Dx()+x]
				if weight == 0 {
					continue
				}
				if weight < 255 {
					c = blendRegionPixel(original.NRGBAAt(dx, dy), c, int(weight))
				}
			}
			original.SetNRGBA(dx, dy, c)
		}
	}
}

// Fresh submissions and outbound requests need an actual crop unless they use a
// validated two-image workflow. Recovery of a previously received candidate is local only.
func (s *Service) loadStrictRegionForSubmission(userID string, input canvasGenerationInput) (*strictRegionInputs, error) {
	if _, cropped := input.Metadata["regionCrop"]; !cropped {
		if input.Metadata["modelTryOn"] != true && input.Metadata["objectTransfer"] != true {
			return nil, BadAuthRequest("单图严格局改缺少选区裁片，请重新框选；不会发送整张原图")
		}
		if len(input.ReferenceVideos)+len(input.ReferenceAudios) != 0 {
			return nil, BadAuthRequest("双图严格局改只接受两张图片和一张蒙版")
		}
	}
	return s.loadStrictRegionInputs(userID, input)
}

func (s *Service) validateStrictRegionAdmission(userID string, input canvasGenerationInput, profile *ImageCapabilityConfig) error {
	select {
	case strictRegionAdmission <- struct{}{}:
		defer func() { <-strictRegionAdmission }()
	default:
		return BadAuthRequest("局改素材校验繁忙，请稍后重试")
	}
	region, err := s.loadStrictRegionForSubmission(userID, input)
	if err != nil {
		return BadAuthRequest(err.Error())
	}
	if region.window != nil {
		if !imageSizePixelOutbound(profile, input.Config.InterfaceType) {
			return BadAuthRequest("严格裁片需要可发送固定像素尺寸的型号")
		}
		_, _, err = region.encodeCrop(profile.References.MaxImageBytes, metadataString(input.Metadata, "edit") == strictRegionEdit)
	}
	return err
}

// Admission measures the same PNG files as dispatch without persisting or base64-encoding them.
func (region *strictRegionInputs) encodeCrop(maxBytes int64, sendMask bool) ([]byte, []byte, error) {
	w := region.window
	base := image.NewNRGBA(w.frame)
	var mask *image.NRGBA
	if sendMask {
		mask = image.NewNRGBA(w.frame)
		draw.Draw(mask, w.frame, image.Black, image.Point{}, draw.Src)
	}
	draw.Draw(base, w.frame, image.NewUniform(color.Gray{Y: 128}), image.Point{}, draw.Src)
	editable := false
	for y := 0; y < w.content.Dy(); y++ {
		sy := regionSample(y, w.content.Dy(), w.crop.Dy())
		for x := 0; x < w.content.Dx(); x++ {
			sx := regionSample(x, w.content.Dx(), w.crop.Dx())
			dx, dy := w.content.Min.X+x, w.content.Min.Y+y
			base.SetNRGBA(dx, dy, region.original.NRGBAAt(w.crop.Min.X+sx, w.crop.Min.Y+sy))
			a := region.mask.NRGBAAt(sx, sy).A
			editable = editable || a == 0
			if mask != nil {
				mask.SetNRGBA(dx, dy, color.NRGBA{A: a})
			}
		}
	}
	if !editable {
		return nil, nil, BadAuthRequest("所选画幅缩放后已没有可编辑像素，请增大选区或输出尺寸")
	}
	encode := func(im *image.NRGBA) ([]byte, error) {
		var b bytes.Buffer
		if err := png.Encode(&b, im); err != nil {
			return nil, err
		}
		if maxBytes > 0 && int64(b.Len()) > maxBytes {
			return nil, BadAuthRequest("裁片或蒙版超过型号单图字节限制，请减小输出尺寸")
		}
		return b.Bytes(), nil
	}
	source, err := encode(base)
	if err != nil || mask == nil {
		return source, nil, err
	}
	b, err := encode(mask)
	return source, b, err
}

// Replace both references before signing/hydration, only in the worker's in-memory input.
func (s *Service) prepareStrictRegionCrop(userID string, input *canvasGenerationInput) error {
	region, err := s.loadStrictRegionInputs(userID, *input)
	if err != nil {
		return err
	}
	if region.window == nil || input.ImageCapability == nil || !imageSizePixelOutbound(input.ImageCapability, input.Config.InterfaceType) {
		return BadAuthRequest("缺少裁片或可发送固定像素尺寸的型号")
	}
	source, mask, err := region.encodeCrop(input.ImageCapability.References.MaxImageBytes, metadataString(input.Metadata, "edit") == strictRegionEdit)
	if err != nil {
		return err
	}
	media := func(name string, b []byte) providerMedia {
		return providerMedia{Name: name, Type: "image/png", DataURL: dataURL("image/png", b), Width: region.window.frame.Dx(), Height: region.window.frame.Dy(), Bytes: int64(len(b))}
	}
	input.ReferenceImages, input.Mask = []providerMedia{media("crop.png", source)}, nil
	if mask != nil {
		m := media("mask.png", mask)
		input.Mask = &m
	}
	return nil
}

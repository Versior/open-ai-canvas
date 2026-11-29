package app

import (
	"image"
	"image/color"
	"image/draw"
	"testing"
)

func TestRegionCropSoftensOnlyInsideTheActualMask(t *testing.T) {
	base := image.NewNRGBA(image.Rect(0, 0, 320, 256))
	crop := image.Rect(24, 16, 320, 240) // The right side is also the edge of the photo.
	mask := image.NewNRGBA(crop.Sub(crop.Min))
	candidate := image.NewNRGBA(mask.Rect)
	wall, replacement := color.NRGBA{R: 100, G: 110, B: 120, A: 255}, color.NRGBA{R: 220, G: 190, B: 160, A: 255}
	fabric, hand, dot := image.Rect(52, 45, 320, 208), image.Rect(60, 90, 160, 125), image.Pt(68, 223)
	draw.Draw(base, base.Rect, image.NewUniform(wall), image.Point{}, draw.Src)
	draw.Draw(candidate, candidate.Rect, image.NewUniform(replacement), image.Point{}, draw.Src)
	for y := crop.Min.Y; y < crop.Max.Y; y++ {
		for x := crop.Min.X; x < crop.Max.X; x++ {
			p := image.Pt(x, y)
			if (!p.In(fabric) || p.In(hand)) && p != dot {
				mask.SetNRGBA(x-crop.Min.X, y-crop.Min.Y, color.NRGBA{A: 255})
			}
		}
	}
	base.SetNRGBA(148, 103, color.NRGBA{R: 23, G: 87}) // Hidden RGB in the protection hole.
	before := append([]byte(nil), base.Pix...)
	w := regionWindow{crop: crop, content: mask.Rect, frame: mask.Rect}
	w.merge(base, mask, candidate)
	for y := 0; y < base.Rect.Dy(); y++ {
		for x := 0; x < base.Rect.Dx(); x++ {
			p := image.Pt(x, y)
			i := base.PixOffset(x, y)
			if (!p.In(fabric) || p.In(hand)) && p != dot && [4]byte(base.Pix[i:i+4]) != [4]byte(before[i:i+4]) {
				t.Fatalf("protected pixel changed at %v", p)
			}
		}
	}
	for _, p := range []image.Point{{220, 45}, {52, 72}, {220, 207}, {59, 94}, {160, 96}, {150, 89}, {150, 125}, {59, 89}, {52, 45}} {
		if got := base.NRGBAAt(p.X, p.Y); got != wall {
			t.Fatalf("hard seam on editable side at %v: got %v, want original %v", p, got, wall)
		}
	}
	last, partial := wall.R, 0
	for y := 46; y < 68; y++ {
		r := base.NRGBAAt(220, y).R
		if r < last || int(r)-int(last) > 40 {
			t.Fatalf("abrupt transition at %d: %d -> %d", y, last, r)
		}
		if r > wall.R && r < replacement.R {
			partial++
		}
		last = r
	}
	if partial < 3 || last != replacement.R || base.NRGBAAt(319, 150) != replacement || base.NRGBAAt(dot.X, dot.Y) != replacement {
		t.Fatal("lost the edited core, the image edge or a separate one-pixel edit")
	}
}

func TestRegionCropTransitionDoesNotRevealHiddenRGB(t *testing.T) {
	for _, reverse := range []bool{false, true} {
		base := image.NewNRGBA(image.Rect(0, 0, 200, 200))
		mask, candidate := image.NewNRGBA(base.Rect), image.NewNRGBA(base.Rect)
		visible, hidden := color.NRGBA{G: 140, A: 255}, color.NRGBA{R: 250, B: 231}
		a, b := hidden, visible
		if reverse {
			a, b = b, a
		}
		for i := 0; i < len(base.Pix); i += 4 {
			x, y := (i/4)%200, (i/4)/200
			base.SetNRGBA(x, y, a)
			candidate.SetNRGBA(x, y, b)
			if x < 30 {
				mask.Pix[i+3] = 255
			}
		}
		w := regionWindow{crop: base.Rect, content: base.Rect, frame: base.Rect}
		w.merge(base, mask, candidate)
		if base.NRGBAAt(29, 100) != a || base.NRGBAAt(150, 100) != b {
			t.Fatal("changed source or core")
		}
		partial := 0
		for x := 30; x < 50; x++ {
			p := base.NRGBAAt(x, 100)
			if p.A == 0 || p.A == 255 {
				continue
			}
			partial++
			if p.R != 0 || p.G != visible.G || p.B != 0 {
				t.Fatalf("hidden RGB bled into a visible pixel: %v", p)
			}
		}
		if partial < 2 {
			t.Fatal("alpha jumped at the selection boundary")
		}
	}
}

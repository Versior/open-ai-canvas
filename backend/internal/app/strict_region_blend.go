package app

import (
	"image"
	"image/color"
)

const regionMaxFeather = 32

// Two passes over the actual binary mask give the (capped) chessboard distance
// to any protected pixel, including holes. A photo edge has no outside neighbour.
func regionEdgeDistances(mask *image.NRGBA, crop, photo image.Rectangle, radius int) []byte {
	w, h := crop.Dx(), crop.Dy()
	full := byte(radius + 1)
	d := make([]byte, w*h)
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			if mask.NRGBAAt(x, y).A != 0 {
				continue
			}
			i := y*w + x
			v := full
			if x == 0 && crop.Min.X > photo.Min.X || y == 0 && crop.Min.Y > photo.Min.Y || x == w-1 && crop.Max.X < photo.Max.X || y == h-1 && crop.Max.Y < photo.Max.Y {
				v = 1
			}
			if x > 0 {
				v = min(v, d[i-1]+1)
			}
			if y > 0 {
				v = min(v, d[i-w]+1)
				if x > 0 {
					v = min(v, d[i-w-1]+1)
				}
				if x+1 < w {
					v = min(v, d[i-w+1]+1)
				}
			}
			d[i] = v
		}
	}
	for y := h - 1; y >= 0; y-- {
		for x := w - 1; x >= 0; x-- {
			i := y*w + x
			v := d[i]
			if v <= 1 {
				continue
			}
			if x+1 < w {
				v = min(v, d[i+1]+1)
			}
			if y+1 < h {
				v = min(v, d[i+w]+1)
				if x > 0 {
					v = min(v, d[i+w-1]+1)
				}
				if x+1 < w {
					v = min(v, d[i+w+1]+1)
				}
			}
			d[i] = v
		}
	}
	return d
}

// A thin disconnected edit needs a usable core even if it shares a big crop.
// Limit its feather to a quarter of its shortest editable run. Runs end at
// protection holes as well, so a narrow gap does not erase or expose the hole.
func regionInnerWeights(d []byte, w, h, radius int) {
	var lut [regionMaxFeather + 1][regionMaxFeather + 2]byte
	for r := 0; r <= radius; r++ {
		for i := 1; i <= radius+1; i++ {
			lut[r][i] = 255
			if i <= r {
				t := float64(i-1) / float64(r)
				lut[r][i] = byte(255*t*t*(3-2*t) + 0.5)
			}
		}
	}
	yEnd := make([]int, w)
	yRadius := make([]byte, w)
	for y := 0; y < h; y++ {
		for x, end, xr := 0, 0, 0; x < w; x++ {
			i := y*w + x
			if d[i] == 0 {
				continue
			}
			if x >= end {
				end = x + 1
				for end < w && d[y*w+end] != 0 {
					end++
				}
				xr = min(radius, (end-x)/4)
			}
			if y >= yEnd[x] {
				stop := y + 1
				for stop < h && d[stop*w+x] != 0 {
					stop++
				}
				yEnd[x], yRadius[x] = stop, byte(min(radius, (stop-y)/4))
			}
			d[i] = lut[min(xr, int(yRadius[x]))][d[i]]
		}
	}
}

// Interpolate coverage and premultiplied colour together, then return straight
// PNG samples. Hidden RGB must never leak into a partially visible transition.
func blendRegionPixel(a, b color.NRGBA, weight int) color.NRGBA {
	wa, wb := (255-weight)*int(a.A), weight*int(b.A)
	sum := wa + wb
	if sum == 0 {
		return a
	}
	channel := func(x, y uint8) uint8 { return uint8((wa*int(x) + wb*int(y) + sum/2) / sum) }
	return color.NRGBA{R: channel(a.R, b.R), G: channel(a.G, b.G), B: channel(a.B, b.B), A: uint8((sum + 127) / 255)}
}

package assets

import (
	"bytes"
	"image/png"
	"testing"
)

func TestIconPNG(t *testing.T) {
	for _, dark := range []bool{false, true} {
		for _, active := range []bool{false, true} {
			for _, want := range []int{32, 64, 128} {
				raw := IconPNG(dark, active, want)
				if len(raw) == 0 {
					t.Fatalf("IconPNG(%v, %v, %d) вернул пустой результат", dark, active, want)
				}
				cfg, err := png.DecodeConfig(bytes.NewReader(raw))
				if err != nil {
					t.Fatalf("IconPNG(%v, %v, %d): невалидный PNG: %v", dark, active, want, err)
				}
				if cfg.Width != want || cfg.Height != want {
					t.Fatalf("IconPNG(%v, %v, %d): получили %dx%d", dark, active, want, cfg.Width, cfg.Height)
				}
			}
		}
	}
}

package assets

import (
	"bytes"
	_ "embed"
	"encoding/binary"
)

// Логотип: квадрат «fk». Белый квадрат — для тёмной темы, чёрный — для светлой;
// «paused» — приглушённый, когда подмена не работает (пауза, нет патча).

//go:embed icon_white.ico
var iconWhite []byte

//go:embed icon_white_paused.ico
var iconWhitePaused []byte

//go:embed icon_black.ico
var iconBlack []byte

//go:embed icon_black_paused.ico
var iconBlackPaused []byte

// Icon возвращает .ico логотипа под тему (dark — тёмная) и состояние подмены.
func Icon(dark, active bool) []byte {
	switch {
	case dark && active:
		return iconWhite
	case dark:
		return iconWhitePaused
	case active:
		return iconBlack
	default:
		return iconBlackPaused
	}
}

var pngSig = []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}

// IconPNG извлекает PNG-кадр ближайшего размера (не меньше preferSize, иначе наибольший)
// из встроенного .ico. Используется на Linux для трея (D-Bus SNI), уведомлений и иконки окна.
func IconPNG(dark, active bool, preferSize int) []byte {
	ico := Icon(dark, active)
	if len(ico) < 6 {
		return nil
	}
	count := int(binary.LittleEndian.Uint16(ico[4:6]))
	var best, largest []byte
	bestSize, largestSize := 0, 0
	for i := 0; i < count; i++ {
		off := 6 + i*16
		if off+16 > len(ico) {
			break
		}
		w := int(ico[off])
		if w == 0 {
			w = 256
		}
		size := int(binary.LittleEndian.Uint32(ico[off+8 : off+12]))
		imgOff := int(binary.LittleEndian.Uint32(ico[off+12 : off+16]))
		if imgOff < 0 || size <= len(pngSig) || imgOff+size > len(ico) {
			continue
		}
		frame := ico[imgOff : imgOff+size]
		if !bytes.HasPrefix(frame, pngSig) {
			continue
		}
		if w >= preferSize && (best == nil || w < bestSize) {
			best, bestSize = frame, w
		}
		if w > largestSize {
			largest, largestSize = frame, w
		}
	}
	if best != nil {
		return best
	}
	return largest
}

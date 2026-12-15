//go:build linux

package app

import (
	"github.com/S4YN3X/F_ckCensor/internal/asarpatch"
	"github.com/S4YN3X/F_ckCensor/internal/ym"
)

const killBeforePatch = false

func patchWriteFunc(files []asarpatch.FileWrite) error {
	out := make([]ym.WritePatchFile, len(files))
	for i, f := range files {
		out[i] = ym.WritePatchFile{Path: f.Path, Data: f.Data}
	}
	return ym.WriteFiles(out)
}

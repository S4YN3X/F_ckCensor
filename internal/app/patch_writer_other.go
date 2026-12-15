//go:build !linux

package app

import "github.com/S4YN3X/F_ckCensor/internal/asarpatch"

const killBeforePatch = true

var patchWriteFunc asarpatch.WriteFilesFunc

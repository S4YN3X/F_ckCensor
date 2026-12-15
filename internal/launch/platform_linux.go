//go:build linux

package launch

import (
	"fmt"
	"os"
	"slices"

	"github.com/S4YN3X/F_ckCensor/internal/ui"
	"github.com/S4YN3X/F_ckCensor/internal/ym"
)

// windowProcess обрабатывает служебные режимы запуска на Linux:
//   - --apply-asar <src> <dst> [...]: вызывается через pkexec для атомарной записи app.asar в /opt/…
//   - --window: процесс окна WebKitGTK (отдельный процесс от основного с треем).
func windowProcess() bool {
	if idx := slices.Index(os.Args[1:], "--apply-asar"); idx >= 0 {
		if err := ym.ApplyPrivilegedASAR(os.Args[idx+2:]); err != nil {
			fmt.Fprintln(os.Stderr, "[F_ckCensor]", err)
			os.Exit(1)
		}
		return true
	}
	if !slices.Contains(os.Args[1:], "--window") {
		return false
	}
	var rest []string
	for _, a := range os.Args[1:] {
		if a != "--window" {
			rest = append(rest, a)
		}
	}
	ui.RunWindowProcess(rest)
	return true
}

// platformOptions — особенностей запуска на Linux нет.
func platformOptions(o *Options) {}

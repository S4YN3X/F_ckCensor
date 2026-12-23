//go:build linux

package launch

import (
	"fmt"
	"os"
	"slices"

	"github.com/S4YN3X/F_ckCensor/internal/ui"
)

// windowProcess запускает отдельный процесс окна WebKitGTK.
func windowProcess() bool {
	if os.Geteuid() == 0 {
		fmt.Fprintln(os.Stderr, "[F_ckCensor] запустите программу от обычного пользователя")
		os.Exit(1)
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

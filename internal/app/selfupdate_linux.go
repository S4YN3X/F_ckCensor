//go:build linux

package app

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"time"
)

// Файл программы в релизе для текущей архитектуры Linux.
var releaseAssets = []string{"F_ckCensor-linux-" + runtime.GOARCH}

func resolveExe(exe string) string {
	if p, err := filepath.EvalSymlinks(exe); err == nil {
		return p
	}
	return exe
}

func updateDownloadPath(exe string) string {
	return resolveExe(exe) + ".new"
}

// installUpdate ставит новый бинарник на место текущего. На Linux запущенный файл можно
// атомарно заменить через rename; старая копия уходит в «F_ckCensor~» и удаляется после перезапуска.
func installUpdate(exe, newPath string) error {
	target := resolveExe(exe)
	if err := os.Chmod(newPath, 0o755); err != nil {
		return explainLinuxUpdate(err)
	}
	old := target + "~"
	_ = os.Remove(old)
	if err := os.Rename(target, old); err != nil {
		return explainLinuxUpdate(err)
	}
	if err := os.Rename(newPath, target); err != nil {
		_ = os.Rename(old, target)
		return explainLinuxUpdate(err)
	}
	return nil
}

func explainLinuxUpdate(err error) error {
	if errors.Is(err, fs.ErrPermission) {
		return errors.New("нет прав на замену исполняемого файла — если программа установлена системно, обновите её через пакетный менеджер или GitHub")
	}
	return err
}

// CleanupOldExe удаляет прежнюю версию файла, оставшуюся после автообновления.
func CleanupOldExe() {
	exe, err := os.Executable()
	if err != nil {
		return
	}
	old := resolveExe(exe) + "~"
	go func() {
		time.Sleep(2 * time.Second)
		_ = os.Remove(old)
	}()
}

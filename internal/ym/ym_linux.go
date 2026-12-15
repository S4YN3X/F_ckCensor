// Package ym находит, запускает и закрывает десктопную Яндекс Музыку (Linux).
package ym

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// ExePath — исполняемый файл клиента в папке установки.
func ExePath(dir string) string {
	for _, name := range []string{"yandexmusic", "yandex-music", "Яндекс Музыка", "Yandex Music"} {
		p := filepath.Join(dir, name)
		if fi, err := os.Stat(p); err == nil && !fi.IsDir() {
			return p
		}
	}
	return filepath.Join(dir, "yandexmusic")
}

// ASARPath — архив интерфейса клиента в папке установки.
// Поддерживает официальный .deb/AUR (/opt/yandex-music/resources/app.asar)
// и пакеты на системном Electron (/usr/lib/yandex-music/yandex-music.asar).
func ASARPath(dir string) string {
	for _, rel := range []string{
		filepath.Join("resources", "app.asar"),
		"yandex-music.asar",
		"app.asar",
	} {
		p := filepath.Join(dir, rel)
		if fi, err := os.Stat(p); err == nil && !fi.IsDir() {
			return p
		}
	}
	return filepath.Join(dir, "resources", "app.asar")
}

// IntegrityPath — Electron на Linux не проверяет встроенную контрольную сумму app.asar.
func IntegrityPath(dir string) string { return "" }

// AfterPatch — после изменения app.asar на Linux дополнительных действий не требуется.
func AfterPatch(dir string) error { return nil }

// Valid проверяет, что в папке лежит клиент Яндекс Музыки.
func Valid(dir string) bool {
	if dir == "" {
		return false
	}
	fi, err := os.Stat(ASARPath(dir))
	if err != nil || fi.IsDir() {
		return false
	}
	if efi, err := os.Stat(ExePath(dir)); err == nil && !efi.IsDir() {
		return true
	}
	// Пакеты с системным Electron держат только .asar в /usr/lib/yandex-music,
	// а запускаются через /usr/bin/yandex-music.
	_, err = exec.LookPath("yandex-music")
	return err == nil
}

// FindDir ищет папку установки клиента в стандартных местах Linux.
func FindDir() (string, error) {
	// 1. Симлинки и обёртки в PATH (/usr/bin/yandex-music -> /opt/yandex-music/yandexmusic)
	for _, bin := range []string{"yandex-music", "yandexmusic"} {
		p, err := exec.LookPath(bin)
		if err != nil {
			continue
		}
		if resolved, err := filepath.EvalSymlinks(p); err == nil {
			if dir := filepath.Dir(resolved); Valid(dir) {
				return dir, nil
			}
		}
		// Если это shell-обёртка для системного Electron, пробуем найти путь к .asar внутри
		if dir := dirFromWrapper(p); Valid(dir) {
			return dir, nil
		}
	}

	// 2. Стандартные пути установки (.deb, .rpm, AUR, пользовательские папки)
	home, _ := os.UserHomeDir()
	candidates := []string{
		"/opt/yandex-music",
		"/opt/Яндекс Музыка",
		"/opt/Yandex Music",
		"/usr/lib/yandex-music",
		"/usr/share/yandex-music",
	}
	if home != "" {
		candidates = append(candidates,
			filepath.Join(home, ".local", "opt", "yandex-music"),
			filepath.Join(home, ".local", "share", "yandex-music"),
			filepath.Join(home, "Applications", "yandex-music"),
		)
	}
	for _, dir := range candidates {
		if Valid(dir) {
			return dir, nil
		}
	}

	// 3. Поиск в /opt по имени папки
	if entries, err := os.ReadDir("/opt"); err == nil {
		for _, e := range entries {
			if !e.IsDir() {
				continue
			}
			n := strings.ToLower(e.Name())
			isYandex := strings.Contains(n, "yandex") || strings.Contains(n, "яндекс")
			isMusic := strings.Contains(n, "music") || strings.Contains(n, "муз")
			if isYandex && isMusic {
				if dir := filepath.Join("/opt", e.Name()); Valid(dir) {
					return dir, nil
				}
			}
		}
	}

	// 4. Путь из .desktop-файла
	if exe, _ := desktopExec(); exe != "" {
		if resolved, err := filepath.EvalSymlinks(exe); err == nil {
			exe = resolved
		}
		if dir := filepath.Dir(exe); Valid(dir) {
			return dir, nil
		}
	}

	return "", fmt.Errorf("яндекс музыка не найдена (проверены /opt и /usr/lib)")
}

// dirFromWrapper ищет путь к .asar в небольшом shell-скрипте запуска.
func dirFromWrapper(path string) string {
	fi, err := os.Stat(path)
	if err != nil || fi.IsDir() || fi.Size() > 32<<10 {
		return ""
	}
	raw, err := os.ReadFile(path)
	if err != nil || bytes.IndexByte(raw, 0) >= 0 {
		return ""
	}
	for _, field := range strings.Fields(string(raw)) {
		f := strings.Trim(field, `"'`)
		if strings.HasPrefix(f, "/") && strings.HasSuffix(f, ".asar") {
			dir := filepath.Dir(f)
			if filepath.Base(dir) == "resources" {
				dir = filepath.Dir(dir)
			}
			return dir
		}
	}
	return ""
}

// desktopExec читает Exec= из .desktop-файла Яндекс Музыки: возвращает исполняемый файл и флаги.
func desktopExec() (string, []string) {
	home, _ := os.UserHomeDir()
	paths := []string{}
	if home != "" {
		paths = append(paths,
			filepath.Join(home, ".local", "share", "applications", "yandexmusic.desktop"),
			filepath.Join(home, ".local", "share", "applications", "yandex-music.desktop"),
		)
	}
	paths = append(paths,
		"/usr/share/applications/yandexmusic.desktop",
		"/usr/share/applications/yandex-music.desktop",
	)
	for _, p := range paths {
		raw, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		for _, line := range strings.Split(string(raw), "\n") {
			line = strings.TrimSpace(line)
			if !strings.HasPrefix(line, "Exec=") {
				continue
			}
			tokens := splitDesktopExec(strings.TrimPrefix(line, "Exec="))
			if len(tokens) == 0 {
				return "", nil
			}
			var args []string
			for _, tok := range tokens[1:] {
				if strings.HasPrefix(tok, "%") {
					continue
				}
				args = append(args, tok)
			}
			return tokens[0], args
		}
	}
	return "", nil
}

// splitDesktopExec разбивает строку Exec= с учётом кавычек.
func splitDesktopExec(s string) []string {
	var out []string
	var cur strings.Builder
	var quote byte
	for i := 0; i < len(s); i++ {
		c := s[i]
		if quote != 0 {
			if c == quote {
				quote = 0
			} else if c == '\\' && quote == '"' && i+1 < len(s) {
				i++
				cur.WriteByte(s[i])
			} else {
				cur.WriteByte(c)
			}
			continue
		}
		switch c {
		case '"', '\'':
			quote = c
		case ' ', '\t':
			if cur.Len() > 0 {
				out = append(out, cur.String())
				cur.Reset()
			}
		default:
			cur.WriteByte(c)
		}
	}
	if cur.Len() > 0 {
		out = append(out, cur.String())
	}
	return out
}

// clientPIDs находит PID всех процессов клиента Яндекс Музыки через /proc.
func clientPIDs() []int {
	entries, err := os.ReadDir("/proc")
	if err != nil {
		return nil
	}
	self := os.Getpid()
	var pids []int
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		pid, err := strconv.Atoi(e.Name())
		if err != nil || pid == self {
			continue
		}
		if isYMProc(pid) {
			pids = append(pids, pid)
		}
	}
	return pids
}

func isYMProc(pid int) bool {
	base := filepath.Join("/proc", strconv.Itoa(pid))
	if exe, err := os.Readlink(filepath.Join(base, "exe")); err == nil {
		exe = strings.TrimSuffix(exe, " (deleted)")
		name := strings.ToLower(filepath.Base(exe))
		if name == "yandexmusic" || name == "yandex-music" || name == "яндекс музыка" || name == "yandex music" {
			return true
		}
	}
	raw, err := os.ReadFile(filepath.Join(base, "cmdline"))
	if err != nil || len(raw) == 0 {
		return false
	}
	args := strings.Split(strings.ToLower(string(raw)), "\x00")
	// Игнорируем сам F_ckCensor, даже если путь клиента передан аргументом
	if len(args) > 0 && strings.Contains(filepath.Base(args[0]), "f_ckcensor") {
		return false
	}
	for _, a := range args {
		if strings.Contains(a, "yandex-music.asar") ||
			strings.Contains(a, "/yandex-music/resources/app.asar") ||
			strings.Contains(a, "/яндекс музыка/resources/app.asar") {
			return true
		}
	}
	return false
}

// IsRunning проверяет, запущен ли клиент.
func IsRunning() bool { return len(clientPIDs()) > 0 }

// Kill закрывает все процессы клиента и ждёт, пока они завершатся.
func Kill() {
	if !IsRunning() {
		return
	}
	send := func(sig syscall.Signal) {
		for _, pid := range clientPIDs() {
			_ = syscall.Kill(pid, sig)
		}
	}
	send(syscall.SIGTERM)
	for i := 0; i < 20 && IsRunning(); i++ {
		time.Sleep(250 * time.Millisecond)
	}
	if IsRunning() {
		send(syscall.SIGKILL)
		for i := 0; i < 20 && IsRunning(); i++ {
			time.Sleep(250 * time.Millisecond)
		}
	}
	time.Sleep(300 * time.Millisecond)
}

// Launch запускает клиент отдельным процессом.
func Launch(dir string) error {
	exe := ExePath(dir)
	var args []string
	if fi, err := os.Stat(exe); err != nil || fi.IsDir() {
		// Пакет на системном Electron: запускаем через команду в PATH
		p, lerr := exec.LookPath("yandex-music")
		if lerr != nil {
			return fmt.Errorf("запуск яндекс музыки: исполняемый файл не найден в %s", dir)
		}
		exe = p
	} else if dExe, dArgs := desktopExec(); dExe != "" {
		// Подхватываем системные флаги запуска из .desktop (например, --gtk-version=3)
		r1, _ := filepath.EvalSymlinks(exe)
		r2, _ := filepath.EvalSymlinks(dExe)
		if (r1 != "" && r1 == r2) || exe == dExe {
			args = dArgs
		}
	}
	cmd := exec.Command(exe, args...)
	cmd.Dir = dir
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	// Убираем ELECTRON_RUN_AS_NODE, чтобы запуск из VS Code/Electron не ломал клиент
	for _, kv := range os.Environ() {
		if !strings.HasPrefix(strings.ToUpper(kv), "ELECTRON_RUN_AS_NODE=") {
			cmd.Env = append(cmd.Env, kv)
		}
	}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("запуск яндекс музыки: %w", err)
	}
	return cmd.Process.Release()
}

// WritePatchFile описывает файл для записи при установке или удалении патча.
type WritePatchFile struct {
	Path string
	Data []byte
}

// WriteFiles записывает файлы патча напрямую, а если папка принадлежит root (например /opt/yandex-music) —
// сохраняет данные во временные файлы и переносит их одним вызовом pkexec.
func WriteFiles(files []WritePatchFile) error {
	if len(files) == 0 {
		return nil
	}
	// Пробуем обычную запись: пользовательские папки и распакованный AppImage не требуют прав root
	var permErr error
	for i, f := range files {
		err := os.WriteFile(f.Path, f.Data, 0o644)
		if err == nil {
			continue
		}
		if i == 0 && errors.Is(err, os.ErrPermission) {
			permErr = err
			break
		}
		return err
	}
	if permErr == nil {
		return nil
	}
	return writeFilesViaPkexec(files, permErr)
}

func writeFilesViaPkexec(files []WritePatchFile, origErr error) error {
	pkexec, err := exec.LookPath("pkexec")
	if err != nil {
		return fmt.Errorf("нет прав на изменение файлов клиента (и не найден pkexec): %w", origErr)
	}
	self, err := os.Executable()
	if err != nil {
		return err
	}
	if resolved, err := filepath.EvalSymlinks(self); err == nil {
		self = resolved
	}

	args := []string{self, "--apply-asar"}
	var temps []string
	defer func() {
		for _, t := range temps {
			_ = os.Remove(t)
		}
	}()
	for _, f := range files {
		tmp, err := os.CreateTemp("", "fkc-asar-*")
		if err != nil {
			return err
		}
		temps = append(temps, tmp.Name())
		if _, err := tmp.Write(f.Data); err != nil {
			tmp.Close()
			return err
		}
		if err := tmp.Close(); err != nil {
			return err
		}
		args = append(args, tmp.Name(), f.Path)
	}

	out, err := exec.Command(pkexec, args...).CombinedOutput()
	if err != nil {
		var exitErr *exec.ExitError
		// 126 — пользователь отменил окно ввода пароля Polkit; 127 — ошибка авторизации / нет агента
		if errors.As(err, &exitErr) && exitErr.ExitCode() == 126 {
			return ErrAuthDismissed
		}
		msg := strings.TrimSpace(string(out))
		if msg != "" {
			return fmt.Errorf("pkexec: %v (%s)", err, msg)
		}
		return fmt.Errorf("pkexec: %w", err)
	}
	return nil
}

// ApplyPrivilegedASAR вызывается под pkexec (флаг --apply-asar): атомарно копирует пары
// <src-tmp> <dst-asar> на место. Проверяет, что src лежит во временной папке, а dst — файл .asar/.asar.bak.
func ApplyPrivilegedASAR(args []string) error {
	if len(args) < 2 || len(args)%2 != 0 || len(args) > 8 {
		return errors.New("некорректные аргументы --apply-asar")
	}
	tmpRoot := filepath.Clean(os.TempDir()) + string(filepath.Separator)
	for i := 0; i < len(args); i += 2 {
		src, dst := args[i], args[i+1]
		if !filepath.IsAbs(src) || filepath.Clean(src) != src || !strings.HasPrefix(src, tmpRoot) {
			return fmt.Errorf("недопустимый исходный файл: %s", src)
		}
		if !filepath.IsAbs(dst) || filepath.Clean(dst) != dst {
			return fmt.Errorf("недопустимый целевой путь: %s", dst)
		}
		if !strings.HasSuffix(dst, ".asar") && !strings.HasSuffix(dst, ".asar.bak") {
			return fmt.Errorf("разрешена запись только .asar и .asar.bak: %s", dst)
		}
		if err := copyFileAtomic(src, dst, 0o644); err != nil {
			return err
		}
	}
	return nil
}

func copyFileAtomic(src, dst string, mode os.FileMode) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()

	tmp, err := os.CreateTemp(filepath.Dir(dst), ".fkc-tmp-*")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	ok := false
	defer func() {
		if !ok {
			_ = os.Remove(tmpPath)
		}
	}()
	if _, err := io.Copy(tmp, in); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Chmod(mode); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, dst); err != nil {
		return err
	}
	ok = true
	return nil
}

// ErrAuthDismissed — пользователь закрыл системный запрос пароля Polkit.
var ErrAuthDismissed = errors.New("запрос прав администратора отменён — патч не изменён")

// Explain превращает системную ошибку доступа в понятную подсказку для Linux.
func Explain(err error) error {
	if err == nil {
		return nil
	}
	if errors.Is(err, ErrAuthDismissed) {
		return err
	}
	s := strings.ToLower(err.Error())
	if errors.Is(err, os.ErrPermission) || strings.Contains(s, "permission denied") || strings.Contains(s, "no authentication agent") {
		return fmt.Errorf("нет прав на изменение файлов Яндекс Музыки — убедитесь, что запущен агент Polkit (pkexec), либо выдайте пользователю права на папку resources (%w)", err)
	}
	return err
}

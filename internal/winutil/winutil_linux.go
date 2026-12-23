//go:build linux

// Системные мелочи Linux — то же, что winutil даёт программе в Windows и macOS:
// автозапуск (XDG autostart), уведомления, тема (XDG Portal / gsettings),
// открытие ссылок (xdg-open), выбор папки клиента.
package winutil

import (
	"bytes"
	"context"
	"encoding/binary"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/godbus/dbus/v5"
)

// EnableDPIAwareness — в Linux масштаб экрана учитывают GTK/Wayland/X11.
func EnableDPIAwareness() {}

// Scale — размеры окна задаются в логических точках GTK.
func Scale(px int) int { return px }

func autostartPath() string {
	dir := os.Getenv("XDG_CONFIG_HOME")
	if dir == "" {
		home, _ := os.UserHomeDir()
		dir = filepath.Join(home, ".config")
	}
	return filepath.Join(dir, "autostart", "f_ckcensor.desktop")
}

// SetAutostart включает или выключает запуск при входе в систему (XDG autostart, в трей).
func SetAutostart(on bool) error {
	path := autostartPath()
	if !on {
		if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
			return err
		}
		return nil
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	if p, err := filepath.EvalSymlinks(exe); err == nil {
		exe = p
	}
	escaped := strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(exe)
	desktop := "[Desktop Entry]\n" +
		"Type=Application\n" +
		"Name=F_ckCensor\n" +
		"Comment=Обход цензуры Яндекс Музыки\n" +
		"Exec=\"" + escaped + "\" --tray\n" +
		"Terminal=false\n" +
		"X-GNOME-Autostart-enabled=true\n"
	if icon := notificationIconPath(); icon != "" {
		desktop += "Icon=" + icon + "\n"
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	return os.WriteFile(path, []byte(desktop), 0o644)
}

var (
	notifyIconMu   sync.Mutex
	notifyIconPath string
)

func notificationIconPath() string {
	notifyIconMu.Lock()
	defer notifyIconMu.Unlock()
	return notifyIconPath
}

// RegisterNotifications сохраняет PNG-иконку в папке данных для системных уведомлений и .desktop.
func RegisterNotifications(ico []byte) {
	pngData := extractPNG(ico)
	if len(pngData) == 0 {
		return
	}
	dir := os.Getenv("XDG_DATA_HOME")
	if dir == "" {
		home, _ := os.UserHomeDir()
		dir = filepath.Join(home, ".local", "share")
	}
	dir = filepath.Join(dir, "F_ckCensor")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return
	}
	p := filepath.Join(dir, "icon.png")
	if os.WriteFile(p, pngData, 0o644) == nil {
		notifyIconMu.Lock()
		notifyIconPath = p
		notifyIconMu.Unlock()
	}
}

var pngHeader = []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}

func extractPNG(data []byte) []byte {
	if bytes.HasPrefix(data, pngHeader) {
		return data
	}
	if len(data) < 6 {
		return nil
	}
	count := int(binary.LittleEndian.Uint16(data[4:6]))
	var best []byte
	bestSize := 0
	for i := 0; i < count; i++ {
		off := 6 + i*16
		if off+16 > len(data) {
			break
		}
		w := int(data[off])
		if w == 0 {
			w = 256
		}
		size := int(binary.LittleEndian.Uint32(data[off+8 : off+12]))
		imgOff := int(binary.LittleEndian.Uint32(data[off+12 : off+16]))
		if imgOff < 0 || size <= len(pngHeader) || imgOff+size > len(data) {
			continue
		}
		frame := data[imgOff : imgOff+size]
		if !bytes.HasPrefix(frame, pngHeader) {
			continue
		}
		if w >= 64 && (best == nil || w < bestSize) {
			best, bestSize = frame, w
		} else if best == nil {
			best, bestSize = frame, w
		}
	}
	return best
}

// Notify показывает системное уведомление через notify-send (если установлен).
func Notify(title, body string) {
	bin, err := exec.LookPath("notify-send")
	if err != nil {
		return
	}
	args := []string{"-a", "F_ckCensor"}
	if icon := notificationIconPath(); icon != "" {
		args = append(args, "-i", icon)
	}
	args = append(args, "--", title, body)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_ = exec.CommandContext(ctx, bin, args...).Run()
	}()
}

// OpenURL открывает ссылку в браузере по умолчанию (не ждёт завершения браузера).
func OpenURL(url string) {
	bin, err := exec.LookPath("xdg-open")
	if err != nil {
		return
	}
	cmd := exec.Command(bin, url)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	if cmd.Start() == nil {
		go func() { _ = cmd.Wait() }()
	}
}

// OpenLink открывает ссылку или URI-схему (в том числе yandexmusic://) через xdg-open.
// Ждёт до 2 секунд на случай мгновенной ошибки (неизвестная схема), но не блокирует,
// если xdg-open удерживает запущенный браузер или клиент в фоне.
func OpenLink(url string) error {
	bin, err := exec.LookPath("xdg-open")
	if err != nil {
		return err
	}
	cmd := exec.Command(bin, url)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	if err := cmd.Start(); err != nil {
		return err
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case err := <-done:
		return err
	case <-time.After(2 * time.Second):
		return nil
	}
}

// PickFolder открывает системный диалог выбора папки клиента (zenity / kdialog).
func PickFolder(owner uintptr, title string) string {
	if bin, err := exec.LookPath("zenity"); err == nil {
		out, err := exec.Command(bin, "--file-selection", "--directory", "--title="+title, "--filename=/opt/").Output()
		if err == nil {
			return strings.TrimSpace(string(out))
		}
		return ""
	}
	if bin, err := exec.LookPath("kdialog"); err == nil {
		out, err := exec.Command(bin, "--getexistingdirectory", "/opt", "--title", title).Output()
		if err == nil {
			return strings.TrimSpace(string(out))
		}
		return ""
	}
	return ""
}

// AppsDark определяет тёмное оформление системы: сначала через XDG Desktop Portal (D-Bus),
// затем через gsettings и переменную GTK_THEME.
func AppsDark() bool {
	if dark, ok := portalDark(); ok {
		return dark
	}
	if bin, err := exec.LookPath("gsettings"); err == nil {
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		if out, err := exec.CommandContext(ctx, bin, "get", "org.gnome.desktop.interface", "color-scheme").Output(); err == nil {
			s := strings.ToLower(string(out))
			if strings.Contains(s, "prefer-dark") {
				return true
			}
			if strings.Contains(s, "prefer-light") || strings.Contains(s, "default") {
				return false
			}
		}
	}
	return strings.Contains(strings.ToLower(os.Getenv("GTK_THEME")), "dark")
}

// portalDark читает org.freedesktop.appearance / color-scheme через XDG Desktop Portal.
// Значение 1 означает предпочтение тёмной темы, 2 — светлой, 0 — не задано.
func portalDark() (bool, bool) {
	conn, err := dbus.SessionBus()
	if err != nil {
		return false, false
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	obj := conn.Object("org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop")
	var outer dbus.Variant
	err = obj.CallWithContext(ctx, "org.freedesktop.portal.Settings.Read", 0, "org.freedesktop.appearance", "color-scheme").Store(&outer)
	if err != nil {
		return false, false
	}
	v := outer.Value()
	if inner, ok := v.(dbus.Variant); ok {
		v = inner.Value()
	}
	switch n := v.(type) {
	case uint32:
		if n == 1 {
			return true, true
		}
		if n == 2 {
			return false, true
		}
	}
	return false, false
}

// TaskbarDark — на Linux цвет панели задач обычно совпадает с темой системы.
func TaskbarDark() bool { return AppsDark() }

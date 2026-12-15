//go:build linux

package ym

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestSplitDesktopExec(t *testing.T) {
	got := splitDesktopExec(`"/opt/Яндекс Музыка/yandexmusic" --gtk-version=3 %U`)
	want := []string{"/opt/Яндекс Музыка/yandexmusic", "--gtk-version=3", "%U"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("splitDesktopExec = %#v, ждали %#v", got, want)
	}
}

func TestASARAndValidLayout(t *testing.T) {
	dir := t.TempDir()
	if Valid(dir) {
		t.Fatal("пустая папка не должна быть валидной")
	}
	resDir := filepath.Join(dir, "resources")
	if err := os.MkdirAll(resDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(resDir, "app.asar"), []byte("asar"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "yandexmusic"), []byte("elf"), 0o755); err != nil {
		t.Fatal(err)
	}
	if !Valid(dir) {
		t.Fatal("официальная структура /opt/yandex-music должна считаться валидной")
	}
	if got := ASARPath(dir); got != filepath.Join(resDir, "app.asar") {
		t.Fatalf("ASARPath = %q", got)
	}
	if got := IntegrityPath(dir); got != "" {
		t.Fatalf("IntegrityPath на Linux должен быть пустым, получили %q", got)
	}
}

func TestDirFromWrapper(t *testing.T) {
	dir := t.TempDir()
	wrapper := filepath.Join(dir, "yandex-music")
	if err := os.WriteFile(wrapper, []byte("#!/bin/sh\nexec electron \"/usr/lib/yandex-music/yandex-music.asar\" \"$@\"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if got := dirFromWrapper(wrapper); got != "/usr/lib/yandex-music" {
		t.Fatalf("dirFromWrapper = %q", got)
	}
}

func TestApplyPrivilegedASARValidationAndCopy(t *testing.T) {
	dstDir := t.TempDir()
	dst := filepath.Join(dstDir, "app.asar")

	tmp, err := os.CreateTemp("", "fkc-test-*")
	if err != nil {
		t.Fatal(err)
	}
	tmpPath := tmp.Name()
	defer os.Remove(tmpPath)
	_, _ = tmp.WriteString("patched-asar")
	tmp.Close()

	// Отклоняем целевой файл без суффикса .asar / .asar.bak
	if err := ApplyPrivilegedASAR([]string{tmpPath, filepath.Join(dstDir, "passwd")}); err == nil {
		t.Fatal("должны отклонять запись не-.asar файлов")
	}
	// Отклоняем исходник вне os.TempDir()
	if err := ApplyPrivilegedASAR([]string{"/etc/hosts", dst}); err == nil {
		t.Fatal("должны отклонять исходный файл вне TempDir")
	}
	// Валидная копия
	if err := ApplyPrivilegedASAR([]string{tmpPath, dst}); err != nil {
		t.Fatalf("ApplyPrivilegedASAR: %v", err)
	}
	got, err := os.ReadFile(dst)
	if err != nil || string(got) != "patched-asar" {
		t.Fatalf("содержимое dst = %q, err = %v", got, err)
	}
}

func TestWriteFilesDirectUserWritable(t *testing.T) {
	dir := t.TempDir()
	bak := filepath.Join(dir, "app.asar.bak")
	asar := filepath.Join(dir, "app.asar")
	err := WriteFiles([]WritePatchFile{
		{Path: bak, Data: []byte("orig")},
		{Path: asar, Data: []byte("patched")},
	})
	if err != nil {
		t.Fatalf("WriteFiles: %v", err)
	}
	if b, _ := os.ReadFile(bak); string(b) != "orig" {
		t.Fatalf("bak = %q", b)
	}
	if b, _ := os.ReadFile(asar); string(b) != "patched" {
		t.Fatalf("asar = %q", b)
	}
}

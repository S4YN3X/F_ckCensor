//go:build linux

package app

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"github.com/S4YN3X/F_ckCensor/internal/store"
)

func fakeLinuxGitHub(t *testing.T, tag string, body []byte, digest string) *httptest.Server {
	t.Helper()
	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/release":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"tag_name": tag, "html_url": "https://example.invalid",
				"assets": []map[string]any{{
					"name":                 "F_ckCensor-linux-" + runtime.GOARCH,
					"size":                 len(body),
					"digest":               digest,
					"browser_download_url": srv.URL + "/bin",
				}},
			})
		case "/bin":
			w.Write(body)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func shaLinux(b []byte) string { h := sha256.Sum256(b); return "sha256:" + hex.EncodeToString(h[:]) }

func TestLinuxStartupUpdateInstallsExecutable(t *testing.T) {
	tempDataDir(t)
	exe := filepath.Join(t.TempDir(), "F_ckCensor")
	if err := os.WriteFile(exe, []byte("old"), 0o755); err != nil {
		t.Fatal(err)
	}
	body := []byte("new linux binary")
	srv := fakeLinuxGitHub(t, "v2.5.0", body, shaLinux(body))

	oldURL, oldExe := releaseURL, executable
	releaseURL, executable = srv.URL+"/release", func() (string, error) { return exe, nil }
	t.Cleanup(func() { releaseURL, executable = oldURL, oldExe })

	a := &App{Version: "v2.4.0", store: store.Open(), listeners: map[int]func(){}, reachable: true}
	a.startup.Phase = "pending"
	restarted := make(chan string, 1)
	a.OnRestart = func(path string) error { restarted <- path; return nil }

	a.RunStartupUpdate()
	select {
	case p := <-restarted:
		if p != exe {
			t.Fatalf("перезапуск не того файла: %s", p)
		}
	case <-time.After(5 * time.Second):
		t.Fatalf("не дождались перезапуска: %+v", a.Snapshot().Startup)
	}
	if got, _ := os.ReadFile(exe); string(got) != string(body) {
		t.Fatalf("на месте бинарника: %q", got)
	}
	if fi, err := os.Stat(exe); err != nil || fi.Mode().Perm()&0o111 == 0 {
		t.Fatalf("новый бинарник должен быть исполняемым, mode=%v err=%v", fi.Mode(), err)
	}
	if got, _ := os.ReadFile(exe + "~"); string(got) != "old" {
		t.Fatalf("старая версия не сохранилась рядом: %q", got)
	}
}

func TestLinuxStartupUpdateRejectsBadChecksum(t *testing.T) {
	tempDataDir(t)
	exe := filepath.Join(t.TempDir(), "F_ckCensor")
	if err := os.WriteFile(exe, []byte("old"), 0o755); err != nil {
		t.Fatal(err)
	}
	srv := fakeLinuxGitHub(t, "v2.5.0", []byte("new"), shaLinux([]byte("other")))

	oldURL, oldExe := releaseURL, executable
	releaseURL, executable = srv.URL+"/release", func() (string, error) { return exe, nil }
	t.Cleanup(func() { releaseURL, executable = oldURL, oldExe })

	a := &App{Version: "v2.4.0", store: store.Open(), listeners: map[int]func(){}, reachable: true}
	a.startup.Phase = "pending"
	a.RunStartupUpdate()

	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if a.Snapshot().Startup.Phase == "done" {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if got, _ := os.ReadFile(exe); string(got) != "old" {
		t.Fatalf("испорченный файл не должен ставиться: %q", got)
	}
}

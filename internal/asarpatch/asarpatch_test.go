package asarpatch

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"testing"
)

func buildTestASAR(t *testing.T, mainJS string) []byte {
	t.Helper()
	pkg := []byte(`{"name":"yandex-music","version":"5.99.0","main":"index.js"}`)
	main := []byte(mainJS)
	header := map[string]any{
		"files": map[string]any{
			"package.json": map[string]any{
				"size":   len(pkg),
				"offset": "0",
			},
			"index.js": map[string]any{
				"size":      len(main),
				"offset":    strconv.Itoa(len(pkg)),
				"integrity": computeFileIntegrity(main),
			},
		},
	}
	hjson, err := json.Marshal(header)
	if err != nil {
		t.Fatal(err)
	}
	data := append(append([]byte(nil), pkg...), main...)
	return writeASAR(hjson, data)
}

func TestPatchUnpatchWithoutIntegrityExe(t *testing.T) {
	dir := t.TempDir()
	oldCache := hashCachePath
	hashCachePath = filepath.Join(dir, "original_hash.txt")
	t.Cleanup(func() { hashCachePath = oldCache })

	asarPath := filepath.Join(dir, "app.asar")
	orig := buildTestASAR(t, "console.log('orig');")
	if err := os.WriteFile(asarPath, orig, 0o644); err != nil {
		t.Fatal(err)
	}

	if v := AppVersion(asarPath); v != "5.99.0" {
		t.Fatalf("AppVersion = %q, ждали 5.99.0", v)
	}

	scriptV1 := patchMarker + "\nconsole.log('v1');"
	scriptV2 := patchMarker + "\nconsole.log('v2');"

	st, err := Inspect(asarPath, "", scriptV1)
	if err != nil || st != NotPatched {
		t.Fatalf("до патча: state=%v err=%v", st, err)
	}

	var batched [][]FileWrite
	writer := func(files []FileWrite) error {
		batched = append(batched, files)
		return defaultWriteFiles(files)
	}
	if err := PatchWith(asarPath, "", scriptV1, writer); err != nil {
		t.Fatalf("PatchWith v1: %v", err)
	}
	if len(batched) != 1 || len(batched[0]) != 2 {
		t.Fatalf("ожидали одну пакетную запись из 2 файлов (.bak + asar), было %d вызовов", len(batched))
	}

	st, err = Inspect(asarPath, "", scriptV1)
	if err != nil || st != Patched {
		t.Fatalf("после v1: state=%v err=%v", st, err)
	}
	st, err = Inspect(asarPath, "", scriptV2)
	if err != nil || st != Outdated {
		t.Fatalf("для v2: state=%v err=%v", st, err)
	}

	if err := PatchWith(asarPath, "", scriptV2, writer); err != nil {
		t.Fatalf("PatchWith v2: %v", err)
	}
	st, err = Inspect(asarPath, "", scriptV2)
	if err != nil || st != Patched {
		t.Fatalf("после v2: state=%v err=%v", st, err)
	}

	if err := UnpatchWith(asarPath, "", writer); err != nil {
		t.Fatalf("UnpatchWith: %v", err)
	}
	st, err = Inspect(asarPath, "", scriptV2)
	if err != nil || st != NotPatched {
		t.Fatalf("после Unpatch: state=%v err=%v", st, err)
	}
}

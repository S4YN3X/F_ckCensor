package store

import "testing"

// tempDataDir — папка данных программы во временной папке теста. В Windows она берётся
// из LOCALAPPDATA, в macOS — из домашней папки, подменяем обе: иначе тест на Mac пишет
// в настоящий state.json программы.
func tempDataDir(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("LOCALAPPDATA", dir)
	t.Setenv("HOME", dir)
}

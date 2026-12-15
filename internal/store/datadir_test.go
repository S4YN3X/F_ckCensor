package store

import "testing"

// tempDataDir — папка данных программы во временной папке теста. В Windows она берётся
// из LOCALAPPDATA, в macOS — из домашней папки, в Linux — из XDG_DATA_HOME: подменяем всё,
// иначе тест пишет в настоящий state.json программы.
func tempDataDir(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("LOCALAPPDATA", dir)
	t.Setenv("HOME", dir)
	t.Setenv("XDG_DATA_HOME", dir)
}

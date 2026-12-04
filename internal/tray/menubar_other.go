//go:build !darwin

package tray

// Прятать значок умеет только версия для Mac: в трее Windows его и так можно убрать
// в скрытые значки средствами системы.
func onReopen(func()) {}

func setVisible(bool) {}

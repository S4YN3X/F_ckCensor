//go:build linux

package tray

import "fyne.io/systray"

// На Linux используется fyne.io/systray: он работает напрямую по D-Bus (StatusNotifierItem),
// не требует libayatana-appindicator3 и GTK в основном процессе и не конфликтует с окном.

type menuItem struct {
	item *systray.MenuItem
}

func (m menuItem) Clicked() <-chan struct{} { return m.item.ClickedCh }
func (m menuItem) SetTitle(title string)    { m.item.SetTitle(title) }
func (m menuItem) Enable()                  { m.item.Enable() }
func (m menuItem) Disable()                 { m.item.Disable() }

// RunLoop запускает цикл системного трея.
func RunLoop(onReady, onExit func()) { systray.Run(onReady, onExit) }

// Quit завершает цикл системного трея.
func Quit() { systray.Quit() }

func addMenuItem(title, tooltip string) menuItem {
	return menuItem{item: systray.AddMenuItem(title, tooltip)}
}

func addSeparator()                            { systray.AddSeparator() }
func setIcon(ico []byte)                       { systray.SetIcon(ico) }
func setTemplateIcon(template, regular []byte) { systray.SetTemplateIcon(template, regular) }
func setTooltip(tip string)                    { systray.SetTooltip(tip) }
func setOnTapped(f func())                     { systray.SetOnTapped(f) }

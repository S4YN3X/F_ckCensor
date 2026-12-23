// Package tray — меню в системном трее.
package tray

import (
	"runtime"

	"github.com/S4YN3X/F_ckCensor/assets"
	"github.com/S4YN3X/F_ckCensor/internal/app"
)

// StatusTitle — короткая строка состояния, та же, что в окне.
func StatusTitle(s app.State) string {
	switch {
	case s.Busy != "":
		return s.Busy
	case s.Patch == app.PatchNoYM:
		return "яндекс музыка не найдена"
	case s.Patch == app.PatchNone:
		return "патч не установлен"
	case s.Patch == app.PatchOutdated:
		return "патч устарел"
	case s.Patch == app.PatchBroken:
		return "патч повреждён"
	case !s.Enabled:
		return "на паузе"
	default:
		return "цензура отключена"
	}
}

func toggleTitle(s app.State) string {
	switch s.Patch {
	case app.PatchNone, app.PatchNoYM:
		return "установить патч"
	case app.PatchOutdated:
		return "обновить патч"
	case app.PatchBroken:
		return "восстановить патч"
	}
	if s.Enabled {
		return "поставить на паузу"
	}
	return "включить"
}

// Run строит меню и обрабатывает клики. Вызывается из RunLoop(onReady).
// extra (может быть nil) добавляет свои пункты — перед «выходом».
func Run(a *app.App, openWindow func(), extra func()) {
	mStatus := addMenuItem("", "")
	mStatus.Disable()
	addSeparator()
	mToggle := addMenuItem("", "")
	mOpen := addMenuItem("открыть окно", "")
	mRestart := addMenuItem("перезапустить яндекс музыку", "")
	if extra != nil {
		addSeparator()
		extra()
	}
	addSeparator()
	mQuit := addMenuItem("выход", "закрыть f_ckcensor")

	onReopen(openWindow)
	setOnTapped(openWindow)
	// видимость применяем и при запуске: macOS сама запоминает скрытый значок между запусками
	var menuBarShown *bool
	update := func() {
		s := a.Snapshot()
		if v := s.Settings.ShowMenuBar; menuBarShown == nil || *menuBarShown != v {
			menuBarShown = &v
			setVisible(v)
		}
		status := StatusTitle(s)
		dot := "○ "
		active := s.Patch == app.PatchOK && s.Enabled && s.Busy == ""
		if active {
			dot = "● "
		}
		// иконка под тему программы; при смене темы в настройках меняется сразу
		switch runtime.GOOS {
		case "darwin":
			// строка меню macOS: «шаблонная» иконка — система сама красит её под светлую и тёмную тему
			ico := assets.Icon(false, active)
			setTemplateIcon(ico, ico)
		case "linux":
			// StatusNotifierItem (D-Bus) принимает PNG-кадр
			setIcon(assets.IconPNG(a.DarkIcons(), active, 64))
		default:
			setIcon(assets.Icon(a.DarkIcons(), active))
		}
		mStatus.SetTitle(dot + status)
		setTooltip("F_ckCensor — " + status)

		mToggle.SetTitle(toggleTitle(s))
		if s.Busy != "" || s.Patch == app.PatchNoYM {
			mToggle.Disable()
		} else {
			mToggle.Enable()
		}
		if s.Busy != "" || s.Patch == app.PatchNoYM {
			mRestart.Disable()
		} else {
			mRestart.Enable()
		}
	}
	update()
	a.Subscribe(update)

	go func() {
		for {
			select {
			case <-mToggle.Clicked():
				a.Toggle()
			case <-mOpen.Clicked():
				openWindow()
			case <-mRestart.Clicked():
				a.RestartYM()
			case <-mQuit.Clicked():
				Quit()
				return
			}
		}
	}()
}

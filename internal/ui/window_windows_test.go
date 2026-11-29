package ui

import (
	"sync"
	"testing"
	"time"

	"github.com/jchv/go-webview2"
)

// fakeView теряет все сообщения окна, как Windows во время перетаскивания: Dispatch только считается.
type fakeView struct {
	webview2.WebView
	mu       sync.Mutex
	dispatch int
}

func (f *fakeView) Dispatch(func()) {
	f.mu.Lock()
	f.dispatch++
	f.mu.Unlock()
}

func (f *fakeView) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.dispatch
}

func TestLostPushIsResent(t *testing.T) {
	fv := &fakeView{}
	w := &Window{wv: fv}
	w.schedulePush()
	w.schedulePush() // изменение, пока первое в пути, — не отдельное обновление
	if n := fv.count(); n != 1 {
		t.Fatalf("отправлено %d обновлений, а не одно", n)
	}
	// первое потерялось и новых изменений нет — через pushTimeout оно уходит снова
	time.Sleep(pushTimeout + 300*time.Millisecond)
	if n := fv.count(); n != 2 {
		t.Fatalf("потерянное обновление не отправлено повторно: %d", n)
	}

	// дошло вовремя — повтора нет
	fv2 := &fakeView{}
	w2 := &Window{wv: fv2}
	w2.schedulePush()
	w2.mu.Lock()
	w2.pendingSince = time.Time{} // окно обработало обновление
	w2.mu.Unlock()
	time.Sleep(pushTimeout + 300*time.Millisecond)
	if n := fv2.count(); n != 1 {
		t.Fatalf("дошедшее обновление отправлено ещё раз: %d", n)
	}

	// окно закрыли — повторять некуда
	fv3 := &fakeView{}
	w3 := &Window{wv: fv3}
	w3.schedulePush()
	w3.mu.Lock()
	w3.wv = nil
	w3.mu.Unlock()
	time.Sleep(pushTimeout + 300*time.Millisecond)
	if n := fv3.count(); n != 1 {
		t.Fatalf("обновление в закрытое окно: %d", n)
	}
}

func TestShowUnminimizes(t *testing.T) {
	// окно открывается свёрнутым (ShowMinimized) и ещё не создано
	w := &Window{starting: true, minimized: true}
	w.Show()
	if w.minimized {
		t.Fatal("«открыть», пока окно запускается, оставило его свёрнутым")
	}
	// окно создано, но страница его ещё не показала
	fv := &fakeView{}
	w = &Window{wv: fv, minimized: true}
	w.Show()
	if w.minimized || fv.count() != 1 {
		t.Fatalf("«открыть» у созданного окна: minimized=%v, dispatch=%d", w.minimized, fv.count())
	}
}

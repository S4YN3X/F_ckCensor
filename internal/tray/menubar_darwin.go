package tray

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework Cocoa

// menubar_darwin.m
void fkcSetStatusItemVisible(int visible);
void fkcInstallReopenHandler(void);
*/
import "C"

var reopen func()

//export fkcReopen
func fkcReopen() {
	if reopen != nil {
		go reopen()
	}
}

func onReopen(f func()) {
	reopen = f
	C.fkcInstallReopenHandler()
}

func setVisible(v bool) {
	i := 0
	if v {
		i = 1
	}
	C.fkcSetStatusItemVisible(C.int(i))
}

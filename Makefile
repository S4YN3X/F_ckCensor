BINARY = F_ckCensor.exe
LINUX_BINARY = F_ckCensor
GO = go

.PHONY: build build-linux run clean tidy icon

# Windows: окно на WebView2, -H=windowsgui убирает консольное окно при запуске.
build:
	GOOS=windows GOARCH=amd64 $(GO) build -ldflags "-H=windowsgui -s -w" -o $(BINARY) ./cmd/F_ckCensor

# Linux: окно на GTK3 + WebKit2GTK-4.1, трей по D-Bus (StatusNotifierItem).
build-linux:
	CGO_ENABLED=1 GOOS=linux $(GO) build -trimpath -ldflags "-s -w" -o $(LINUX_BINARY) ./cmd/F_ckCensor

# Значок exe: go build сам подхватывает .syso из папки пакета.
# Пересобирать только при смене assets/icon_black.ico (нужен windres из MinGW).
icon:
	cd cmd/F_ckCensor && windres -O coff -F pe-x86-64 -i F_ckCensor.rc -o rsrc_windows_amd64.syso

run:
	$(GO) run ./cmd/F_ckCensor

tidy:
	$(GO) mod tidy

clean:
	rm -f $(BINARY) $(LINUX_BINARY)

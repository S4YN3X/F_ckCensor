//go:build linux

// Процесс окна на Linux: тот же интерфейс (assets/ui) в WebKit2GTK-4.1. Вызовы страницы
// (fkcState, fkcAction) уходят основному процессу программы, обновления (fkcPush) приходят
// от него же — см. window_unix.go.
package ui

/*
#cgo pkg-config: gtk+-3.0 webkit2gtk-4.1
#include <stdlib.h>
#include <gtk/gtk.h>
#include <webkit2/webkit2.h>

extern void fkcGoInvoke(char *payload);
extern void fkcGoDrainIdle(void);

static GtkWidget *g_window = NULL;
static WebKitWebView *g_webview = NULL;
static const gchar *fkcUIURI = "fkc-ui://app/index.html";

static void fkcOnDestroy(GtkWidget *w, gpointer data) {
	(void)w;
	(void)data;
	gtk_main_quit();
}

static gboolean fkcOnContextMenu(WebKitWebView *wv, WebKitContextMenu *menu, GdkEvent *ev, WebKitHitTestResult *hit, gpointer data) {
	(void)wv; (void)menu; (void)ev; (void)hit; (void)data;
	return TRUE;
}

static gboolean fkcDecidePolicy(WebKitWebView *wv, WebKitPolicyDecision *decision, WebKitPolicyDecisionType type, gpointer data) {
	(void)wv;
	(void)data;
	if (type == WEBKIT_POLICY_DECISION_TYPE_RESPONSE) return FALSE;
	if (type == WEBKIT_POLICY_DECISION_TYPE_NAVIGATION_ACTION) {
		WebKitNavigationAction *action = webkit_navigation_policy_decision_get_navigation_action(
			WEBKIT_NAVIGATION_POLICY_DECISION(decision));
		WebKitURIRequest *request = webkit_navigation_action_get_request(action);
		if (g_strcmp0(webkit_uri_request_get_uri(request), fkcUIURI) == 0) return FALSE;
	}
	webkit_policy_decision_ignore(decision);
	return TRUE;
}

static void fkcServeUI(WebKitURISchemeRequest *request, gpointer data) {
	if (g_strcmp0(webkit_uri_scheme_request_get_uri(request), fkcUIURI) != 0 ||
	    webkit_uri_scheme_request_get_web_view(request) != g_webview) {
		GError *err = g_error_new_literal(G_IO_ERROR, G_IO_ERROR_NOT_FOUND, "Unknown UI resource");
		webkit_uri_scheme_request_finish_error(request, err);
		g_error_free(err);
		return;
	}
	const gchar *html = data;
	GInputStream *stream = g_memory_input_stream_new_from_data(html, -1, NULL);
	webkit_uri_scheme_request_finish(request, stream, -1, "text/html");
	g_object_unref(stream);
}

static void fkcOnMessage(WebKitUserContentManager *ucm, WebKitJavascriptResult *res, gpointer data) {
	(void)ucm;
	(void)data;
	if (!g_webview || g_strcmp0(webkit_web_view_get_uri(g_webview), fkcUIURI) != 0) return;
	JSCValue *val = webkit_javascript_result_get_js_value(res);
	if (val && jsc_value_is_string(val)) {
		char *s = jsc_value_to_string(val);
		if (s) {
			fkcGoInvoke(s);
			g_free(s);
		}
	}
}

static gboolean fkcRunIdle(gpointer data) {
	(void)data;
	fkcGoDrainIdle();
	return G_SOURCE_REMOVE;
}

static void fkcWakeup(void) {
	g_idle_add(fkcRunIdle, NULL);
}

static int fkcInitWindow(const char *title, const char *initJS, const void *iconBytes, int iconLen) {
	g_set_prgname("f_ckcensor");
	g_set_application_name("F_ckCensor");
	if (!gtk_init_check(NULL, NULL)) {
		return 0;
	}

	g_window = gtk_window_new(GTK_WINDOW_TOPLEVEL);
	gtk_window_set_title(GTK_WINDOW(g_window), title);
	gtk_window_set_position(GTK_WINDOW(g_window), GTK_WIN_POS_CENTER);
	g_signal_connect(g_window, "destroy", G_CALLBACK(fkcOnDestroy), NULL);

	if (iconBytes && iconLen > 0) {
		GdkPixbufLoader *loader = gdk_pixbuf_loader_new();
		if (loader) {
			if (gdk_pixbuf_loader_write(loader, (const guchar *)iconBytes, (gsize)iconLen, NULL)) {
				gdk_pixbuf_loader_close(loader, NULL);
				GdkPixbuf *pb = gdk_pixbuf_loader_get_pixbuf(loader);
				if (pb) {
					gtk_window_set_icon(GTK_WINDOW(g_window), pb);
				}
			}
			g_object_unref(loader);
		}
	}

	WebKitUserContentManager *ucm = webkit_user_content_manager_new();
	webkit_user_content_manager_register_script_message_handler(ucm, "fkc");
	g_signal_connect(ucm, "script-message-received::fkc", G_CALLBACK(fkcOnMessage), NULL);

	if (initJS && initJS[0]) {
		WebKitUserScript *script = webkit_user_script_new(
			initJS,
			WEBKIT_USER_CONTENT_INJECT_TOP_FRAME,
			WEBKIT_USER_SCRIPT_INJECT_AT_DOCUMENT_START,
			NULL, NULL
		);
		webkit_user_content_manager_add_script(ucm, script);
		webkit_user_script_unref(script);
	}

	GtkWidget *wv = webkit_web_view_new_with_user_content_manager(ucm);
	g_webview = WEBKIT_WEB_VIEW(wv);
	g_signal_connect(wv, "context-menu", G_CALLBACK(fkcOnContextMenu), NULL);
	g_signal_connect(wv, "decide-policy", G_CALLBACK(fkcDecidePolicy), NULL);

	gtk_container_add(GTK_CONTAINER(g_window), wv);
	return 1;
}

static void fkcInitSize(int w, int h, int minW, int minH) {
	if (!g_window) return;
	gtk_window_set_resizable(GTK_WINDOW(g_window), TRUE);
	GdkGeometry geom;
	geom.min_width = minW;
	geom.min_height = minH;
	gtk_window_set_geometry_hints(GTK_WINDOW(g_window), NULL, &geom, GDK_HINT_MIN_SIZE);
	gtk_window_set_default_size(GTK_WINDOW(g_window), w, h);
}

static void fkcLoadHTML(const char *html) {
	if (!g_webview) return;
	WebKitWebContext *context = webkit_web_view_get_context(g_webview);
	webkit_web_context_register_uri_scheme(context, "fkc-ui", fkcServeUI, g_strdup(html), g_free);
	webkit_web_view_load_uri(g_webview, fkcUIURI);
}

static void fkcShowAndRun(void) {
	if (!g_window) return;
	gtk_widget_show_all(g_window);
	gtk_window_present(GTK_WINDOW(g_window));
	gtk_main();
}

static void fkcEval(const char *js) {
	if (!g_webview || !js) return;
#if WEBKIT_CHECK_VERSION(2, 40, 0)
	webkit_web_view_evaluate_javascript(g_webview, js, -1, NULL, NULL, NULL, NULL, NULL);
#else
	webkit_web_view_run_javascript(g_webview, js, NULL, NULL, NULL);
#endif
}

static void fkcPresent(void) {
	if (!g_window) return;
	gtk_window_deiconify(GTK_WINDOW(g_window));
	gtk_window_present(GTK_WINDOW(g_window));
}

static void fkcTerminate(void) {
	if (g_window) {
		gtk_widget_destroy(g_window);
		g_window = NULL;
		g_webview = NULL;
	}
	gtk_main_quit();
}
*/
import "C"

import (
	"bufio"
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
	"unsafe"

	"github.com/S4YN3X/F_ckCensor/assets"
)

const (
	width, height       = 980, 640
	minWidth, minHeight = 600, 480

	// ответ /wait приходит не позже чем через waitMax (20 с) — ждём с большим запасом
	waitClientTimeout = 60 * time.Second
	// столько ошибок связи подряд — значит, программа закрылась; одиночная ошибка
	// (сон системы, задержка) окно не закрывает
	waitMaxFailures = 3
)

var (
	idleMu    sync.Mutex
	idleQueue []func()

	invokeMu      sync.Mutex
	invokeHandler func(payload string)
)

func dispatchUI(f func()) {
	idleMu.Lock()
	idleQueue = append(idleQueue, f)
	needWake := len(idleQueue) == 1
	idleMu.Unlock()
	if needWake {
		C.fkcWakeup()
	}
}

//export fkcGoDrainIdle
func fkcGoDrainIdle() {
	for {
		idleMu.Lock()
		if len(idleQueue) == 0 {
			idleMu.Unlock()
			return
		}
		batch := idleQueue
		idleQueue = nil
		idleMu.Unlock()
		for _, f := range batch {
			f()
		}
	}
}

//export fkcGoInvoke
func fkcGoInvoke(payload *C.char) {
	s := C.GoString(payload)
	invokeMu.Lock()
	h := invokeHandler
	invokeMu.Unlock()
	if h != nil {
		go h(s)
	}
}

func evalJS(js string) {
	cs := C.CString(js)
	C.fkcEval(cs)
	C.free(unsafe.Pointer(cs))
}

// RunWindowProcess — точка входа процесса окна на Linux (флаг --window).
func RunWindowProcess(args []string) {
	runtime.LockOSThread()
	// На Wayland с проприетарным драйвером NVIDIA рендерер DMA-BUF в WebKit2GTK часто даёт
	// пустое окно или падает — отключаем его автоматически, если пользователь не задал переменную сам.
	if os.Getenv("WAYLAND_DISPLAY") != "" && os.Getenv("WEBKIT_DISABLE_DMABUF_RENDERER") == "" {
		if _, err := os.Stat("/dev/nvidia0"); err == nil {
			_ = os.Setenv("WEBKIT_DISABLE_DMABUF_RENDERER", "1")
		}
	}
	fs := flag.NewFlagSet("window", flag.ContinueOnError)
	port := fs.Int("ui-port", 0, "")
	zoom := fs.Float64("ui-zoom", 1, "")
	update := fs.Bool("ui-update", false, "")
	_ = fs.Parse(args)

	// токен — первой строкой stdin (см. Window.Show): в аргументах его увидели бы другие пользователи
	line, _ := bufio.NewReader(os.Stdin).ReadString('\n')
	token := strings.TrimSpace(line)
	if *port == 0 || token == "" {
		fmt.Fprintln(os.Stderr, "[ui] окно запущено без связи с программой")
		return
	}

	base := "http://127.0.0.1:" + strconv.Itoa(*port)
	client := &http.Client{Timeout: 30 * time.Second}
	call := func(path string, body any) ([]byte, error) {
		var rd io.Reader
		if body != nil {
			b, _ := json.Marshal(body)
			rd = bytes.NewReader(b)
		}
		req, _ := http.NewRequest("POST", base+path, rd)
		req.Header.Set("X-Token", token)
		resp, err := client.Do(req)
		if err != nil {
			return nil, err
		}
		defer resp.Body.Close()
		if resp.StatusCode != 200 {
			return nil, fmt.Errorf("программа ответила %d", resp.StatusCode)
		}
		return io.ReadAll(resp.Body)
	}

	px := func(v int) int { return int(float64(v) * (*zoom)) }
	splash := *update

	replyJS := func(id int, ok bool, payload string) {
		dispatchUI(func() {
			if ok {
				evalJS(fmt.Sprintf("window.__fkcReply && window.__fkcReply(%d, true, %s)", id, payload))
			} else {
				b, _ := json.Marshal(payload)
				evalJS(fmt.Sprintf("window.__fkcReply && window.__fkcReply(%d, false, %s)", id, string(b)))
			}
		})
	}

	invokeMu.Lock()
	invokeHandler = func(raw string) {
		var msg struct {
			ID   int               `json:"id"`
			Fn   string            `json:"fn"`
			Args []json.RawMessage `json:"args"`
		}
		if err := json.Unmarshal([]byte(raw), &msg); err != nil {
			return
		}
		switch msg.Fn {
		case "fkcState":
			b, err := call("/state", nil)
			if err != nil {
				replyJS(msg.ID, false, err.Error())
				return
			}
			replyJS(msg.ID, true, string(b))
		case "fkcAction":
			var name string
			var arg json.RawMessage
			if len(msg.Args) > 0 {
				_ = json.Unmarshal(msg.Args[0], &name)
			}
			if len(msg.Args) > 1 {
				arg = msg.Args[1]
			}
			if name == "expand" {
				// На Linux (особенно в тайлинговых композиторах Wayland вроде niri/Hyprland/Sway)
				// окно изначально открывается обычным и изменяемым, иначе композитор переводит
				// его в floating-режим с фиксированным размером заставки.
				replyJS(msg.ID, true, "null")
				return
			}
			b, err := call("/action", map[string]any{"name": name, "arg": arg})
			if err != nil {
				replyJS(msg.ID, false, err.Error())
				return
			}
			var res struct {
				Error string `json:"error"`
			}
			_ = json.Unmarshal(b, &res)
			if res.Error != "" {
				replyJS(msg.ID, false, res.Error)
				return
			}
			replyJS(msg.ID, true, "null")
		default:
			replyJS(msg.ID, true, "false")
		}
	}
	invokeMu.Unlock()

	splashJS := ""
	if splash {
		splashJS = "window.fkcSplash = true; window.fkcUpdate = true;"
	}
	initScript := fmt.Sprintf(`(function() {
  var seq = 0, pending = {};
  window.__fkcReply = function(id, ok, val) {
    var p = pending[id];
    if (!p) return;
    delete pending[id];
    if (ok) p.resolve(val); else p.reject(new Error(val));
  };
  function invoke(fn, args) {
    var id = ++seq;
    return new Promise(function(resolve, reject) {
      pending[id] = { resolve: resolve, reject: reject };
      window.webkit.messageHandlers.fkc.postMessage(JSON.stringify({ id: id, fn: fn, args: args }));
    });
  }
  window.fkcState = function() { return invoke('fkcState', []); };
  window.fkcAction = function(name, arg) { return invoke('fkcAction', [name, arg]); };
  window.fkcWindow = function(cmd) { return Promise.resolve(false); };
  window.fkcZoom = %g;
  window.fkcPlatform = 'linux';
  %s
  document.addEventListener('DOMContentLoaded', function() {
    var s = document.createElement('style');
    s.textContent = ':root{--tb:0px !important} #titlebar{display:none !important}';
    document.head.appendChild(s);
    document.documentElement.classList.add('linux');
  });
})();`, *zoom, splashJS)

	cTitle := C.CString("F_ckCensor")
	cInit := C.CString(initScript)
	icon := assets.IconPNG(false, true, 128)
	var iconPtr unsafe.Pointer
	if len(icon) > 0 {
		iconPtr = C.CBytes(icon)
	}
	ok := C.fkcInitWindow(cTitle, cInit, iconPtr, C.int(len(icon)))
	C.free(unsafe.Pointer(cTitle))
	C.free(unsafe.Pointer(cInit))
	if iconPtr != nil {
		C.free(iconPtr)
	}
	if ok == 0 {
		fmt.Fprintln(os.Stderr, "[ui] GTK / WebKit2GTK недоступен (проверьте DISPLAY / WAYLAND_DISPLAY)")
		return
	}

	// Не масштабируем minWidth/minHeight вместе с zoom выше разумного, чтобы при 150-200%
	// окно всё ещё помещалось в колонку тайлингового WM; дефолтный размер масштабируем.
	C.fkcInitSize(C.int(px(width)), C.int(px(height)), C.int(minWidth), C.int(minHeight))

	const uiPolicy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src https: data:; font-src data:; base-uri 'none'; form-action 'none'">`
	cHTML := C.CString(strings.Replace(assets.UIPage(), "<head>", "<head>"+uiPolicy, 1))
	C.fkcLoadHTML(cHTML)
	C.free(unsafe.Pointer(cHTML))

	// обновления от программы: новое состояние, сообщения, «на передний план», «закрыться»
	go func() {
		seq, focus := -1, -1
		long := &http.Client{Timeout: waitClientTimeout}
		failures := 0
		for {
			req, _ := http.NewRequest("GET", base+"/wait?seq="+strconv.Itoa(seq)+"&focus="+strconv.Itoa(focus), nil)
			req.Header.Set("X-Token", token)
			resp, err := long.Do(req)
			if err == nil && resp.StatusCode != 200 {
				resp.Body.Close()
				err = fmt.Errorf("программа ответила %d", resp.StatusCode)
			}
			if err != nil {
				if failures++; failures >= waitMaxFailures {
					dispatchUI(func() { C.fkcTerminate() })
					return
				}
				time.Sleep(time.Second)
				continue
			}
			failures = 0
			var r struct {
				Seq    int             `json:"seq"`
				Focus  int             `json:"focus"`
				Close  bool            `json:"close"`
				Toasts []string        `json:"toasts"`
				State  json.RawMessage `json:"state"`
			}
			_ = json.NewDecoder(resp.Body).Decode(&r)
			resp.Body.Close()
			if r.Close {
				dispatchUI(func() { C.fkcTerminate() })
				return
			}
			raise := focus >= 0 && r.Focus != focus
			seq, focus = r.Seq, r.Focus
			state, toasts := r.State, r.Toasts
			dispatchUI(func() {
				if len(state) > 0 {
					evalJS("window.fkcPush && window.fkcPush(" + string(state) + ")")
				}
				for _, t := range toasts {
					b, _ := json.Marshal(t)
					evalJS("window.fkcToast && window.fkcToast(" + string(b) + ")")
				}
				if raise {
					C.fkcPresent()
				}
			})
		}
	}()

	C.fkcShowAndRun()
}

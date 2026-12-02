# Окно установщика для dmgbuild (https://dmgbuild.readthedocs.io), его зовёт build.sh:
#   dmgbuild -s packaging/macos/dmg-settings.py -D app=…/F_ckCensor.app -D assets=packaging/macos "F_ckCensor" out.dmg
# Размеры и центры значков совпадают с dmg-background.py.
import os.path

app = defines["app"]  # noqa: F821 (подставляет dmgbuild)
here = defines.get("assets", "packaging/macos")  # noqa: F821 (папка с картинками фона)

files = [app]
symlinks = {"Applications": "/Applications"}
icon = os.path.join(app, "Contents", "Resources", "icon.icns")
format = "UDZO"
# рядом лежит dmg-background@2x.png — dmgbuild сам соберёт из пары картинку для Retina
background = os.path.join(here, "dmg-background.png")

# 660 x 400 — содержимое окна, ещё 32 pt — заголовок
window_rect = ((200, 140), (660, 432))
default_view = "icon-view"
show_status_bar = False
show_tab_view = False
show_toolbar = False
show_pathbar = False
show_sidebar = False
icon_size = 108
text_size = 12
icon_locations = {
    os.path.basename(app): (170, 214),
    "Applications": (490, 214),
}
hide_extensions = [os.path.basename(app)]

# -*- coding: utf-8 -*-
"""Sadeem OS 45 Shared UI Library (sadeem_ui).

Provides unified CSS loading, 18-language standard menu/shortcuts/About dialogs,
unified empty-state & confirmation dialogs, and RTL/LTR bidi isolation helpers.
"""

from __future__ import annotations

import locale
import os
from typing import Callable, Optional, Sequence

SADEEM_UI_CSS_PATH = "/usr/share/sadeem-ui/sadeem-ui.css"

RTL_LANGS = {"ar", "ur", "fa", "ps"}

_UI_STRINGS: dict[str, dict[str, str]] = {
    "en": {
        "shortcuts": "Keyboard Shortcuts",
        "about": "About",
        "quit": "Quit",
        "close_window": "Close Window",
        "general": "General",
        "developer": "Sadeem OS Project",
        "details": "Details",
        "cancel": "Cancel",
    },
    "ar": {
        "shortcuts": "اختصارات لوحة المفاتيح",
        "about": "حول التطبيق",
        "quit": "إنهاء",
        "close_window": "إغلاق النافذة",
        "general": "عام",
        "developer": "مشروع توزيعة سديم",
        "details": "تفاصيل",
        "cancel": "إلغاء",
    },
    "fr": {
        "shortcuts": "Raccourcis clavier",
        "about": "À propos",
        "quit": "Quitter",
        "close_window": "Fermer la fenêtre",
        "general": "Général",
        "developer": "Projet Sadeem OS",
        "details": "Détails",
        "cancel": "Annuler",
    },
    "es": {
        "shortcuts": "Atajos de teclado",
        "about": "Acerca de",
        "quit": "Salir",
        "close_window": "Cerrar ventana",
        "general": "General",
        "developer": "Proyecto Sadeem OS",
        "details": "Detalles",
        "cancel": "Cancelar",
    },
    "de": {
        "shortcuts": "Tastenkürzel",
        "about": "Info",
        "quit": "Beenden",
        "close_window": "Fenster schließen",
        "general": "Allgemein",
        "developer": "Sadeem OS Projekt",
        "details": "Details",
        "cancel": "Abbrechen",
    },
    "tr": {
        "shortcuts": "Klavye Kısayolları",
        "about": "Hakkında",
        "quit": "Çıkış",
        "close_window": "Pencereyi Kapat",
        "general": "Genel",
        "developer": "Sadeem OS Projesi",
        "details": "Ayrıntılar",
        "cancel": "İptal",
    },
    "ru": {
        "shortcuts": "Комбинации клавиш",
        "about": "О приложении",
        "quit": "Выход",
        "close_window": "Закрыть окно",
        "general": "Общие",
        "developer": "Проект Sadeem OS",
        "details": "Подробности",
        "cancel": "Отмена",
    },
    "pt": {
        "shortcuts": "Atalhos de teclado",
        "about": "Sobre",
        "quit": "Sair",
        "close_window": "Fechar janela",
        "general": "Geral",
        "developer": "Projeto Sadeem OS",
        "details": "Detalhes",
        "cancel": "Cancelar",
    },
    "it": {
        "shortcuts": "Scorciatoie da tastiera",
        "about": "Informazioni",
        "quit": "Esci",
        "close_window": "Chiudi finestra",
        "general": "Generale",
        "developer": "Progetto Sadeem OS",
        "details": "Dettagli",
        "cancel": "Annulla",
    },
    "zh": {
        "shortcuts": "键盘快捷键",
        "about": "关于",
        "quit": "退出",
        "close_window": "关闭窗口",
        "general": "常规",
        "developer": "Sadeem OS 项目",
        "details": "详细信息",
        "cancel": "取消",
    },
    "hi": {
        "shortcuts": "कीबोर्ड शॉर्टकट",
        "about": "परिचय",
        "quit": "बाहर निकलें",
        "close_window": "विंडो बंद करें",
        "general": "सामान्य",
        "developer": "Sadeem OS प्रोजेक्ट",
        "details": "विवरण",
        "cancel": "रद्द करें",
    },
    "ur": {
        "shortcuts": "کی بورڈ شارٹ کٹس",
        "about": "تعارف",
        "quit": "بند کریں",
        "close_window": "ونڈو بند کریں",
        "general": "عمومی",
        "developer": "سدیم او ایس پروجیکٹ",
        "details": "تفصیلات",
        "cancel": "منسوخ",
    },
    "ms": {
        "shortcuts": "Pintasan Papan Kekunci",
        "about": "Perihal",
        "quit": "Keluar",
        "close_window": "Tutup Tetingkap",
        "general": "Umum",
        "developer": "Projek Sadeem OS",
        "details": "Butiran",
        "cancel": "Batal",
    },
    "id": {
        "shortcuts": "Pintasan Papan Ketik",
        "about": "Tentang",
        "quit": "Keluar",
        "close_window": "Tutup Jendela",
        "general": "Umum",
        "developer": "Proyek Sadeem OS",
        "details": "Detail",
        "cancel": "Batal",
    },
    "fa": {
        "shortcuts": "میانبرهای صفحه‌کلید",
        "about": "درباره",
        "quit": "خروج",
        "close_window": "بستن پنجره",
        "general": "عمومی",
        "developer": "پروژه سیستم‌عامل سدیم",
        "details": "جزئیات",
        "cancel": "لغو",
    },
    "ps": {
        "shortcuts": "د کیبورډ لنډلارې",
        "about": "په اړه",
        "quit": "وتل",
        "close_window": "کړکۍ تړل",
        "general": "عمومي",
        "developer": "د سدیم OS پروژه",
        "details": "جزییات",
        "cancel": "لغوه کول",
    },
    "uz": {
        "shortcuts": "Klaviatura yorliqlari",
        "about": "Dastur haqida",
        "quit": "Chiqish",
        "close_window": "Oynani yopish",
        "general": "Umumiy",
        "developer": "Sadeem OS loyihasi",
        "details": "Tafsilotlar",
        "cancel": "Bekor qilish",
    },
    "tk": {
        "shortcuts": "Klawiatura gysga düwmeleri",
        "about": "Programma barada",
        "quit": "Çykmak",
        "close_window": "Penjiräni ýapmak",
        "general": "Umumy",
        "developer": "Sadeem OS taslamasy",
        "details": "Jikme-jiklikler",
        "cancel": "Ýatyrmak",
    },
}


def detect_lang() -> str:
    raw = (
        os.environ.get("LC_ALL")
        or os.environ.get("LC_MESSAGES")
        or os.environ.get("LANG")
        or (locale.getlocale()[0] or "en")
    )
    code = raw.split(".")[0].replace("-", "_").lower()
    if code in ("prs", "fa_af"):
        return "fa"
    base = code.split("_")[0]
    return base if base in _UI_STRINGS else "en"


def ui_t(key: str, lang: Optional[str] = None) -> str:
    l = lang or detect_lang()
    return _UI_STRINGS.get(l, _UI_STRINGS["en"]).get(key, _UI_STRINGS["en"].get(key, key))


def isolate_ltr(text: str) -> str:
    """Wrap numbers, dimensions, URLs, or signed degrees in Unicode LRI/PDI."""
    return f"\u2066{text}\u2069"


def load_sadeem_css(display=None) -> bool:
    """Load /usr/share/sadeem-ui/sadeem-ui.css if present on the system."""
    if not os.path.isfile(SADEEM_UI_CSS_PATH):
        return False
    try:
        import gi
        gi.require_version("Gtk", "4.0")
        from gi.repository import Gdk, Gtk

        disp = display or Gdk.Display.get_default()
        if disp is None:
            return False
        provider = Gtk.CssProvider()
        provider.load_from_path(SADEEM_UI_CSS_PATH)
        Gtk.StyleContext.add_provider_for_display(
            disp,
            provider,
            Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION - 1,
        )
        return True
    except Exception:
        return False


def show_about_dialog(
    parent,
    *,
    app_name: str,
    app_id: str,
    version: str,
    icon_name: Optional[str] = None,
    comments: str = "",
) -> None:
    import gi
    gi.require_version("Adw", "1")
    from gi.repository import Adw

    dlg = Adw.AboutDialog(
        application_name=app_name,
        application_icon=icon_name or app_id,
        version=version,
        developer_name=ui_t("developer"),
        website="https://github.com/saifdiv432",
        issue_url=f"https://github.com/saifdiv432/{app_id.split('.')[-1]}/issues",
        comments=comments,
    )
    dlg.present(parent)


def show_shortcuts_dialog(
    parent,
    groups: Sequence[tuple[str, Sequence[tuple[str, str]]]],
) -> None:
    import gi
    gi.require_version("Gtk", "4.0")
    from gi.repository import Gtk

    win = Gtk.ShortcutsWindow(transient_for=parent, modal=True)
    section = Gtk.ShortcutsSection(visible=True)
    for group_title, items in groups:
        grp = Gtk.ShortcutsGroup(title=group_title, visible=True)
        for accel, title in items:
            grp.append(Gtk.ShortcutsShortcut(accelerator=accel, title=title, visible=True))
        section.append(grp)
    win.add_section(section)
    win.present()


def attach_standard_actions(
    app,
    *,
    app_name: str,
    app_id: str,
    version: str,
    icon_name: Optional[str] = None,
    comments: str = "",
    shortcuts: Optional[Sequence[tuple[str, Sequence[tuple[str, str]]]]] = None,
    on_quit: Optional[Callable[[], None]] = None,
) -> None:
    """Register unified app.about, app.shortcuts (F1 / Ctrl+?), and app.quit (Ctrl+Q / Ctrl+W)."""
    import gi
    gi.require_version("Gio", "2.0")
    from gi.repository import Gio

    def _active_win():
        return app.get_active_window() if hasattr(app, "get_active_window") else None

    if not app.lookup_action("about"):
        about_act = Gio.SimpleAction.new("about", None)
        about_act.connect(
            "activate",
            lambda *_: show_about_dialog(
                _active_win(),
                app_name=app_name,
                app_id=app_id,
                version=version,
                icon_name=icon_name,
                comments=comments,
            ),
        )
        app.add_action(about_act)

    if not app.lookup_action("shortcuts"):
        default_groups = list(shortcuts or [])
        default_groups.append(
            (
                ui_t("general"),
                [
                    ("F1", ui_t("shortcuts")),
                    ("<Primary>q", ui_t("quit")),
                    ("<Primary>w", ui_t("close_window")),
                ],
            )
        )
        sc_act = Gio.SimpleAction.new("shortcuts", None)
        sc_act.connect("activate", lambda *_: show_shortcuts_dialog(_active_win(), default_groups))
        app.add_action(sc_act)
        app.set_accels_for_action("app.shortcuts", ["F1", "<Primary>question"])

    if not app.lookup_action("quit"):
        quit_act = Gio.SimpleAction.new("quit", None)
        quit_act.connect("activate", lambda *_: (on_quit() if on_quit else app.quit()))
        app.add_action(quit_act)
        app.set_accels_for_action("app.quit", ["<Primary>q", "<Primary>w"])


def build_empty_state(
    icon_name: str,
    title: str,
    description: str,
    *,
    primary_label: Optional[str] = None,
    on_primary: Optional[Callable[[], None]] = None,
):
    """Build a unified Sadeem empty-state view (Adw.StatusPage + single primary CTA)."""
    import gi
    gi.require_version("Gtk", "4.0")
    gi.require_version("Adw", "1")
    from gi.repository import Adw, Gtk

    page = Adw.StatusPage(
        icon_name=icon_name,
        title=title,
        description=description,
        vexpand=True,
        hexpand=True,
    )
    if primary_label and on_primary:
        btn = Gtk.Button(label=primary_label, halign=Gtk.Align.CENTER)
        btn.add_css_class("suggested-action")
        btn.add_css_class("sadeem-btn")
        btn.connect("clicked", lambda *_: on_primary())
        page.set_child(btn)
    return page

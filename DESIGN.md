# Sadeem OS 45 — Design System Contract (`DESIGN.md`)

**Core Principle:** *GNOME clarity on the surface, power on demand.*

All Sadeem OS 45 applications (Python/GTK4/Libadwaita and Rust/GTK4/Libadwaita) must follow this contract.

---

## 1. Six Enforceable Rules

1. **Primary visible, advanced one click away:** Place advanced/developer controls in a collapsible "Advanced" section at the bottom of the page or dialog.
2. **Primary action labeled by name:** Use icon-only buttons strictly for universally recognized controls, always paired with a tooltip.
3. **Nothing disabled without explanation:** Hide hardware features unavailable on the current machine (e.g. battery on desktops); explain why any temporarily disabled control is unavailable.
4. **Unified primary menu and shortcuts across all apps:** Every application exposes:
   - `Ctrl+Q` and `Ctrl+W` (Quit / Close)
   - `F1` / `Ctrl+?` (Keyboard Shortcuts dialog)
   - `About` (`Adw.AboutDialog` showing the app name and version)
5. **Arabic/RTL is first-class:** Media transport icons and timelines remain LTR (`Gtk.TextDirection.LTR`), physical left/right speaker controls stay LTR, window button placement accounts for RTL mirroring, and numbers/dimensions/URLs/signed degrees are isolated with `\u2066...\u2069`.
6. **User language over developer jargon:** Surface clear choices (e.g. Light / Balanced / Powerful) with technical details tucked under "Details".

---

## 2. Four Application Templates

| Template | Applications | Fixed Structure |
| --- | --- | --- |
| **Browse** | Store, Settings, Downloader, Gallery, AI Manager | Collapsible start-edge sidebar (`Adw.Breakpoint` ≤ `720sp`), primary menu in sidebar/header, search at top, primary action in content header. |
| **View** | Video Player, Gallery Viewer | Content fills window; floating auto-hiding controls; no permanent sidebar. |
| **Edit** | Image Editor (`sadeem-paint`), Video Editor (`sadeem-video-editor`) | Single compact header bar, start-edge scrollable tool strip, end-edge properties panel, primary Export button in consistent end position, floating action bars (`Gtk.Overlay`). |
| **Short Task** | Package Installer, Windows Runner, Uninstaller, Rumman | Icon, title, concise description, expandable Details, two bottom actions (Cancel / Primary), scrollable body. |

---

## 3. Unified Design Tokens

All apps load `/usr/share/sadeem-ui/sadeem-ui.css` when available and must follow these exact values:

- **Accent Color:** Always use `@accent_bg_color` and `@accent_color` (written by Sadeem Settings to `~/.config/gtk-4.0/gtk.css`, default `#7a1c33`). **Never hardcode hex accent colors (`#7a1c33`, `#64152a`, etc.) inside application CSS.**
- **Surfaces & Text:** Always use Libadwaita semantic colors (`@window_bg_color`, `@view_bg_color`, `@card_bg_color`, `@window_fg_color`, `@headerbar_bg_color`) so both Light and Dark schemes work seamlessly.
- **Corner Radii (3 values only):**
  - `6px` — small chips, badges, inline controls
  - `10px` — buttons, inputs, list items
  - `14px` — cards, popovers, dialogs
  - (`9999px` full pill reserved strictly for Sadeem Bar islands)
- **Spacing Scale:** `6px`, `12px`, `18px`, `24px`.
- **Minimum Window Size:** Never exceed `640×600` (target `360×480` with `Adw.Breakpoint` collapsing sidebars at `<= 720sp`).
- **Empty State:** App icon + clear single-sentence explanation + single primary action button.
- **Custom Symbolic Icons:** Use `sadeem-crop-symbolic`, `sadeem-arrow-symbolic`, `sadeem-text-symbolic`, and `sadeem-mute-region-symbolic` from `/usr/share/icons/hicolor/scalable/actions/`.

---

## 4. Pre-Publish Verification Checklist

1. Automated audit confirms zero hardcoded `#7a1c33` / `#64152a` hex accent overrides in application CSS.
2. Unit tests pass under both `LC_ALL=C.UTF-8` and `LC_ALL=ar_EG.UTF-8`.
3. Every app launches cleanly in Arabic (`LC_ALL=ar_EG.UTF-8`) in both Light and Dark modes, responds to accent color changes, fits half-screen (`<= 640×600`), and closes cleanly on `Ctrl+Q`.

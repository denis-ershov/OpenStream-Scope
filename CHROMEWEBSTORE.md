# Chrome Web Store Listing — OpenStream Scope

> Last Updated: 2026-12-08

## Store Listing

**Extension Name** [REQUIRED]
OpenStream Scope

**Short Description** [REQUIRED]
Visually inspect page elements, generate reliable CSS and XPath selectors, and extract structured data locally.

**Detailed Description** [REQUIRED]
OpenStream Scope is a visual web inspection and local data extraction workspace built around three steps: Inspect, Select, and Extract.

Key Features
Hover and click any element on a web page to inspect its tag, attributes, size, and surrounding structure without altering the page itself
Navigate smoothly between parent, child, and sibling elements with keyboard shortcuts or the hierarchy tree in the side panel
Get clean CSS and XPath selector suggestions with live match counts and one-click copying
Highlight every element matching your selector directly on the page to verify accuracy in real time
Automatically discover links, images, and text blocks inside a chosen section or across the entire page
Create custom extraction rules for text, links, images, attributes, data attributes, or markup, preview results immediately, and save reusable rule sets
Export and import rule sets as JSON files for easy backup and sharing
Use the movable floating quick-panel on the page for fast element picking and selector copying without leaving what you are viewing

How to Use
1. Click the OpenStream Scope icon in your toolbar to open the side panel alongside any standard web page.
2. Click "Выбрать элемент" (Pick element) and hover over the page to preview elements, then click to lock your selection or use Arrow keys to step up and down the page structure.
3. Switch to Discover to list links, images, or text blocks in your selected container, or switch to Rules to build, preview, and export your own extraction schemas.

Privacy & Local Processing
OpenStream Scope runs 100% locally in your browser. It makes zero external network requests, collects zero telemetry or analytics, and never transmits page content or user data to any third-party server. All saved schemas remain stored locally on your device.

Support & Source Code
Open-source (GPL-3.0). Report issues or share feedback at https://github.com/denis-ershov/OpenStream-Scope/issues

**Category** [REQUIRED]
Developer Tools

**Single Purpose** [REQUIRED]
Visually inspect elements on web pages, generate CSS/XPath selectors, and extract structured data locally.

**Primary Language** [REQUIRED]
English


## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `dist/chrome/icons/icon-128.png` |
| Screenshot 1 [REQUIRED] | 1280×800 or 640×400 | ⬜ Not created | `store/screenshot-1-inspect.png` |
| Screenshot 2 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Not created | `store/screenshot-2-discover.png` |
| Screenshot 3 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Not created | `store/screenshot-3-rules.png` |
| Screenshot 4 | 1280×800 or 640×400 | ⬜ Not created | `store/screenshot-4-floating-panel.png` |
| Screenshot 5 | 1280×800 or 640×400 | ⬜ Not created | — |
| Small Promo Tile [RECOMMENDED] | 440×280 | ⬜ Not created | `store/promo-small.png` |
| Marquee Promo Tile | 1400×560 | ⬜ Not created | — |

### Screenshot Notes
- **Screenshot 1 (Inspect mode):** Show a clean web page with an element highlighted in purple/blue and the side panel open on the Inspect tab displaying the element summary, hierarchy tree, and generated CSS/XPath selector candidates with match counts.
- **Screenshot 2 (Discover mode):** Show the Discover tab listing deduplicated links/images/texts found inside a selected page section, with the one-click "Создать правило" (Create rule) action.
- **Screenshot 3 (Rules & Preview):** Show the Rules tab with a configured rule, live extracted data preview list, and the JSON Export/Import controls.
- **Screenshot 4 (Floating Quick-Panel):** Show the movable floating quick-panel docked on the page alongside active element highlighting and one-click selector copying.


## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `activeTab` | permissions | Grants temporary access to the active tab solely when the user clicks the extension icon or initiates inspection, enabling element picking, visual highlighting, and local data extraction on the current page without broad permanent access. |
| `scripting` | permissions | Required to inject the on-page element picker, highlight overlay, and floating quick-panel into the active tab when the user opens the workspace or activates inspection. |
| `storage` | permissions | Used strictly locally to persist user-created extraction schemas (`storage.local`) and temporary per-tab inspection state such as the active mode and last selected element (`storage.session`). |
| `tabs` | permissions | Used to read the active tab's ID and URL so the side panel can detect restricted browser/store pages, reset or synchronize state when the user switches tabs or navigates, and clear temporary tab state when a tab is closed. |
| `sidePanel` | permissions | Required to display the extension's main workspace (Inspect, Discover, and Rules tabs) inside Chrome's native side panel alongside the inspected web page. |
| `http://*/*`, `https://*/*` | optional_host_permissions | Requested only on demand when the user explicitly clicks the "Предоставить доступ" (Grant access) button in the side panel for a site where on-demand host access is needed (for example, reconnecting after page navigation). Never requested or granted automatically at install time. |


## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** No

- **100% Local Processing:** All page inspection, selector generation, link discovery, and rule execution happen exclusively inside the user's browser.
- **Zero External Requests:** The extension contains no remote API calls (`fetch`, `XMLHttpRequest`, `WebSocket`), no remote code loading, and no telemetry or analytics SDKs.
- **Zero Third-Party Sharing:** Extracted data, saved schemas, and browsing URLs never leave the user's device unless the user manually copies or exports a JSON file.

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes


## Privacy Policy

**Privacy Policy URL** [REQUIRED]
Pending publication before submission (recommended: publish `PRIVACY.md` via GitHub Pages or repository link at `https://github.com/denis-ershov/OpenStream-Scope`).


## Distribution

**Visibility**: Public
**Regions**: All regions


## Developer Info

**Publisher Name** [REQUIRED]
Denis Ershov

**Contact Email** [REQUIRED]
W1ns-Smile@yandex.ru

**Support URL / Email** [RECOMMENDED]
https://github.com/denis-ershov/OpenStream-Scope/issues

**Homepage URL** [RECOMMENDED]
https://github.com/denis-ershov/OpenStream-Scope


## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 0.1.0 | 2026-12-08 | Initial MVP release: visual element inspector, CSS/XPath selector generators, Shadow DOM highlight overlay & floating quick-panel, Discover mode, local Rules builder with JSON import/export. | Draft |


## Review Notes

### Known Issues / Limitations
- **UI & Manifest Localization in v0.1.0:** In `0.1.0`, the in-app interface labels and `manifest.json` `"description"` are in Russian (`ru`). If submitting with `Primary Language: English`, either update `"description"` in `scripts/generate-manifest.mjs` / `dist/chrome/manifest.json` to English (and/or add `_locales/en` & `_locales/ru`) or set Primary Language to Russian (`ru`) with matching Russian listing copy so the store language matches the extension UI.
- **Restricted Pages:** Browser internal pages (`chrome://`, `about:`, `edge://`, `moz-extension://`) and extension stores (`chromewebstore.google.com`, `addons.mozilla.org`, `microsoftedge.microsoft.com/addons`) cannot be inspected by browser security design; the side panel displays a clear informational state in these cases.
- **Cross-Origin Frames:** Elements inside cross-origin `<iframe>` documents are not inspected due to the browser Same-Origin Policy.

### Краткое резюме для команды (RU)
- Листинг подготовлен по требованиям Chrome Web Store (`modern-web-guidance-plugin`): пользовательское описание без упоминания технических деталей реализации, точные обоснования для всех 5 разрешений и `optional_host_permissions`, декларация 100% локальной работы без телеметрии и внешних запросов.
- Перед отправкой в CWS нужно: (1) сделать 3–4 скриншота интерфейса (`1280×800`) и промо-тайл (`440×280`), (2) опубликовать URL политики конфиденциальности, (3) согласовать язык `manifest.json` / UI (`ru` vs `en`) с выбранным `Primary Language` карточки в CWS.

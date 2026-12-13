# Rainbow Brackets for Obsidian

Makes nested brackets readable in plain Markdown text — like rainbow brackets in VS Code.

- **Colors by depth** — `()`, `[]` and `{}` are colored by nesting level (4 colors by default, up to 6, cycling). Both brackets of a pair share a color.
- **Pair at the cursor** — the bracket next to the cursor and its match get a highlight. In Reading view — the pair under the mouse.
- **Unmatched brackets** — shown in red with a dotted underline. In `[ ( ]` only the `(` is flagged.

Ignored: brackets inside inline code, code blocks, math (`$...$`) and frontmatter, escaped brackets (`\(`), and ordered list markers like `1)` / `a)` at the start of a line.

Works in the editor (Live Preview and Source mode) and in Reading view, including embedded notes and the callouts and tables that Live Preview renders. Desktop and mobile. Exported PDFs keep brackets as plain text.

In Reading view each block (paragraph, list, table, callout) is matched on its own, so a pair split across two paragraphs is matched only in the editor. Escaped brackets can't be told apart there either: the rendered text no longer has the `\`.

## Settings

- Turn each feature on or off: colors by depth, pair highlight, unmatched brackets, Reading view.
- Number of colors (1–6).
- A color for every level and for unmatched brackets, separately for the dark and the light theme. The arrow button restores the default.

## Installation

**From Community plugins:** Settings → Community plugins → Browse → search "Rainbow Brackets".

**Manually:** download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/yndarra/obsidian-rainbow-brackets/releases/latest) into `<your vault>/.obsidian/plugins/rainbow-brackets/`, then enable the plugin in Settings → Community plugins.

**With [BRAT](https://github.com/TfTHacker/obsidian42-brat):** add `yndarra/obsidian-rainbow-brackets`.

## Customizing with CSS

Colors are easiest to change in the settings. A CSS snippet (Settings → Appearance → CSS snippets) still works and takes priority over them:

```css
body.theme-dark {
	--rb-0: #ffb20d;  /* level 1 */
	--rb-1: #da70d6;  /* level 2 */
	--rb-2: #4fc1ff;  /* level 3 */
	--rb-3: #6fdc8c;  /* level 4 */
	--rb-4: #9d8cff;  /* level 5 */
	--rb-5: #3fd1c1;  /* level 6 */
	--rb-bad: #ff4d4d;                       /* unmatched */
	--rb-active-bg: rgba(255, 255, 255, .18); /* pair at the cursor */
}
body.theme-light { /* same variables for the light theme */ }
```

## Development

No build step — `main.js` is the plugin itself. Tests: `node --test`.

---

## По-русски

Плагин подсвечивает скобки в обычном тексте заметок: раскрашивает их по уровню вложенности, выделяет пару к скобке у курсора (в режиме чтения — под мышью) и показывает красным скобки без пары. Скобки в коде, формулах и маркеры списков вида `1)` не трогает. Работает в редакторе и в режиме чтения. В настройках плагина можно выключить любую функцию, выбрать число цветов (1–6) и сами цвета для тёмной и светлой темы.

## License

[MIT](LICENSE)

// Rainbow Brackets — an Obsidian plugin.
// In the editor (Live Preview and Source mode) it:
//   1. Colors () [] {} by nesting depth (colors cycle).
//   2. Highlights the pair of the bracket next to the cursor.
//   3. Marks brackets without a pair in red.
// In Reading view it does the same for rendered notes; the pair is highlighted on mouse hover.
// Brackets inside code (`...`, ```...```), math ($...$) and frontmatter are ignored.
// Every feature and every color can be changed in the plugin settings.
//
// Plain JS, no build step: Obsidian provides 'obsidian' and '@codemirror/*'
// to plugins through require, so no bundler is needed.

const { Plugin, PluginSettingTab, Setting, MarkdownView, debounce } = require('obsidian');
const { ViewPlugin, Decoration } = require('@codemirror/view');
const { RangeSetBuilder } = require('@codemirror/state');
const { syntaxTree } = require('@codemirror/language');

// Opening and closing brackets. The index in the string is the bracket "type",
// so '(' and ')' share type 0, '[' and ']' type 1, '{' and '}' type 2.
const OPEN = '([{';
const CLOSE = ')]}';

// Maximum number of cycling colors. Must match the rb-depth-N classes in styles.css.
const MAX_LEVELS = 6;

// Default colors. The same values are the var() fallbacks in styles.css — keep them in sync.
// Keys are CSS variable suffixes: the setting 'dark-0' becomes --rb-dark-0 on <body>.
const DEFAULT_COLORS = {
	'dark-0': '#ffb20d',  // level 1 — amber
	'dark-1': '#da70d6',  // level 2 — orchid
	'dark-2': '#4fc1ff',  // level 3 — light blue
	'dark-3': '#6fdc8c',  // level 4 — green
	'dark-4': '#9d8cff',  // level 5 — violet
	'dark-5': '#3fd1c1',  // level 6 — teal
	'dark-bad': '#ff4d4d', // unmatched
	'light-0': '#c57815',
	'light-1': '#a626a4',
	'light-2': '#0070c1',
	'light-3': '#2e8b57',
	'light-4': '#5a4bd1',
	'light-5': '#138a7e',
	'light-bad': '#e00000',
};

const DEFAULT_SETTINGS = {
	colorByDepth: true,   // color pairs by nesting depth
	highlightPair: true,  // highlight the pair at the cursor (on hover in Reading view)
	markUnmatched: true,  // mark brackets without a pair in red
	readingView: true,    // also process rendered markdown (Reading view, embeds, callouts)
	levels: 4,            // number of cycling colors, 1..MAX_LEVELS
	colors: {},           // overrides of DEFAULT_COLORS; a missing key means "default"
};

// Ordered list markers like "1) ...", "a) ...", "б) ..." at the start of a line.
// Their ')' is not a bracket, otherwise every such item would be flagged as unmatched.
const LIST_MARKER = /^\s*(\d+|[a-zA-Zа-яА-ЯёЁ])\)$/;

// Syntax tree nodes whose brackets are ignored: inline code, code blocks, math, frontmatter.
// Obsidian names them e.g. "inline-code", "hmd-codeblock", "math", "hmd-frontmatter".
const SKIP_NODE = /code|math|frontmatter/i;

// Collects [from, to) ranges where brackets must not be analyzed.
// Obsidian's markdown tree is flat (tokens follow each other), so the ranges
// come out sorted by `from`, which lets matchBrackets() walk them in a single pass.
function collectSkipRanges(state) {
	const ranges = [];
	syntaxTree(state).iterate({
		enter(node) {
			if (SKIP_NODE.test(node.name)) {
				ranges.push([node.from, node.to]);
				return false; // the whole node is skipped, no need to descend
			}
		},
	});
	return ranges;
}

// Main pass over a text: finds every bracket and its pair.
// `skip` is a sorted list of [from, to) ranges to ignore (code, math, ...).
// Returns an array of items sorted by position:
//   pos     — position of the bracket character in the text
//   depth   — nesting depth (selects the color)
//   partner — index of the matching bracket in the same array, or -1 if unmatched
function matchBrackets(text, skip) {
	let si = 0;              // current skip range (walked in parallel with the text)
	let lineStart = 0;       // start of the current line, for the list marker check
	const items = [];
	const stack = [];        // indices of opening brackets that are still open

	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (ch === '\n') { lineStart = i + 1; continue; }

		const o = OPEN.indexOf(ch);
		const c = CLOSE.indexOf(ch);
		if (o < 0 && c < 0) continue;

		// Skip brackets inside code / math / frontmatter
		while (si < skip.length && skip[si][1] <= i) si++;
		if (si < skip.length && skip[si][0] <= i) continue;

		// An escaped "\(" in Markdown is a literal character, not a bracket
		if (i > 0 && text[i - 1] === '\\') continue;

		if (o >= 0) {
			// Opening bracket: depth = how many brackets are currently open
			items.push({ pos: i, depth: stack.length, partner: -1, type: o });
			stack.push(items.length - 1);
			continue;
		}

		// ')' of a list marker "1)" is not a bracket.
		// The text from line start up to this ')' must be exactly the marker,
		// followed by whitespace or end of text.
		if (ch === ')' && LIST_MARKER.test(text.slice(lineStart, i + 1))
			&& (i + 1 >= text.length || /\s/.test(text[i + 1]))) continue;

		const item = { pos: i, depth: stack.length, partner: -1, type: c };
		items.push(item);
		const idx = items.length - 1;

		// Find the nearest open bracket of the same type.
		// E.g. in "[ ( ]" the ']' matches '[' and the '(' in between stays unmatched.
		let k = stack.length - 1;
		while (k >= 0 && items[stack[k]].type !== c) k--;
		if (k < 0) continue; // no pair: partner stays -1, the bracket turns red

		// Everything opened above the match is dropped from the stack
		// and keeps partner = -1, i.e. stays unmatched.
		stack.length = k + 1;
		const oi = stack.pop();
		items[oi].partner = idx;
		item.partner = oi;
		item.depth = items[oi].depth; // both brackets of a pair share a color
	}
	// Openers left on the stack at the end are unmatched too (partner = -1).
	return items;
}

// Editor version: the whole document, with code/math/frontmatter taken from the syntax tree.
function analyze(state) {
	return matchBrackets(state.doc.toString(), collectSkipRanges(state));
}

// CSS classes for one bracket according to the settings, or null if it stays plain.
// The "pair at the cursor" highlight (rb-active) is added separately by the caller.
function bracketClass(it, s) {
	if (it.partner < 0) return s.markUnmatched ? 'rb-bracket rb-unmatched' : null;
	return s.colorByDepth ? 'rb-bracket rb-depth-' + (it.depth % s.levels) : null;
}

// Binary search: index of the first item with pos >= target.
function lowerBound(items, target) {
	let lo = 0, hi = items.length;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (items[mid].pos < target) lo = mid + 1; else hi = mid;
	}
	return lo;
}

// Decorations cached by class string, so we don't create an object per character.
const markCache = new Map();
function markFor(cls) {
	let m = markCache.get(cls);
	if (!m) { m = Decoration.mark({ class: cls }); markCache.set(cls, m); }
	return m;
}

// The editor extension. A new one is created whenever the settings change,
// so CodeMirror rebuilds the decorations of every open editor.
function createEditorExtension(s) {
	return ViewPlugin.fromClass(class {
		constructor(view) {
			this.items = analyze(view.state);
			this.decorations = this.build(view);
		}

		update(u) {
			// Obsidian parses the document incrementally, so recompute both when the text
			// changes and when the parser updates the tree (code/math ranges may shift).
			const treeChanged = syntaxTree(u.startState) !== syntaxTree(u.state);
			if (u.docChanged || treeChanged) this.items = analyze(u.state);
			if (u.docChanged || treeChanged || u.viewportChanged || u.selectionSet) {
				this.decorations = this.build(u.view);
			}
		}

		build(view) {
			const items = this.items;

			// Look for a bracket next to the cursor: first to the left (just typed),
			// then to the right. Highlight it and its pair.
			const active = new Set();
			if (s.highlightPair) {
				const head = view.state.selection.main.head;
				for (const p of [head - 1, head]) {
					const j = lowerBound(items, p);
					if (j < items.length && items[j].pos === p) {
						active.add(j);
						if (items[j].partner >= 0) active.add(items[j].partner);
						break;
					}
				}
			}

			// Decorate only the visible part of the document — fast even on large notes.
			const builder = new RangeSetBuilder();
			for (const { from, to } of view.visibleRanges) {
				for (let j = lowerBound(items, from); j < items.length && items[j].pos < to; j++) {
					const it = items[j];
					let cls = bracketClass(it, s);
					if (active.has(j)) cls = (cls || 'rb-bracket') + ' rb-active';
					if (cls) builder.add(it.pos, it.pos + 1, markFor(cls));
				}
			}
			return builder.finish();
		}
	}, {
		decorations: (v) => v.decorations,
	});
}

// ---------------------------------------------------------------------------
// Reading view (rendered markdown)
// ---------------------------------------------------------------------------

// Elements whose text is not analyzed: code, math, frontmatter, embedded notes
// (they are processed separately as their own sections), form controls,
// and brackets that are already wrapped.
const RENDERED_SKIP = [
	'code', 'pre', '.math', 'mjx-container', '.frontmatter', '.internal-embed', '.markdown-embed',
	'svg', 'script', 'style', 'button', 'input', 'textarea', 'select', '.rb-bracket',
].join(',');

// Block elements: their boundaries count as line breaks (for the "а)" list marker check).
const BLOCK_TAGS = new Set([
	'P', 'DIV', 'LI', 'UL', 'OL', 'DL', 'DT', 'DD', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
	'BLOCKQUOTE', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TD', 'TH', 'HR',
	'SECTION', 'DETAILS', 'SUMMARY', 'FIGURE', 'FIGCAPTION',
]);

// Flattens the text of a rendered element into one string.
// Returns { text, nodes, starts }: nodes[k] is a text node whose data begins at text[starts[k]].
// <br> and block boundaries add '\n' that belongs to no node.
function collectRenderedText(root) {
	let text = '';
	const nodes = [];
	const starts = [];
	const walk = (parent) => {
		for (const child of Array.from(parent.childNodes)) {
			if (child.nodeType === 3) {           // text node
				nodes.push(child);
				starts.push(text.length);
				text += child.data;
			} else if (child.nodeType === 1) {    // element
				if (child.matches(RENDERED_SKIP)) continue;
				if (child.tagName === 'BR') { text += '\n'; continue; }
				const block = BLOCK_TAGS.has(child.tagName);
				if (block) text += '\n';
				walk(child);
				if (block) text += '\n';
			}
		}
	};
	walk(root);
	return { text, nodes, starts };
}

// Wrapped bracket span → the span of its pair, for the hover highlight.
// A WeakMap, so spans of re-rendered notes are freed together with their DOM.
const renderedPartners = new WeakMap();

// mouseover / mouseout on a rendered section: toggles the highlight of a bracket and its pair.
function onRenderedHover(e) {
	const t = e.target;
	if (!t || !t.classList || !t.classList.contains('rb-bracket')) return;
	const on = e.type === 'mouseover';
	t.classList.toggle('rb-active', on);
	const p = renderedPartners.get(t);
	if (p) p.classList.toggle('rb-active', on);
}

// Markdown post-processor: wraps the brackets of one rendered section in colored spans.
// Each section (paragraph, list, table, callout...) is matched on its own, so a pair
// that spans two paragraphs is matched in the editor but not here.
function colorRendered(el, s) {
	if (!/[()[\]{}]/.test(el.textContent || '')) return; // fast path: no brackets at all

	const { text, nodes, starts } = collectRenderedText(el);
	const items = matchBrackets(text, []);
	const spans = new Array(items.length);
	const doc = el.ownerDocument;

	// Go from the last bracket to the first: splitting a text node keeps its beginning
	// in the same node object, so positions of the earlier brackets stay valid.
	let k = nodes.length - 1;
	for (let j = items.length - 1; j >= 0; j--) {
		const it = items[j];
		let cls = bracketClass(it, s);
		// A plain bracket of a pair is still wrapped when hover highlighting is on
		if (!cls && s.highlightPair && it.partner >= 0) cls = 'rb-bracket';
		if (!cls) continue;

		while (starts[k] > it.pos) k--; // the text node that contains this bracket
		const bracketNode = nodes[k].splitText(it.pos - starts[k]);
		bracketNode.splitText(1); // the text after the bracket goes into a new node
		const span = doc.createElement('span');
		span.className = cls;
		span.textContent = bracketNode.data;
		bracketNode.replaceWith(span);
		spans[j] = span;
	}

	if (!s.highlightPair) return;
	for (let j = 0; j < items.length; j++) {
		const p = items[j].partner;
		if (spans[j] && p >= 0 && spans[p]) renderedPartners.set(spans[j], spans[p]);
	}
	el.addEventListener('mouseover', onRenderedHover);
	el.addEventListener('mouseout', onRenderedHover);
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

const HEX_COLOR = /^#[0-9a-f]{6}$/;

// Fills in missing fields and drops invalid values (data.json may be edited by hand or synced).
function normalizeSettings(data) {
	const d = data && typeof data === 'object' ? data : {};
	const s = Object.assign({}, DEFAULT_SETTINGS);
	for (const key of ['colorByDepth', 'highlightPair', 'markUnmatched', 'readingView']) {
		if (typeof d[key] === 'boolean') s[key] = d[key];
	}
	const levels = Math.round(Number(d.levels));
	if (levels >= 1 && levels <= MAX_LEVELS) s.levels = levels;
	s.colors = {};
	if (d.colors && typeof d.colors === 'object') {
		for (const key of Object.keys(DEFAULT_COLORS)) {
			const v = String(d.colors[key] || '').toLowerCase();
			if (HEX_COLOR.test(v) && v !== DEFAULT_COLORS[key]) s.colors[key] = v;
		}
	}
	return s;
}

class RainbowBracketsSettingTab extends PluginSettingTab {
	constructor(app, plugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display() {
		const { containerEl } = this;
		const plugin = this.plugin;
		const s = plugin.settings;
		containerEl.empty();

		const toggle = (name, desc, key) => new Setting(containerEl)
			.setName(name)
			.setDesc(desc)
			.addToggle((t) => t.setValue(s[key]).onChange(async (v) => {
				s[key] = v;
				await plugin.saveSettings();
				plugin.refresh();
			}));

		toggle('Color by nesting depth',
			'Both brackets of a pair share a color. Colors repeat after the last level.',
			'colorByDepth');
		toggle('Highlight matching pair',
			'The bracket next to the cursor and its pair. In Reading view — on mouse hover.',
			'highlightPair');
		toggle('Mark unmatched brackets',
			'Brackets without a pair are shown in red with a dotted underline.',
			'markUnmatched');
		toggle('Reading view',
			'Also color brackets in Reading view, embedded notes and rendered callouts and tables. '
			+ 'There each block is matched on its own.',
			'readingView');

		new Setting(containerEl)
			.setName('Colors')
			.setDesc('Left picker — dark theme, right picker — light theme.')
			.setHeading();

		new Setting(containerEl)
			.setName('Number of colors')
			// The current value is in the text: older Obsidian versions don't show it next to the slider
			.setDesc(s.levels + ' of ' + MAX_LEVELS + ' — nesting levels with their own color.')
			.addSlider((sl) => sl
				.setLimits(1, MAX_LEVELS, 1)
				.setValue(s.levels)
				.onChange(async (v) => {
					s.levels = v;
					await plugin.saveSettings();
					plugin.refresh();
					this.display(); // show or hide the level rows below
				}));

		for (let i = 0; i < s.levels; i++) this.colorRow('Level ' + (i + 1), String(i));
		this.colorRow('Unmatched', 'bad');
	}

	// One row with two color pickers (dark and light theme) and a reset button.
	colorRow(name, slot) {
		const plugin = this.plugin;
		const pickers = [];
		const setting = new Setting(this.containerEl).setName(name);
		for (const theme of ['dark', 'light']) {
			const key = theme + '-' + slot;
			setting.addColorPicker((c) => {
				pickers.push({ c, key });
				c.setValue(plugin.settings.colors[key] || DEFAULT_COLORS[key])
					.onChange((v) => plugin.setColor(key, v));
			});
		}
		setting.addExtraButton((b) => b
			.setIcon('rotate-ccw')
			.setTooltip('Restore default')
			.onClick(() => {
				for (const { c, key } of pickers) {
					plugin.setColor(key, null);
					c.setValue(DEFAULT_COLORS[key]);
				}
			}));
	}
}

// ---------------------------------------------------------------------------
// Plugin
// ---------------------------------------------------------------------------

module.exports = class RainbowBracketsPlugin extends Plugin {
	async onload() {
		this.settings = normalizeSettings(await this.loadData());
		// Saving while a color picker is dragged would write data.json dozens of times
		this.saveSettingsSoon = debounce(() => this.saveSettings(), 500, true);

		// The array is registered once; refresh() swaps its content for a new extension
		this.editorExtension = [createEditorExtension(this.settings)];
		this.registerEditorExtension(this.editorExtension);

		this.registerMarkdownPostProcessor((el) => {
			if (this.settings.readingView) colorRendered(el, this.settings);
		});

		this.addSettingTab(new RainbowBracketsSettingTab(this.app, this));

		// Custom colors are CSS variables on <body>; popout windows have their own <body>
		this.applyColors();
		this.registerEvent(this.app.workspace.on('window-open', (_win, win) => {
			this.applyColorsTo(win.document);
		}));
	}

	onunload() {
		for (const doc of this.documents()) this.applyColorsTo(doc, true);
	}

	// Settings changed in data.json from outside (e.g. by sync)
	async onExternalSettingsChange() {
		this.settings = normalizeSettings(await this.loadData());
		this.applyColors();
		this.refresh();
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}

	// Sets one color ('dark-0' ... 'light-bad'); null or the default value removes the override.
	setColor(key, value) {
		const v = String(value || '').toLowerCase();
		if (HEX_COLOR.test(v) && v !== DEFAULT_COLORS[key]) this.settings.colors[key] = v;
		else delete this.settings.colors[key];
		this.applyColors(); // CSS variables — editors and Reading view update instantly
		this.saveSettingsSoon();
	}

	// Main window plus every popout window that holds a leaf
	documents() {
		const docs = new Set([document]);
		this.app.workspace.iterateAllLeaves((leaf) => docs.add(leaf.view.containerEl.ownerDocument));
		return docs;
	}

	applyColors() {
		for (const doc of this.documents()) this.applyColorsTo(doc);
	}

	// Writes --rb-dark-0 ... --rb-light-bad to <body>. An empty value removes the variable,
	// and styles.css falls back to the default color.
	applyColorsTo(doc, clear) {
		const props = {};
		for (const key of Object.keys(DEFAULT_COLORS)) {
			props['--rb-' + key] = (!clear && this.settings.colors[key]) || '';
		}
		doc.body.setCssProps(props);
	}

	// Applies toggles and the number of colors: rebuilds editors and re-renders Reading view.
	refresh() {
		this.editorExtension.length = 0;
		this.editorExtension.push(createEditorExtension(this.settings));
		this.app.workspace.updateOptions();
		for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
			if (leaf.view instanceof MarkdownView) leaf.view.previewMode.rerender(true);
		}
	}
};

// Exported for the unit tests in test/ (not used by Obsidian)
Object.assign(module.exports, {
	analyze, matchBrackets, bracketClass, collectRenderedText, normalizeSettings,
	DEFAULT_COLORS, MAX_LEVELS,
});

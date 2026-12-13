// Unit tests for the bracket analysis. Run: node --test
// Obsidian / CodeMirror modules are stubbed — only the pure functions are tested here.
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

const originalLoad = Module._load;
Module._load = function (request, ...rest) {
	if (request === 'obsidian') {
		return { Plugin: class {}, PluginSettingTab: class {}, Setting: class {}, MarkdownView: class {}, debounce: (f) => f };
	}
	if (request === '@codemirror/view') return { ViewPlugin: { fromClass: () => ({}) }, Decoration: { mark: (x) => x } };
	if (request === '@codemirror/state') return { RangeSetBuilder: class {} };
	if (request === '@codemirror/language') return { syntaxTree: () => ({ iterate() {} }) };
	return originalLoad.call(this, request, ...rest);
};
const {
	analyze, matchBrackets, bracketClass, collectRenderedText, normalizeSettings, DEFAULT_COLORS,
} = require('../main.js');

// Compact form: each bracket as "<char><depth>" or "<char>!" when unmatched
function show(text, skip) {
	const items = skip ? matchBrackets(text, skip) : analyze({ doc: { toString: () => text } });
	return items.map((x) => text[x.pos] + (x.partner < 0 ? '!' : x.depth)).join(' ');
}

test('nested brackets get depths', () => {
	assert.strictEqual(show('a (b [c {d}] e) f'), '(0 [1 {2 }2 ]1 )0');
});

test('crossed brackets: the inner opener is unmatched', () => {
	assert.strictEqual(show('[ ( ]'), '[0 (! ]0');
});

test('stray brackets are unmatched', () => {
	assert.strictEqual(show('x ) y'), ')!');
	assert.strictEqual(show('(( z'), '(! (!');
});

test('list markers are not brackets', () => {
	assert.strictEqual(show('1) item\nа) item (ok)'), '(0 )0');
	assert.strictEqual(show('1)x'), ')!');
});

test('escaped brackets are ignored', () => {
	assert.strictEqual(show('\\( x (y)'), '(0 )0');
});

test('skip ranges hide brackets (code, math)', () => {
	//                     0123456789012345
	assert.strictEqual(show('(a `)` b) $(x$ ', [[3, 6], [10, 14]]), '(0 )0');
});

// --- classes and settings ---

const defaults = normalizeSettings(undefined);

test('bracket classes follow the settings', () => {
	const pair = { depth: 5, partner: 1 };
	const bad = { depth: 0, partner: -1 };
	assert.strictEqual(bracketClass(pair, defaults), 'rb-bracket rb-depth-1'); // 5 % 4 levels
	assert.strictEqual(bracketClass(pair, { ...defaults, levels: 6 }), 'rb-bracket rb-depth-5');
	assert.strictEqual(bracketClass(pair, { ...defaults, levels: 1 }), 'rb-bracket rb-depth-0');
	assert.strictEqual(bracketClass(bad, defaults), 'rb-bracket rb-unmatched');
	assert.strictEqual(bracketClass(pair, { ...defaults, colorByDepth: false }), null);
	assert.strictEqual(bracketClass(bad, { ...defaults, markUnmatched: false }), null);
});

test('settings: defaults, invalid values and default colors are dropped', () => {
	assert.deepStrictEqual(defaults, {
		colorByDepth: true, highlightPair: true, markUnmatched: true, readingView: true, levels: 4, colors: {},
	});
	const s = normalizeSettings({
		levels: 9, readingView: false, markUnmatched: 'no',
		colors: { 'dark-0': '#FF0000', 'dark-1': 'red', 'light-2': DEFAULT_COLORS['light-2'], junk: '#123456' },
	});
	assert.strictEqual(s.levels, 4);
	assert.strictEqual(s.readingView, false);
	assert.strictEqual(s.markUnmatched, true);
	assert.deepStrictEqual(s.colors, { 'dark-0': '#ff0000' });
	assert.strictEqual(normalizeSettings({ levels: 6 }).levels, 6);
});

// --- Reading view: text of rendered HTML ---

// Minimal DOM: just what collectRenderedText() touches
function txt(data) { return { nodeType: 3, data }; }
function el(tag, cls, ...childNodes) {
	return {
		nodeType: 1, tagName: tag.toUpperCase(), childNodes,
		// Supports only "tag" and ".class" selectors, which is what RENDERED_SKIP uses
		matches: (sel) => sel.split(',').some((x) => x === tag || (cls && x === '.' + cls)),
	};
}

test('rendered text: blocks and <br> become line breaks, code and math are skipped', () => {
	const root = el('div', null,
		el('p', null, txt('а) one'), el('br'), txt('two (x'), el('code', null, txt(')')), txt(')')),
		el('p', null, el('span', 'math', txt('(')), txt('[y]')));
	const { text, nodes, starts } = collectRenderedText(root);
	assert.strictEqual(text, '\nа) one\ntwo (x)\n\n[y]\n');
	assert.deepStrictEqual(nodes.map((n) => n.data), ['а) one', 'two (x', ')', '[y]']);
	assert.deepStrictEqual(starts.map((p, k) => text.slice(p, p + nodes[k].data.length)), nodes.map((n) => n.data));
	// "а)" at a line start is a list marker, the rest are pairs
	assert.strictEqual(show(text, []), '(0 )0 [0 ]0');
});

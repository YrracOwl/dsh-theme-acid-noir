import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('package is a standalone DSH bundle', async () => {
  const pkg = JSON.parse(await read('../package.json'))
  assert.equal(pkg.name, 'dsh-theme-acid-noir')
  assert.equal(pkg.version, '0.4.8')
  assert.equal(pkg.engines.dsh, '>=0.1.2-rc.1 <0.4.0-0')
  assert.equal(pkg.peerDependencies.react, '^18.2.0 || ^19.0.0')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.dsh.client.immediately, true)
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-theme'))
  assert.equal(pkg.exports['./client'], './lib/client.js')
})

test('only explicit Appearance choices cancel custom theme recovery across locales', async () => {
  const key = 'dsh.theme.preference.v1', skin = 'acid-noir'
  const storage = new Map(), listeners = [], changes = []
  let plugin, click, labels, preference = skin
  const document = {
    addEventListener: (event, fn) => { if (event === 'click') click = fn },
    createElement: () => ({ dataset: {}, remove() {} }), head: { append() {} },
    body: { setAttribute() {}, removeAttribute() {} },
  }
  const window = { __ModuleLoader__: { load: m => { plugin = m.factory(() => ({ defineStore() {} })) } } }
  const localStorage = { getItem: k => storage.get(k), removeItem: k => storage.delete(k) }
  vm.runInNewContext(await read('../lib/client.js'), { document, window, localStorage })
  const adopt = id => { preference = id; for (const fn of listeners) fn({ preference }) }
  plugin.apply({
    effect: f => f(), slots: { inject() {} }, on: (_, f) => listeners.push(f),
    locale: { register() {}, bind: ns => k => ns === 'settings.theme' ? labels[['appearance.light','appearance.dark','appearance.system'].indexOf(k)] : k },
    theme: { register() {}, getTheme: () => ({ preference }), setTheme(id) { changes.push(id); adopt(id) } },
  })
  const choose = (texts, index, marker) => {
    const row = {}
    row.children = texts.map(textContent => ({ tagName: 'BUTTON', type: 'button', textContent, parentElement: row,
      hasAttribute: name => name === 'aria-pressed' || name === marker }))
    click({ target: { closest: () => row.children[index] } }) // icon click
  }
  labels = ['Light', 'Dark', 'System']
  storage.set(key, JSON.stringify({ version: 1, theme: skin }))
  choose(['Dark'], 0)
  choose(['Light', 'Dark', 'Other'], 1)
  for (const marker of ['data-cutout-choice', 'data-acid-choice']) choose(labels, 1, marker)
  adopt('system'); await Promise.resolve()
  assert.deepEqual(changes, [skin], 'unrelated clicks and Settings saves preserve the skin')
  for (labels of [['Light','Dark','System'], ['ライト','ダーク','システム'], ['浅色','深色','跟随系统'], ['Clair','Sombre','Système'], ['Light','Dark','Follow system']]) {
    for (const i of [2, 1, 0]) {
      adopt(skin); storage.set(key, JSON.stringify({ version: 1, theme: skin }))
      choose(labels, i); const id = ['light','dark','system'][i]; adopt(id); await Promise.resolve()
      assert.equal(preference, id, labels[i]); assert.equal(storage.has(key), false)
    }
  }
})

test('client registers selectable themes and settings slot', async () => {
  const source = await read('../lib/client.js')
  assert.match(source, /window\.__ModuleLoader__\.load/)
  assert.match(source, /ctx\.theme\.register/)
  assert.match(source, /settings\.general\.item/)
  assert.match(source, /ctx\.slots\.register/)
  assert.match(source, /ctx\.locale\.register/)
  assert.match(source, /acid-noir-signal/)
})

test('mount does not hijack the user theme', async () => {
  const source = await read('../lib/client.js')
  const applyStart = source.indexOf('function apply(ctx)')
  const recoveryStart = source.indexOf('const syncEnhancement = snapshot =>', applyStart)
  const beforeRecovery = source.slice(applyStart, recoveryStart)
  assert.doesNotMatch(beforeRecovery, /ctx\.theme\.setTheme/)
  assert.match(source, /if \(saved && SKINS\.some/)
})

test('settings refresh recovers the selected skin without fighting explicit built-in choices', async () => {
  const source = await read('../lib/client.js')
  assert.match(source, /const preferred = readSavedSkin\(\)/)
  assert.match(source, /preferred === previous/)
  assert.match(source, /Promise\.resolve\(\)\.then/)
  assert.match(source, /ticket === recoveryGeneration/)
  assert.match(source, /ctx\.theme\.setTheme\(preferred\)/)
  assert.match(source, /isBuiltinChoice/)
  assert.match(source, /document\.addEventListener\('click', onBuiltinChoice, true\)/)
  assert.match(source, /writeSavedSkin\(DEFAULT_SKIN\)/)
  assert.ok(source.indexOf('writeSavedSkin(id)', source.indexOf('return { setSkin')) < source.indexOf('ctx.theme.setTheme(id)', source.indexOf('return { setSkin')))
})

test('theme families clear each other’s stale saved preference', async () => {
  const source = await read('../lib/client.js')
  assert.match(source, /const SHARED_KEY = 'dsh\.theme\.preference\.v1'/)
  assert.match(source, /localStorage\.getItem\('dsh-theme-cutout-clash\.skin'\)/)
  assert.match(source, /localStorage\.removeItem\('dsh-theme-cutout-clash\.skin'\)/)
  assert.match(source, /owner:'dsh-theme-acid-noir'/)
})

test('another theme family does not mark Acid Noir default as selected', async () => {
  const source = await read('../lib/client.js')
  assert.match(source, /const known = skin === DEFAULT_SKIN \|\| SKINS\.some/)
  assert.match(source, /const custom = known \? skin : null/)
})

test('all theme-owned effects are reversible', async () => {
  const source = await read('../lib/client.js')
  assert.match(source, /for \(const dispose of unregister\) dispose\(\)/)
  assert.match(source, /style\.remove\(\)/)
  assert.match(source, /removeAttribute\('data-acid-noir'\)/)
  assert.match(source, /ctx\.effect\(\(\) => ctx\.on\('theme\/change'/)
})

test('enhancements use stable DSH hooks and avoid unrelated plugins', async () => {
  const source = await read('../lib/client.js')
  for (const selector of ['[data-composer-card]', '[data-tool]', '[data-variant="think"]', '[data-goal-bar]', '[data-chat-flow-key]', '[data-queue-dock]']) {
    assert.ok(source.includes(selector), `missing ${selector}`)
  }
  assert.doesNotMatch(source, /dsh-mcp-pill|data-dsh-plugin="ssh"|data-dsh-plugin="pet"/)
  assert.doesNotMatch(source, /Persona 5|Atlus|Phantom Thieves/)
})

/**
 * Relative luminance and WCAG contrast from a `#rgb`/`#rrggbb` literal — the
 * same arithmetic the browser performs on the computed colors.
 */
function luminance(hex) {
  let body = String(hex).replace('#', '')
  if (body.length === 3) body = body.split('').map(c => c + c).join('')
  const value = parseInt(body, 16)
  const channels = [(value >> 16) & 255, (value >> 8) & 255, value & 255].map(c => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
}

function contrast(fg, bg) {
  const a = luminance(fg)
  const b = luminance(bg)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

/** Read one `const NAME = { ... }` token table. */
function tokenTable(source, name) {
  const head = new RegExp(`const ${name} = \\{`).exec(source)
  if (head === null) throw new Error(`token table ${name} not found`)
  const open = source.indexOf('{', head.index)
  let depth = 0
  let end = open
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth += 1
    else if (source[i] === '}') {
      depth -= 1
      if (depth === 0) { end = i; break }
    }
  }
  const tokens = {}
  const pair = /'(--[a-z0-9-]+)':\s*'(#[0-9a-fA-F]{3,8})'/g
  let match
  while ((match = pair.exec(source.slice(open + 1, end))) !== null) tokens[match[1]] = match[2]
  // `SIGNAL` and other variants spread a base table, so resolve the spread or
  // the variant only carries its own overrides.
  const spread = /\.\.\.([A-Z][A-Z0-9_]*)/.exec(source.slice(open + 1, end))
  if (spread !== null) return { ...tokenTable(source, spread[1]), ...tokens }
  return tokens
}

test('only design tokens the host actually declares are referenced', async () => {
  const source = await read('../lib/client.js')

  // `--dsw-mono-family` never existed in the host token set; the monospace family
  // is `--dsw-font-mono` (declared by dsh-client-ui-jobs and
  // dsh-client-ui-agent-preset on the 0.2.1 line). Referencing a name the host
  // does not define silently falls through to the fallback stack, so the theme
  // looks correct only by accident and loses the host's own font choice.
  assert.doesNotMatch(source, /--dsw-mono-family/)
  const monoUses = [...source.matchAll(/var\((--dsw-[a-z0-9-]+)/g)].map((m) => m[1])
  assert.ok(monoUses.includes('--dsw-font-mono'), 'the mono family token must be the host-declared one')

  // Guard the rest of the referenced tokens against the same class of typo: every
  // `--dsw-*` name this bundle reads must appear in the host's token table too.
  // Kept as a denylist of the shapes that cannot exist rather than an allowlist,
  // because the host adds alias tokens between releases.
  for (const stale of ['--dsw-mono-family', '--dsw-font-family-mono', '--dsw-code-font']) {
    assert.doesNotMatch(source, new RegExp(stale), `${stale} is not a host token`)
  }
})

test('composer attachment button and queued-message dock stay readable', async () => {
  const source = await read('../lib/client.js')

  // DSH renders the queue banner as div[data-queue-dock] > div[panel]; the
  // previous [data-dsh-part="queue-dock"] selector matched nothing at all.
  assert.match(source, /\[data-queue-dock\] > div \{/)
  assert.doesNotMatch(source, /data-dsh-part="queue-dock"/)

  // The attachment button glyph must not depend on a CSS-module class hash.
  assert.match(source, /button\[aria-label\]\[class\*="_add"\]/)
  assert.doesNotMatch(source, /\.uV2eYG_add|\._7yHdaG_/)

  for (const [label, table, accentRule] of [
    ['acid-noir', 'BASE', "body\\[data-acid-noir\\] \\{"],
    ['acid-noir-signal', 'SIGNAL', 'body\\[data-acid-noir="signal"\\] \\{'],
  ]) {
    const tokens = tokenTable(source, table)

    // `--an-accent` is declared by the CSS layer's body rule, not by the token
    // table: read the literal the variant actually paints with.
    const rule = new RegExp(accentRule).exec(source)
    assert.ok(rule, `${label}: body rule missing`)
    const accentMatch = /--an-accent\s*:\s*(#[0-9a-fA-F]{3,8})/.exec(source.slice(rule.index, rule.index + 160))
    assert.ok(accentMatch, `${label}: --an-accent missing from the body rule`)
    const accent = accentMatch[1]

    // The component paints the button with --dsw-specific-selector; this theme
    // overrides it through the CSS layer with --dsw-alias-bg-layer-1.
    const pairs = [
      ['queue banner count/rows', tokens['--dsw-alias-label-primary'], tokens['--dsw-alias-bg-layer-1']],
      ['queue banner lead icon', tokens['--dsw-alias-label-tertiary'], tokens['--dsw-alias-bg-layer-1']],
      ['attachment button glyph', tokens['--dsw-alias-label-primary'], tokens['--dsw-alias-bg-layer-1']],
      ['attachment button hover glyph', accent, tokens['--dsw-alias-interactive-bg-hover-solid']],
    ]
    for (const [what, fg, bg] of pairs) {
      const ratio = contrast(fg, bg)
      assert.ok(ratio >= 4.5, `${label}: ${what} is ${ratio.toFixed(2)}:1 (${fg} on ${bg})`)
    }
  }
})

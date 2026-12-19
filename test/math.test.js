'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {readFileSync} = require('node:fs')
const {join} = require('node:path')
const vm = require('node:vm')
const {renderResearchReply: render} = require('../src/math.js')

test('classic browser scripts work in order with dynamic code generation disabled', () => {
  const page = vm.createContext({}, {codeGeneration: {strings: false, wasm: false}})
  page.window = page
  for (const path of ['vendor/markdown-it.umd.min.js', 'vendor/katex.min.js', 'math.js']) {
    const src = readFileSync(join(__dirname, '..', 'src', path), 'utf8')
    vm.runInContext(src, page, {filename: path, timeout: 2000})
  }
  const question = '**Mean** $\\frac{107}{45}$'
  assert.equal(page.window.renderResearchReply(question), render(question))
})

test('inline, display and aligned equations use native MathML without fonts or CSS', () => {
  const result = render([
    'Try $k=4$ or \\(n_{i}^2\\).',
    '\\[',
    '\\frac{107}{45} < \\frac{109}{45}',
    '\\]',
    '',
    '$$\\begin{aligned}x &= a \\\\ y &= b\\end{aligned}$$'
  ].join('\n'))
  assert.equal(result.match(/class="math-inline"/g).length, 2)
  assert.equal(result.match(/<div class="math-display">/g).length, 2)
  assert.equal(result.match(/<math\b/g).length, 4)
  assert.equal(result.match(/display="block"/g).length, 2)
  assert.match(result, /<mfrac>/)
  assert.match(result, /<mtable\b/)
  assert.doesNotMatch(result, /katex-html|<svg\b|\sstyle=/i)
})

test('headings, quotes, lists, emphasis and tables survive rendering without inline styles', () => {
  const result = render([
    '## Result', '', '> **Observation**', '', '- Shorter path', '- Same diameter', '',
    '| Case | Mean |', '| :--- | ---: |', '| A | $107/45$ |'
  ].join('\n'))
  assert.match(result, /<h2>Result<\/h2>/)
  assert.match(result, /<blockquote>\s*<p><strong>Observation<\/strong>/)
  assert.match(result, /<li>Shorter path<\/li>/)
  assert.match(result, /<th>Mean<\/th>/)
  assert.match(result, /<td><span class="math-inline">/)
  assert.doesNotMatch(result, /\sstyle=/)
})

test('code, escaped dollars and currency are never converted into equations', () => {
  const result = render([
    'Compare $5 and $10 with \\$20. Use `$x$`.',
    '', '```python', 'print("<tag> $a+b$")', '```',
    '', '    $$x$$'
  ].join('\n'))
  assert.match(result, /Compare \$5 and \$10 with \$20/)
  assert.match(result, /<code>\$x\$<\/code>/)
  assert.match(result, /<pre><code class="language-python">print\(&quot;&lt;tag&gt; \$a\+b\$/)
  assert.doesNotMatch(result, /<math\b|<tag>/)
})

test('raw HTML, images, links and resource-loading TeX stay inert', () => {
  const result = render([
    '<script>example()</script>', '<img src="https://example.org/icon.png">',
    '![picture](https://example.org/file)', '[read](https://example.org)',
    '<https://example.org>', '[data][r]', '[r]: https://example.org',
    '', '$\\href{https://example.org}{link}$',
    '$\\includegraphics{https://example.org/file}$',
    '$\\htmlStyle{color:red}{x}$', '$\\text{<b>safe</b>}$'
  ].join('\n'))
  assert.doesNotMatch(result, /<(?:a|img|script|iframe|style|link|svg|b)\b|<[^>]*\s(?:href|src|on\w+|style)=/i)
  assert.match(result, /&lt;script&gt;/)
  assert.match(result, /&lt;b&gt;safe&lt;\/b&gt;/)
  assert.match(result, /<code class="math-source">\\href/)
})

test('failed or excessive math falls back safely and limits reset for each reply', () => {
  assert.match(render('$\\notAFormula{<bad>}$'), /<code class="math-source">\\notAFormula\{&lt;bad&gt;\}<\/code>/)
  assert.doesNotMatch(render('$' + 'x'.repeat(2100) + '$'), /<math\b/)
  const many = render('$a$ '.repeat(70))
  assert.equal(many.match(/<math\b/g).length, 64)
  assert.equal(many.match(/class="math-source"/g).length, 6)
  assert.match(render('$a$'), /<math\b/)
  assert.match(render('<b>' + 'x'.repeat(33000)), /^<pre>&lt;b&gt;/)
  assert.equal(render(''), '')
  assert.equal(render(null), '')
})

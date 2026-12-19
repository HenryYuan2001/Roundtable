// Render untrusted model replies only. Dependencies are the local browser builds
// in vendor/ (versions and notices in vendor/LICENSES.md).
;(function (root, createRenderer) {
  'use strict'
  if (typeof module === 'object' && module.exports) {
    const markdownit = require('./vendor/markdown-it.umd.min.js')
    const katex = require('./vendor/katex.min.js')
    module.exports = {renderResearchReply: createRenderer(markdownit, katex)}
  } else {
    root.renderResearchReply = createRenderer(root.markdownit, root.katex)
  }
})(globalThis, function createRenderer(markdownit, katex) {
  'use strict'
  const maxReply = 32768
  const maxFormula = 2048
  const maxFormulas = 64
  const md = markdownit({html: false, linkify: false, typographer: false, maxNesting: 16})
    .disable(['image', 'link', 'autolink', 'reference'])
  const escape = md.utils.escapeHtml

  // Markdown table alignment normally emits inline CSS. Leave layout to the app.
  md.renderer.rules.th_open = () => '<th>'
  md.renderer.rules.td_open = () => '<td>'

  // Parse delimiters inside Markdown tokens, never in rendered HTML. Backtick
  // spans and fenced code are consumed by Markdown before their contents reach us.
  const delimiters = {'$': '$', '$$': '$$', '\\(': '\\)', '\\[': '\\]'}
  function inlineMath(state, silent) {
    const {src, pos, posMax} = state
    if (src[pos] !== '$' && src[pos] !== '\\') return false
    const open = src[pos] === '$' && src[pos + 1] !== '$' ? '$' : src.slice(pos, pos + 2)
    const close = delimiters[open]
    if (!close) return false
    const start = pos + open.length
    if (open === '$' && /\s/.test(src[start])) return false
    const limit = Math.min(posMax, start + maxFormula + close.length)
    for (let i = start; i + close.length <= limit; i++) {
      if (src.startsWith(close, i)) {
        // A pair of prices such as "$5 and $10" is ordinary text.
        if (open === '$' && (/\s/.test(src[i - 1]) || /\d/.test(src[i + 1]))) return false
        const formula = src.slice(start, i).trim()
        if (!formula) return false
        if (!silent) {
          const token = state.push('math_inline', 'span', 0)
          token.markup = open
          token.content = formula
        }
        state.pos = i + close.length
        return true
      }
      if (src[i] === '\\') i++
      else if (src[i] === '`' || (src[i] === '\n' && open === '$')) return false
    }
    return false
  }

  function displayMath(state, line, end, silent) {
    if (state.sCount[line] - state.blkIndent >= 4) return false
    const begin = state.bMarks[line] + state.tShift[line]
    const open = state.src.slice(begin, begin + 2)
    if (open !== '$$' && open !== '\\[') return false
    const close = delimiters[open]
    for (let i = line; i < end; i++) {
      if (state.eMarks[i] - begin > maxFormula + 4) return false
      const text = state.src.slice(state.bMarks[i] + state.tShift[i], state.eMarks[i]).trimEnd()
      if (i === line && text.length < 4) continue
      const finish = text.indexOf(close, i === line ? 2 : 0)
      if (finish < 0) continue
      if (finish !== text.length - close.length) return false
      if (silent) return true
      const token = state.push('math_block', 'div', 0)
      token.map = [line, i + 1]
      token.content = state.getLines(line, i + 1, state.blkIndent, false).trim().slice(2, -2).trim()
      state.line = i + 1
      return true
    }
    return false
  }

  md.inline.ruler.before('escape', 'math_inline', inlineMath)
  md.block.ruler.before('fence', 'math_block', displayMath, {alt: ['paragraph', 'blockquote', 'list']})

  function renderFormula(token, env, block) {
    const source = token.content
    const fallback = () => '<code class="math-source">' + escape(source) + '</code>'
    if (!source || source.length > maxFormula || ++env.formulas > maxFormulas) return fallback()
    // Keep unsupported resource commands legible instead of displaying a
    // red command name. No user-defined macro state is needed between turns.
    if (/\\(?:href|url|includegraphics|html\w+|[egx]?def|(?:re)?newcommand|providecommand)\b/i.test(source)) return fallback()
    const display = block || token.markup === '$$' || token.markup === '\\['
    try {
      const result = katex.renderToString(source, {
        output: 'mathml', displayMode: display, trust: false, strict: 'error',
        throwOnError: true, maxExpand: 128, maxSize: 8, macros: {}
      })
      // Only native MathML is needed. Do not load KaTeX styles, fonts or HTML
      // layout, or allow renderers that require inline styles or navigable URLs.
      if (result.length > 65536 || /<[^>]*\s(?:style|href|src|on\w+)=/i.test(result)) return fallback()
      const tag = block ? 'div' : 'span'
      const cls = display ? 'math-display' : 'math-inline'
      return '<' + tag + ' class="' + cls + '">' + result + '</' + tag + '>'
    } catch {
      // Error messages can include unescaped source. Show only the escaped formula.
      return fallback()
    }
  }
  md.renderer.rules.math_inline = (tokens, i, options, env) => renderFormula(tokens[i], env, false)
  md.renderer.rules.math_block = (tokens, i, options, env) => renderFormula(tokens[i], env, true) + '\n'

  return function renderResearchReply(text) {
    if (typeof text !== 'string' || !text) return ''
    if (text.length <= maxReply) {
      try {
        return md.render(text, {formulas: 0})
      } catch {
        // A parser failure should never make a conversation unreadable.
      }
    }
    return '<pre>' + escape(text) + '</pre>'
  }
})

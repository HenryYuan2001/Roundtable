// A local preview reader. No links, file paths or references are followed.
;(function (root, factory) {
  'use strict'
  if (typeof module === 'object' && module.exports) module.exports = factory()
  else root.TeamTranscript = factory()
})(globalThis, function () {
  'use strict'

  const object = x => x !== null && typeof x === 'object' && !Array.isArray(x)
  const text = x => typeof x === 'string' && x.trim().length > 0
  const incomplete = 'Incomplete or unsupported exchanges were omitted.'
  const privateText = 'Some text looked like credentials or private context and was omitted. Check the remaining text before sharing.'
  const attachments = 'Only text was read. Files, images and other attachments were omitted.'
  const noPairs = 'No complete shareable question and answer pairs found. Try pasting selected text with User: and Assistant: labels.'
  const malformed = 'Could not read the conversation format. Use a supported text export.'

  // Best-effort screen, never a substitute for reviewing the selected text.
  // Reject the whole affected exchange rather than silently rewriting it.
  const sensitive = [
    /\x00|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-)[\w-]{12,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
    /\bBearer\s+[\w.~-]{8,}|\beyJ[\w-]+\.eyJ[\w-]+\.[\w-]+|https?:\/\/[^\s/:@]+:[^\s/@]+@/i,
    /\b(?:[a-z0-9_]*_)?(?:api[-_ ]?key|client[-_ ]?secret|access[-_ ]?token|refresh[-_ ]?token|password|authorization)["']?\s*[:=]\s*["']?\S+/i,
    /# AGENTS\.md instructions for |<\/?(?:environment_context|instructions|user_instructions|developer_instructions|system-reminder|permissions instructions|app-context|subagent_notification|collaboration_mode|hook_prompt|oai-mem-citation|turn_aborted|local_command_output|send_user_message_question_reply)\b/i
  ]
  const blocked = s => sensitive.some(re => re.test(s))

  function preview(source, title) {
    const turns = []
    const warnings = new Set()
    const warn = message => warnings.add(message)
    const fallback = 'Imported ' + (source === 'Text' ? 'text' : source) + ' conversation'
    if (!text(title)) title = fallback
    if (blocked(title)) { title = fallback; warn(privateText) }
    const add = (body, reply) => {
      if (!text(body) || !text(reply)) return warn(incomplete)
      if (blocked(body) || blocked(reply)) return warn(privateText)
      turns.push({body, reply})
    }
    return {
      add, warn,
      result: () => ({title, source, turns, warnings: [...warnings]})
    }
  }

  function exchange(data) {
    if (!Array.isArray(data.turns)) throw new Error(malformed)
    const out = preview('Roundtable', data.title)
    for (const turn of data.turns) out.add(turn?.body, turn?.reply)
    return out.result()
  }

  // A conversation export can include discarded drafts and regenerated replies.
  // Only walk the selected node's ancestry. A missing link is not permission to
  // pick a different branch or guess the user's selection from timestamps.
  function chat(data) {
    if (!object(data?.mapping) || !text(data.current_node)) return
    const path = []
    const seen = new Set()
    let id = data.current_node
    while (id != null) {
      if (!text(id) || seen.has(id) || !Object.hasOwn(data.mapping, id)) return
      const node = data.mapping[id]
      if (!object(node)) return
      seen.add(id)
      path.push(node.message)
      id = node.parent
    }
    const out = preview('ChatGPT', data.title)
    if (Object.keys(data.mapping).length > path.length) {
      out.warn('Only the active conversation branch was read. Alternate replies were omitted.')
    }
    let body
    for (const m of path.reverse()) {
      const role = m?.author?.role
      if (role !== 'assistant' && role !== 'user') {
        if (m) out.warn('Only user messages and assistant replies were read.')
        continue
      }
      if (role === 'user' && body !== undefined) { body = undefined; out.warn(incomplete) }
      const meta = m.metadata || {}
      const content = m.content
      if (m.is_hidden || m.is_visually_hidden_from_conversation || meta.is_hidden || meta.is_visually_hidden_from_conversation ||
          meta.is_user_system_message || meta.is_redacted || meta.is_contextual ||
          (m.status != null && m.status !== 'finished_successfully') ||
          (m.recipient != null && m.recipient !== 'all') ||
          (m.channel != null && m.channel !== 'final') ||
          (meta.channel != null && meta.channel !== 'final') ||
          (role === 'assistant' && m.end_turn === false) ||
          !['text', 'multimodal_text'].includes(content?.content_type) || !Array.isArray(content.parts)) {
        out.warn('Hidden messages, tool calls or non-final responses were omitted.')
        continue
      }
      const parts = content.parts.filter(p => typeof p === 'string')
      if (parts.length !== content.parts.length || meta.attachments?.length) out.warn(attachments)
      const value = parts.join('\n')
      if (role === 'user') body = value
      else {
        out.add(body, value)
        body = undefined
      }
    }
    if (body !== undefined) out.warn(incomplete)
    return out.result()
  }

  function conversations(items) {
    const result = []
    for (const item of items) {
      const entry = chat(item)
      if (entry?.turns.length) result.push(entry)
    }
    const skipped = items.length - result.length
    if (skipped) {
      for (const entry of result) entry.warnings.push('Conversations skipped due to missing or unsupported history: ' + skipped + '.')
    }
    return result
  }

  // Legacy events and paginated item_completed entries describe the same UI
  // messages as lower-level response_items. Prefer UI messages, especially for
  // user input, since raw prompts can also contain host-injected work context.
  function rollout(input) {
    const out = preview('Codex')
    const events = []
    let userEvents = false
    let sessions = 0
    function parts(item, type) {
      if (!Array.isArray(item.content)) return ''
      const visible = item.content.filter(part => part?.type === type && typeof part.text === 'string')
      if (visible.length !== item.content.length) out.warn(attachments)
      return visible.map(part => part.text).join('\n')
    }
    for (const [line] of input.matchAll(/[^\r\n]+/g)) {
      if (!line.trim()) continue
      let record
      try { record = JSON.parse(line) } catch { throw new Error(malformed) }
      const p = record?.payload
      if (!object(p)) throw new Error(malformed)
      if (record.type === 'session_meta' && ++sessions > 1) throw new Error('Choose one Codex session per file.')
      const raw = record.type === 'response_item'
      if (raw && p.type !== 'message') continue
      if (!raw && record.type !== 'event_msg') continue
      if (p.type === 'thread_rolled_back') {
        throw new Error('This log includes rolled back turns. Export the current conversation as Markdown instead.')
      }
      if (['task_started', 'turn_started', 'turn_aborted'].includes(p.type)) {
        events.push({kind: p.type === 'turn_aborted' ? 'cancel' : 'boundary'})
      } else if (['task_complete', 'turn_complete'].includes(p.type)) {
        events.push({kind: p.error ? 'cancel' : 'complete', value: p.last_agent_message})
      } else {
        const item = p.type === 'item_completed' ? p.item : p
        const role = raw ? p.role : item?.type
        if (raw ? role === 'user' : role === 'user_message' || role === 'UserMessage') {
          if (!raw) userEvents = true
          if (item.images?.length || item.local_images?.length || item.audio?.length || item.file_ids?.length) out.warn(attachments)
          const value = item.is_hidden ? '' : raw ? parts(item, 'input_text') : role === 'UserMessage' ? parts(item, 'text') : item.message
          events.push({kind: 'user', value, raw})
        } else if (raw ? role === 'assistant' : role === 'agent_message' || role === 'AgentMessage') {
          if (item.moderation?.moderated || item.delivery || item.is_hidden) {
            events.push({kind: 'blocked'})
          } else {
            const value = raw ? parts(item, 'output_text') : role === 'AgentMessage' ? parts(item, 'Text') : item.message
            events.push({kind: 'answer', value, phase: item.phase, raw})
          }
        }
      }
    }
    let pending
    function finish(cancel = false, last) {
      if (!pending) return
      const {body, reply, hidden, commentary} = pending
      if (cancel || hidden) out.warn(incomplete)
      else out.add(body, reply ?? (commentary.has(last) ? undefined : last))
      pending = undefined
    }
    for (const event of events) {
      if (event.kind === 'user') {
        if (userEvents && event.raw) continue
        finish()
        pending = {body: event.value, commentary: new Set()}
      } else if (event.kind === 'answer' && pending) {
        if (event.phase === 'final_answer') {
          if (!event.raw || !pending.reply) pending.reply = event.value
        } else if (event.phase != null) {
          pending.commentary.add(event.value)
          out.warn('Progress updates were omitted.')
        }
      } else if (event.kind === 'blocked' && pending) pending.hidden = true
      else if (event.kind === 'complete') finish(false, event.value)
      else if (event.kind === 'boundary' || event.kind === 'cancel') finish(event.kind === 'cancel')
    }
    finish()
    if (!userEvents) out.warn('This log lacks user events. Review the extracted prompts for machine-generated context.')
    return out.result()
  }

  function labelled(input, markdown) {
    const out = preview(markdown ? 'Codex' : 'Text')
    const lines = input.replace(/\r\n?/g, '\n').matchAll(/([^\n]*)\n|([^\n]+)$/g)
    if (markdown) {
      out.warn('Markdown has no final answer markers. Review headings and the last Assistant section for each question.')
    }
    let role, body, reply, fence
    let content = []
    function section() {
      if (!role) return
      if (content[0] === '') content.shift()
      if (content.at(-1) === '') content.pop()
      if (role === 'user') body = content.join('\n')
      else reply = content.join('\n')
      content = []
    }
    function finish() {
      if (body !== undefined || reply !== undefined) out.add(body, reply)
      body = reply = undefined
    }
    for (const [,withBreak,tail] of lines) {
      const line = withBreak ?? tail
      const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
      if (marker) {
        if (!fence) fence = marker[1]
        else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = null
      }
      const match = fence ? null : markdown
        ? line.match(/^## (User|Assistant|Plan|Activity|Reasoning)\s*$/)
        : line.match(/^(User|You|Assistant|ChatGPT|Codex|System|Developer|Tool|Analysis|Commentary|Reasoning|Plan|Activity)(?: said)?:[ \t]?(.*)$/i)
      if (!match) {
        if (role) content.push(line)
        continue
      }
      section()
      const name = match[1].toLowerCase()
      if (name === 'user' || name === 'you') {
        finish()
        role = 'user'
      } else if (['assistant','chatgpt','codex'].includes(name)) {
        if (reply !== undefined) out.warn('Only the last assistant section per question was kept.')
        role = 'assistant'
      } else {
        role = null
        out.warn('Non-conversation sections were omitted.')
      }
      if (role && match[2]) content.push(match[2])
    }
    if (fence) throw new Error('Close all Markdown code fences before importing.')
    section()
    finish()
    return out.result()
  }

  function parse(input) {
    if (!text(input)) throw new Error('Select a conversation file or paste a transcript.')
    if (input.length > 32 * 1024 * 1024) throw new Error('Choose a smaller file or paste a shorter selection.')
    input = input.trimStart()
    let result
    if (input[0] === '{' || input[0] === '[') {
      let data
      try { data = JSON.parse(input) } catch { result = [rollout(input)] }
      if (!result) {
        if (data?.format === 'roundtable/v1' || data?.format === 'team-codex/v1') result = [exchange(data)]
        else if (Array.isArray(data)) result = conversations(data)
        else if (object(data?.mapping)) result = conversations([data])
        else throw new Error(malformed)
      }
    } else result = [labelled(input, /^# Codex conversation[ \t]*(?:[\r\n]|$)/.test(input))]
    if (!result[0]?.turns.length) throw new Error(noPairs)
    return result
  }
  return {parse}
})

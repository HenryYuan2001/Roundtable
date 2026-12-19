'use strict'

const {test} = require('node:test')
const assert = require('node:assert/strict')
const {join} = require('node:path')
const {readFileSync} = require('node:fs')
const vm = require('node:vm')
const {parse} = require('../src/transcript')

// Synthetic fixtures only. Never read the local user's Codex sessions.
const event = (type, fields = {}) => ({type: 'event_msg', payload: {type, ...fields}})
const raw = (role, text, phase) => ({type: 'response_item', payload: {
  type: 'message', role, phase, content: [{type: role === 'user' ? 'input_text' : 'output_text', text}]
}})
const jsonl = (...records) => '\uFEFF' + records.map(r => JSON.stringify(r)).join('\r\n') + '\n'
const item = (type, content, phase) => event('item_completed', {item: {type, content, phase}})
const input = message => event('user_message', {message})
const answer = message => event('agent_message', {message, phase: 'final_answer'})
const pair = {body: 'Which nodes?', reply: 'Try 0 and 3.'}
const noPrivateData = data => assert.doesNotMatch(JSON.stringify(data), /SECRET|private_context|fake_password/)

test('browser script works without dependencies, DOM, storage, networking or dynamic execution', () => {
  const scope = vm.createContext({}, {codeGeneration: {strings: false, wasm: false}})
  scope.window = scope
  vm.runInContext(readFileSync(join(__dirname, '..', 'src', 'transcript.js'), 'utf8'), scope)
  const [chat] = scope.window.TeamTranscript.parse('You said:\nWhich nodes?\nChatGPT said:\nTry 0 and 3.')
  assert.equal(chat.source, 'Text')
  assert.equal(JSON.stringify(chat.turns), JSON.stringify([pair]))
})

test('Codex keeps final messages once, giving display events precedence over duplicated or host-augmented raw input', () => {
  const [preview] = parse(jsonl(
    {type: 'session_meta', payload: {cwd: 'SECRET', instructions: 'SECRET'}},
    event('task_started'), raw('developer', 'SECRET'), raw('user', '<environment_context>SECRET'),
    raw('user', 'SECRET\nWhich nodes?'), event('user_message', {message: pair.body, images: ['SECRET']}),
    event('agent_message', {message: 'SECRET', phase: 'commentary'}),
    {type: 'response_item', payload: {type: 'function_call_output', output: 'SECRET'}},
    item('Reasoning', [{type: 'Text', text: 'SECRET'}]),
    raw('assistant', pair.reply, 'final_answer'), answer(pair.reply),
    event('task_complete', {last_agent_message: pair.reply}),
    event('task_started'), input('Again?'), event('agent_message', {message: 'SECRET'}),
    event('task_complete', {last_agent_message: 'Done.'}),
    input('SECRET')
  ))
  assert.equal(preview.source, 'Codex')
  assert.deepEqual(preview.turns, [pair, {body: 'Again?', reply: 'Done.'}])
  assert.ok(preview.warnings.length > 0)
  noPrivateData(preview)
})

test('paginated Codex item_completed only reads text from the right turn item types', () => {
  const [chat] = parse(jsonl(
    raw('user', 'SECRET'), item('UserMessage', [{type: 'text', text: pair.body}, {type: 'local_image', path: 'SECRET'}]),
    item('AgentMessage', [{type: 'Text', text: 'SECRET'}], 'commentary'),
    item('McpToolCall', [{type: 'Text', text: 'SECRET'}]),
    item('AgentMessage', [{type: 'Text', text: pair.reply}], 'final_answer'),
    event('turn_complete', {last_agent_message: pair.reply})
  ))
  assert.deepEqual(chat.turns, [pair])
  noPrivateData(chat)
})

test('a legacy Codex message without a phase needs a confirmed completion to count as final', () => {
  const [chat] = parse(jsonl(
    input('SECRET'), event('agent_message', {message: 'SECRET'}), event('turn_started'),
    input(pair.body), event('agent_message', {message: pair.reply}),
    event('task_complete', {last_agent_message: pair.reply})
  ))
  assert.deepEqual(chat.turns, [pair])
  noPrivateData(chat)
})

test('Codex response-only history needs a final marker and skips synthetic roles, context and non-text records', () => {
  const [chat] = parse(jsonl(
    raw('user', '<environment_context>private_context</environment_context>'), raw('assistant', 'SECRET', 'final_answer'),
    raw('system', 'SECRET'), raw('developer', 'SECRET'),
    raw('user', pair.body), raw('assistant', 'SECRET', 'commentary'), raw('assistant', pair.reply, 'final_answer'),
    raw('user', 'SECRET'), raw('assistant', 'not clearly final')
  ))
  assert.deepEqual(chat.turns, [pair])
  assert.ok(chat.warnings.length)
  noPrivateData(chat)
})

test('aborts, moderation, error completions, commentary and incomplete requests are not reusable Codex answers', () => {
  const [chat] = parse(jsonl(
    input('SECRET'), answer('SECRET'), event('turn_aborted'),
    input('SECRET'), answer('SECRET'), event('task_complete', {error: {message: 'SECRET'}}),
    input('SECRET'), raw('assistant', 'SECRET', 'final_answer'),
    event('agent_message', {message: 'SECRET', phase: 'final_answer', moderation: {moderated: true}}),
    event('task_complete', {last_agent_message: 'SECRET'}),
    input('SECRET'), event('agent_message', {phase: 'commentary', message: 'SECRET'}),
    event('agent_message', {phase: 'commentary', message: 'An update'}),
    event('task_complete', {last_agent_message: 'SECRET'}),
    input('SECRET'), event('task_started'), answer('SECRET'), input(pair.body), answer(pair.reply)
  ))
  assert.deepEqual(chat.turns, [pair])
  noPrivateData(chat)
  assert.throws(() => parse(jsonl(input('old'), answer('Removed'), event('thread_rolled_back', {num_turns: 1}))), /rolled back/)
})

test('Codex CLI Markdown export excludes Activity, Plan, Reasoning, progress and unfinished input', () => {
  const [chat] = parse([
    '# Codex conversation', '## User', pair.body, '## Assistant', 'SECRET',
    '## Plan', 'SECRET', '## Activity', '    $ cat SECRET', '## Reasoning', 'SECRET',
    '## Assistant', pair.reply, '## User', '[Image #1]'
  ].join('\n\n'))
  assert.equal(chat.source, 'Codex')
  assert.deepEqual(chat.turns, [pair])
  assert.ok(chat.warnings.length)
  noPrivateData(chat)
})

const node = (parent, role, text, extra = {}) => ({
  parent, message: {author: {role}, content: {content_type: 'text', parts: [text]}, ...extra}
})

test('ChatGPT follows the current branch without reading commentary, tools, hidden context or discarded siblings', () => {
  const doc = {
    title: 'Cycles', current_node: 'answer', mapping: {
      answer: node('tool', 'assistant', pair.reply, {status: 'finished_successfully', channel: 'final'}),
      other: node('user', 'assistant', 'SECRET'),
      tool: node('call', 'tool', 'SECRET'),
      call: node('progress', 'assistant', 'SECRET', {recipient: 'code_interpreter'}),
      progress: node('user', 'assistant', 'SECRET', {channel: 'analysis'}),
      user: node('hidden', 'user', null, {
        content: {content_type: 'multimodal_text', parts: [{asset_pointer: 'SECRET'}, pair.body]}
      }),
      hidden: node('system', 'user', 'SECRET', {metadata: {is_visually_hidden_from_conversation: true}}),
      system: node(null, 'system', 'SECRET')
    }
  }
  const [chat] = parse(JSON.stringify([doc]))
  assert.equal(chat.source, 'ChatGPT')
  assert.equal(chat.title, 'Cycles')
  assert.deepEqual(chat.turns, [pair])
  assert.ok(chat.warnings.length)
  noPrivateData(chat)
})

test('ChatGPT does not guess from a missing or cyclic current_node, but keeps other valid conversations', () => {
  const doc = {current_node: 'a', mapping: {u: node(null, 'user', pair.body), a: node('u', 'assistant', pair.reply)}}
  const preview = parse(JSON.stringify([
    {...doc, current_node: 'constructor', title: 'SECRET'},
    {mapping: doc.mapping}, {current_node: 'b', mapping: {b: node('b', 'user', 'SECRET')}},
    doc, {...doc, title: 'A second study'}
  ]))
  assert.equal(preview.length, 2)
  assert.equal(preview[1].title, 'A second study')
  for (const chat of preview) {
    assert.ok(chat.warnings.length)
    assert.deepEqual(chat.turns, [pair])
  }
  noPrivateData(preview)
})

test('Roundtable interchange copies only literal title, question and answer, preserving code whitespace', () => {
  const turn = {body: '  Exact text  ', reply: '\n    f(x)\n'}
  const [chat] = parse(JSON.stringify({
    format: 'roundtable/v1', title: 'Test', turns: [{...turn, author: 'SECRET', quotes: ['SECRET']}, {body: 'SECRET'}],
    participants: ['SECRET'], discussion: ['SECRET'], usage: 'SECRET'
  }))
  assert.deepEqual(chat.turns, [turn])
  assert.equal(chat.source, 'Roundtable')
  assert.ok(chat.warnings.length)
  noPrivateData(chat)
})

test('credential-like text and environment context are omitted without exposing them through titles or warnings', () => {
  const fake = 'sk-' + 'proj-' + 'fake_password'.repeat(3)
  const [chat] = parse(JSON.stringify({
    format: 'team-codex/v1', title: fake,
    turns: [pair,
      {body: 'OPENAI_API_KEY=fake_password', reply: 'SECRET'}, {body: 'SECRET', reply: fake},
      {body: 'SECRET', reply: 'Bearer fake_password'}, {body: 'SECRET', reply: '-----BEGIN PRIVATE KEY-----'},
      {body: '# AGENTS.md instructions for SECRET', reply: 'SECRET'}
    ]
  }))
  assert.deepEqual(chat.turns, [pair])
  assert.equal(chat.source, 'Roundtable')
  assert.equal(chat.title, 'Imported Roundtable conversation')
  assert.match(chat.warnings.join(' '), /credentials/)
  noPrivateData(chat)
})

test('pasted exchanges keep fenced code containing labels and omit system and tool blocks', () => {
  const [chat] = parse([
    'System: SECRET', 'User: Try this', '~~~js', 'User: code', 'Assistant: code', '~~~',
    'Tool: SECRET', 'Codex: Done.', 'You: Next', 'Developer: SECRET', 'Assistant: OK'
  ].join('\r\n'))
  assert.deepEqual(chat.turns, [
    {body: 'Try this\n~~~js\nUser: code\nAssistant: code\n~~~', reply: 'Done.'},
    {body: 'Next', reply: 'OK'}
  ])
  noPrivateData(chat)
})

test('malformed, empty, unlabelled and unsupported inputs fail locally with safe, generic messages', () => {
  for (const value of [null, '', 'SECRET', 'https://chatgpt.com/share/SECRET', 'User: SECRET',
    '{bad SECRET', '[{"title":"SECRET"}]', '{"format":"team-codex/v2","turns":[]}', '{"format":"roundtable/v2","turns":[]}',
    'User: SECRET\nAssistant: ~~~\n~~~', jsonl(input('SECRET'), answer('SECRET')) + 'not-json\n',
    'User: a\nAssistant: b\n' + 'a'.repeat(32 * 1024 * 1024)]) {
    assert.throws(() => parse(value), error => error instanceof Error && !error.message.includes('SECRET'))
  }
})

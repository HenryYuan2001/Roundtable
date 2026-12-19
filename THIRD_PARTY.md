# Third-party notices

## Research execution

The Linux deployment uses the separately installed [OpenAI Codex CLI](https://github.com/openai/codex) and its bundled [Bubblewrap](https://github.com/containers/bubblewrap) and [ripgrep](https://github.com/BurntSushi/ripgrep) tools. The installer downloads the upstream package. These binaries and the operating system's Python packages are excluded from the Roundtable source archive.

## Native Codex plugin

The standalone MCP bridge includes the Model Context Protocol SDK and dependencies. See the [bundled package licenses](plugins/team-codex/THIRD_PARTY.txt) and the [reproducible build](native/build.cjs).

## DeepSeek Harness

Roundtable adapts selected interface styles and layout calculations from [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness/tree/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/client), revision `9e7a0955611d0ce6ad198b8b750cbb90ee1d120b`. The sources are `ui-theme/src/styles/design-platform.css`, `ui-layout/src/client/columns.ts`, `ui-conversation/src/client/skeleton/InputBar.module.css` and `ui-chat/src/client/chat/MessageItem.module.css`. The adaptations are in `src/harness.css`, `src/demo.css` and `src/panels.js`.

This independent project does not bundle the upstream agent, model provider, plugins, logos or sign-in system.

MIT License

Copyright (c) 2026 DeepSeek

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Other assets

The unmodified Google sign-in image is governed by [Google's brand rules](https://developers.google.com/identity/branding-guidelines). The license notices for locally bundled Markdown and math libraries accompany their distributions in `src/vendor/`. See `package-lock.json` for server dependencies and versions.

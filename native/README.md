# Team Codex for native Codex

> **Archived experiment.** The current server disables plugin pairing. Skip the installation and connection steps below. The [browser workspace](../README.md) supports shared projects and selective chat import. These notes describe the earlier plugin prototype.

Link one shared research thread to your own Codex. Each lab member signs in separately, selects the same thread, and pairs their own computer. A shared update appears under the member's name. Anyone in the lab can read it.

## Install once per computer

Use Node.js 24 and a local Codex installation with plugin support. Check `node --version` and `codex plugin --help` from a terminal. Your organization must permit local plugins. The lab operator supplies the Team Codex site and this client package. For an offline trial, start the full release with `node server.js` and open the printed local address.

Extract the ZIP into a trusted folder you will keep. Include the hidden `.agents` directory. Keep the package out of shared writable directories. This is a local plugin installation. It adds the Team Codex Lab marketplace and the plugin to the current Codex profile. It does not replace your account or model settings.

**Windows** · Double-click `Install-Plugin.cmd` in the extracted folder. It looks for the Codex desktop bundle first and then for `codex.exe` on PATH. Restart Codex.

**macOS, Linux or manual installation** · In the extracted folder that contains `.agents`, run these commands, then restart Codex.

```sh
codex plugin marketplace add ./
codex plugin add team-codex@team-codex-lab
```

No npm install is needed to run the plugin. If Codex cannot start the plugin, make sure the desktop app can find Node.js on its PATH and that the CLI and app use the same profile. The native installation and discovery checks used Codex CLI 0.179.0-alpha.5.1 on Windows.

## Connect a thread

1. Sign in to the lab website, select a research thread, then choose **Connect Codex**. Confirm the displayed member and title.
2. On Windows, open `Connect-Codex.cmd`. On macOS or Linux, run `node native/pair.cjs` from the extracted folder.
3. Leave model requests unchecked for reading and discussion. To let the plugin submit shared questions for this connection, enable the checkbox. In a live lab, these calls can spend group funds.
4. Choose **Copy pairing code**. Paste the code into the pairing terminal and press Enter. Input is hidden. Never send it in a chat, email, command argument or screenshot. The code expires after three minutes and works once.
5. Check the **Connected** status, permissions and time in the browser. In a new local Codex chat, select Team Codex from the plugin menu. Try one of the prompts below.

> Read our linked lab thread. Who proposed the last experiment, and what is still unresolved?

> Post “I will check the 14-node case” to the lab discussion. Do not run the lab model.

> Ask the lab model to compare the 10-node and 12-node cases. Use the lab defaults. I authorize this shared request.

The first prompt brings the latest excerpt into your local Codex chat. The second publishes a discussion note. The third starts a shared model turn when enabled. Ask Codex to read the thread again to see replies. New messages do not stream into a private chat automatically. The browser remains the place to browse the complete study, start or fork research, import selected conversations, inspect spending and stop active runs.

## What is shared and billed

| Operation | Visible to the lab | Where usage goes |
| --- | --- | --- |
| Local Codex reasoning, shell, tools or subagents | No automatic upload | Your current Codex account or provider |
| Read the linked thread | No new post. The excerpt enters the local Codex conversation | No lab model request |
| Publish an update | Approved text with your display name | No lab model request |
| Submit a shared question | Question and answer with member attribution | Lab API in live mode, offline calculator in the demo |

The plugin does not merge personal Codex histories, sidebars, shell environments or hidden model state. Native tools depend on your Codex installation and permissions. The shared server's model session is text-only and single-agent. Any personal Codex turn, including a turn that invokes this plugin, can use your normal allocation. The live lab threshold can be exceeded by an in-flight request. Review the lab ledger and provider bill before retrying an uncertain submission.

The tools operate on one selected thread. By default `read_project` returns the latest six shared model turns and six discussion posts, with at most twelve of each per call. It clips prompts and posts at 2,000 characters and answers at 4,000. A missing or withheld excerpt is not evidence that the full record lacks a result. Check the browser for longer text, files, quoted messages and original sources. Both write tools accept at most 2,000 characters. Use the same request ID for a retry. An accepted question may still be running.

## Disconnect or change projects

Use **Connect Codex → Revoke** in the browser session that issued the code. Then select another thread and pair again. A Google logout, server restart or the 30-minute link expiry also ends access. Closing a tab alone does not revoke access. Revoking does not remove already shared work or cancel accepted runs.

Each OS user has one active local connection in `~/.team-codex/connection.json`. This file contains an expiring bearer credential in plain text. Keep the profile private. Any local process able to read the file can exercise the enabled permissions until expiry or revocation. All chats using the plugin under that OS user can access the current connection. A write from an older pairing is rejected. Use separate OS accounts on shared computers. A browser can only report the link it issued. Revoke prior links before switching browser sessions or lab sites.

The plugin sends no lab API key or browser session to the model. Review shared content yourself. The text filters catch only common sensitive patterns. A skill's instructions cannot enforce per-message approval. Leave model requests disabled unless you need them. The server checks the connection permission on every request.

To remove the local credential and uninstall, revoke the link in the browser first, then run the following from the extracted folder.

```sh
node native/pair.cjs --forget
codex plugin remove team-codex@team-codex-lab
codex plugin marketplace remove team-codex-lab
```

## Build from source

The [OpenAI plugin format](https://developers.openai.com/plugins/build/plugins) packages a skill and a [local MCP server](https://developers.openai.com/plugins/deploy/desktop-only). The editable server is `native/bridge.cjs`. From `native/`, run `npm ci --ignore-scripts`, then `npm run build` to regenerate the bundled server and third-party notices. Use `npm run build -- --check` to verify the committed outputs. Source and dependencies are licensed as listed in `LICENSE` and `plugins/team-codex/THIRD_PARTY.txt` in the release root. Team Codex is an independent project.

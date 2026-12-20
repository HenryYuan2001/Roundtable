# Roundtable

**A shared research workspace for teams using the OpenAI Codex CLI.**

[Try the demo](#try-the-demo) · [Project coordinator](#join-a-project-in-progress) · [Project memory](#project-memory) · [How it works](#how-it-works) · [User guide](GUIDE.md) · [Deploy for a lab](deploy/README.md) · [MITNC-1.0](LICENSE)

A colleague sends you a project with a dozen research conversations. Open its coordinator, ask where a result came from, and jump to the exact exchange. To test a different assumption, start a new thread from that answer and its saved files.

Everyone in the lab has the same permissions. Each question shows who asked it. The discussion beside the study is for people. Only messages someone explicitly quotes in a submitted question enter the model conversation.

![Roundtable in light mode. Maya studies a 12-node cycle, Alex asks about 10 nodes, and Jordan discusses the metric alongside the shared answers.](docs/chat.png)

*The screenshots show a local demo with three example members and a deterministic graph calculator.*

## Try the demo

With **Node.js 24** and Git installed, run the following in a terminal. The local demo needs no API key, Google account, or dependency installation.

```sh
git clone https://github.com/HenryYuan2001/Roundtable.git
cd Roundtable
node server.js
```

Open [Maya](http://127.0.0.1:4621/#maya) and [Alex](http://127.0.0.1:4621/#alex) in two tabs on the same computer. Use sample data only. Anyone with access to this demo can switch identities.

1. **As Maya**, open **Shortest paths on a cycle**. The longest possible shortcut minimizes the mean distance on a 12-node cycle.
2. **As Alex**, open the same study and ask *Is the longest shortcut still optimal on a 10-node cycle?* Watch Maya's tab update.
3. **As either member**, choose **Fork here** under the original 12-node answer. Ask *What about 14 nodes?* The 10-node result stays in the original thread.

The interesting result is the exception. On 10 nodes, a shortcut spanning four edges gives a mean distance of 107/45. The longest shortcut gives 109/45. Download the CSVs or check the [worked notebook](examples/Cycle-Study.ipynb) to reproduce the comparison.

![Roundtable in dark mode showing a shared chart comparing shortcut spans on 10-node and 12-node cycles, with the underlying CSV and plotting script.](docs/files.png)

*The plot was prepared from the demo CSVs and uploaded to Files. The demo calculator handles cycles of 6 to 40 nodes. General questions, Python execution, and model tools require a live server.*

## Join a project in progress

**One project, one shared coordinator.** Open **Cycle networks** in the sidebar. A new member can start with the brief, read the discussion that led to a decision and check the original research behind it. Opening the page shows the saved brief or an instant overview from notes and recent results.

![Jordan joins Cycle networks. The brief links to three studies and separates Maya's proposal for 16 nodes from the results. Alex asks about her proposal in the same conversation.](docs/coordinator.png)

1. **As Maya**, tell the coordinator *I suggest testing 16 nodes next to compare with Alex's 15-node result.*
2. **As Alex**, ask *What did Maya suggest for the next test?* Both members see the same conversation. The server identifies each speaker.
3. **As Jordan**, open the project and select **Generate brief** or **Update brief**. Look for what the team tested, what Codex reported and what remains open. Follow a numbered reference to the original exchange.
4. **Try another case.** Select **Delegate task**, review the proposed experiment and choose **Start research**. A separate thread runs it under your name. The coordinator can then report its progress.

The overview and saved brief are free to read. In a live lab, creating or updating a brief, asking the coordinator and starting an experiment use the lab's API budget. See [what gets shared](GUIDE.md#privacy-and-context) for the upgrade from private questions.

## Project memory

Open **Project memory** in the coordinator to see your team's decisions alongside recent results from each thread. Click an excerpt to check the exchange it came from. **Edit notes** lets members record the research goal, decisions and open questions. Download a snapshot as `MEMORY.md`.

![Shared project notes and an automatically updated thread index. Alex's latest result and Maya's earlier exchange link back to their sources.](docs/memory.png)

Roundtable indexes completed research and shared discussions locally. Each project has one read-only coordinator. It can search earlier discussion by speaker or topic and look up the original research even after Codex compacts a long conversation.

In the research and persistent profiles, Codex saves the coordinator conversation and manages automatic compaction. After a restart the next question resumes the same native thread. There is no idle timeout or background model traffic to keep it alive.

Roundtable [tests the coordinator's permissions](deploy/README.md#coordinator-persistence-and-upgrade-checks-in-15) on startup and when the Codex executable changes. The check uses synthetic conversations on the server and requires no paid model calls. See [context and recovery](GUIDE.md#privacy-and-context) and the [historical 1.2–1.3 benchmark](docs/benchmark.md).

## Catch up on a study

Suppose you join after Maya and Alex have tried both cycles. Open **Summary** in their thread to see who asked each question, what changed, and which result is worth checking. Click a numbered reference to jump straight to that exchange.

![The Summary tab compares Maya's 12-node experiment with Alex's 10-node counterexample. Numbered references lead back to the original questions and results.](docs/summary.png)

Choose **Generate summary** once for the entire lab. When someone gets a new answer, the previous summary stays available with an **Update summary** option. Reading a saved summary makes no model request. The demo above runs locally. In a live lab, each generation uses the lab's default model in a separate, tool-free Codex session. [What gets shared and billed](GUIDE.md#catch-up-with-summary).

## How it works

Roundtable adds collaboration to the [native Codex App Server](https://developers.openai.com/codex/app-server/). The diagram shows a live research deployment.

```mermaid
flowchart TD
    A["Lab members in their browsers"] <-->|HTTPS| B["Roundtable server · Node.js"]
    B -->|Sign-in| C["Google OpenID Connect"]
    B <-->|Save and restore| D[("SQLite and file snapshots")]
    D -->|Index shared discussions and research| I["Project memory · SQLite FTS5"]
    B <-->|One shared conversation per project| J["Read-only Codex coordinator"]
    J <-->|Start and resume| K[("Native project conversation and compaction history")]
    J <-->|Search and read within this project| I
    J <-->|Briefs and follow-ups| F["OpenAI API"]
    B <-->|Private stdio| E["Codex App Server"]
    E <-->|Model calls and optional search| F
    E <-->|Native tools| G["Isolated Linux executor"]
    G --> H["Project files in /workspace"]
```

| Component | Responsibility |
| --- | --- |
| [Browser](src/demo.js) | Shows who is present, streams answers, and keeps discussion separate from model requests. |
| [Project coordinator](src/projects.js) | Keeps the same attributed conversation for all members of a project. [Selects evidence](src/coordinator-context.js) for newcomer briefs and follow-ups. A member reviews the task before starting a separate research thread. |
| [Read-only check](src/coordinator-probe.js) | Tests a new and a resumed coordinator against a local model simulator. Only project search and exchange lookup may be available. |
| [Project memory](src/project-memory.js) | Indexes completed work and shared discussion, keeps team notes separate from excerpts and limits native Codex reads to the current project. |
| [Roundtable server](server.js) | Verifies invited members, coordinates one active question per study, and attributes [estimated spending](src/usage-ledger.js) to the person who submitted it. |
| [Native Codex session](src/native-session.js) | Starts, resumes, or forks a Codex thread. Codex manages context, compaction, tool calls, and optional review by a second agent. |
| [Project environment](src/research-environment.js) | Runs the native executor inside Bubblewrap. Python and shell commands can work on the current project copy without access to the lab API key or direct internet access. |
| [File history](src/project-files.js) | Saves a validated snapshot with each successful answer. A fork starts from the selected answer's files, even if the original study has since changed. |

**What survives a research worker's shutdown?** The next question automatically restores the files and resumes the conversation. Each study worker exits after its turn. Save scripts, plots, and intermediate results as files. Python variables and background processes disappear when the worker exits. A failed or cancelled turn leaves the previous file snapshot intact.

**What happens to personal chats?** [Import chat](GUIDE.md#bring-a-personal-conversation-into-the-lab) lets you review and edit selected exchanges from Codex, ChatGPT, or a text export before sharing. The lab receives a text copy. Personal credentials, private model state, and running jobs stay outside the import.

## Deploy for a lab

Start with the [deployment guide](deploy/README.md). One operator configures the server. Members sign in from a browser with their invited Google accounts. A desktop plugin is unnecessary.

**New in 1.6** — Labs on Linux x64 can opt in to [automatic Codex updates](deploy/README.md#automatic-codex-updates). Roundtable checks the official stable release daily. Before switching, it tests whether the new version can continue a study and a compressed coordinator conversation created by the installed version. Checks run with simulated model responses. A failed check leaves the current version in use. A successful upgrade waits for active work to finish and keeps everyone signed in.

| Mode | What the group can try | Model billing |
| --- | --- | --- |
| Local demo | Example identities, shared conversations, files, and forks on one computer | None |
| Google pilot | Separate sign-ins on different computers with the same offline calculator | None |
| Live research | Native Codex, model and reasoning choices, Python, and optional hosted web search | One server-side OpenAI API project |

The live profile is experimental and intended for a trusted group on a dedicated Linux host. Start with synthetic data. Every invited member can read and export shared research. Review data policy, backups, and provider spending controls before connecting a funded project.

The current limits are **10 minutes per turn**, **16 MiB per file**, and **64 MiB across 256 files per snapshot**. Usage estimates can lag actual charges. The [operator guide](deploy/README.md#operations) covers reconciliation and recovery.

## Development

```sh
npm ci --ignore-scripts
node --test
```

The regular suite uses temporary databases and simulated model traffic. The [Linux integration test](test/research-native.test.js) uses a real Codex bundle with local model and search fixtures. See [environment preparation](deploy/README.md#prepare-the-research-environment-once) for the optional test setup.

Contributions are welcome. Include a small, reproducible example and tests for behavior changes. Keep lab data, chat logs, and credentials out of issues and pull requests. Some configuration names retain the `TEAM_CODEX_` prefix for compatibility with earlier deployments.

## License and credits

Starting with 1.1, Roundtable's own work is source-available under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE). It permits use, modification, redistribution and commercial use subject to the license conditions. Section 2 excludes Anthropic, PBC and the other parties it defines. The exclusion also applies to redistribution and derivative works. This restriction falls outside the [Open Source Definition, section 5](https://opensource.org/osd). See the [license template](https://github.com/the-shop/mitnc) for background.

[Roundtable 1.0](https://github.com/HenryYuan2001/Roundtable/tree/5fbeb936f34618ee1fdd25ed18cfaa7c1d2da431) remains available under its [original MIT terms](docs/Roundtable-1.0-MIT.txt). The change does not withdraw previous grants or relicense third-party material. Roundtable is independent of OpenAI. The interface adapts selected layout and style code from DeepSeek Harness. See [third-party notices](THIRD_PARTY.md) and [browser library licenses](src/vendor/LICENSES.md).

# Roundtable user guide

[Project overview](README.md) · [Deploy a lab server](deploy/README.md) · [Worked example](examples/Cycle-Study.ipynb)

Use the browser workspace for collaboration. The legacy desktop plugin is inactive in this release. Skip its installation and pairing scripts.

Every member can start a study, follow a colleague's conversation, ask the next question or fork an earlier result. Everyone has the same permissions. Each turn records who submitted it and which discussion messages they quoted.

## Work together in the browser

1. Open the lab site and sign in with your invited Google account. All members use the same URL. No desktop client, plugin, pairing code or personal OpenAI credential is needed.
2. Choose **New project** to create a shared project and its first thread. Use **New thread** to add a conversation to an existing project. **Import chat** lets you share selected text from a personal conversation.
3. Ask a question. Viewers see the question, progress and answer as it arrives. Anyone can write the next draft. Wait until the reply completes to send it. A competing submission stays in its author's tab for manual review.
4. Use **Lab discussion** for human messages. Only explicitly quoted messages join an AI question. Use **Fork here** to explore an alternative independently.

In the **research** profile, native Codex manages the conversation, context, branches and tools on the lab server. Each study has its own files and an on-demand Linux environment for Python and shell commands. Roundtable manages membership, shared views, file history and usage accounting.

## Work with a project coordinator

Open the project name in the sidebar or follow a colleague's **Copy project link** URL. Every invited member sees the same coordinator for that project. The link grants no additional access.

1. **Get oriented.** The page opens with a **Project overview** from saved notes and recent work, or the most recent **Shared brief**. Choose **Generate brief** for an introduction that connects the research threads. Ask *Catch me up. What did we learn, who suggested the next step, and what is still untested?* A project with only notes or discussion can also have a brief.
2. **Check the evidence.** A numbered research reference opens the original question and answer. Select a link such as *discussion 12* to read a colleague's exact words and the coordinator's reply without losing your place. A fork contributes its new work, so a finding inherited by several branches appears once.
3. **Join the conversation.** In **Shared conversation**, ask *Which assumption did Alex change?* Another member can follow up with *Where did we test it?* Use *Explain [2] in the brief* for a specific source. To focus on one thread, open its **Summary** and choose **Ask the coordinator about this thread**. Clear the focus with the × beside its title.
4. **See what changed.** **Project activity** shows up to 30 recent submissions, including running, completed, stopped and failed work. Filter by **My work** or a colleague's name. Choose **Update brief** after new results, discussion or changes to notes. The last successful brief stays available during an update.
5. **Start an experiment.** Select **Delegate task** or **Delegate from here**. Review the task, title and **Starting point**. Choose **Fresh thread** or inherit the conversation and saved files through a particular exchange. Replace ambiguous references like “this assumption” with explicit instructions. **Start research** launches the reviewed task in a separate shared thread under your name.

### Project memory

Open **Project memory** to find an overview, decisions, open questions and a thread index. Each successful research exchange or shared import immediately updates the index. The thread list shows up to four recent excerpts per thread. Expand **Earlier results** and select an excerpt to open the original exchange. Older results remain searchable by the coordinator. A fork counts only its own new work.

Choose **Edit notes** to record shared conclusions or corrections. Each field holds up to 2,000 characters. Select **Save notes** to publish. If someone saved a change while you were typing, compare their version with yours. **Merge into draft** takes their updates for fields you left untouched and keeps your edited fields. Review any overlapping edits before saving. Saving notes marks the previous brief as out of date.

The team writes these notes. Automatic indexing leaves them untouched. Copy or download `MEMORY.md` for a snapshot of the saved notes and rolling thread index. It can contain unpublished research, so keep it with the lab's private records. The server uses SQLite as the source of truth. Editing an exported copy has no effect on the project.

### Privacy and context

**Everyone in the lab can read new coordinator questions and answers.** The server attaches your signed-in identity to each message. Members with identical names have distinct speaker tags within a project. One coordinator turn runs at a time per project. You can keep drafting while another member gets an answer. Use **Load earlier messages** to go beyond the latest 40 entries.

If you used Roundtable before 1.4, **My private archive** shows your earlier personal coordinator exchanges in a separate read-only view. They stay out of shared discussion, briefs, search and recovery. Refresh old tabs after upgrading. Operators with database access can read stored conversations. Demo identities are switchable, so use synthetic material there.

Each project has its own conversation and search scope. The coordinator can see saved team notes, completed shared discussions, research exchanges, explicit quotes, shared imports, current thread summaries and a snapshot of work in progress. Unquoted lab discussion, drafts, other projects, standalone file contents, tool logs and partial replies stay out. Imported text identifies the person who shared it. Its original author may be someone else.

In live mode, questions and briefs use the same isolated, read-only Codex thread while it is active. Codex manages context and automatic compaction. Roundtable also provides recent and relevant earlier discussions, team notes and selected research evidence. The coordinator can search the project's index and inspect the source text. A large project may only fit in excerpts. Check numbered sources for details and try a distinctive name, phrase or experiment number if an answer misses something.

You can close your browser and return days later. There is no idle timeout. Keeping the coordinator open makes no model calls. In the `research` and `persistent` profiles, the next question or brief after a server restart resumes the same native Codex thread, including the compaction records Codex saved. The legacy `ephemeral` profile starts a new thread after a restart and can still search the project.

If your lab enables [automatic Codex updates](deploy/README.md#automatic-codex-updates), an upgrade waits for open requests to finish. Team discussion stays available. If you try to start work during the brief switch, your draft stays in the tab. Submit it again when the switch finishes. The update keeps your sign-in, lab model choices and budget settings.

**Upgrading from 1.4** — Earlier coordinator threads lived only in memory. Your first new question or brief starts a durable conversation in the two persistent profiles. Shared discussions, authors, briefs, notes and citations stay available. Personal archives stay private.

If you see **Coordinator offline**, you can still read the discussion and saved briefs. Ask the lab operator to [check permissions and session recovery](deploy/README.md#coordinator-persistence-and-upgrade-checks-in-15). Roundtable pauses new coordinator requests if it cannot verify read-only access or resume the saved conversation safely.

### Model use

Opening the coordinator, indexing results, editing notes, reading a saved brief and receiving progress updates make no paid requests. Each new brief or question uses the lab default model and effort. A tool lookup may require further model calls. Usage estimates depend on the counters Codex reports. Confirm actual charges with the API provider.

Research runs in separate threads after a member reviews the task. All model requests count against the lab budget and concurrency limit. The offline demo uses local matching and a cycle calculator to show the workflow.

## Run a lab pilot

To share a single workspace across computers, use the [university deployment guide](deploy/README.md). A single lab server holds the workspace, sessions and usage records. Members need a browser and their own invited Google account. The operator configures all credentials. No lab member needs a personal model subscription.

| Mode | Startup flags | Model | Database |
| --- | --- | --- | --- |
| Local example profiles | none | Offline calculator | `lab-demo.sqlite` |
| Local single-use links | `--invites` | Offline calculator | `lab-invites.sqlite` |
| Google pilot | `--google` | Offline calculator | `lab-google.sqlite` |
| Lab-funded research | `--google --live` | Native Codex with the configured OpenAI model | `lab-live.sqlite` |

The paid mode is experimental. Verify HTTPS and two independent sign-ins in the Google pilot first. Each mode has its own history. Only submit research approved for sharing with the entire group and, in live mode, with the model provider.

## Start a local demo

Use Node.js 24. On Windows, double-click **Start-Roundtable.cmd** to open a private launcher tab. On other systems, run `node desktop.js` and open the private link printed on your own terminal. The native picker requires local Codex. The following command starts a demo with only file and text import.

```sh
node server.js
```

Open [Maya](http://127.0.0.1:4621/#maya), [Alex](http://127.0.0.1:4621/#alex) and [Jordan](http://127.0.0.1:4621/#jordan) in separate tabs on the **same computer**. These are example identities. Open **Lab members** in the header to add more demo members. The arrow next to each name opens another tab as that person. Use only synthetic data. The local demo allows anyone with access to choose a name.

No dependency installation, sign-in or API key is needed for this mode. Stop the server with Ctrl+C. Set `TEAM_CODEX_PORT` to change its port. The optional `--preview` flag closes the server after an hour without requests.

## Try an experiment together

1. Open **Shortest paths on a cycle**. Maya's 12-node study includes a CSV table and a downloadable [worked notebook](examples/Cycle-Study.ipynb). Expand the attachment to see both.
2. In **Lab discussion**, send “thanks @Codex”. It appears for the group without invoking the calculator. Click **Quote in thread** under Alex's 10-node suggestion. The quote stays in your private draft until you submit it.
3. Submit just the quote. Compare the results. On a 10-node cycle, adding edge (0, 4) gives a mean shortest path of 107/45, shorter than 109/45 for (0, 5).
4. As another member, select **Fork here** below the original 12-node answer. Give the fork a name and submit “What about 14 nodes?” in the new thread. The original continues to show the 10-node study. Use **Forked from** to jump back to the chosen turn.
5. Use **All research**, **Mine**, search or the member list to find a study. **Copy thread link** copies a thread address without login details. It grants no access. A local link works only on the computer running the server.

The demo calculator handles one added edge on an unweighted undirected cycle of 6 to 40 nodes. It understands a small set of English prompts and computes the tables locally. The default launcher and Google pilot make no paid requests. General research questions require a connected model.

## Reading and sharing results

Use **Chat**, **Summary**, **Files** and **Forks** to switch views. **Export** lets you choose completed exchanges to copy or download. Lab discussion stays separate unless someone explicitly quotes it in a question. Replies support Markdown, tables, code and math. Use **Appearance** for the theme, type size and reading width. Drag the panel dividers to resize the workspace. Appearance settings stay in the current browser.

## Catch up with Summary

1. Open **Summary** beside **Chat**. Any member can select **Generate summary** once the study has a completed exchange. Everyone sees the same saved version, including colleagues who sign in later.
2. Review the research goal, what each member asked, what the assistant reported and any open questions. Click a numbered reference or expand **Source exchanges** to check the original evidence. Verify important claims before relying on them. **Copy summary** copies the text.
3. After a new answer, choose **Update summary** to include it. The last successful version stays readable during the update and survives a failed attempt. A fork has its own summary, including the exchanges inherited at the fork point.

Only completed questions, their replies, member names, explicitly quoted messages and associated labels such as filenames enter the summary. Drafts, unquoted discussion, file contents outside the conversation, tool logs and incomplete replies stay out. An import is attributed to the member who shared it. Long conversations can require excerpts or selected exchanges. A notice flags partial coverage.

Opening **Summary** is free. In a live workspace, generating or updating it uses the lab's default model and reasoning effort in an isolated Codex session without tools. The tab shows estimated usage for the latest attempt as the server receives token counts. Charges count toward the requester, the study and the lab budget. The run occupies the study's model slot, so you can draft a question or discuss it while you wait. The summary stays separate from the research conversation. The local demo and offline Google pilot use a brief digest of up to five exchanges and make no paid requests.

## Work with project files

1. Open **Files → Project files → Upload files** while the study is idle. Each upload is shared immediately with everyone in the lab. Choose a new filename if the name is already in use.
2. In **Chat**, ask Codex to work with the file by name. For example, “Use Python to summarize measurements.csv. Save the script as analyze.py and the results as summary.csv.”
3. When the answer finishes, open **Files** to download the results. Click a supported text file up to 256 KiB or a PNG or JPEG up to 8 MiB to preview it.

**Sleeping** means the files are saved and no worker is running. Asking a question automatically starts a fresh worker with the latest files. While **Active**, Codex can read and change its working copy. Each successful answer saves a snapshot before the study goes back to sleep. Stopped or failed runs leave the previous files in place. Python variables, processes and temporary installations disappear between turns. Save scripts and intermediate results in the project.

**Demo** lets the lab try file sharing. The offline calculator cannot read uploads or run Python. **Conversation attachments** are downloads linked to individual answers, such as the sample CSV and notebook. To use an attachment in a live analysis, download it and upload it to **Project files** in the research study.

Each snapshot can contain **256 files**, up to **16 MiB per file** and **64 MiB total**. Use regular files with simple visible names. The server rejects links, hidden files, startup files such as `AGENTS.md` and some common credential formats. Review every file before sharing. File contents can reach the model and search queries can leave the lab. Keep secrets and unapproved data out of both. Review generated code before running it locally.

## Browse this computer’s Codex projects

**Local demo.** In the tab opened by the desktop launcher, click **Import chat**. Expand a project, select one or more conversations and click **Review selected**. Search covers loaded projects and titles. **Load older chats** fetches the next page. Only checked conversations are opened for review. Select the turns to share and enter a new title. Each conversation gets a separate preview and confirmation. Close the window to discard any remaining drafts. Demo identities are not private. Use synthetic material in demo mode.

**Hosted workspace.** Run **Connect-Lab.cmd** on each personal computer and enter the trusted lab HTTPS origin, such as `https://lab.example.edu`. On other systems use `TEAM_LIBRARY_DESTINATION=https://lab.example.edu node desktop.js --lab` and open the private launcher link. It opens the lab in the same browser profile. Sign in and choose **Import chat**. Allow the local picker window. Check the lab hostname in the preview before sharing. Keep the helper running during imports. Stop it with Ctrl+C when finished. If a previous connection is stale, restart the helper. Use a browser that permits the local popup and same-profile storage. The file and text import path is also available without this connection.

The personal launcher runs on loopback only. The local demo uses port 4621. The separate hosted-workspace picker uses 4623. Never expose either personal endpoint through a proxy or install this launcher as a lab service. The lab service has no personal library routes. Keep private launch links off chat and email. A fresh random access key authorizes the launched demo tab, or the local picker origin in the paired browser profile until the helper stops. Use a private OS account and browser profile. The approved selection goes to the exact paired lab origin through a browser message. The hosted page never receives the local project list, local access key or unselected text.

The [open-source app-server](https://learn.chatgpt.com/docs/app-server) is invoked only on demand, using local stdio. The adapter requests current-account, non-archived local history, uses experimental project names if available, and falls back to working-folder names. Custom sidebar order, pinned groups, cloud-only chats, empty projects and archived chats are not mirrored. [Account filtering](https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md#local-history-by-account) can include older unassigned local history or broader history for API-key sign-ins. Inspect the title and text before sharing. The importer does not start, resume, edit or delete native conversations. Codex can maintain its own local index. The native commands were tested with synthetic data on Windows using codex-cli 0.179.0-alpha.5.1. Older builds may require a file export.

## Bring a personal conversation into the lab

1. Open the destination project and select **Import chat** in the sidebar or use **New thread → Import an existing chat**. If the local Codex project list appears, choose **Use files or text**. For a safe first try, choose [Import-example.md](examples/Import-example.md).
2. Choose one or more conversation files or paste labeled text. Use the local search box to find a conversation by title, filename or question if you selected several.
3. Enter a new shared title. Check the turns you want to bring in. Expand any turn to inspect and edit its question and answer. Import starts with nothing selected.
4. Select **Preview** and read the exact text. Go back to remove personal details, or cancel to discard the draft. Only **Share with lab** publishes the selected material as a new shared thread.

| Local source | What to choose |
| --- | --- |
| Codex CLI | Run `/export study.md` after the reply finishes. Choose that [Markdown transcript](https://learn.chatgpt.com/docs/developer-commands). Verify the headings and each answer because Markdown may include activity. |
| Saved Codex session | Select individual uncompressed `rollout-*.jsonl` files if available in your [Codex sessions folder](https://github.com/openai/codex/blob/8aedba0c4f5e0f52abb8e49388d9cc8b1f84ec1e/codex-rs/rollout/src/recorder.rs). With the default local home on Windows, try `%USERPROFILE%\.codex\sessions` and open the year, month and day folders. |
| Personal ChatGPT | Unzip your [account export](https://help.openai.com/en/articles/9106926-transfer-exported-conversations-between-chatgpt-accounts) locally. Choose `conversations.json` or a numbered conversation part. Only the active path is read when the file includes alternate replies. |
| Pasted text | Start each question and reply on separate lines with `User:` and `Assistant:`. The reader also understands `You:`, `Codex:` and `ChatGPT:`. |
| Roundtable | Select the file created with **Export → Save JSON**. |

This is a text snapshot of one conversation per import. The browser reads selected files in memory. It never follows share links or uploads an archive, original filename, private title or unchecked turns. Keep highly sensitive material out of the browser. The reader skips some unsupported or credential-like exchanges and flags omissions where possible. Check all text for confidential details, code, paths and embedded secrets yourself. Imported answers are editable copies. The label identifies who shared a copy, not its original author or a verified model response.

- The local selection limit is 32 MiB. A single shared thread can start with up to 100 exchanges, 100,000 UTF-16 units of text and a 128 KiB encoded request. The native context check also applies. If a limit is reached, shorten the selection.
- Importing never invokes a model. Every lab member can read, fork and export the shared copy. The first live follow-up sends the selected transcript as historical reference to the configured model. It may incur input charges. The calculator in demo mode only understands its sample experiment.
- The copy does not include tools, attachments, personal memory, hidden state, alternate responses or a running job. The lab model and its instructions may differ from your original app.

## Take selected turns back to a personal workspace

Choose **Export**, uncheck any unwanted exchanges, then use **Copy for Codex** to paste labeled context into a new chat. Add your next question there. **Save JSON** creates a portable question-and-answer file. **Markdown** makes a readable record with names and timestamps. All three include submitted quotes. Unquoted lab discussion, attachments, project files and private drafts are excluded. Follow lab policy before moving group material into another account. Changes in either copy remain independent.

## What a fork inherits

- Every completed question and answer through the chosen turn, original authors, submitted quotes and links to immutable result files. The fork remains visible to the entire lab.
- The project files saved with the selected answer. Uploads and edits made after that answer stay in the original study. This also applies when forking an inherited turn. Imported conversations start with an empty project.
- New turns, drafts, discussions and costs are independent. Later changes in the original thread never appear in the fork. Forking makes no model request. A follow-up can incur new input costs for inherited context.
- A fork can itself be forked. Only the member who submitted a running request can stop that particular request. Other members can keep discussing or work in other threads.

The UI updates when a question is sent, usage changes or a result arrives. It shows members viewing each thread. Presence counts distinct members with an open tab, with up to 35 seconds of delay on disconnect. Provisional text is visible while the server is writing. Only completed answers enter the durable transcript. Drafts live in tab memory until reload.

## Local admission options

**Single-use links.** Run `node server.js --invites` after stopping the default demo. The server prints one private link per name. To use your own list, set `TEAM_INVITE_NAMES` to comma-separated names before startup. A restart issues fresh links. These temporary identities are suitable for local testing.

**Google sign-in.** Each member can use an existing Google Workspace or Gmail account. The application requests only `openid email`. It does not request anyone's ChatGPT plan, personal API key, files or contacts.

1. Create a **Web application** OAuth client in [Google Cloud](https://console.cloud.google.com/auth/clients). Register the exact redirect URI `http://127.0.0.1:4622/auth/google/callback`. If the consent screen is in testing, add the intended accounts to its test audience. See [Google OpenID Connect setup](https://developers.google.com/identity/openid-connect/openid-connect).
2. Copy [.env.example](.env.example) to a private `.env.google` file. Fill in the server's OAuth client ID, secret and `TEAM_MEMBER_EMAILS`. This comma-separated list accepts plain addresses or display names such as `Sam Doe <sam@example.edu>`. Never commit or share credentials.
3. Install the pinned Google dependency and start the local service.

```sh
npm ci --ignore-scripts
node --env-file=.env.google server.js --google
```

4. Open [the sign-in page](http://127.0.0.1:4622/). Use different browser profiles for different accounts. Edit the server list and restart to add or remove members. No in-app identity can administer others. The first verified sign-in binds the invitation to a unique Google account. A reassigned address cannot take over that history.

This local pilot uses one-use state, a browser binding, nonce, PKCE and [Google ID token verification](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token). Google tokens are discarded after verification. Local HttpOnly sessions end after eight hours, logout or restart. Loopback cookies can be shared across ports, so use a trusted computer. For a remote pilot, follow the [HTTPS setup](deploy/README.md) and register its exact callback address. Test your actual OAuth client before inviting the group.

## Storage and spending

SQLite databases live in `data/` by default. The adjacent `.projects` directory, such as `lab-live.sqlite.projects`, holds file versions. Stop the service and back up the databases, file versions and both native directories (`studies` and `coordinators`) together. Allow disk space for older snapshots. The app stores messages, names, files and accounting records without encryption at rest. Set `TEAM_CODEX_DATA_DIR` to a private absolute directory outside the source tree. Use one server process per database.

Once the server accepts a turn, the browser can disconnect. A separate lab host must stay online. A local demo closes when its host shuts down. Live turns have a ten-minute timeout. This release has no scheduler or automatic job recovery.

Live usage is billed to the lab's OpenAI API account. The cost panel shows estimates for the current turn, active thread, your total and the lab total. The server's [usage ledger](src/usage-ledger.js) deduplicates updates and attributes usage to the submitting member. The [meter](src/cost-meter.js) prices uncached input, cached input, output and reported web search calls at the configured rates. Compare estimates with the provider invoice.

Completed demo turns use fixed synthetic updates of $0.0042 and then $0.0091 cumulative. Sample messages, discussion, uploading files and creating a fork incur no model charges.

A positive `TEAM_CODEX_LIMIT_USD` pauses new requests when the recorded lab estimate reaches the threshold. The limit is mandatory for live mode. By default one paid request runs at a time. The operator can allow independent threads to run in parallel with an estimated reservation for each. Each conversation has one active question at a time. An in-flight run can exceed the threshold. Estimates have no automatic monthly reset and use a single set of token rates per model. Cache writes, long context, special service tiers, additional tools, discounts and taxes can change the actual bill.

## Research model settings

Choose a **model** and **reasoning effort** in the composer before sending a question. Each choice belongs to your draft in this thread and tab. Other members choose independently. Opening a new thread or reloading starts with the server defaults. If a model supports the current effort, switching keeps that effort. Otherwise the displayed effort changes to the new model's default before submission. The local demo offers a simulated selector. All local demo answers still come from the cycle calculator. The Google pilot is offline until the live service is enabled.

Live choices come from the [lab catalog](deploy/models.example.json), verified against the installed Codex client. Native Codex handles conversation state when members switch settings. Each submitted turn stores its own choice. The cost ledger records the corresponding rate card on each usage event. An earlier charge never changes when another member switches models. Only the server chooses prices. Historical answers without profile metadata keep a generic label.

Use the [deployment instructions](deploy/README.md#enable-paid-calls-separately) to configure models the lab can use and has priced. The model list and effort levels can change across native versions. The server checks the native catalog at startup and rejects reported reroutes. Check billing before retrying a failed run. See [API model and reasoning choices](https://developers.openai.com/api/docs/guides/deployment-checklist) and [Codex modes](https://developers.openai.com/codex/models).

Use the [fresh-session comparison](examples/Research-comparison.md) to assess model quality and tool differences before adoption.

## Native Codex on the lab server

The [deployment guide](deploy/README.md) uses `TEAM_CODEX_SESSION_MODE=research` for new live installations. The official [App Server](https://learn.chatgpt.com/docs/app-server) runs over local stdio. The API key and native RPC connection stay on the server. Each study and its branches share a private Codex home. Their working files are independent. Run one trusted lab per deployment.

The research worker runs in a separate Linux sandbox with no external network access. Codex can use hosted web search separately. The example sets `TEAM_CODEX_WEB_SEARCH=live` and estimates each reported call at `TEAM_CODEX_SEARCH_USD_PER_CALL=0.01`. The operator can select `cached` or `disabled` and should verify the price for the lab's account. Only research mode supports search. Omitting the search setting disables it.

- A fresh native conversation starts on the first AI question. Completed turns record a private checkpoint. Later questions use `thread/resume` with that ID and verify the latest completed turn before appending. A clean server restart preserves completed conversations. Browser sessions require sign-in again. Incomplete paid requests are never resubmitted automatically.
- The first question in a branch uses `thread/fork` with the selected native turn. A personal import, a demo or a branch with no available native checkpoint uses the selected text as a reference instead. This fallback has a 120,000-character serialized limit. Personal tools and hidden session state are not copied.
- Ask for a same-model reviewer when needed. The server waits for the reviewer's usage before closing the turn. Unexpected agents, models, approval requests or incomplete accounting stop the run and pause paid submissions for review.
- The legacy `persistent` profile keeps native conversations and read-only tools. The `ephemeral` profile supports text only and remains the fallback if `TEAM_CODEX_SESSION_MODE` is omitted. Neither legacy profile provides project files, Python execution or web search. If an older session cannot resume after migration, fork a completed answer.

## Tests and contributions

Run `node --test` with Node.js 24. Tests use temporary local servers, SQLite and simulated authentication and model traffic. They cover multiple members, fork history, billing attribution, invitation removal, restart recovery and independent verification of every sample table. Use synthetic examples in contributions and keep lab data out of the repository.

Since version 1.1, Roundtable has used the [MIT + NO CLAUDE License](LICENSE) for its own work. See [license scope and earlier versions](README.md#license-and-credits). The [Google sign-in button](src/google-sign-in.png) comes from Google's official asset bundle and is subject to [Google's branding guidelines](https://developers.google.com/identity/branding-guidelines). See the [third-party notices](THIRD_PARTY.md) and [browser library licenses](src/vendor/LICENSES.md) for the interface adaptations and bundled code.

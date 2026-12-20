# Roundtable on a university VM

Use a dedicated Linux VM approved for the lab's data, with systemd, Node.js 24 at `/usr/bin/node`, npm and Caddy 2. Point a lab DNS name at the VM. Allow inbound TCP 80 and 443 for Caddy and its automatic HTTPS setup. Keep port 4622 private. Only trusted operators should have shell access.

For a VPN-only site, coordinate campus DNS and a browser-trusted certificate with IT. If the campus manages TLS on this VM, use its proxy in place of Caddy. Keep the upstream on loopback, forward the original Host and set X-Forwarded-Proto to https. The proxy must support long polling and binary uploads up to 16 MiB. Allow outbound HTTPS to Google for authentication and, after approval, to OpenAI. See [Caddy HTTPS](https://caddyserver.com/docs/quick-starts/reverse-proxy) and [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect).

## Install the Google sign-in pilot

Run these first-install commands from a clean release directory. The app serves its own static files. Caddy proxies all paths. The commands assume a new service account and replace the default Caddyfile on this dedicated VM.

```sh
/usr/bin/node --version
npm ci --omit=dev --ignore-scripts
/usr/bin/node --test
sudo useradd --system --user-group --home-dir /var/lib/team-codex --no-create-home --shell /usr/sbin/nologin team-codex
sudo install -d -m 0755 /opt/team-codex /opt/team-codex/examples /opt/team-codex/deploy
sudo cp -R src node_modules /opt/team-codex/
sudo install -m 0644 server.js index.html package.json package-lock.json LICENSE THIRD_PARTY.md /opt/team-codex/
sudo install -m 0644 deploy/usage.js /opt/team-codex/deploy/
sudo install -D -m 0644 test/research-native.test.js /opt/team-codex/test/research-native.test.js
sudo install -m 0644 examples/Cycle-Study.ipynb /opt/team-codex/examples/
sudo chmod -R u=rwX,go=rX /opt/team-codex
sudo install -d -o root -g root -m 0700 /etc/team-codex
sudo install -o root -g root -m 0600 deploy/lab.env.example /etc/team-codex/lab.env
sudo install -m 0644 deploy/team-codex.service /etc/systemd/system/team-codex.service
sudo install -m 0644 deploy/Caddyfile /etc/caddy/Caddyfile
sudoedit /etc/team-codex/lab.env /etc/caddy/Caddyfile
```

Replace `lab.example.edu` in both files. Register a Google OAuth **Web application** with the exact redirect URI `https://lab.example.edu/auth/google/callback` using your hostname. Set its client ID and secret in the private environment file. Set `TEAM_MEMBER_EMAILS` to the invited Google accounts. Each member signs in separately and has equal access to the shared workspace. Restart the service after changing the list.

The systemd service runs a local `--check` before each start. The check validates the settings and file access without signing in or calling a model. It does not test real credentials or network connectivity.

Keep the public origin free of any path or trailing slash. For a custom HTTPS port, include it in the Caddy site, public origin and redirect URI. The upstream stays at `127.0.0.1:4622`. Keep the original Host header and the proxy's HTTPS scheme. Keep query strings and cookies out of access logs. They can contain OAuth codes, project identifiers and research filenames.

```sh
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl daemon-reload
sudo systemctl enable --now team-codex.service caddy.service
sudo systemctl reload caddy.service
curl -fsS https://lab.example.edu/healthz
curl -fsS https://lab.example.edu/api/mode
```

Substitute the real hostname in the checks. Expect `{"ok":true}` and Google mode with `demo-only`. Test with two invited accounts on separate devices. Confirm that a discussion message is shared without calling the model. Start a new cycle study, submit a 12-node question and have the second member fork the result. Verify that a follow-up stays in the fork. Confirm that an uninvited account cannot enter. Use the sample Markdown file from the release to check selective import. Import two of its three turns, then check that the second account sees only the two selected exchanges. Do this with synthetic data. No paid model is connected in this mode.

## Prepare the research environment once

On a dedicated Debian or Ubuntu x86-64 host, run the following from the release directory as a non-root operator with sudo access. It installs system Python with NumPy, SciPy, pandas, NetworkX and Matplotlib. It checks the official Linux Codex 0.179.0 npm archive against a pinned SHA-256 digest, runs a local test, then installs the native executables into a new root-owned directory. No API key is needed. Members never install packages or manage workers.

```sh
sh deploy/prepare-research.sh --install
```

For a preprovisioned machine use `sh deploy/prepare-research.sh --test /path/to/openai-codex-0.179.0-linux-x64.tgz` to test an archive without sudo or an npm download. To recheck an installed bundle from the release directory, run the following as an unprivileged user. The test uses a synthetic key and loopback responses. It exercises actual Python analysis, PNG creation, blocked direct networking, provider search events, chart inspection, two members, a review agent, shutdown, resume, historical branching and cancellation.

```sh
TEAM_CODEX_TEST_CLI=/opt/team-codex-native/bin/codex node --test test/research-native.test.js
```

Linux must permit the service account to use unprivileged user, network, mount and PID namespaces, including nested use by native Codex. Some distributions restrict these through AppArmor or container policies. If the test fails, have IT approve a compatible dedicated host or narrowly scoped policy. Keep sandbox protections enabled. The app requires the native bundle layout with its own Bubblewrap and ripgrep binaries. The executor protocol is experimental. Re-run the test before changing versions.

## Enable paid calls separately

Agree on permitted research data, who maintains the server and who reviews usage. Use a [project service account](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform) dedicated to this pilot. Keep the key in the private server configuration. Never distribute it to members, commit it or send it in a message. If available, enable [enforced spend limits](https://developers.openai.com/api/docs/guides/spend-limits) and alerts in the API project. Leave headroom for delayed reporting and requests already underway.

After budget approval and a successful environment test, use the native executable at `/opt/team-codex-native/bin/codex`. A script wrapper will fail startup. Stop the pilot with `sudo systemctl stop team-codex.service`. From the release folder, install the model list and edit the private configuration.

```sh
sudo install -o root -g team-codex -m 0640 deploy/models.example.json /opt/team-codex/deploy/models.json
sudoedit /opt/team-codex/deploy/models.json /etc/team-codex/lab.env
```

Keep only model IDs and effort levels the lab intends to offer. Verify project access and the group's [contracted token rates](https://developers.openai.com/api/docs/pricing). The example illustrates standard short-context text rates for [Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra), [Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol) and [Terra](https://developers.openai.com/api/docs/models/gpt-6.1-terra). Edit the example before going live. Each row specifies `model`, `efforts`, `defaultEffort` and `rates`. Prices for input, cached input and output are in USD per million tokens. They must be positive, with at most six decimal places. Keep keys out of the catalog.

Enable `TEAM_CODEX_BINARY`, `TEAM_CODEX_ROOT`, `TEAM_CODEX_API_KEY`, `TEAM_CODEX_LIMIT_USD` and `TEAM_CODEX_CATALOG_FILE`. The first model and its default effort initialize the composer. Set `TEAM_CODEX_MODEL` and `TEAM_CODEX_REASONING_EFFORT` to override these defaults with an allowed pair. When using a catalog file, remove the old global price fields. For existing single-model deployments without a catalog file, the three legacy per-million price fields and the chosen model and effort still provide a single option. Restart the service after changing the configuration.

During a live start the server checks all entries against the native catalog before accepting requests. The offline `--check` only validates configuration and files. The native catalog cannot verify API account entitlements. Unsupported choices require correcting the configuration or updating Codex. Persistent mode verifies the requested settings on every start, resume and fork. No other model is silently substituted.

The per-turn estimate uses the rate card captured for that request. Cache writes, longer contexts and service tiers can change actual charges. The local threshold can overshoot on the last turn. Keep platform spending controls active.

Use `TEAM_CODEX_SESSION_MODE=research` as in the example. Set `TEAM_CODEX_WEB_SEARCH` to `live`, `cached` or `disabled`. For either enabled option set a positive `TEAM_CODEX_SEARCH_USD_PER_CALL`. The example estimates $0.01 per completed native web-search item. Verify your project's [actual tool prices](https://developers.openai.com/api/docs/pricing) and model support. Native events and billing units can differ, including rejected searches, bundled queries and context tokens. Check usage against the API dashboard. Treat the setting as a request to Codex, and disable search for sensitive studies. Search queries may be sent to external systems.

The older `persistent` profile keeps native conversation history with command execution and search off. To use it, set search to `disabled`. Omitting the session mode selects the legacy text-only, ephemeral profile.

The service creates native Codex homes under `TEAM_CODEX_ROOT/studies` for research and `TEAM_CODEX_ROOT/coordinators` for project coordinators. Use a short, private path such as `/var/lib/team-codex/runtime`, owned by the service account with mode 0700, separate from the database and code. Start with an empty directory. Subsequent starts accept both private directories. Never point at a personal Codex profile or a directory writable by lab members. Keep App Server on private stdio. Only expose the authenticated Roundtable site over HTTPS.

Both persistent profiles use one short-lived Codex process per active study turn. It resumes the saved thread for the next question and requires a clean exit. Project coordinators have a separate lifecycle described below. The model receives the submitting member's name and the question. The selected transcript is included once for imports. Shared discussion is excluded unless quoted. Credentials are configured only on the server. The service account can read the runtime state, which includes sensitive research. Use a dedicated host and restrict administrative access to trusted operators.

For existing installations, stop the old service and back up the entire data directory, including all .projects folders, and the runtime directory together. Upgrade the code and environment file together. Omitting the new session mode preserves the old ephemeral behavior. Old in-memory sessions cannot be recovered. To continue one, fork the completed transcript after switching profiles. Use a fresh private runtime root when reverting to ephemeral mode.

The default `TEAM_CODEX_MAX_CONCURRENT=1` serializes paid requests across the lab. To run two different studies together, set it to `2` and set `TEAM_CODEX_RESERVE_USD` to the lab's estimated allowance per turn. Values from 1 to 16 concurrent studies are supported. The admission check includes the proposed turn and remaining active reservations. A reservation is released at completion. Requests above the threshold are refused with the draft preserved. Actual charges can exceed estimates, particularly during an in-flight run with a child agent. Keep independent project spending controls in place.

Create a systemd override with these commands.

```sh
sudo install -d -m 0755 /etc/systemd/system/team-codex.service.d
sudo install -m 0644 deploy/live.conf /etc/systemd/system/team-codex.service.d/live.conf
sudo systemctl daemon-reload
sudo systemctl restart team-codex.service
curl -fsS https://lab.example.edu/api/mode
```

Confirm the default model and effort in the workspace. Research mode uses the built-in OpenAI provider and ephemeral API login through private stdio. The execution service runs in a separate [Bubblewrap](https://github.com/containers/bubblewrap) namespace with no external network or API credential. The [Codex sandbox](https://developers.openai.com/codex/concepts/sandboxing) applies a workspace-write policy inside it. Do not expose the native app-server or executor to the network. The only executor link is a single-use authenticated loopback connection forwarded over pipes. Startup checks the environment before accepting paid requests. Missing isolation causes a failure with no fallback to a host shell.

Every active study checks out its files to a fresh directory. Only the current project copy, the relay and approved read-only system tools are mounted. Keep private data out of system libraries, fonts and executable directories. Host administrators remain trusted. This pilot assumes a mutually trusted research group on a dedicated VM. Do not offer it as a public arbitrary-code service. Use separate VMs for independent labs.

One turn has ten minutes of wall time. Execution processes have limits of 300 CPU seconds, 4 GiB address space and 16 MiB per file. The example systemd override caps the service as a whole at 4 GiB memory, 512 tasks and two CPUs, with a shared 512 MiB temporary work volume. The shell has 128 MiB of separate temporary storage per environment. Size the VM and service limits for the expected concurrency. Set a disk quota and alerts on persistent storage. Each published snapshot can contain 256 regular files, 16 MiB each and 64 MiB total. Unchanged bytes are shared across versions. Old versions and abandoned objects still occupy disk and there is no automatic retention policy.

After successful completion, the executor exits before the server validates and saves the files. The SQLite transaction commits the file version with the answer. Stopping or failing a turn leaves the prior file version intact. On the next question, the server restores files and resumes the native thread. Interpreter memory, background processes and temporary directories are discarded. The native agent count and model preferences are requests to Codex. They do not guarantee a hard spending cap. Unexpected activity may already have incurred usage before the server detects it. The server pauses new paid requests when a run fails, is interrupted or cannot be reconciled. Review the [comparison prompts](../examples/Research-comparison.md) before adoption.

To return to the pilot, stop the service, move the live override outside the drop-in folder to a safe location and comment out all paid settings in the private environment file. Reload systemd and start the service. This switches databases and preserves the live history.

## Automatic Codex updates

Version 1.6 adds optional stable CLI updates for an unprivileged Linux x64 service in live `research` mode. The default is `TEAM_CODEX_AUTO_UPDATE=off`. The initial installation above stays in place. This feature leaves Roundtable itself, desktop apps, models, prices, budget limits and OS packages under operator control.

1. Deploy the matching server, `src/` and `test/research-native.test.js` from this release. On an existing VM, include the test installation command from the first section. Keep the code and test file owned by root. Back up the complete lab state before enabling updates.
2. Use Node 24 and an up-to-date npm with [package signature verification](https://docs.npmjs.com/viewing-package-provenance/), installed side by side (tested with npm 11). The lab service needs HTTPS access to the public npm registry and its verification services. The installer uses a clean environment without user credentials, inherited proxy settings or install scripts. Allow room for two retained bundles, a candidate and its temporary npm cache on the private data volume. The volume must permit execution.
3. When the lab is idle, set `TEAM_CODEX_AUTO_UPDATE=stable` in `/etc/team-codex/lab.env` and restart the service once. Keep the original `TEAM_CODEX_BINARY` configured. To stop future downloads, set the option back to `off` and restart during an idle period. This keeps the last accepted release.

The server checks one minute after startup and then daily. A busy lab delays the check by five minutes. There is no second service or browser-side updater. Inspect the service journal with `sudo journalctl -u team-codex.service` for upgrades and rejection stages.

| Stage | What Roundtable verifies |
| --- | --- |
| Download | A newer stable version of `@openai/codex` from the public npm registry, the matching Linux package's integrity and registry signature, the four expected native files and the actual CLI version. |
| Compatibility | The previous CLI creates a synthetic study and a compacted coordinator thread. The candidate resumes both. The Linux test checks isolation, Python, review agents, file history, search events, tool restrictions and usage deltas. An absent, skipped or failed test rejects the candidate. |
| Lab settings | The candidate must accept the configured model catalog and reasoning levels and pass the coordinator's read-only checks. The tests use disposable sessions, local responses and synthetic credentials. They cannot confirm the lab's paid API entitlements. |
| Activation | The server waits for active runs, briefly gates new model requests, flushes idle native workers and atomically records the selected bundle. The browser connections and lab database stay open. |

A failed check keeps the old version serving requests. The next scheduled check tries again. If the same version keeps failing, inspect the journal and run the [Linux test](../test/research-native.test.js) on a test host with `TEAM_CODEX_PREVIOUS_CLI` pointing to the installed executable and `TEAM_CODEX_TEST_CLI` pointing to the candidate.

Include the entire `TEAM_CODEX_DATA_DIR/codex-updates/` directory in the same protected backup as the database, snapshots and native histories. It contains `active.json`, the current bundle and up to one previous managed bundle. Startup verifies the selected files. If the selection or bundle is damaged, restore a consistent backup. After a successful switch, the new CLI can write a newer history format. Roundtable never automatically downgrades live data or overwrites research to recover from a later failure.

## Verify the browser workflow

1. In the offline Google pilot, sign in on two devices using different invited accounts. Open one study. Check names, discussion, draft retention, shared progress and a follow-up. Import a selected synthetic exchange and confirm excluded text stays local.
2. With lab spending approval, run a small live trial. Confirm `/api/mode` includes `persistent: true` and `research: true`. Upload a synthetic CSV in Files, ask for a plot and check it after the status returns to Sleeping. Have a second member continue the experiment and inspect the plot. Verify a harmless public search separately if enabled. Check the lab estimate against the API project. A model call can cost money even if the browser is closed.
3. After a successful response and no active runs, restart the service. Sign in again and continue the same study. Test a branch from an earlier turn and verify it lacks later answers. Compare the group's new usage to provider records. A branch inherits context, which may incur new input charges, but earlier charges must not be counted again.
4. Enable parallel studies only after checking the expected budget behavior. Do not log authorization headers, browser cookies or model inputs. Exclude sensitive server data and runtime directories from version control.

## Personal Codex history

Install only the service described above on the lab host. Keep the local launcher on members’ computers. For selection from a local Codex installation, use **Connect-Lab.cmd** from a trusted release and enter the exact lab origin. Each person runs a separate loopback helper. Do not proxy port 4623. A reverse proxy configured to sever cross-origin window openers can prevent the paired picker from communicating. Use file import if the browser or campus security policies disallow pairing.

## Operations

Run one Node process. Back up the private state directory with the service stopped. Google test and paid workspaces use separate files under `/var/lib/team-codex/data` named `lab-google.sqlite` and `lab-live.sqlite`. Back up the SQLite directory, adjacent `lab-live.sqlite.projects` and `lab-google.sqlite.projects` directories when present, and both native trees (`studies` and `coordinators`) as one consistent set. Only the agent's temporary work volume can be discarded. Restarts end browser logins and running processes. Persistent conversations resume on the next question. If a study checkpoint no longer matches the stored history, inspect the interrupted work and billing before continuing from a verified fork.

Back up the complete state directory before upgrading. Version 1.2 automatically groups each existing root thread and its forks into a project, preserving their URLs, summaries, sessions and file snapshots. The three built-in local demo studies share the Cycle networks project. Existing projects do not gain separate access controls. All invited members retain access to shared research. The database and backups also contain each member's personal coordinator questions and replies. Protect them accordingly.

Version 1.3 uses the FTS5 module of Node's built-in SQLite. Check custom Node builds with `node -e "new (require('node:sqlite').DatabaseSync)(':memory:').exec('CREATE VIRTUAL TABLE probe USING fts5(body)')"`. Allow extra startup time and disk space for the first index of existing results. Back up the database before upgrading. Subsequent completions append an index entry in the same transaction as the result. The search index, excerpts, team notes and exported memory snapshots contain research data. Keep them private. If you roll back the application, restore its matching pre-upgrade backup.

**Upgrade to 1.4.** Stop the previous server, back up the full state directory and deploy the frontend and backend together. The automatic migration keeps earlier personal coordinator exchanges in each member's read-only archive. Refresh browser tabs. The server rejects attempts to send a question from an old private composer. Tell members that all new coordinator questions are shared with the lab. Project boundaries constrain retrieval and context. All invited members can still open all projects.

### Coordinator persistence and upgrade checks in 1.5

Back up the database, file snapshots and entire private runtime together with the service stopped. Deploy the server and browser code together. Version 1.4 had no durable coordinator thread. The first new question or brief starts one using the project's shared evidence and index. The upgrade preserves earlier discussions, attribution, citations, saved briefs and private archives.

Each project serializes its briefs and questions on one read-only Codex App Server thread with the lab default model and effort. Codex handles automatic compaction. The coordinator can use only `search_project` and `read_exchange` scoped to that project's completed work at the start of the turn, with a combined limit of 64 lookups per turn. It has no shell, file tools, web search or subagents. Study summaries continue to use separate tool-free sessions.

With `TEAM_CODEX_SESSION_MODE=research` or `persistent`, Codex saves each project's thread in its own private home. Allow memory for one worker per project used since startup. Healthy workers stay open without idle timers or model keepalives. After a worker exits, the next request uses native `thread/resume` with the saved ID and Codex's compaction history. Roundtable verifies the last completed turn and tracks usage deltas. It no longer injects a hand-built transcript. The legacy `ephemeral` profile keeps only an in-memory thread and relies on the shared project index after a restart.

**For manual installations**, stop the service, back up the state, verify the bundle and run the Linux integration test above. The initial installer pins Codex 0.179.0. If you have enabled [automatic Codex updates](#automatic-codex-updates), the last accepted managed bundle takes precedence over this initial installation.

In both persistent profiles the server [checks the executable and bundled model](../src/coordinator-policy.js) at startup and before each coordinator turn. An executable change or a different model or reasoning setting requires a fresh [loopback test](../src/coordinator-probe.js) before a project prompt can be sent. The test uses a temporary home, synthetic credentials and local responses. It checks the read-only sandbox and empty execution environment on start and resume. It verifies both allowed tools against the model request and challenges patching, command execution and agent creation. No lab data or paid requests are needed.

- **Permission check fails.** All project coordinators go offline. Check the trusted CLI installation, bundled model, reasoning effort and loopback access. Restore the tested bundle if necessary and restart to rerun the check. Shared history, existing briefs and ordinary studies remain available.
- **A saved session fails to resume before a model call.** Only the affected project coordinator goes offline. Check ownership and permissions, verify its native files against the matching database backup and restart after correcting the issue. Never delete the checkpoint to force a new thread.
- **An active turn fails with uncertain usage.** The lab's normal billing pause still applies. Review usage before enabling new paid runs.

The ledger attributes changes in Codex-reported counters to the member requesting each turn, including tools that lead to further model calls. These estimates may miss usage that the CLI does not report separately, including compaction. Reconcile them with the API provider's usage records.

These requests use the same concurrency limits, reservations, accounting and failure policy as research questions. The default paid concurrency is one across the lab. Raise it with an appropriate per-run reservation to allow overlapping runs. Indexing, saving team notes, viewing cached results and receiving updates make no model requests. The operator's incomplete turn count includes failed, stopped and interrupted coordinator and summary attempts.

The displayed estimate accumulates across restarts. It has no automatic monthly reset. If a run lacks usage information, the service pauses new paid requests. To inspect the ledger offline, use the installed tool with the absolute data directory.

```sh
sudo systemctl stop team-codex.service
sudo -u team-codex /usr/bin/node /opt/team-codex/deploy/usage.js /var/lib/team-codex/data status
```

Review incomplete turns and compare costs to the project dashboard. If required, change the final argument to `pause` to lock paid requests. Only after reconciling billing, use `resume-after-review` to release the lock. These actions are recorded locally and preserve the recorded total and threshold. An exhausted threshold requires a separately approved change. Start the service with `sudo systemctl start team-codex.service`. If unfinished work prevents review, let the service restart once to mark interrupted runs, then stop and inspect again.

Protect the plain-text database and backups using campus access controls and disk encryption. If the runtime directory contains files after a crash, stop the service and check that no native process remains. Securely quarantine that directory for review before allowing the service to create a new private one. Keep the data directory intact.

For startup failures, inspect `sudo journalctl -u team-codex.service -n 50` on the VM. Check the configured origin, permissions and any leftover runtime files before restarting. Never publish logs, credentials or lab data.

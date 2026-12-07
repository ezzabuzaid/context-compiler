# Ambient

A local, one-way observer. Context Compiler warehouse changes reach the model automatically; it decides whether there is something useful to say. The output is a notification feed with no chat input. There are no topic rules or predefined business triggers.

This implements the inference architecture of [Proactive Agent (ICLR 2025)](https://arxiv.org/abs/2410.12361): timestamped observations, prior decisions, optional evidence gathering, then assistance or silence. It is a **prompt-based notification adaptation**, not a reproduction of the paper's fine-tuned model, learned acceptance judge, action executor, or benchmark scores. Prompt wording here is original. The inspected upstream revision is `3fcf9beebe256b86871659fbb12541c41c9381b9` ([inference implementation](https://github.com/thunlp/ProactiveAgent/blob/3fcf9beebe256b86871659fbb12541c41c9381b9/gym/components/activeagent.py)).

[Horvitz's attention-sensitive alerting](https://www.erichorvitz.com/priorities.pdf) informs urgency, attention and repetition in the prompt. [ProAgentBench](https://arxiv.org/abs/2602.04482) informs chronological replay without future observations. These are design influences; no calibrated interruption-cost policy is claimed.

## Run

The model is **GPT-6-Luna**, through the Codex provider of `@deepagents/experimental` and your ChatGPT login of Codex (`~/.codex/auth.json`, or `CODEX_HOME/auth.json`). Run `codex login` once if you have no login. `src/model/gpt-6-luna.ts` holds the model id. Each notice of a changed stream is one turn, so Ambient uses Luna, not Sol, to keep the quota of the subscription.

From the Context Compiler root:

```sh
npx nx run ambient:typecheck
npx nx run ambient:test
node apps/ambient/dist/server.js
```

Open `http://127.0.0.1:4325`. The page has two screens. Notifications shows each notification with the changes that it cites. Decisions shows the last 100 changes that Ambient received and what it did with each: notified, silent or failed. The page reads the GET routes again every five seconds. `AMBIENT_PORT` changes the port; it is the only environment variable that Ambient reads. Ambient reads the selected connectors from `settings.sqlite` in Context Compiler's Imports folder, `~/Library/Application Support/Context Compiler/Imports`, and the warehouse on devbox as `agent_reader` (`stack.ts` holds the URL). It keeps its private runtime state (the SQLite stores, the disk-backed PGlite queue and the positions of its polls) in `~/Library/Application Support/Context Compiler/Ambient`, which it creates with mode 0700. The app binds only to loopback.

Ambient takes Deepagents from npm: `@deepagents/experimental` gives `defineAgent` its `stopWhen`. No framework fork is copied here. Microsandbox must be installed on an Apple Silicon Mac or Linux host with KVM. The state folder has one named microVM, `ambient-<the first 16 hex digits of the SHA-256 of the state folder path>`, with no network and no host mounts. `msb ls` shows it. Each turn re-attaches to it by name. The microVM keeps its files across restarts; Microsandbox stops it but does not remove it. Remove it with `msb rm <name>`.

## Warehouse input

Every connector loads into one Postgres warehouse on devbox. Its reader views are in `marts`, each named `<connector>_<stream>`, and `marts.catalog` lists them and their columns with descriptions. The existing DataVersion watcher detects changes to selection without requiring WAL for settings. The worker follows the connectors that the selection in `settings.sqlite` names, which it reads through `Settings` of `@workspace/settings`. Selection changes start and stop polls automatically. There is no event POST endpoint and no hand-authored input envelope.

Ambient tells its agent which streams changed, not which rows. For each selected connector, it reads `marts.stream_status` once a second, the rows of the connections whose name starts with `<connector>:`, and gives a notice for each stream whose latest completed attempt (`succeeded` or `partial`) is newer than the one it last saw: `{ connector, view, changedAt }`, where `view` is the stream's reader view and `changedAt` is the end of the attempt. The agent queries the view to learn what changed. A running attempt gives no notice until it ends. A move of `current_as_of` alone gives none either: a watch moves it at most once a minute when it finds a stream unchanged, which is no change.

Each connector's poll keeps the attempt it last saw of each stream in a consumer group of `@zukhruf/checkpoint`, in a SQLite checkpoint database of its own in the `positions` folder of the state folder, whose tables Ambient applies (`SqliteCheckpointStore.declaration` with `rows: 'keep'`, since the store only checks them, #6879). The first poll of a connector is a baseline: it gives no notice for the loads before Ambient first followed it. A restart gives the loads that ended while Ambient was stopped. Ambient commits a poll only after it has durably handed the poll's notices to Zukhruf. At-least-once delivery means an interrupted batch can repeat; the journal then reuses the evidence identity of the view's latest identical notice. A poll that fails, or that the warehouse does not answer within 10 seconds, fails the process instead of leaving a healthy-looking listener that receives nothing.

`GET /notifications` returns the persistent feed and cited evidence. `GET /decisions` exposes each received native change, its outcome and any failure. `GET /health` reports process readiness, not model health.

## Execution and boundaries

1. Record stream notices and enqueue through Zukhruf. `PgBossTurnQueue` owns FIFO execution, pending work and crash recovery; PGlite persists the queue on disk.
2. `SqliteContextStore` owns chronological conversation history and `SqliteStreamStore` owns resumable turn output. Native compaction triggers above 24,000 estimated input tokens and targets 12,000, using the same model. Four SQL reads may return at most 6,000 bytes of evidence per turn. A single row larger than the model context remains an inference failure recorded in the audit.
3. One `defineAgent` declaration uses `sources`, `query`, and `notify`, plus Zukhruf's native sandbox and collaboration primitives. No subagents are declared. `stopWhen: [hasToolCall('notify'), isStepCount(6)]` and the 90-second model timeout are passed to the native agent loop. Microsandbox provides Bash and file tools inside the isolated VM. Warehouse access remains a host-side read-only tool.
4. The changes plugin projects terminal streams into the application ledger. A single valid `notify` result commits one notification; invalid or multiple notification results produce no delivery. Finishing without `notify` records silence. Zukhruf's completion hook performs this without an output subscriber; initialization also projects any completed work left by a previous process. The tiny unlinked-change handoff closes a crash between recording an event identity and obtaining its native queue receipt; it never executes inference.
5. The changes plugin owns only source subscriptions and hands inference to the native worker. There is no application mutex or inference drain loop. [Files](#files) says where each part lives.

The persistent native history includes assistant/tool messages; it replaces the previous manually assembled recent-observation and notification snapshots. Audit failures use the native stream error text, which can redact a tool exception to “An error occurred.”

There is no separate decision model call or structured decision output. The notification tool accepts only the message and evidence IDs needed for delivery. `GET /decisions` retains its audit shape; its reason describes whether the agent called `notify`, rather than requesting a model-written justification. Deepagents owns context rendering, the tool loop, and native repair of malformed tool arguments. Repair can make an additional model request on invalid arguments; it is not an unconditional decision pass.

Citation validation proves that a source was received, not that every claim follows from it. Model usefulness, factual grounding, timing, and semantic repetition still need evaluation. General exactly-once delivery across arbitrary schema changes and crashes is not claimed. Suppression of equivalent discoveries from different changes remains model-driven. Warehouse queries read current data, so a turn can see rows that loaded after its notice.

The tsconfig files set `skipLibCheck`, and the source is still checked strictly. The declarations of `@deepagents/context` import packages that Ambient does not install (`@daytona/sdk`, `mssql`, the types of `pg`), and the declarations of PGlite use the Emscripten types.

## Files

`src/` follows the layout of Zukhruf (`@deepagents/experimental/zukhruf`). The Zukhruf parts are at the root:

- `agent.ts`: the `defineAgent` declaration. It uses the fixed GPT-6-Luna model for inference and compaction and owns the changes plugin.
- `instructions.ts`: the prompt, as `defineInstructions`.
- `sandbox.ts`: the named Microsandbox microVM of the state folder, as `defineSandbox`.
- `stack.ts`: the infrastructure, as `defineStack`: the PGlite queue, the SQLite stores and the plugin bindings. It finds the state folder and the warehouse under the home folder. It also exports the state folder path, which `sandbox.ts` uses for the microVM name.
- `run.ts`: the `AgentRuntime` of the declaration.
- `server.ts`: the top-level process. It initializes the runtime, starts its worker, serves HTTP on `AMBIENT_PORT` and owns shutdown.
- `plugins/changes/`: the changes plugin, in the layout of Zukhruf's own `plugins/<name>/`. `index.ts` is the plugin definition: it follows the warehouse and enqueues each change. `services.ts` is the capability that `stack.ts` binds. `projection.ts` projects terminal turn streams into the journal. `read-budget.ts` holds the per-turn read limits. `tools/notify.ts`, `tools/sources.ts` and `tools/query.ts` are the plugin's tools, one `defineTool` each. Each file default-exports a function that returns its tool, because the tool needs the plugin's bindings (the warehouse and the read budget).

The other parts are in folders by concept:

- `model/gpt-6-luna.ts`: the fixed model, through the ChatGPT login of Codex.
- `warehouse/warehouse.ts`: reads the selected connectors and runs read-only SQL on the warehouse. `warehouse/follow-warehouse.ts`: polls `marts.stream_status` for each selected connector and follows the selection.
- `journal/journal.ts`: the application ledger of changes, turns, decisions and notifications. `journal/tables.ts`: its schema, a `SqliteDeclaration` that the journal applies when it opens, with `rows: 'keep'`: no run can read the ledger again.
- `contracts/`: the shared shapes: `evidence.ts`, `notification.ts` and `decision.ts`.
- `http/app.ts`: the routes. `http/feed/`: the page at `/`. `page.ts` is the markup, `styles.ts` the styles and `script.ts` the script of the page, which reads `/notifications`, `/decisions` and `/health`.

`channels/`, `connections/`, `schedules/`, `skills/` and `subagents/` are Zukhruf's reserved declaration slots. They are empty. Ambient has no `tools/` folder at the root, because Zukhruf keeps it for tools that `agent.ts` imports. The tools of Ambient come from the changes plugin.

## Evaluate

`warehouse/follow-warehouse.test.ts` runs the poll in process against a real Postgres from `@zukhruf/testing/postgres`, with elt-postgresql's warehouse declaration applied and `marts.stream_status` written by real elt pipelines. It needs a Docker engine; give `DOCKER_CONTEXT=devbox` to use the one on devbox:

```sh
DOCKER_CONTEXT=devbox npx nx run ambient:test
```

No test starts Ambient's program: it reads the real warehouse on devbox. These behaviors have no test, because each needs the program or a model answer that the real model does not give on demand: which notices become turns, and that each turn ends in a recorded decision or failure; invalid citations fail closed; several `notify` calls in one step deliver nothing; warehouse reads stay read-only, and the queried evidence reaches the notification; a turn stops at six steps; a `bash` call runs inside the microVM.

The app-scoped ESLint rules reject direct low-level agent/context construction, the old mutex, and alternate sandbox providers. Each Zukhruf part has one file: `defineAgent` in `agent.ts`, `defineInstructions` in `instructions.ts`, `defineSandbox` in `sandbox.ts`, `defineStack` in `stack.ts`, `AgentRuntime` in `run.ts`, and `defineTool` in `plugins/<name>/tools/`. They run in `ambient:typecheck` with the existing lint target.

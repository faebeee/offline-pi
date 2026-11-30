# Assistant (core screen)

Questions to a language model through the host's [Ollama](https://ollama.com).
A screen of core, no container: core's domain `assistant`
(`apps/core/src/domains/assistant/`), the screen
`apps/web/src/routes/assistant.tsx` + `apps/web/src/features/assistant/`.
User guide: `docs/03-modules/18-assistant.md`.

outpost neither installs nor starts Ollama; it uses the one on the host.
The manifest `requires` `ASSISTANT_OLLAMA_URL`: a core screen with unset
`requires` counts as not installed (`ModulesService.installedModule`), so
the Assistant is hidden from the nav and home page and its API answers 404
until `./install.sh` sets the URL.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `ASSISTANT_OLLAMA_URL` | empty | The Ollama to use, e.g. `http://127.0.0.1:11434`; empty = no Assistant. Set by `install_assistant` (`lib/install.sh`) when an Ollama answers on the host and the user says yes; `--advanced` asks for any URL; `--yes` (update.sh) keeps the current choice. |
| `ASSISTANT_KEEP_ALIVE` | `10m` | Sent with every chat (`keep_alive`): how long Ollama keeps the model in memory afterwards. |
| `ASSISTANT_CONTEXT` | `8192` | The model's context in tokens (`num_ctx`): room for the system prompt and the conversation. More needs more memory. |

Core runs with host networking, so `127.0.0.1` is the host. On macOS core
runs in the Podman machine: `install.sh` then writes
`http://host.containers.internal:11434`, and Ollama on the Mac must listen
beyond localhost (`OLLAMA_HOST=0.0.0.0`).

## What the model is told (ContextService)

No fine-tuning: every question gets a system prompt built fresh by
`application/context.service.ts`, so it fits any model and follows the app:

1. **Role**: companion of this outpost, offline; point to screens as
   `[Name](/path)` with steps; take buttons only from the manual; safety
   first; brief, in the question's language; who is asking (role).
2. **Screens**: `ModulesService.list()`, installed only, admin-only for
   admins, switched-off modules marked.
3. **Manual**: `docs/` (chapters 01 to 05, without the API reference and
   the changelog; admin pages only for admins), split by `##` sections and
   scored against the question and the one before: words (stop words in
   English and German dropped, crude stemming) matched from their start,
   weighted by rarity (idf), title matches double, adjacent word pairs
   extra, times the page's coverage of the question. The best 3 sections,
   4500 characters at most; their pages go back as `sources` with `done`.
4. **Situation**: active and ready missions, supplies warnings, open needs
   and offers, pinned notices (marked as people's words, not instructions).
5. **Local instructions**: `InstructionsStore`
   (`CORE_DATA_DIR/assistant.json`, `GET`/`PUT /api/assistant/instructions`,
   admins only, 2000 characters).

The conversation gets about the same room (12,000 characters, the newest
messages), so all of it fits `ASSISTANT_CONTEXT` (default 8192 tokens,
sent as `num_ctx`); Ollama would otherwise cut the start, the system
prompt. Tests: `context.service.spec.ts` (against the real `docs/`).

## How the chat works

- `GET /api/assistant/models` (Ollama `/api/tags`), `GET /api/assistant/status`
  (`/api/version`, `/api/ps`). Ollama not answering: 503 with the address.
- Socket.IO `/assistant` (every account): the browser sends `chat`
  (`{ id, model, messages }`); core checks it (`ChatService.check`: the
  model must be in Ollama, at most 40 messages and 12,000 characters, the
  last one a question), puts the system prompt in front (see above) and streams Ollama's `/api/chat` NDJSON back as
  `state` (waiting, loading, answering), `chunk`, `done` (tokens, speed) or
  `failed`. `stop` aborts it; closing the tab too. One answer per tab.
- The conversation lives in the browser (localStorage), not on the Pi.
- Answers are rendered as Markdown without raw HTML.

## Development

Run core with `ASSISTANT_OLLAMA_URL=http://127.0.0.1:11434` and an Ollama
on the machine (`ollama serve`, the desktop app).

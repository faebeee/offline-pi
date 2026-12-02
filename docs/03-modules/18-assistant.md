# Assistant

The Assistant (`/assistant`) answers questions with a language model that
runs on the Pi, through [Ollama](https://ollama.com) installed on the Pi
itself. No internet is needed to use it, and nothing you ask leaves the Pi.

Outpost doesn't install Ollama or the models: it uses the Ollama that is
there. The Assistant appears in the menu once `./install.sh` has found
Ollama and you said yes.

## Setting it up

On the Pi, install Ollama and add a model (both need internet once):

```sh
curl -fsSL https://ollama.com/install.sh | sh
ollama pull qwen2.5:1.5b
```

Then run `./install.sh` again. It finds Ollama on the Pi
(`http://127.0.0.1:11434`) and asks whether to use it for the Assistant.
With `./install.sh --advanced` you can enter any Ollama the Pi can reach
instead, for example a laptop with a graphics card on the same network
(`http://10.0.0.5:11434`; Ollama there must listen beyond localhost,
`OLLAMA_HOST=0.0.0.0`). The address is kept in `ASSISTANT_OLLAMA_URL`; an
update keeps your choice.

## Models

The screen lists only the models that are in Ollama. They are managed with
Ollama's own command on the Pi:

| Command | What it does |
|---|---|
| `ollama list` | The models, with their size |
| `ollama pull MODEL` | Download a model (needs internet) |
| `ollama rm MODEL` | Delete a model |
| `ollama ps` | The model in memory right now |

| Model | Size | |
|---|---|---|
| `qwen2.5:3b` | 1.9 GB | Recommended: uses the tools reliably (see below), many languages |
| `llama3.2:3b` | 2 GB | Uses the tools too |
| `qwen2.5:1.5b` | 1 GB | Quicker, uses the tools less reliably |
| `gemma3:1b` | 0.8 GB | Quick, explains only (no tools) |

The model list on the screen says which models **use tools**. Code models
(`qwen2.5-coder` and the like) and very small models use them poorly.

Any model from the [Ollama library](https://ollama.com/library) works, if
the Pi has the memory for it. On a Raspberry Pi 5 with 8 GB, models up to
about 3B answer at a few words a second; larger ones are very slow or don't
fit. Ollama keeps its models in its own folder (on Linux
`/usr/share/ollama/.ollama`), not in Outpost's data folder.

## What it knows about the outpost

The Assistant is meant as a companion for the outpost, not just a chat
with a model. With every question, Outpost tells it:

- **Its role**: help people get things done with the outpost and stay
  safe, point them to the right screen with a link and short steps, answer
  briefly in the language of the question, say when it can't know
  something (no internet).
- **The screens you can open now**: the installed ones, with what each is
  for; switched-off modules are marked; admin screens only for admins.
- **The manual**: the sections of this documentation that fit your
  question best. Under the answer, **From the manual** links to those
  pages, so you can read more and check.
- **What is going on**: active and ready missions, supplies warnings (what
  expired, what runs low, how long the water lasts) and the open needs and
  pinned notices on the board.
- **What the admins wrote** (see below).

Links in answers to screens, like [Maps](02-maps.md), open them in the app.
The model is not trained on any of this: it gets it fresh with each
question, so it follows the outpost as it changes and works with any model.

## Looking things up and making changes

With a model that uses tools, the Assistant can look into the outpost's
data and suggest changes to it, as the person asking (it can never do more
than you could yourself on the screens):

| It can look into | It can suggest |
|---|---|
| Notes: find them and read them | Writing a note |
| The board: notices, needs, offers, check-ins | Posting on the board |
| Supplies: items, where they are, what expires, how long the water lasts | Adding an item; taking from or adding to an item's quantity |
| Missions: the list, and one in full (waypoints, timetable, team, checklist) | Starting a mission; adding checklist items and timetable steps to one |

For example: *What do my notes say about the water filter?*, *How long
does our water last?*, *What is needed on the board?*, *Add 4 candles to
the supplies, they are in the hallway cupboard*, *Plan a supply run to Thun
on Saturday at 8:00*.

While it looks something up, the answer shows what it does ("Searching
notes for 'water filter' · 1 note found"). **Nothing changes without you:**
a change appears as a card with exactly what would happen; **Confirm** does
it (and links to where you see it), **Cancel** drops it. A suggestion not
confirmed while the page is open expires. The Assistant never deletes
anything and does no admin actions.

### Instructions for this outpost

Admins press **Instructions** on the Assistant screen and write what it
should know about this place, for every question: meeting points, who to
call for what, where things are, house rules. Up to 2000 characters; they
apply from the next question.

## Asking

Choose a model at the top and type your question; **Enter** sends it,
**Shift+Enter** starts a new line. The answer appears word by word. Under
each answer you see how long it took and how fast the model was.

- The first answer after a while takes longer: the model is loaded into
  memory first (the screen says so). It stays there for 10 minutes after
  the last answer (`ASSISTANT_KEEP_ALIVE`).
- When someone else is waiting for an answer, yours waits its turn; the
  screen says so.
- **Stop** ends an answer early.
- The conversation is kept in this browser; **New conversation** starts
  over. The model sees the conversation so far, so follow-up questions
  work.
- Every account can use the Assistant.

If Ollama is stopped, the screen says it doesn't answer. Start it on the
Pi with `sudo systemctl start ollama`.

## Good to know

- **It can be wrong.** A small model makes mistakes and has no internet to
  check anything. For first aid and other important things, look it up in
  the [Library](03-library.md) or ask someone who knows.
- With a model that uses tools it reads notes, the board, supplies and
  missions when a question needs them; it doesn't read Files, the map or
  the Library's books.
- Small models still make mistakes when they use the tools: a count that is
  off, a time left out of a suggestion. Check the card before you confirm.
- Questions in other languages than English find the manual less well (the
  manual is in English); it still knows the screens and answers in your
  language.
- Small models sometimes still get a detail wrong or invent a button. The
  **From the manual** links show where to check.
- Answers use the Pi's CPU and memory heavily while they run; other screens
  may feel slower meanwhile.
- To stop offering the Assistant, run `./install.sh` and answer no (or
  empty `ASSISTANT_OLLAMA_URL` in `.env` and run `./start.sh`). Ollama
  itself stays installed; remove it as Ollama describes.

## See also

- [Library](03-library.md)
- [Settings](../05-reference/01-settings.md#assistant)

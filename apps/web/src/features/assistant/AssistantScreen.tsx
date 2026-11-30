import {
  assistantSetInstructions,
  getAssistantGetInstructionsQueryKey,
  useAssistantGetInstructions,
  useAssistantModels,
  useAssistantStatus,
  type AssistantModel,
} from "@outpost/api-client";
import { ago, bytes, toast } from "@outpost/ui/outpost.js";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Dialog } from "../../app/Dialog";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Screen } from "../../app/Screen";
import { useMe } from "../../app/auth";
import { Banner, Icon, Illustration } from "../../ui/outpost";
import { ModuleGate } from "../modules/ModuleGate";
import { isRunning, useModule } from "../modules/useModules";
import { useChat, type ChatMessage, type Pending, type Proposal } from "./useChat";
import "./assistant.css";

const MODEL_KEY = "outpost-assistant-model";
const SUGGESTED = [
  { name: "qwen2.5:1.5b", size: "1 GB", hint: "quick, many languages" },
  { name: "llama3.2:1b", size: "1.3 GB", hint: "quick" },
  { name: "gemma3:1b", size: "0.8 GB", hint: "quick" },
  { name: "llama3.2:3b", size: "2 GB", hint: "better answers, slower" },
];

/** Assistant: ask a language model through the host's Ollama. */
export function AssistantScreen() {
  const running = isRunning(useModule("assistant"));
  const status = useAssistantStatus({ query: { enabled: running, refetchInterval: 30_000 } });
  const s = status.data;
  const context = s ? [`${s.models} ${s.models === 1 ? "model" : "models"}`, s.loaded ? `in memory: ${s.loaded}` : null, s.version ? `Ollama ${s.version}` : null].filter(Boolean).join(" · ") : undefined;
  return (
    <Screen module="assistant" title="Assistant" context={running ? context : undefined}>
      <ModuleGate id="assistant">
        <Assistant />
      </ModuleGate>
    </Screen>
  );
}

function readModel(): string | null {
  try {
    return localStorage.getItem(MODEL_KEY);
  } catch {
    return null;
  }
}

function Assistant() {
  const models = useAssistantModels({ query: { refetchInterval: 60_000 } });
  const list = models.data ?? [];
  const [model, setModel] = useState<string | null>(readModel);
  const chosen = list.find((m) => m.name === model)?.name ?? list[0]?.name ?? null;
  const chat = useChat();
  const { isAdmin } = useMe();
  const [editing, setEditing] = useState(false);
  const [question, setQuestion] = useState("");
  const end = useRef<HTMLDivElement>(null);

  const choose = (name: string) => {
    setModel(name);
    try {
      localStorage.setItem(MODEL_KEY, name);
    } catch {
      /* storage unavailable */
    }
  };

  // follow the answer as it grows
  const last = chat.messages[chat.messages.length - 1];
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [chat.messages.length, last?.content.length]);

  if (models.error) {
    return (
      <Banner tone="crit" title="The assistant does not answer">
        {models.error.message}
      </Banner>
    );
  }
  if (models.isPending) return <p className="label">Reading the models</p>;
  if (!list.length) return <NoModels />;

  const send = () => {
    if (!chosen || !question.trim() || chat.pending) return;
    chat.ask(question, chosen);
    setQuestion("");
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };

  return (
    <div className="assistant">
      <div className="assistant-bar">
        <label className="field assistant-model">
          <span className="label">Model</span>
          <select className="select" value={chosen ?? ""} onChange={(e) => choose(e.target.value)} disabled={!!chat.pending}>
            {list.map((m) => (
              <option key={m.name} value={m.name}>
                {modelLabel(m)}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn" onClick={chat.clear} disabled={!!chat.pending || !chat.messages.length}>
          <Icon name="plus" />
          New conversation
        </button>
        {isAdmin && (
          <button type="button" className="btn btn-ghost" onClick={() => setEditing(true)}>
            <Icon name="edit" />
            Instructions
          </button>
        )}
      </div>
      {chosen && list.find((m) => m.name === chosen)?.tools === false && (
        <p className="label assistant-hint">
          This model can't use tools: it explains, but can't look into or add to notes, the board, supplies and missions.
        </p>
      )}
      {editing && <InstructionsDialog onClose={() => setEditing(false)} />}

      <div className="assistant-log" aria-live="polite" aria-busy={!!chat.pending}>
        {chat.messages.length === 0 && (
          <div className="empty">
            <Illustration name="generic" />
            <p className="empty-title">How can I help?</p>
            <p>
              Ask how to do something with the outpost (it knows its screens and manual), or anything else. The model runs on
              this Pi, without internet. It can be wrong: check what matters in the Library or with someone who knows.
            </p>
            <div className="assistant-examples">
              {EXAMPLES.map((q) => (
                <button key={q} type="button" className="btn btn-sm" onClick={() => setQuestion(q)}>
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}
        {chat.messages.map((m, i) => (
          <Message key={i} m={m} pending={i === chat.messages.length - 1 ? chat.pending : null} onDecide={chat.decide} />
        ))}
        <div ref={end} />
      </div>

      {!chat.connected && <Banner tone="cau" title="Reconnecting to the Pi" />}

      <form
        className="assistant-ask"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <textarea
          className="textarea"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={onKey}
          placeholder="Ask a question (Enter sends, Shift+Enter for a new line)"
          aria-label="Your question"
          rows={3}
          maxLength={16000}
        />
        {chat.pending ? (
          <button type="button" className="btn" onClick={chat.stop}>
            <Icon name="close" />
            Stop
          </button>
        ) : (
          <button type="submit" className="btn btn-primary" disabled={!question.trim() || !chat.connected}>
            <Icon name="send" />
            Ask
          </button>
        )}
      </form>
    </div>
  );
}

function modelLabel(m: AssistantModel): string {
  return [m.name, m.parameterSize, bytes(m.size), m.tools ? "uses tools" : null].filter(Boolean).join(" · ");
}

const EXAMPLES = ["How do I save a place on the map?", "How do I plan a supply run?", "What should be in our emergency stock?"];

const STATE_TEXT: Record<Pending["state"], string> = {
  sending: "Asking",
  waiting: "Waiting: the Pi is answering someone else",
  loading: "Loading the model into memory (the first answer takes longer)",
  answering: "Answering",
};

// links in answers: the outpost's own screens open in the app; the web
// leaves it (and needs internet); anything else stays text
const MD: Components = {
  a: ({ href, children }) =>
    href && /^\/(?!\/)[\w\-/]*$/.test(href) ? (
      <Link to={href as "/"}>{children}</Link>
    ) : href && /^https?:\/\//i.test(href) ? (
      <a href={href} target="_blank" rel="noreferrer noopener" title={`${href} (needs internet)`}>
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  img: ({ alt }) => <span>{alt}</span>,
  table: ({ children }) => (
    <div className="table-wrap">
      <table className="table">{children}</table>
    </div>
  ),
};

function Message({ m, pending, onDecide }: { m: ChatMessage; pending: Pending | null; onDecide: (proposalId: string, yes: boolean) => void }) {
  if (m.role === "user") {
    return (
      <div className="assistant-msg is-user">
        <span className="label">You</span>
        <p className="assistant-question">{m.content}</p>
      </div>
    );
  }
  const working = pending !== null;
  return (
    <div className="assistant-msg is-answer">
      <span className="label">{m.model ?? "Assistant"}</span>
      {m.tools && m.tools.length > 0 && (
        <ul className="assistant-tools">
          {m.tools.map((t, i) => (
            <li key={i} className={`assistant-tool is-${t.state}`}>
              <Icon name={t.state === "failed" ? "caution" : t.state === "done" ? "ok" : "search"} />
              <span>{t.label}</span>
              {t.summary && <span className="fg2">· {t.summary}</span>}
            </li>
          ))}
        </ul>
      )}
      {m.content ? (
        <div className="doc assistant-answer">
          {/* Markdown without raw HTML (react-markdown's default) */}
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={MD}>
            {m.content}
          </ReactMarkdown>
        </div>
      ) : null}
      {m.proposals?.map((p) => (
        <ProposalCard key={p.proposalId} p={p} onDecide={onDecide} />
      ))}
      {working && (
        <p className="assistant-state label">
          <span className="led led-cau" aria-hidden="true" />
          {STATE_TEXT[pending.state]}
        </p>
      )}
      {m.error && (
        <Banner tone="crit" title="No answer">
          {m.error}
        </Banner>
      )}
      {m.done && m.done.sources.length > 0 && m.done.reason !== "cancelled" && (
        <p className="assistant-sources body-sm">
          <span className="fg2">From the manual:</span>{" "}
          {m.done.sources.map((s, i) => (
            <span key={s.path}>
              {i > 0 && ", "}
              <Link to={s.path as "/"}>{s.title}</Link>
            </span>
          ))}
        </p>
      )}
      {m.done && (
        <p className="assistant-meta label">
          {m.done.reason === "cancelled"
            ? "Stopped"
            : [m.done.reason === "length" ? "Cut off (too long)" : null, m.done.tokens ? `${m.done.tokens} tokens` : null, m.done.tokensPerSecond ? `${m.done.tokensPerSecond} tokens/s` : null, m.done.seconds !== null ? `${m.done.seconds} s` : null]
                .filter(Boolean)
                .join(" · ")}
        </p>
      )}
    </div>
  );
}

/** No model on the Pi yet: how an admin adds one. */
function NoModels() {
  const { isAdmin } = useMe();
  return (
    <div className="empty assistant-none">
      <Illustration name="generic" />
      <p className="empty-title">No model in Ollama yet</p>
      <p>
        {isAdmin
          ? "Add one with Ollama on the Pi (it needs internet once), then come back:"
          : "An admin adds one with Ollama on the Pi (it needs internet once). Ask them to run, for example:"}
      </p>
      <pre className="assistant-cmd">
        <code>ollama pull qwen2.5:1.5b</code>
      </pre>
      <table className="table assistant-suggest">
        <thead>
          <tr>
            <th>Model</th>
            <th>Size</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {SUGGESTED.map((s) => (
            <tr key={s.name}>
              <td className="data">{s.name}</td>
              <td className="data">{s.size}</td>
              <td>{s.hint}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="label">On a Raspberry Pi 5 with 8 GB, models up to about 3B answer at a few words a second.</p>
    </div>
  );
}

/** What admins tell the Assistant about this outpost: put in front of every question. */
function InstructionsDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const current = useAssistantGetInstructions();
  const [text, setText] = useState<string | null>(null);
  const value = text ?? current.data?.text ?? "";
  const save = useMutation({
    mutationFn: () => assistantSetInstructions({ text: value }),
    onSuccess: (r) => {
      qc.setQueryData(getAssistantGetInstructionsQueryKey(), r);
      toast("Instructions saved: they apply to the next question.");
      onClose();
    },
  });
  return (
    <Dialog
      title="Instructions for the Assistant"
      onClose={onClose}
      onSubmit={() => save.mutate()}
      actions={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={save.isPending || current.isPending}>
            Save
          </button>
        </>
      }
    >
      <p className="body-sm fg2">
        What the Assistant should know about this outpost, for every question: meeting points, who to call, house rules,
        what people should do first. It already knows the screens and the manual.
      </p>
      <textarea
        className="textarea"
        rows={8}
        maxLength={2000}
        value={value}
        onChange={(e) => setText(e.target.value)}
        placeholder={"Our meeting point is the school gym.\nMedical questions: Dr. Meier, PMR channel 3.\nWater is in the cellar of the town hall."}
        aria-label="Instructions"
      />
      <p className="label">
        {value.length}/2000
        {current.data?.updatedAt ? ` · last changed ${ago(current.data.updatedAt)}${current.data.updatedBy ? ` by ${current.data.updatedBy}` : ""}` : ""}
      </p>
      {save.error && (
        <Banner tone="crit" title="Not saved">
          {save.error.message}
        </Banner>
      )}
    </Dialog>
  );
}

/** A change the Assistant suggests: shown exactly as it would run; nothing happens without Confirm. */
function ProposalCard({ p, onDecide }: { p: Proposal; onDecide: (proposalId: string, yes: boolean) => void }) {
  return (
    <div className={`assistant-proposal is-${p.state}`} role="group" aria-label="Suggested change">
      <div className="assistant-proposal-head">
        <Icon name={p.state === "done" ? "ok" : p.state === "failed" ? "caution" : "edit"} />
        <strong>{p.label}</strong>
      </div>
      {p.details.length > 0 && (
        <ul className="assistant-proposal-details body-sm">
          {p.details.map((d, i) => (
            <li key={i}>{d}</li>
          ))}
        </ul>
      )}
      {p.state === "pending" && (
        <div className="assistant-proposal-actions">
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onDecide(p.proposalId, true)}>
            <Icon name="ok" />
            Confirm
          </button>
          <button type="button" className="btn btn-sm" onClick={() => onDecide(p.proposalId, false)}>
            Cancel
          </button>
        </div>
      )}
      {p.state === "running" && <p className="label">Doing it</p>}
      {p.state === "cancelled" && <p className="label">Cancelled: nothing changed.</p>}
      {p.state === "expired" && <p className="label">Not confirmed in time: nothing changed. Ask again.</p>}
      {(p.state === "done" || p.state === "failed") && (
        <p className={`body-sm${p.state === "failed" ? " is-error" : ""}`}>
          {p.message}
          {p.path && (
            <>
              {" "}
              <Link to={p.path.split("?")[0] as "/"} search={Object.fromEntries(new URLSearchParams(p.path.split("?")[1] ?? "")) as never}>
                Open
              </Link>
            </>
          )}
        </p>
      )}
    </div>
  );
}

import {
  assistantSetInstructions,
  getAssistantGetInstructionsQueryKey,
  useAssistantGetInstructions,
  useAssistantModels,
  useAssistantStatus,
  type AssistantModel,
} from "@outpost/api-client";
import { toast } from "@outpost/ui/outpost.js";
import { ago, bytes } from "../../app/format";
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
import { useT, type T } from "../../app/i18n";
import { moduleMessages } from "../modules/messages";
import { assistantMessages } from "./messages";

type AT = T<(typeof assistantMessages)["en"]>;

const MODEL_KEY = "outpost-assistant-model";
const SUGGESTED = [
  { name: "qwen2.5:1.5b", size: 1 * 2 ** 30, hint: "hintQuickLangs" },
  { name: "llama3.2:1b", size: 1.3 * 2 ** 30, hint: "hintQuick" },
  { name: "gemma3:1b", size: 0.8 * 2 ** 30, hint: "hintQuick" },
  { name: "llama3.2:3b", size: 2 * 2 ** 30, hint: "hintBetter" },
] as const;

/** Assistant: ask a language model through the host's Ollama. */
export function AssistantScreen() {
  const t = useT(assistantMessages);
  const title = useT(moduleMessages)("label.assistant");
  const running = isRunning(useModule("assistant"));
  const status = useAssistantStatus({ query: { enabled: running, refetchInterval: 30_000 } });
  const s = status.data;
  const context = s
    ? [t("models", { count: s.models }), s.loaded ? t("inMemory", { name: s.loaded }) : null, s.version ? `Ollama ${s.version}` : null]
        .filter(Boolean)
        .join(" · ")
    : undefined;
  return (
    <Screen module="assistant" title={title} context={running ? context : undefined}>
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
  const t = useT(assistantMessages);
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
      <Banner tone="crit" title={t("noAnswer")}>
        {models.error.message}
      </Banner>
    );
  }
  if (models.isPending) return <p className="label">{t("reading")}</p>;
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
          <span className="label">{t("model")}</span>
          <select className="select" value={chosen ?? ""} onChange={(e) => choose(e.target.value)} disabled={!!chat.pending}>
            {list.map((m) => (
              <option key={m.name} value={m.name}>
                {modelLabel(t, m)}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn" onClick={chat.clear} disabled={!!chat.pending || !chat.messages.length}>
          <Icon name="plus" />
          {t("newChat")}
        </button>
        {isAdmin && (
          <button type="button" className="btn btn-ghost" onClick={() => setEditing(true)}>
            <Icon name="edit" />
            {t("instructions")}
          </button>
        )}
      </div>
      {chosen && list.find((m) => m.name === chosen)?.tools === false && <p className="label assistant-hint">{t("noTools")}</p>}
      {editing && <InstructionsDialog onClose={() => setEditing(false)} />}

      <div className="assistant-log" aria-live="polite" aria-busy={!!chat.pending}>
        {chat.messages.length === 0 && (
          <div className="empty">
            <Illustration name="generic" />
            <p className="empty-title">{t("howHelp")}</p>
            <p>{t("intro")}</p>
            <div className="assistant-examples">
              {[t("ex1"), t("ex2"), t("ex3")].map((q) => (
                <button key={q} type="button" className="btn btn-sm" onClick={() => setQuestion(q)}>
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}
        {chat.messages.map((m, i) => (
          <Message key={i} t={t} m={m} pending={i === chat.messages.length - 1 ? chat.pending : null} onDecide={chat.decide} />
        ))}
        <div ref={end} />
      </div>

      {!chat.connected && <Banner tone="cau" title={t("reconnecting")} />}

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
          placeholder={t("placeholder")}
          aria-label={t("yourQuestion")}
          rows={3}
          maxLength={16000}
        />
        {chat.pending ? (
          <button type="button" className="btn" onClick={chat.stop}>
            <Icon name="close" />
            {t("stop")}
          </button>
        ) : (
          <button type="submit" className="btn btn-primary" disabled={!question.trim() || !chat.connected}>
            <Icon name="send" />
            {t("ask")}
          </button>
        )}
      </form>
    </div>
  );
}

function modelLabel(t: AT, m: AssistantModel): string {
  return [m.name, m.parameterSize, bytes(m.size), m.tools ? t("usesTools") : null].filter(Boolean).join(" · ");
}

// links in answers: the outpost's own screens open in the app; the web
// leaves it (and needs internet); anything else stays text
const markdown = (t: AT): Components => ({
  a: ({ href, children }) =>
    href && /^\/(?!\/)[\w\-/]*$/.test(href) ? (
      <Link to={href as "/"}>{children}</Link>
    ) : href && /^https?:\/\//i.test(href) ? (
      <a href={href} target="_blank" rel="noreferrer noopener" title={t("needsInternet", { href })}>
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
});

function Message({
  t,
  m,
  pending,
  onDecide,
}: {
  t: AT;
  m: ChatMessage;
  pending: Pending | null;
  onDecide: (proposalId: string, yes: boolean) => void;
}) {
  if (m.role === "user") {
    return (
      <div className="assistant-msg is-user">
        <span className="label">{t("you")}</span>
        <p className="assistant-question">{m.content}</p>
      </div>
    );
  }
  const working = pending !== null;
  return (
    <div className="assistant-msg is-answer">
      <span className="label">{m.model ?? t("assistant")}</span>
      {m.tools && m.tools.length > 0 && (
        <ul className="assistant-tools">
          {m.tools.map((tool, i) => (
            <li key={i} className={`assistant-tool is-${tool.state}`}>
              <Icon name={tool.state === "failed" ? "caution" : tool.state === "done" ? "ok" : "search"} />
              <span>{tool.label}</span>
              {tool.summary && <span className="fg2">· {tool.summary}</span>}
            </li>
          ))}
        </ul>
      )}
      {m.content ? (
        <div className="doc assistant-answer">
          {/* Markdown without raw HTML (react-markdown's default) */}
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdown(t)}>
            {m.content}
          </ReactMarkdown>
        </div>
      ) : null}
      {m.proposals?.map((p) => (
        <ProposalCard key={p.proposalId} t={t} p={p} onDecide={onDecide} />
      ))}
      {working && (
        <p className="assistant-state label">
          <span className="led led-cau" aria-hidden="true" />
          {t(`state.${pending.state}`)}
        </p>
      )}
      {m.error && (
        <Banner tone="crit" title={t("noAnswerTitle")}>
          {m.error}
        </Banner>
      )}
      {m.done && m.done.sources.length > 0 && m.done.reason !== "cancelled" && (
        <p className="assistant-sources body-sm">
          <span className="fg2">{t("fromManual")}</span>{" "}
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
            ? t("stopped")
            : [
                m.done.reason === "length" ? t("cutOff") : null,
                m.done.tokens ? t("tokens", { n: m.done.tokens }) : null,
                m.done.tokensPerSecond ? t("tokensPerSecond", { n: m.done.tokensPerSecond }) : null,
                m.done.seconds !== null ? t("seconds", { n: m.done.seconds }) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
        </p>
      )}
    </div>
  );
}

/** No model on the Pi yet: how an admin adds one. */
function NoModels() {
  const t = useT(assistantMessages);
  const { isAdmin } = useMe();
  return (
    <div className="empty assistant-none">
      <Illustration name="generic" />
      <p className="empty-title">{t("noModels")}</p>
      <p>{isAdmin ? t("addOne") : t("askAdmin")}</p>
      <pre className="assistant-cmd">
        <code>ollama pull qwen2.5:1.5b</code>
      </pre>
      <table className="table assistant-suggest">
        <thead>
          <tr>
            <th>{t("model")}</th>
            <th>{t("size")}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {SUGGESTED.map((s) => (
            <tr key={s.name}>
              <td className="data">{s.name}</td>
              <td className="data">{bytes(s.size)}</td>
              <td>{t(s.hint)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="label">{t("piSpeed")}</p>
    </div>
  );
}

/** What admins tell the Assistant about this outpost: put in front of every question. */
function InstructionsDialog({ onClose }: { onClose: () => void }) {
  const t = useT(assistantMessages);
  const qc = useQueryClient();
  const current = useAssistantGetInstructions();
  const [text, setText] = useState<string | null>(null);
  const value = text ?? current.data?.text ?? "";
  const save = useMutation({
    mutationFn: () => assistantSetInstructions({ text: value }),
    onSuccess: (r) => {
      qc.setQueryData(getAssistantGetInstructionsQueryKey(), r);
      toast(t("saved"));
      onClose();
    },
  });
  return (
    <Dialog
      title={t("dialogTitle")}
      onClose={onClose}
      onSubmit={() => save.mutate()}
      actions={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t("cancel")}
          </button>
          <button type="submit" className="btn btn-primary" disabled={save.isPending || current.isPending}>
            {t("save")}
          </button>
        </>
      }
    >
      <p className="body-sm fg2">{t("instructionsHelp")}</p>
      <textarea
        className="textarea"
        rows={8}
        maxLength={2000}
        value={value}
        onChange={(e) => setText(e.target.value)}
        placeholder={t("instructionsPlaceholder")}
        aria-label={t("instructions")}
      />
      <p className="label">
        {value.length}/2000
        {current.data?.updatedAt
          ? ` · ${
              current.data.updatedBy
                ? t("lastChangedBy", { age: ago(current.data.updatedAt), name: current.data.updatedBy })
                : t("lastChanged", { age: ago(current.data.updatedAt) })
            }`
          : ""}
      </p>
      {save.error && (
        <Banner tone="crit" title={t("notSaved")}>
          {save.error.message}
        </Banner>
      )}
    </Dialog>
  );
}

/** A change the Assistant suggests: shown exactly as it would run; nothing happens without Confirm. */
function ProposalCard({ t, p, onDecide }: { t: AT; p: Proposal; onDecide: (proposalId: string, yes: boolean) => void }) {
  return (
    <div className={`assistant-proposal is-${p.state}`} role="group" aria-label={t("suggested")}>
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
            {t("confirm")}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => onDecide(p.proposalId, false)}>
            {t("cancel")}
          </button>
        </div>
      )}
      {p.state === "running" && <p className="label">{t("doing")}</p>}
      {p.state === "cancelled" && <p className="label">{t("cancelled")}</p>}
      {p.state === "expired" && <p className="label">{t("expired")}</p>}
      {(p.state === "done" || p.state === "failed") && (
        <p className={`body-sm${p.state === "failed" ? " is-error" : ""}`}>
          {p.message}
          {p.path && (
            <>
              {" "}
              <Link to={p.path.split("?")[0] as "/"} search={Object.fromEntries(new URLSearchParams(p.path.split("?")[1] ?? "")) as never}>
                {t("open")}
              </Link>
            </>
          )}
        </p>
      )}
    </div>
  );
}

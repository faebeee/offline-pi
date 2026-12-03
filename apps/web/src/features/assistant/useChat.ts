import type { AssistantDone } from "@outpost/api-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSocket, useSocketEvent } from "../../app/realtime";
import { translate } from "../../app/i18n";
import { assistantMessages } from "./messages";

/** A tool the Assistant used for an answer. */
export type ToolUse = { name: string; label: string; state: "running" | "done" | "failed"; summary: string | null };

/** A change it suggested: waiting for the person, then its outcome. */
export type Proposal = {
  proposalId: string;
  label: string;
  details: string[];
  state: "pending" | "running" | "done" | "failed" | "cancelled" | "expired";
  message?: string;
  path?: string | null;
};

export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  tools?: ToolUse[];
  proposals?: Proposal[];
  /** the model that wrote an answer */
  model?: string;
  /** after the answer: tokens, speed, or why it stopped */
  done?: AssistantDone;
  error?: string;
};

export type Pending = { id: string; state: "sending" | "waiting" | "loading" | "answering" };

const STORE = "outpost-assistant-chat";

function load(): ChatMessage[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return (raw as ChatMessage[])
      .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
      // suggestions live on the Pi only while this page is open
      .map((m) => (m.proposals ? { ...m, proposals: m.proposals.map((p) => (p.state === "pending" || p.state === "running" ? { ...p, state: "expired" as const } : p)) } : m));
  } catch {
    return [];
  }
}

function newId(): string {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/**
 * The conversation with the assistant: kept in this browser (localStorage),
 * asked over Socket.IO /assistant, the answer streaming in piece by piece.
 */
export function useChat() {
  const { socket, connected } = useSocket("/assistant");
  const [messages, setMessages] = useState<ChatMessage[]>(load);
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  pendingRef.current = pending;

  useEffect(() => {
    if (pending) return; // saved once the answer is complete
    try {
      localStorage.setItem(STORE, JSON.stringify(messages.slice(-100)));
    } catch {
      /* storage unavailable: the conversation lasts until the page is left */
    }
  }, [messages, pending]);

  const mine = (id: string) => pendingRef.current?.id === id;

  useSocketEvent("/assistant", "state", (e) => {
    if (mine(e.id)) setPending({ id: e.id, state: e.state });
  });
  /** changes the answer of the running question */
  const patchLast = (fn: (m: ChatMessage) => ChatMessage) =>
    setMessages((all) => {
      const last = all[all.length - 1];
      return last?.role === "assistant" ? [...all.slice(0, -1), fn(last)] : all;
    });

  useSocketEvent("/assistant", "tool", (e) => {
    if (!mine(e.id)) return;
    patchLast((m) => {
      const tools = [...(m.tools ?? [])];
      const at = tools.findIndex((t) => t.label === e.label && t.state === "running");
      const t: ToolUse = { name: e.name, label: e.label, state: e.state, summary: e.summary };
      if (at >= 0) tools[at] = t;
      else tools.push(t);
      return { ...m, tools };
    });
  });
  useSocketEvent("/assistant", "proposal", (e) => {
    if (!mine(e.id)) return;
    patchLast((m) => ({ ...m, proposals: [...(m.proposals ?? []), { proposalId: e.proposalId, label: e.label, details: e.details, state: "pending" }] }));
  });
  useSocketEvent("/assistant", "executed", (e) => {
    setMessages((all) =>
      all.map((m) =>
        m.proposals?.some((p) => p.proposalId === e.proposalId)
          ? { ...m, proposals: m.proposals.map((p) => (p.proposalId === e.proposalId ? { ...p, state: e.ok ? "done" : "failed", message: e.message, path: e.path } : p)) }
          : m,
      ),
    );
  });

  useSocketEvent("/assistant", "chunk", (e) => {
    if (!mine(e.id)) return;
    setMessages((all) => {
      const last = all[all.length - 1];
      if (!last || last.role !== "assistant") return all;
      return [...all.slice(0, -1), { ...last, content: last.content + e.text }];
    });
  });
  useSocketEvent("/assistant", "done", (e) => {
    if (!mine(e.id)) return;
    setMessages((all) => {
      const last = all[all.length - 1];
      if (!last || last.role !== "assistant") return all;
      return [...all.slice(0, -1), { ...last, done: e }];
    });
    setPending(null);
  });
  useSocketEvent("/assistant", "failed", (e) => {
    if (e.id && !mine(e.id)) return;
    setMessages((all) => {
      const last = all[all.length - 1];
      if (!last || last.role !== "assistant") return all;
      return [...all.slice(0, -1), { ...last, error: e.message }];
    });
    setPending(null);
  });

  // the connection dropped mid-answer: core stopped it
  useEffect(() => {
    if (!connected && pendingRef.current) {
      setMessages((all) => {
        const last = all[all.length - 1];
        return last?.role === "assistant" ? [...all.slice(0, -1), { ...last, error: translate(assistantMessages)("connectionLost") }] : all;
      });
      setPending(null);
    }
  }, [connected]);

  const ask = useCallback(
    (question: string, model: string) => {
      if (!socket || pendingRef.current || !question.trim()) return;
      const id = newId();
      const history = [...messages, { role: "user" as const, content: question.trim() }];
      setMessages([...history, { role: "assistant", content: "", model }]);
      setPending({ id, state: "sending" });
      socket.emit("chat", {
        id,
        model,
        // only what the model needs: finished questions and answers, and
        // what became of its suggestions (so it doesn't repeat or deny them)
        messages: history
          .filter((m) => !m.error && (m.content.trim() || m.proposals?.length))
          .map((m) => ({ role: m.role, content: withOutcomes(m) })),
      });
    },
    [socket, messages],
  );

  const decide = useCallback(
    (proposalId: string, yes: boolean) => {
      if (!socket) return;
      setMessages((all) =>
        all.map((m) =>
          m.proposals?.some((p) => p.proposalId === proposalId)
            ? { ...m, proposals: m.proposals.map((p) => (p.proposalId === proposalId ? { ...p, state: yes ? "running" : "cancelled" } : p)) }
            : m,
        ),
      );
      socket.emit(yes ? "confirm" : "reject", proposalId);
    },
    [socket],
  );

  const stop = useCallback(() => {
    if (socket && pendingRef.current) socket.emit("stop", pendingRef.current.id);
  }, [socket]);

  const clear = useCallback(() => {
    if (!pendingRef.current) setMessages([]);
  }, []);

  return { messages, pending, connected, ask, stop, clear, decide };
}

/** An answer as the model should remember it: its text and what became of its suggestions. */
function withOutcomes(m: ChatMessage): string {
  const notes = (m.proposals ?? []).map((p) => {
    if (p.state === "done") return `(Done after the person confirmed: ${p.label}.)`;
    if (p.state === "cancelled") return `(The person did not want: ${p.label}.)`;
    if (p.state === "failed") return `(Failed: ${p.label}. ${p.message ?? ""})`;
    return `(Not confirmed: ${p.label}.)`;
  });
  return [m.content.trim(), ...notes].filter(Boolean).join("\n");
}

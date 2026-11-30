import type { AssistantDone } from "@outpost/api-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSocket, useSocketEvent } from "../../app/realtime";

export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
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
    return Array.isArray(raw) ? (raw as ChatMessage[]).filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string") : [];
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
        return last?.role === "assistant" ? [...all.slice(0, -1), { ...last, error: "The connection to the Pi was lost." }] : all;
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
        // only what the model needs: finished questions and answers
        messages: history.filter((m) => !m.error && m.content.trim()).map((m) => ({ role: m.role, content: m.content })),
      });
    },
    [socket, messages],
  );

  const stop = useCallback(() => {
    if (socket && pendingRef.current) socket.emit("stop", pendingRef.current.id);
  }, [socket]);

  const clear = useCallback(() => {
    if (!pendingRef.current) setMessages([]);
  }, []);

  return { messages, pending, connected, ask, stop, clear };
}

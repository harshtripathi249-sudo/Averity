import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { MessageCircle, Send, Sparkles, X } from "lucide-react";
import { apiRequest, errorMessage } from "../services/api";
import { useAuth } from "../context/AuthContext";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

const SUGGESTIONS: Record<string, string[]> = {
  CANDIDATE: ["How do I verify an offer letter?", "How do I share only my fixed CTC?", "What does TAMPERED mean?"],
  HR: ["How do I issue a signed offer?", "How do I request compensation proof?", "What does UNVERIFIED mean?"],
  COMPANY_ADMIN: ["How does my organization get verified?", "What happens when I rotate a signing key?", "How do I add an HR member?"],
  MODERATOR: ["How should I review a fraud report?", "What does verifying an organization do?"],
};

/** Floating help assistant, shown on every signed-in page. */
export function AssistantWidget() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const { data: status } = useQuery({
    queryKey: ["assistant-status"],
    queryFn: () => apiRequest<{ enabled: boolean }>("/api/v1/assistant/status"),
    enabled: !!user && open,
    staleTime: 60_000,
  });

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages, sending]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!user) return null;

  const send = async (text: string) => {
    const content = text.trim().slice(0, 4000);
    if (!content || sending) return;
    const next: ChatMessage[] = [...messages, { role: "user", content }];
    setMessages(next);
    setInput("");
    setError(null);
    setSending(true);
    try {
      const res = await apiRequest<{ reply: string }>("/api/v1/assistant/chat", {
        method: "POST",
        // Only the most recent turns are sent; the slice always starts on a user message.
        body: JSON.stringify({ messages: next.slice(next.length > 20 ? next.length - 19 : 0) }),
      });
      setMessages([...next, { role: "assistant", content: res.reply }]);
    } catch (err) {
      setError(errorMessage(err, "The assistant could not answer"));
    } finally {
      setSending(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void send(input);
  };

  const disabled = status?.enabled === false;

  return (
    <>
      {!open && (
        <button
          onClick={() => setOpen(true)}
          aria-label="Open the AVerity assistant"
          className="fixed bottom-5 right-5 z-40 h-14 w-14 rounded-full bg-indigo text-white shadow-glow flex items-center justify-center transition-transform hover:scale-105 active:scale-95"
        >
          <MessageCircle className="w-6 h-6" />
        </button>
      )}

      {open && (
        <div
          role="dialog"
          aria-label="AVerity assistant"
          className="fixed z-50 bottom-0 right-0 sm:bottom-5 sm:right-5 w-full sm:w-[24rem] h-[min(34rem,85vh)] card shadow-lift flex flex-col overflow-hidden animate-scale-in"
        >
          <div className="flex items-center justify-between gap-2 px-4 py-3 bg-navy text-white">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center">
                <Sparkles className="w-4 h-4 text-tertiary-fixed" />
              </div>
              <div>
                <p className="text-sm font-bold font-display leading-tight">AVerity Assistant</p>
                <p className="text-[11px] text-white/70">AI guide. It cannot see your offers or data.</p>
              </div>
            </div>
            <button onClick={() => setOpen(false)} aria-label="Close assistant" className="p-1.5 rounded-lg hover:bg-white/10">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3 bg-surface" aria-live="polite">
            {disabled ? (
              <p className="alert-warn">
                The assistant is not configured on this server yet. Set ANTHROPIC_API_KEY in the backend .env and
                restart the backend.
              </p>
            ) : messages.length === 0 ? (
              <div className="space-y-3">
                <p className="text-sm text-on-surface-variant">
                  Hi {user.full_name.split(" ")[0]}. Ask how anything in AVerity works, or what to do next.
                </p>
                <div className="flex flex-col gap-2">
                  {(SUGGESTIONS[user.role] ?? SUGGESTIONS.CANDIDATE).map((s) => (
                    <button key={s} onClick={() => void send(s)} className="text-left text-xs font-medium px-3 py-2 rounded-xl bg-white border border-outline-variant hover:border-indigo/50 hover:bg-indigo-50 transition-colors">
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m, i) => (
                <div key={i} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
                  <div
                    className={`max-w-[85%] px-3.5 py-2.5 rounded-2xl text-sm whitespace-pre-wrap break-words animate-fade-in ${
                      m.role === "user" ? "bg-indigo text-white rounded-br-md" : "bg-white border border-outline-variant/60 text-navy rounded-bl-md"
                    }`}
                  >
                    {m.content}
                  </div>
                </div>
              ))
            )}
            {sending && (
              <div className="flex justify-start" role="status" aria-label="Assistant is typing">
                <div className="px-4 py-3 rounded-2xl rounded-bl-md bg-white border border-outline-variant/60 flex gap-1">
                  {[0, 1, 2].map((d) => (
                    <span key={d} className="w-1.5 h-1.5 rounded-full bg-outline animate-pulse" style={{ animationDelay: `${d * 150}ms` }} />
                  ))}
                </div>
              </div>
            )}
            {error && <p role="alert" className="alert-error text-xs">{error}</p>}
          </div>

          <form onSubmit={onSubmit} className="p-3 border-t border-surface-container bg-white flex items-end gap-2">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send(input);
                }
              }}
              rows={1}
              maxLength={4000}
              disabled={disabled}
              placeholder="Ask a question…"
              aria-label="Message the assistant"
              className="input flex-1 resize-none min-h-[2.75rem] max-h-28"
            />
            <button type="submit" disabled={sending || disabled || !input.trim()} aria-label="Send" className="btn-primary h-11 w-11 px-0 flex-shrink-0">
              <Send className="w-4 h-4" />
            </button>
          </form>
          <p className="px-3 pb-2 bg-white text-[10px] text-on-surface-variant">
            Answers are AI-generated and can be wrong. Do not paste passwords or confidential documents.
          </p>
        </div>
      )}
    </>
  );
}

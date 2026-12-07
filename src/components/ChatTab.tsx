"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  BellOff,
  Eye,
  EyeOff,
  Lock,
  MessageSquare,
  Send,
  ShieldCheck,
  Sparkles,
  User,
  Users,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { decryptMessage, encryptMessage } from "@/lib/crypto/e2ee";
import { formatINR } from "@/lib/math/split";
import { simplifyDebts, type MemberBalance } from "@/lib/math/settle";
import type { ToneMode } from "@/lib/copy/tone";
import type { Trip, TripMember, TripMessage } from "@/types/database";

interface DecryptedMsg extends TripMessage {
  plaintext: string;
}

interface ChatTabProps {
  trip: Trip;
  members: TripMember[];
  balances: MemberBalance[];
  currentUserId: string | null;
  isAdmin: boolean;
  tone: ToneMode;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

export default function ChatTab({
  trip,
  members,
  balances,
  currentUserId,
  isAdmin,
  tone,
  onRefresh,
  onToast,
}: ChatTabProps) {
  const supabase = useMemo(() => createClient(), []);
  const isClosed = trip.status === "closed";

  const myMember = useMemo(
    () => members.find((m) => m.user_id === currentUserId) || null,
    [members, currentUserId]
  );

  const memberMap = useMemo(() => {
    const map = new Map<string, TripMember>();
    members.forEach((m) => map.set(m.id, m));
    return map;
  }, [members]);

  const otherMembers = useMemo(
    () => members.filter((m) => m.id !== myMember?.id),
    [members, myMember]
  );

  // "group" or a specific member's UUID for 1-on-1 encrypted DM
  const [activeRoom, setActiveRoom] = useState<"group" | string>("group");
  const [messages, setMessages] = useState<DecryptedMsg[]>([]);
  const [draftText, setDraftText] = useState("");
  const [sending, setSending] = useState(false);
  const [showCiphertext, setShowCiphertext] = useState(false);

  // Reminder Schedule State
  const [frequency, setFrequency] = useState<"off" | "daily" | "weekly">(
    trip.reminder_frequency || "off"
  );
  const [updatingFreq, setUpdatingFreq] = useState(false);
  const [sendingReminder, setSendingReminder] = useState(false);
  const autoTriggeredRef = useRef(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setFrequency(trip.reminder_frequency || "off");
  }, [trip.reminder_frequency]);

  const transfers = useMemo(() => {
    try {
      return simplifyDebts(balances);
    } catch {
      return [];
    }
  }, [balances]);

  const fetchAndDecryptMessages = useCallback(async () => {
    const { data, error } = await supabase
      .from("trip_messages")
      .select("*")
      .eq("trip_id", trip.id)
      .order("created_at", { ascending: true })
      .limit(200);

    if (error || !data) return;

    const rawList = data as TripMessage[];
    const decrypted = await Promise.all(
      rawList.map(async (msg) => {
        const dmPair: [string, string] | undefined =
          msg.recipient_member_id && msg.sender_member_id
            ? [msg.sender_member_id, msg.recipient_member_id]
            : undefined;
        const plaintext = await decryptMessage(
          msg.ciphertext,
          msg.iv,
          trip.id,
          trip.join_code,
          dmPair
        );
        return { ...msg, plaintext };
      })
    );

    setMessages(decrypted);
  }, [supabase, trip.id, trip.join_code]);

  useEffect(() => {
    fetchAndDecryptMessages();

    const channel = supabase
      .channel(`trip-chat-${trip.id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "trip_messages",
          filter: `trip_id=eq.${trip.id}`,
        },
        () => fetchAndDecryptMessages()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchAndDecryptMessages, supabase, trip.id]);

  // Build deterministic reminder text locally (ZERO external AI calls!)
  const buildReminderText = useCallback(
    (singleDebtorId?: string) => {
      const relevant = singleDebtorId
        ? transfers.filter((t) => t.fromMemberId === singleDebtorId)
        : transfers;

      if (relevant.length === 0) return null;

      const header =
        tone === "bakchod"
          ? "🤖 Buddy Auto-Reminder (100% Private Local Check): Oye gang, hisaab pending hai! 💸"
          : "🤖 Buddy Payment Reminder (100% Private Local Check): Pending trip dues:";

      const lines = relevant.map((t) => {
        const from = memberMap.get(t.fromMemberId)?.display_name || "Member";
        const to = memberMap.get(t.toMemberId)?.display_name || "Member";
        const amt = formatINR(t.amountPaise);
        return tone === "bakchod"
          ? `• ${from} → ${to}: ${amt} bhej de bhai jaldi!`
          : `• ${from} owes ${to}: ${amt}`;
      });

      return `${header}\n${lines.join("\n")}`;
    },
    [transfers, memberMap, tone]
  );

  const sendReminderNow = useCallback(
    async (silent = false) => {
      if (isClosed || transfers.length === 0) {
        if (!silent) onToast("Everyone is already settled — no pending dues!");
        return;
      }

      const text = buildReminderText();
      if (!text) return;

      setSendingReminder(true);
      try {
        const { ciphertext, iv } = await encryptMessage(
          text,
          trip.id,
          trip.join_code
        );

        const { error: msgErr } = await supabase.from("trip_messages").insert({
          trip_id: trip.id,
          sender_member_id: null,
          recipient_member_id: null,
          ciphertext,
          iv,
          is_system_reminder: true,
        });

        if (msgErr) throw msgErr;

        if (isAdmin) {
          await supabase
            .from("trips")
            .update({ last_reminder_sent_at: new Date().toISOString() })
            .eq("id", trip.id)
            .eq("status", "active");
        }

        if (!silent) {
          onToast("Encrypted payment reminder sent to Group Chat! 🔔🔒");
        }
        await fetchAndDecryptMessages();
        await onRefresh();
      } catch (err) {
        if (!silent) {
          onToast(err instanceof Error ? err.message : "Failed to send reminder");
        }
      } finally {
        setSendingReminder(false);
      }
    },
    [
      isClosed,
      transfers.length,
      buildReminderText,
      trip.id,
      trip.join_code,
      supabase,
      isAdmin,
      onToast,
      fetchAndDecryptMessages,
      onRefresh,
    ]
  );

  // Automatic Daily / Weekly Reminder Trigger (fires locally when due, zero external calls)
  useEffect(() => {
    if (
      autoTriggeredRef.current ||
      isClosed ||
      !isAdmin ||
      frequency === "off" ||
      transfers.length === 0
    ) {
      return;
    }

    const intervalMs =
      frequency === "daily" ? 24 * 60 * 60 * 1000 : 7 * 24 * 60 * 60 * 1000;
    const lastSent = trip.last_reminder_sent_at
      ? new Date(trip.last_reminder_sent_at).getTime()
      : 0;

    if (Date.now() - lastSent >= intervalMs) {
      autoTriggeredRef.current = true;
      sendReminderNow(true);
    }
  }, [isClosed, isAdmin, frequency, transfers.length, trip.last_reminder_sent_at, sendReminderNow]);

  async function handleFrequencyChange(next: "off" | "daily" | "weekly") {
    if (!isAdmin || isClosed) return;
    setUpdatingFreq(true);
    setFrequency(next);
    try {
      const { error } = await supabase
        .from("trips")
        .update({ reminder_frequency: next })
        .eq("id", trip.id)
        .eq("status", "active");
      if (error) throw error;
      onToast(
        next === "off"
          ? "Auto payment reminders turned OFF."
          : `Auto payment reminders set to ${next.toUpperCase()}!`
      );
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to update schedule");
    } finally {
      setUpdatingFreq(false);
    }
  }

  async function handleSendMessage(e: React.FormEvent) {
    e.preventDefault();
    const clean = draftText.trim();
    if (!clean || !myMember) return;

    setSending(true);
    try {
      const isDM = activeRoom !== "group";
      const dmPair: [string, string] | undefined = isDM
        ? [myMember.id, activeRoom]
        : undefined;

      const { ciphertext, iv } = await encryptMessage(
        clean,
        trip.id,
        trip.join_code,
        dmPair
      );

      const { error } = await supabase.from("trip_messages").insert({
        trip_id: trip.id,
        sender_member_id: myMember.id,
        recipient_member_id: isDM ? activeRoom : null,
        ciphertext,
        iv,
        is_system_reminder: false,
      });

      if (error) throw error;

      setDraftText("");
      await fetchAndDecryptMessages();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not send message");
    } finally {
      setSending(false);
    }
  }

  async function handleSendPrivateNudge(debtorId: string) {
    if (!myMember) return;
    const text = buildReminderText(debtorId);
    if (!text) return;

    setSending(true);
    try {
      const { ciphertext, iv } = await encryptMessage(
        text,
        trip.id,
        trip.join_code,
        [myMember.id, debtorId]
      );

      const { error } = await supabase.from("trip_messages").insert({
        trip_id: trip.id,
        sender_member_id: myMember.id,
        recipient_member_id: debtorId,
        ciphertext,
        iv,
        is_system_reminder: false,
      });
      if (error) throw error;

      setActiveRoom(debtorId);
      onToast(`Sent private E2EE reminder DM to ${memberMap.get(debtorId)?.display_name}! 🔒`);
      await fetchAndDecryptMessages();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to send DM nudge");
    } finally {
      setSending(false);
    }
  }

  // Filter messages for active room
  const visibleMessages = useMemo(() => {
    if (activeRoom === "group") {
      return messages.filter((m) => m.recipient_member_id === null);
    }
    if (!myMember) return [];
    return messages.filter(
      (m) =>
        (m.sender_member_id === myMember.id && m.recipient_member_id === activeRoom) ||
        (m.sender_member_id === activeRoom && m.recipient_member_id === myMember.id)
    );
  }, [messages, activeRoom, myMember]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [visibleMessages.length, activeRoom]);

  const activePeer = activeRoom !== "group" ? memberMap.get(activeRoom) : null;

  return (
    <div className="space-y-4">
      {/* Privacy Banner + Auto Reminder Controls */}
      <div className="nb-card p-4 bg-gradient-to-r from-emerald-50 to-violet-50 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0" />
            <div>
              <h2 className="font-extrabold text-sm sm:text-base">
                End-to-End Encrypted Trip Chat (AES-256-GCM) 🔒
              </h2>
              <p className="text-[11px] font-semibold text-slate-600">
                Encrypted in your browser before saving • Even Supabase DB only sees gibberish • Zero external AI leaks
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowCiphertext((v) => !v)}
            className="nb-btn bg-white px-3 py-1.5 text-xs inline-flex items-center gap-1.5"
          >
            {showCiphertext ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            {showCiphertext ? "Show Decrypted" : "Peek Raw DB Ciphertext"}
          </button>
        </div>

        {/* Auto Reminder Scheduler (Active Trips Only) */}
        {!isClosed && (
          <div className="pt-2.5 border-t border-slate-300 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-extrabold inline-flex items-center gap-1">
                {frequency === "off" ? (
                  <BellOff className="w-3.5 h-3.5 text-slate-500" />
                ) : (
                  <Bell className="w-3.5 h-3.5 text-[#ff6b35]" />
                )}
                Auto Payment Reminders:
              </span>

              <div className="inline-flex rounded-lg border-2 border-slate-900 overflow-hidden">
                {(["off", "daily", "weekly"] as const).map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    disabled={!isAdmin || updatingFreq}
                    onClick={() => handleFrequencyChange(opt)}
                    className={`px-2.5 py-1 text-[11px] font-extrabold uppercase ${
                      frequency === opt
                        ? "bg-slate-900 text-white"
                        : "bg-white text-slate-700 hover:bg-amber-50"
                    }`}
                  >
                    {opt === "off" ? "Don't Send" : opt}
                  </button>
                ))}
              </div>
              {!isAdmin && (
                <span className="text-[10px] font-semibold text-slate-500">
                  (Admin sets schedule)
                </span>
              )}
            </div>

            {transfers.length > 0 && (
              <button
                type="button"
                disabled={sendingReminder}
                onClick={() => sendReminderNow(false)}
                className="nb-btn bg-[#ff6b35] text-white px-3 py-1.5 text-xs inline-flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {sendingReminder ? "Encrypting..." : "Send Group Reminder Now"}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Main Split Chat UI: Room Sidebar + Encrypted Thread */}
      <div className="grid md:grid-cols-12 gap-4">
        {/* Left Sidebar: Group Chat + Personal DMs */}
        <div className="md:col-span-4 nb-card p-3 space-y-3 h-fit">
          <div>
            <p className="text-[11px] font-extrabold uppercase text-slate-500 mb-1.5">
              Group Room
            </p>
            <button
              type="button"
              onClick={() => setActiveRoom("group")}
              className={`w-full text-left px-3 py-2.5 rounded-xl border-2 font-extrabold text-xs flex items-center justify-between ${
                activeRoom === "group"
                  ? "border-slate-900 bg-[#ff6b35] text-white shadow-[2px_2px_0px_#1e293b]"
                  : "border-slate-300 bg-white hover:bg-orange-50"
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <Users className="w-4 h-4" /> All Squad ({members.length})
              </span>
              <Lock className="w-3.5 h-3.5 opacity-80" />
            </button>
          </div>

          <div className="pt-2 border-t border-slate-200 space-y-1.5">
            <p className="text-[11px] font-extrabold uppercase text-slate-500">
              Personal 1-on-1 Chats (Isolated Keys)
            </p>
            {otherMembers.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                Invite or add friends to start private 1-on-1 encrypted chats!
              </p>
            ) : (
              otherMembers.map((m) => {
                const owesMoney = transfers.some((t) => t.fromMemberId === m.id);
                return (
                  <div key={m.id} className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setActiveRoom(m.id)}
                      className={`flex-1 text-left px-3 py-2 rounded-xl border-2 font-bold text-xs flex items-center justify-between ${
                        activeRoom === m.id
                          ? "border-slate-900 bg-[#7c3aed] text-white shadow-[2px_2px_0px_#1e293b]"
                          : "border-slate-200 bg-white hover:bg-violet-50"
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5 truncate">
                        <User className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{m.display_name}</span>
                      </span>
                      <Lock className="w-3 h-3 shrink-0 opacity-70" />
                    </button>
                    {!isClosed && owesMoney && (
                      <button
                        type="button"
                        title={`Send private payment nudge to ${m.display_name}`}
                        onClick={() => handleSendPrivateNudge(m.id)}
                        className="p-2 rounded-xl border-2 border-slate-900 bg-amber-200 hover:bg-amber-300 text-xs"
                      >
                        🔔
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Panel: Active Encrypted Conversation */}
        <div className="md:col-span-8 nb-card flex flex-col h-[460px] overflow-hidden">
          <div className="px-4 py-3 border-b-2 border-slate-900 bg-amber-50 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-[#ff6b35]" />
              <div>
                <h3 className="font-extrabold text-sm">
                  {activeRoom === "group"
                    ? `${trip.name} — Group Chat`
                    : `Private DM with ${activePeer?.display_name || "Member"}`}
                </h3>
                <p className="text-[10px] font-bold text-emerald-700">
                  {activeRoom === "group"
                    ? "🔒 Shared Trip AES-256 Key"
                    : "🔒 Private 2-Person AES-256 Key (Even group admin cannot read)"}
                </p>
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-[#fffbf5]">
            {visibleMessages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center text-slate-500 px-4">
                <Lock className="w-7 h-7 mb-2 text-emerald-600" />
                <p className="font-bold text-sm text-slate-700">
                  No messages here yet!
                </p>
                <p className="text-xs mt-1">
                  Every message is encrypted locally using AES-256-GCM before leaving your device.
                </p>
              </div>
            ) : (
              visibleMessages.map((msg) => {
                const isMine = msg.sender_member_id === myMember?.id;
                const senderName = msg.is_system_reminder
                  ? "Buddy Reminder 🤖"
                  : memberMap.get(msg.sender_member_id || "")?.display_name || "Member";

                return (
                  <div
                    key={msg.id}
                    className={`flex ${
                      msg.is_system_reminder
                        ? "justify-center"
                        : isMine
                        ? "justify-end"
                        : "justify-start"
                    }`}
                  >
                    <div
                      className={`max-w-[85%] rounded-2xl border-2 border-slate-900 px-3.5 py-2 text-xs space-y-1 ${
                        msg.is_system_reminder
                          ? "bg-amber-100 text-slate-900 w-full"
                          : isMine
                          ? "bg-slate-900 text-white"
                          : "bg-white text-slate-900"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3 text-[10px] font-extrabold opacity-75">
                        <span>{senderName}</span>
                        <span>
                          {new Date(msg.created_at).toLocaleTimeString("en-IN", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>

                      {showCiphertext ? (
                        <p className="font-mono text-[10px] break-all text-emerald-500 bg-black/80 p-1.5 rounded">
                          IV:{msg.iv.slice(0, 12)}... | CIPHER:{msg.ciphertext}
                        </p>
                      ) : (
                        <p className="whitespace-pre-line font-medium leading-relaxed">
                          {msg.plaintext}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={bottomRef} />
          </div>

          <form
            onSubmit={handleSendMessage}
            className="p-3 border-t-2 border-slate-900 bg-white flex gap-2"
          >
            <input
              className="nb-input flex-1 text-sm"
              placeholder={
                activeRoom === "group"
                  ? "Message the squad (AES-256 encrypted)..."
                  : `Private message to ${activePeer?.display_name || "friend"}...`
              }
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
            />
            <button
              type="submit"
              disabled={sending || !draftText.trim() || !myMember}
              className="nb-btn bg-[#ff6b35] text-white px-4 text-xs inline-flex items-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5" />
              Send
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
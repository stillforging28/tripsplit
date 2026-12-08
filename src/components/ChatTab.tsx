"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Bell,
  BellOff,
  BellRing,
  Eye,
  EyeOff,
  Film,
  Lock,
  MessageSquare,
  Send,
  ShieldCheck,
  Smile,
  Sparkles,
  User,
  Users,
  X,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { decryptMessage, encryptMessage } from "@/lib/crypto/e2ee";
import { formatMoney, getTripCurrency } from "@/lib/math/currency";
import { simplifyDebts, type MemberBalance } from "@/lib/math/settle";
import type { ToneMode } from "@/lib/copy/tone";
import type { Trip, TripMember, TripMessage } from "@/types/database";

interface DecryptedMsg extends TripMessage {
  plaintext: string;
}

type RichPayload =
  | { type: "text"; text: string }
  | { type: "sticker"; emoji: string; label: string; bg: string }
  | { type: "gif"; url: string; label: string };

const TRIP_STICKERS = [
  { emoji: "💸", label: "Paise Bhej UPI!", bg: "bg-emerald-100" },
  { emoji: "🏃‍♂️", label: "Late Ho Gaya Bro", bg: "bg-amber-100" },
  { emoji: "☕", label: "Chai Break Chahiye", bg: "bg-orange-100" },
  { emoji: "💀", label: "Bill Phat Gaya!", bg: "bg-rose-100" },
  { emoji: "✅", label: "Hisaab Settled!", bg: "bg-lime-100" },
  { emoji: "📸", label: "Photo Khinch Yaar", bg: "bg-sky-100" },
  { emoji: "🚗", label: "Road Trip Vibes", bg: "bg-violet-100" },
  { emoji: "🍕", label: "Bhook Lagi Hai!", bg: "bg-yellow-100" },
  { emoji: "😎", label: "Full Paisa Vasool", bg: "bg-indigo-100" },
  { emoji: "🛑", label: "Ruk Jaa Bhai!", bg: "bg-red-100" },
  { emoji: "🔥", label: "Scene Set Hai!", bg: "bg-amber-200" },
  { emoji: "😴", label: "Neend Aa Rahi", bg: "bg-slate-200" },
];

const CURATED_GIFS = [
  {
    label: "Take My Money 💸",
    url: "https://media.giphy.com/media/sDcfxFDozb3bO/giphy.gif",
  },
  {
    label: "Road Trip Party 🚗",
    url: "https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif",
  },
  {
    label: "Let's Gooo 🚀",
    url: "https://media.giphy.com/media/o75ajIFH0QnQC3nCeD/giphy.gif",
  },
  {
    label: "Waiting For You ⏰",
    url: "https://media.giphy.com/media/QBd2kLB5qDmysEXre9/giphy.gif",
  },
  {
    label: "Mind Blown 🤯",
    url: "https://media.giphy.com/media/xT0xeJpnrWC4XWblEk/giphy.gif",
  },
  {
    label: "Happy Dance 🕺",
    url: "https://media.giphy.com/media/blSTtZehjAZ8I/giphy.gif",
  },
  {
    label: "Hungry Now 🍔",
    url: "https://media.giphy.com/media/nuRXXyy020kta/giphy.gif",
  },
  {
    label: "Done & Settled 👌",
    url: "https://media.giphy.com/media/111ebonMs90YLu/giphy.gif",
  },
];

const emptySubscribe = () => () => {};

function getBrowserNotifPermission(): string {
  if (typeof window !== "undefined" && "Notification" in window) {
    return Notification.permission;
  }
  return "default";
}

function parseRichPayload(raw: string): RichPayload {
  if (raw.startsWith("{")) {
    try {
      const obj = JSON.parse(raw);
      if (obj?.__tsMedia === "sticker" && obj.emoji && obj.label) {
        return {
          type: "sticker",
          emoji: String(obj.emoji),
          label: String(obj.label),
          bg: String(obj.bg || "bg-amber-100"),
        };
      }
      if (obj?.__tsMedia === "gif" && typeof obj.url === "string") {
        return {
          type: "gif",
          url: obj.url,
          label: String(obj.label || "GIF"),
        };
      }
    } catch {
      // Fallback to plain text
    }
  }
  return { type: "text", text: raw };
}

interface ChatTabProps {
  trip: Trip;
  members: TripMember[];
  balances: MemberBalance[];
  currentUserId: string | null;
  isAdmin: boolean;
  tone: ToneMode;
  unreadByRoom?: Record<string, number>;
  onRoomRead?: (roomKey: string) => void;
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
  unreadByRoom = {},
  onRoomRead,
  onRefresh,
  onToast,
}: ChatTabProps) {
  const supabase = useMemo(() => createClient(), []);
  const isClosed = trip.status === "closed";
  const currency = getTripCurrency(trip);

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

  // "group" or a specific member's UUID for 1-on-1 DM
  const [activeRoom, setActiveRoom] = useState<"group" | string>("group");
  const [messages, setMessages] = useState<DecryptedMsg[]>([]);
  const [draftText, setDraftText] = useState("");
  const [sending, setSending] = useState(false);
  const [showCiphertext, setShowCiphertext] = useState(false);

  // Stickers & GIF Picker Drawer State
  const [pickerMode, setPickerMode] = useState<"none" | "stickers" | "gifs">("none");
  const [customGifUrl, setCustomGifUrl] = useState("");

  // SSR-safe Notification Permission without setState-in-effect
  const browserNotifPerm = useSyncExternalStore(
    emptySubscribe,
    getBrowserNotifPermission,
    () => "default"
  );
  const [notifOverride, setNotifOverride] = useState<string | null>(null);
  const notifPermission = notifOverride ?? browserNotifPerm;

  // Reminder Schedule State (derived from trip prop + optimistic override)
  const [optimisticFreq, setOptimisticFreq] = useState<
    "off" | "daily" | "weekly" | null
  >(null);
  const frequency = optimisticFreq ?? trip.reminder_frequency ?? "off";
  const [updatingFreq, setUpdatingFreq] = useState(false);
  const [sendingReminder, setSendingReminder] = useState(false);
  const autoTriggeredRef = useRef(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    onRoomRead?.(activeRoom);
  }, [activeRoom, onRoomRead]);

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
    void Promise.resolve().then(fetchAndDecryptMessages);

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
        () => {
          void fetchAndDecryptMessages();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchAndDecryptMessages, supabase, trip.id]);

  async function handleEnableBrowserNotifications() {
    if (typeof window === "undefined" || !("Notification" in window)) {
      onToast("In-app toast & sound alerts are already active on this device! 🔔");
      return;
    }
    const perm = await Notification.requestPermission();
    setNotifOverride(perm);
    if (perm === "granted") {
      onToast("Browser notifications enabled for Group & Private DMs! 🔔✨");
    } else {
      onToast("Browser popup blocked — in-app toast & ping alerts remain active.");
    }
  }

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
        const amt = formatMoney(t.amountPaise, currency);
        return tone === "bakchod"
          ? `• ${from} → ${to}: ${amt} bhej de bhai jaldi!`
          : `• ${from} owes ${to}: ${amt}`;
      });

      return `${header}\n${lines.join("\n")}`;
    },
    [transfers, memberMap, tone, currency]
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
      void Promise.resolve().then(() => sendReminderNow(true));
    }
  }, [
    isClosed,
    isAdmin,
    frequency,
    transfers.length,
    trip.last_reminder_sent_at,
    sendReminderNow,
  ]);

  async function handleFrequencyChange(next: "off" | "daily" | "weekly") {
    if (!isAdmin || isClosed) return;
    setUpdatingFreq(true);
    setOptimisticFreq(next);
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
      setOptimisticFreq(null);
      setUpdatingFreq(false);
    }
  }

  // Unified encrypted sender (handles text, stickers, and GIFs!)
  async function sendEncryptedPayload(payloadString: string) {
    if (!payloadString.trim() || !myMember) return;
    setSending(true);
    try {
      const isDM = activeRoom !== "group";
      const dmPair: [string, string] | undefined = isDM
        ? [myMember.id, activeRoom]
        : undefined;

      const { ciphertext, iv } = await encryptMessage(
        payloadString,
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
      setPickerMode("none");
      await fetchAndDecryptMessages();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not send message");
    } finally {
      setSending(false);
    }
  }

  async function handleSendMessage(e: React.FormEvent) {
    e.preventDefault();
    await sendEncryptedPayload(draftText.trim());
  }

  async function handleSendSticker(sticker: (typeof TRIP_STICKERS)[number]) {
    const serialized = JSON.stringify({
      __tsMedia: "sticker",
      emoji: sticker.emoji,
      label: sticker.label,
      bg: sticker.bg,
    });
    await sendEncryptedPayload(serialized);
  }

  async function handleSendGif(url: string, label = "GIF") {
    const cleanUrl = url.trim();
    if (!/^https?:\/\//i.test(cleanUrl)) {
      onToast("Paste a valid https:// GIF image URL!");
      return;
    }
    const serialized = JSON.stringify({
      __tsMedia: "gif",
      url: cleanUrl,
      label,
    });
    setCustomGifUrl("");
    await sendEncryptedPayload(serialized);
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
      onToast(
        `Sent private encrypted reminder DM to ${
          memberMap.get(debtorId)?.display_name
        }! 🔒`
      );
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
      {/* Privacy Banner + Notifications + Auto Reminder Controls */}
      <div className="nb-card p-4 bg-gradient-to-r from-emerald-50 to-violet-50 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0" />
            <div>
              <h2 className="font-extrabold text-sm sm:text-base">
                Encrypted at Rest Trip Chat (AES-256-GCM) 🔒
              </h2>
              <p className="text-[11px] font-semibold text-slate-600">
                Supports Text, Stickers &amp; GIFs • Encrypted in browser before saving • DM-isolated PostgreSQL RLS
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleEnableBrowserNotifications}
              className={`nb-btn px-3 py-1.5 text-xs inline-flex items-center gap-1.5 ${
                notifPermission === "granted"
                  ? "bg-emerald-600 text-white"
                  : "bg-amber-200 text-slate-900"
              }`}
            >
              <BellRing className="w-3.5 h-3.5" />
              {notifPermission === "granted" ? "Alerts Active ✓" : "Enable Alerts"}
            </button>

            <button
              type="button"
              onClick={() => setShowCiphertext((v) => !v)}
              className="nb-btn bg-white px-3 py-1.5 text-xs inline-flex items-center gap-1.5"
            >
              {showCiphertext ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {showCiphertext ? "Show Decrypted" : "Peek Raw DB Ciphertext"}
            </button>
          </div>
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
              Group Room (Notifies All)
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
              <span className="inline-flex items-center gap-1.5">
                {(unreadByRoom["group"] || 0) > 0 && activeRoom !== "group" && (
                  <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-black">
                    {unreadByRoom["group"]}
                  </span>
                )}
                <Lock className="w-3.5 h-3.5 opacity-80" />
              </span>
            </button>
          </div>

          <div className="pt-2 border-t border-slate-200 space-y-1.5">
            <p className="text-[11px] font-extrabold uppercase text-slate-500">
              Personal 1-on-1 Chats (Notifies Peer Only)
            </p>
            {otherMembers.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                Invite or add friends to start private 1-on-1 encrypted chats!
              </p>
            ) : (
              otherMembers.map((m) => {
                const owesMoney = transfers.some((t) => t.fromMemberId === m.id);
                const unreadDm = unreadByRoom[m.id] || 0;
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
                      <span className="inline-flex items-center gap-1 shrink-0">
                        {unreadDm > 0 && activeRoom !== m.id && (
                          <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-black">
                            {unreadDm}
                          </span>
                        )}
                        <Lock className="w-3 h-3 opacity-70" />
                      </span>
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
        <div className="md:col-span-8 nb-card flex flex-col h-[500px] overflow-hidden relative">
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
                    ? "🔒 Encrypted at Rest (AES-256-GCM) • Notifies all members"
                    : "🔒 Encrypted at Rest (AES-256-GCM) • DM-Isolated RLS • Notifies only this person"}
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
                  Send text, Trip Stickers 🎭, or GIFs — encrypted locally using AES-256-GCM before saving!
                </p>
              </div>
            ) : (
              visibleMessages.map((msg) => {
                const isMine = msg.sender_member_id === myMember?.id;
                const senderName = msg.is_system_reminder
                  ? "Buddy Reminder 🤖"
                  : memberMap.get(msg.sender_member_id || "")?.display_name || "Member";
                const parsed = parseRichPayload(msg.plaintext);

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
                      className={`max-w-[85%] rounded-2xl border-2 border-slate-900 px-3.5 py-2 text-xs space-y-1.5 ${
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
                      ) : parsed.type === "sticker" ? (
                        <div
                          className={`${parsed.bg} text-slate-900 rounded-xl border-2 border-slate-900 px-4 py-3 text-center space-y-1`}
                        >
                          <div className="text-4xl leading-none">{parsed.emoji}</div>
                          <p className="text-xs font-black tracking-tight">
                            {parsed.label}
                          </p>
                        </div>
                      ) : parsed.type === "gif" ? (
                        <div className="space-y-1">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={parsed.url}
                            alt={parsed.label}
                            className="rounded-xl border border-slate-400 max-h-48 w-auto object-cover bg-slate-100"
                          />
                          <p className="text-[10px] font-bold opacity-80">{parsed.label}</p>
                        </div>
                      ) : (
                        <p className="whitespace-pre-line font-medium leading-relaxed">
                          {parsed.text}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={bottomRef} />
          </div>

          {/* Floating Sticker / GIF Picker Tray */}
          {pickerMode !== "none" && (
            <div className="border-t-2 border-slate-900 bg-amber-50 p-3 space-y-2.5 max-h-56 overflow-y-auto">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black">
                  {pickerMode === "stickers"
                    ? "🎭 Tap a Trip Sticker (Encrypted at Rest)"
                    : "🎞️ Tap a GIF or Paste Any GIF Link"}
                </span>
                <button
                  type="button"
                  onClick={() => setPickerMode("none")}
                  className="p-1 rounded-lg border border-slate-400 bg-white hover:bg-slate-100"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {pickerMode === "stickers" ? (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {TRIP_STICKERS.map((st) => (
                    <button
                      key={st.label}
                      type="button"
                      disabled={sending}
                      onClick={() => handleSendSticker(st)}
                      className={`${st.bg} border-2 border-slate-900 rounded-xl p-2 text-center hover:scale-105 transition cursor-pointer`}
                    >
                      <div className="text-2xl">{st.emoji}</div>
                      <p className="text-[10px] font-extrabold text-slate-900 leading-tight mt-0.5">
                        {st.label}
                      </p>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex gap-1.5">
                    <input
                      className="nb-input flex-1 text-xs"
                      placeholder="Paste any https://...gif URL..."
                      value={customGifUrl}
                      onChange={(e) => setCustomGifUrl(e.target.value)}
                    />
                    <button
                      type="button"
                      disabled={sending || !customGifUrl.trim()}
                      onClick={() => handleSendGif(customGifUrl, "Custom GIF")}
                      className="nb-btn bg-slate-900 text-white px-3 py-1 text-xs"
                    >
                      Send GIF
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {CURATED_GIFS.map((g) => (
                      <button
                        key={g.label}
                        type="button"
                        disabled={sending}
                        onClick={() => handleSendGif(g.url, g.label)}
                        className="rounded-xl border-2 border-slate-900 overflow-hidden bg-white hover:opacity-90 text-left cursor-pointer"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={g.url}
                          alt={g.label}
                          className="w-full h-20 object-cover bg-slate-200"
                        />
                        <p className="text-[10px] font-extrabold px-1.5 py-1 truncate">
                          {g.label}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          <form
            onSubmit={handleSendMessage}
            className="p-3 border-t-2 border-slate-900 bg-white flex items-center gap-1.5"
          >
            <button
              type="button"
              title="Send Trip Sticker"
              onClick={() =>
                setPickerMode((m) => (m === "stickers" ? "none" : "stickers"))
              }
              className={`nb-btn p-2 text-xs ${
                pickerMode === "stickers"
                  ? "bg-amber-300 text-slate-900"
                  : "bg-slate-100 text-slate-800"
              }`}
            >
              <Smile className="w-4 h-4" />
            </button>

            <button
              type="button"
              title="Send GIF"
              onClick={() => setPickerMode((m) => (m === "gifs" ? "none" : "gifs"))}
              className={`nb-btn px-2 py-2 text-[11px] font-black inline-flex items-center gap-1 ${
                pickerMode === "gifs"
                  ? "bg-[#7c3aed] text-white"
                  : "bg-slate-100 text-slate-800"
              }`}
            >
              <Film className="w-3.5 h-3.5" /> GIF
            </button>

            <input
              className="nb-input flex-1 text-sm min-w-0"
              placeholder={
                activeRoom === "group"
                  ? "Message squad (AES-256)..."
                  : `Private DM to ${activePeer?.display_name || "friend"}...`
              }
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
            />
            <button
              type="submit"
              disabled={sending || !draftText.trim() || !myMember}
              className="nb-btn bg-[#ff6b35] text-white px-3.5 py-2 text-xs inline-flex items-center gap-1.5 shrink-0"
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
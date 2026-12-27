import type { ChatMessage, ChatThread } from "../protocol.js";

const WEEKDAYS = ["주일", "월", "화", "수", "목", "금", "토"];

/** What a device has written that nobody here has read yet. */
export function unread(thread: ChatThread): number {
  return thread.messages.filter((message) => message.from === "device" && !message.confirmed).length;
}

/** The device's last unread message, "" with none: telling it as read tells every one before it. */
export function lastUnread(thread: ChatThread): string {
  const waiting = thread.messages.filter((message) => message.from === "device" && !message.confirmed);
  return waiting[waiting.length - 1]?.id ?? "";
}

export function lastOf(thread: ChatThread): ChatMessage {
  return thread.messages[thread.messages.length - 1]!;
}

/** Whether the next message goes on from this one, the same side in the same minute, so the time is said once under the last. */
export function goesOn(message: ChatMessage, next: ChatMessage | undefined): boolean {
  return next !== undefined && next.from === message.from && next.at.slice(0, 16) === message.at.slice(0, 16);
}

/** A message on one line, saying so when the broadcast room wrote it. */
export function lineOf(message: ChatMessage): string {
  return message.from === "room" ? `방송실: ${message.text}` : message.text;
}

/** 10:42 today, 12월 20일 before that. */
export function whenOf(at: string, today: string): string {
  return at.slice(0, 10) === today ? at.slice(11, 16) : dateOf(at);
}

/** 오늘, or 12월 20일 (주일). */
export function dayLabelOf(at: string, today: string): string {
  if (at.slice(0, 10) === today) return "오늘";
  return `${dateOf(at)} (${WEEKDAYS[new Date(at).getDay()]})`;
}

function dateOf(at: string): string {
  return `${Number(at.slice(5, 7))}월 ${Number(at.slice(8, 10))}일`;
}

/** Note(yoochan.kim): this page is plain http, where crypto.randomUUID does not exist. */
export function newId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

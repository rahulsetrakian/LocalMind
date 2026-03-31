import { NextRequest, NextResponse } from "next/server";
import {
  getMessages,
  saveMessage,
  saveMessagesBatch,
  deleteMessage,
} from "@/lib/db";

/** GET /api/db/messages?chatId=xxx */
export async function GET(req: NextRequest) {
  const chatId = new URL(req.url).searchParams.get("chatId");
  if (!chatId) {
    return NextResponse.json(
      { error: "chatId query param is required" },
      { status: 400 }
    );
  }
  const messages = getMessages(chatId);
  return NextResponse.json(messages);
}

/** POST /api/db/messages — save one or many messages */
export async function POST(req: NextRequest) {
  const body = await req.json();

  // Batch mode: { chatId, messages: [...] }
  if (body.messages && Array.isArray(body.messages) && body.chatId) {
    saveMessagesBatch(body.chatId, body.messages);
    return NextResponse.json({ ok: true, count: body.messages.length });
  }

  // Single mode: { id, chatId, role, content, ... }
  const { id, chatId, role, content, thinkingContent, toolCalls } = body;
  if (!id || !chatId || !role) {
    return NextResponse.json(
      { error: "id, chatId, and role are required" },
      { status: 400 }
    );
  }

  saveMessage({ id, chatId, role, content: content ?? "", thinkingContent, toolCalls });
  return NextResponse.json({ ok: true });
}

/** DELETE /api/db/messages?messageId=xxx */
export async function DELETE(req: NextRequest) {
  const messageId = new URL(req.url).searchParams.get("messageId");
  if (!messageId) {
    return NextResponse.json(
      { error: "messageId query param is required" },
      { status: 400 }
    );
  }
  deleteMessage(messageId);
  return NextResponse.json({ ok: true });
}

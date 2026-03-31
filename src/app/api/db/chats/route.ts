import { NextRequest, NextResponse } from "next/server";
import {
  listChats,
  listChatsWithMessages,
  getChat,
  upsertChat,
  deleteChat,
  clearAllChats,
} from "@/lib/db";

/** GET /api/db/chats — list all chats (add ?include=messages for bulk load) */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const include = searchParams.get("include");

  if (include === "messages") {
    const chats = listChatsWithMessages();
    return NextResponse.json(chats);
  }

  const chats = listChats();
  return NextResponse.json(chats);
}

/** POST /api/db/chats — create or update a chat */
export async function POST(req: NextRequest) {
  const body = await req.json();
  const { id, title, model, system_prompt, agent_mode, created_at } = body;

  if (!id) {
    return NextResponse.json({ error: "id is required" }, { status: 400 });
  }

  upsertChat({ id, title, model, system_prompt, agent_mode, created_at });
  const chat = getChat(id);
  return NextResponse.json(chat);
}

/** DELETE /api/db/chats?id=xxx  or  ?all=true */
export async function DELETE(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const id = searchParams.get("id");
  const all = searchParams.get("all");

  if (all === "true") {
    clearAllChats();
    return NextResponse.json({ ok: true });
  }

  if (!id) {
    return NextResponse.json(
      { error: "id query param is required" },
      { status: 400 }
    );
  }

  deleteChat(id);
  return NextResponse.json({ ok: true });
}

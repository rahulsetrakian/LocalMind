import { unloadAllRunningModels, unloadModel } from "@/lib/model-helper";

export const dynamic = "force-dynamic";

function parseRequestBody(bodyText: string): {
  all?: boolean;
  model?: string;
  models?: string[];
} {
  try {
    return JSON.parse(bodyText);
  } catch {
    return {};
  }
}

export async function POST(req: Request) {
  // sendBeacon often sends text/plain; we parse defensively.
  const raw = await req.text();
  const body = parseRequestBody(raw);

  if (body.all) {
    const released = await unloadAllRunningModels();
    return Response.json({ ok: true, released });
  }

  const candidates = [
    ...(Array.isArray(body.models) ? body.models : []),
    ...(body.model ? [body.model] : []),
  ].filter(Boolean);

  if (!candidates.length) {
    return Response.json({ ok: false, error: "No model(s) provided" }, { status: 400 });
  }

  const uniqueModels = Array.from(new Set(candidates));
  await Promise.all(uniqueModels.map((name) => unloadModel(name)));

  return Response.json({ ok: true, released: uniqueModels });
}

import { applyCardanoEvent } from "@/lib/cardano/invoices";
import { SpawnError, verifyWebhook } from "@/lib/cardano/vendor/spawn-client";
import { botDeps } from "@/lib/deps";
import { env } from "@/lib/env";

/**
 * The SPAWN runner (dialup.cash) is the Cardano indexer: it watches the chain for each invoice and posts
 * every state change here, signed with CARDANO_WEBHOOK_SECRET. Nothing here calls the runner or the chain.
 * 2xx tells the runner the event is handled; anything else makes it retry later.
 */
export async function POST(req: Request): Promise<Response> {
  const secret = env().CARDANO_WEBHOOK_SECRET;
  if (!secret) return Response.json({ error: "cardano webhooks are off" }, { status: 503 });
  const rawBody = await req.text();
  if (rawBody.length > 32_768) return Response.json({ error: "too large" }, { status: 413 });

  let event;
  try {
    event = await verifyWebhook({
      secret,
      rawBody,
      timestamp: req.headers.get("x-spawn-timestamp"),
      signature: req.headers.get("x-spawn-signature"),
    });
  } catch (e) {
    if (e instanceof SpawnError) return Response.json({ error: e.code }, { status: e.status });
    return Response.json({ error: "bad_event" }, { status: 400 });
  }

  if (event.event === "partner.usage_warning") {
    console.warn("cardano partner usage warning", JSON.stringify(event));
    return Response.json({ ok: true });
  }
  const known = await applyCardanoEvent(botDeps(), event);
  // An invoice we never made is not worth retrying.
  return Response.json({ ok: true, known });
}

import { createAdminClient } from "@/lib/supabase/admin";
import { runOrderSweep } from "@/lib/telegram/order-sweep";
import { isValidWebhookSecret } from "@/lib/telegram/webhook-secret";

// Обход заказов раз в минуту (ADR-0006 §9). Вызывает Supabase Cron (`pg_cron` + `pg_net`) с заголовком
// `Authorization: Bearer <CRON_SECRET>`; секрет и адрес лежат в Supabase Vault.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  return header.startsWith("Bearer ") ? header.slice("Bearer ".length) : null;
}

export async function POST(request: Request): Promise<Response> {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    console.error("[sweep] CRON_SECRET is not set");
    return new Response(null, { status: 503 });
  }
  if (!isValidWebhookSecret(bearerToken(request), expected)) {
    return new Response(null, { status: 401 });
  }

  try {
    return Response.json(await runOrderSweep(createAdminClient(), new Date()));
  } catch (error) {
    console.error("[sweep] failed:", error instanceof Error ? error.message : error);
    return Response.json({ error: "sweep_failed" }, { status: 500 });
  }
}

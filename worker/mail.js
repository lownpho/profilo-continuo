// Mail to the maker. One entry point, notifyPaid(env, order); the rest of the Worker never builds a message.
// Provider by env (same idea as PAYMENT in payment.js):
//   MAIL=outbox   local dev: the message is stored in R2 as outbox/<orderId>.eml (workerd has no
//                 filesystem). Open it from GET /admin/outbox (localhost), which serves the .eml.
//   SEND_EMAIL    go-live: a Cloudflare Email Workers `send_email` binding (see wrangler.toml), with
//                 MAIL_FROM (an address on the Email Routing domain) and MAIL_TO (the maker's verified address).
//   neither       nothing is sent (logged).
// Personal data stays out: order number, colour, country, admin link. No photo (none is ever stored).
import { S } from "../website/strings.js";

const NAMES = Object.fromEntries(S.colours);
export const outboxKey = (id) => `outbox/${id}.eml`;

export function paidEmail(env, order) {
  const country = order.payment?.shipping?.address?.country ?? "?";
  const colour = NAMES[order.colour] ?? order.colour;
  // SITE_URL: the public origin, no trailing slash. Unset falls back to the local dev server.
  const link = `${(env.SITE_URL || "http://localhost:8788").replace(/\/$/, "")}/admin`;
  return [
    `From: ${env.MAIL_FROM || "shop@localhost"}`,
    `To: ${env.MAIL_TO || "maker@localhost"}`,
    `Subject: New paid order ${order.orderId} (${colour}, ${country})`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "",
    `Order: ${order.orderId}`,
    `Colour: ${colour}`,
    `Country: ${country}`,
    `Admin: ${link}`,
    "",
  ].join("\r\n");
}

// Never throws: the order is already paid and a mail problem must not fail the payment.
// ponytail: a failed send is only logged (the admin page still lists the order); add a retry if it ever matters.
export async function notifyPaid(env, order) {
  try {
    const raw = paidEmail(env, order);
    if (env.MAIL === "outbox") {
      await env.ORDERS.put(outboxKey(order.orderId), raw, { httpMetadata: { contentType: "message/rfc822" } });
    } else if (env.SEND_EMAIL) {
      // Real sender slot, not wired to an account yet. Needs `[[send_email]] name = "SEND_EMAIL"` in wrangler.toml.
      const { EmailMessage } = await import("cloudflare:email");
      await env.SEND_EMAIL.send(new EmailMessage(env.MAIL_FROM, env.MAIL_TO, raw));
    } else {
      console.warn(`mail: no MAIL or SEND_EMAIL configured, not sending for ${order.orderId}`);
    }
  } catch (e) {
    console.error(`mail: ${order.orderId}: ${e}`);
  }
}

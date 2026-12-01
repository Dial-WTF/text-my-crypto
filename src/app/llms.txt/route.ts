import { agentFacts } from "../agent-content";
import { limitItems, settlesOn } from "../landing-content";
import { loadChainStatuses } from "../ledger-data";
import { running, site } from "../site";

export const dynamic = "force-dynamic";

/** Plain-text guide for agents and LLM crawlers (llmstxt.org). */
export async function GET(): Promise<Response> {
  const s = site();
  const a = agentFacts();
  const now = running();
  const chains = await loadChainStatuses();
  const body = `# ${s.fullName}

> Agentic peer-to-peer crypto payments over SMS. Humans text ${s.phone}; agents use the MCP server. Send, request and invoice USDC to anyone with a phone number.${now.network === "testnet" ? " Testnet." : ""}

## For people
- Text "hi" to ${s.phone} (the first text opens the account; "call me Alex" sets a name), then text things like "send @jeremy $5", "request $25 from adam", "411 jeremy", "balance".
- Every payment is approved by a one-time code texted to the payer (or a passkey). Reply STOP to stop texts.
- Pay pages, crypto Zelle style: ${s.url}/@<handle> (add ?amount=5&note=pizza). Pay by text or scan with any wallet. JSON for agents at ${s.url}/@<handle>.json.
- Wallet: text "wallet" for a one-time link to ${s.url}/wallet (balances, deposit addresses, pay link, agents).

## For agents (MCP)
- Endpoint: ${a.mcpUrl} (Streamable HTTP, bearer auth)
- Get a key: ${a.connect}
- Skill: ${a.skillInstall}
- Rule: ${a.rule}
- Wallet JSON: GET ${s.url}/api/wallet with the same bearer key (read-only)

### Tools
${a.tools.map(([name, what]) => `- ${name}: ${what}`).join("\n")}

## Chains
Live: switched on and a payment has settled there. Ready: switched on, no payment settled yet. Wired: built and tested, switched off. Building: not settling yet.
${settlesOn(chains)
  .map((c) => `- ${c.name}: ${c.statusLabel}. ${c.role}. ${s.url}${c.href}`)
  .join("\n")}

## Cardano invoices
- By text: "cardano addr_test1…" saves the preprod address you get paid at; "invoice @name 20 for logo on cardano" makes an open invoice any preprod wallet can pay, in whole test INVOICE tokens.
- The operator signs the terms with its own issuer key; the SPAWN runner (https://dialup.cash) binds them to an Aiken validator, indexes the chain and posts each state change back by signed webhook. Dial holds no Cardano keys or funds.
- Page: ${s.url}/cardano · Runner: https://dialup.cash/llms.txt

## Limits
${limitItems(now.limits, now.network)
  .map((l) => `- ${l.value}: ${l.label}`)
  .join("\n")}

## Links
- Site: ${s.url}
- Ledger: ${s.url}/ledger (every settled payment, linked to its transaction)
- Ledger JSON: ${s.url}/ledger.json (payments, stats and treasury addresses)
- For judges: ${s.url}/judges (what it is, how to try it, one page per chain)
- How it works: ${s.url}/how-it-works
- Agents: ${s.url}/agents
- Status: ${s.url}/status
- Terms: ${s.url}/terms
- Privacy: ${s.url}/privacy
- Source: ${s.source}
- Company: ${s.companyUrl}
`;
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8" } });
}

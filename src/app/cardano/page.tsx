import type { Metadata } from "next";
import { publicEnv } from "@/lib/env";
import { formatPhone } from "@/lib/phone";
import { Prose } from "@/ui/patterns/Prose/Prose";
import { Section } from "@/ui/patterns/Section/Section";
import { SiteShell } from "@/ui/patterns/SiteShell/SiteShell";
import { ButtonLink } from "@/ui/primitives/Button/Button";
import { CodeBlock } from "@/ui/primitives/CodeBlock/CodeBlock";
import { Fine } from "@/ui/primitives/Fine/Fine";
import { Receipt, ReceiptLine, ReceiptRule } from "@/ui/primitives/Receipt/Receipt";
import { Stack } from "@/ui/primitives/Stack/Stack";
import { Colophon } from "../colophon";
import { pageMeta } from "../seo";

export const dynamic = "force-dynamic";

const RUNNER = "https://dialup.cash";
const RUNNER_REPO = "https://github.com/Dial-WTF/cardano-invoicing";

export const metadata: Metadata = pageMeta({
  path: "/cardano",
  title: "Cardano invoices",
  description:
    "Bill anyone on Cardano by text. The Dial operator signs the invoice, an Aiken validator on Cardano preprod holds the payment, and it pays your own wallet. Dial never holds Cardano funds.",
});

/** On when this deployment has its Cardano issuer key. Only whether it is set is read, never the value. */
function cardanoOn(): boolean {
  return Boolean(process.env.CARDANO_ISSUER_SEED?.trim());
}

export default function CardanoPage() {
  const { DIAL_OPERATOR_NUMBER: number } = publicEnv();
  const phone = formatPhone(number);
  const on = cardanoOn();

  return (
    <SiteShell operatorNumber={number} colophon={<Colophon />}>
      <Section
        level={1}
        heading="Cardano invoices"
        lede="Text an invoice, get paid in your own Cardano wallet. The payment sits in an Aiken validator until it releases to you."
      />

      <Section heading="Try it by text">
        <CodeBlock
          label={`Text ${phone}`}
          code={[
            "you: cardano addr_test1…",
            "op:  Saved: Cardano invoices pay addr_test1vqqq…tkmq.",
            "you: invoice @sam 20 for logo on cardano",
            "op:  Cardano invoice for 20 test INVOICE (logo) is ready. I texted Sam the link.",
            "     https://dialup.cash/pay/…",
            "op:  Sam paid your Cardano invoice for 20 test INVOICE (logo). It's in your wallet.",
          ].join("\n")}
        />
        <Receipt title="Cardano · right now">
          <ReceiptLine label="Status">{on ? "Ready · preprod" : "Building"}</ReceiptLine>
          <ReceiptLine label="Network">Cardano preprod</ReceiptLine>
          <ReceiptLine label="Asset">test INVOICE token</ReceiptLine>
          <ReceiptLine label="Runs on">dialup.cash</ReceiptLine>
          <ReceiptRule />
          <Fine>
            {on
              ? "Switched on, waiting for its first settled invoice from a text. It shows as Live only after one settles."
              : "Not switched on yet: the runner's partner API is in review. Until then, create invoices at dialup.cash directly."}
          </Fine>
        </Receipt>
      </Section>

      <Section heading="How it works">
        <Prose>
          <ul>
            <li>
              Text <code>cardano</code> and your preprod address once (copy it from Lace or Eternl set to Preprod). The
              operator checks the address and saves it. Invoices pay that address and nothing else.
            </li>
            <li>
              <code>invoice @sam 20 for logo on cardano</code> makes an open invoice: any preprod wallet can pay it. If Sam
              is on Dial, the operator texts them the link. Otherwise you get the link to share.
            </li>
            <li>
              The operator signs the invoice terms with its own issuer key and sends them to the SPAWN runner at{" "}
              <a href={RUNNER}>dialup.cash</a>. The runner binds them to a parameterised Aiken validator (Plutus V3), so the
              script address depends on every signed field.
            </li>
            <li>
              The payer locks the payment at that script from their own wallet. The validator releases it only to your
              address, and only before the invoice expires (7 days). After expiry it refunds to the payer.
            </li>
            <li>
              The runner watches the chain and tells the operator when the invoice is paid, refunded or expires, through a
              signed webhook. The operator never asks the chain or the runner for updates. It texts you when one arrives.
            </li>
            <li>
              Dial holds no Cardano keys and no Cardano funds. Amounts are whole test INVOICE tokens on preprod, not dollars.
            </li>
          </ul>
        </Prose>
        <Stack gap="sm">
          <ButtonLink href={RUNNER} variant="outline">
            Open dialup.cash
          </ButtonLink>
          <ButtonLink href={`${RUNNER}/ledger`} variant="outline">
            Cardano ledger
          </ButtonLink>
          <ButtonLink href={RUNNER_REPO} variant="outline">
            Validator and runner source
          </ButtonLink>
        </Stack>
      </Section>
    </SiteShell>
  );
}


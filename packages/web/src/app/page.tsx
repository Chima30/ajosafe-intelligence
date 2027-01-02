import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { CircleRing } from "@/components/CircleRing";
import { LiveLedgerStrip } from "@/components/LiveLedgerStrip";
import {
  CONTRACTS,
  explorerAddressUrl,
  ML_DSA_65_PRECOMPILE,
  SLH_DSA_128S_PRECOMPILE,
  TOKEN_SHORT_SYMBOL,
} from "@/lib/contracts/config";

const SAMPLE_RING_MEMBERS = [
  { slot: 1, label: "Amina (R1)", paid: true, isCollector: true },
  { slot: 2, label: "Tunde (R2)", paid: true },
  { slot: 3, label: "Chidi (R3)", paid: false },
];

export default function HomePage() {
  return (
    <div className="space-y-16">
      {/* 1. HERO */}
      <section className="space-y-8">
        <div className="grid items-center gap-8 border-b border-ink pb-10 lg:grid-cols-12">
          <div className="space-y-5 lg:col-span-7">
            <h1 className="font-serif text-4xl font-semibold leading-tight tracking-tight text-ink sm:text-5xl">
              The ajo pot nobody can steal
            </h1>
            <p className="max-w-xl text-base leading-relaxed text-inkSecondary">
              Rotating savings (ajo and esusu) on an open X Layer ledger where a transparent AI
              treasurer orders payouts by risk and only a post-quantum signature releases the pot.
            </p>
            <div className="flex flex-wrap gap-3 pt-1">
              <Link href="/arena" className="btn-red">
                Try to steal the pot
              </Link>
              <Link href="/circles" className="btn-paper">
                Start a circle
              </Link>
            </div>
          </div>

          <div className="ledger-sheet p-5 lg:col-span-5">
            <div className="mb-2 flex items-center justify-between border-b border-hairline pb-2 font-mono text-[11px] text-inkMuted">
              <span>Rotation card · Sample 3-member ajo</span>
              <span>Round 1 of 3</span>
            </div>
            <CircleRing
              members={SAMPLE_RING_MEMBERS}
              centerTop="Sample pot"
              centerBottom={`30 ${TOKEN_SHORT_SYMBOL}`}
              caption="Collector ringed in ink · Paid members ticked in green"
            />
          </div>
        </div>

        {/* Live ledger strip — real state only, dashes where not deployed */}
        <LiveLedgerStrip />
      </section>

      {/* 2. HOW AJO WORKS */}
      <section className="space-y-4">
        <div className="border-b border-ink pb-2">
          <h2 className="font-serif text-2xl font-medium text-ink">How ajo works here</h2>
        </div>
        <div className="divide-y divide-hairline border-b border-ink">
          {[
            {
              num: "01",
              title: "Everyone contributes",
              detail: `Each member pays the same fixed ${TOKEN_SHORT_SYMBOL} amount every round into AjoSafeCore. A 1% to 4% slice builds the circle insurance pool.`,
            },
            {
              num: "02",
              title: "One member collects each round",
              detail:
                "Members take turns collecting the full round pot until every person in the circle has collected once.",
            },
            {
              num: "03",
              title: "The AI orders payouts by risk",
              detail:
                "Before round 1 starts, the AI treasurer reads live onchain history, scores every wallet with 40/25/20/15 math, and signs the locked rotation order with ML-DSA-65.",
            },
            {
              num: "04",
              title: "Only a post-quantum signature releases the pot",
              detail:
                "Claiming a payout requires a 1,952-byte ML-DSA-65 public key and 3,309-byte signature verified by X Layer precompile 0x786C...0100. An ordinary wallet key alone reverts.",
            },
          ].map((row) => (
            <div
              key={row.num}
              className="grid gap-2 py-4 sm:grid-cols-12 sm:items-baseline sm:gap-4"
            >
              <span className="font-mono text-sm font-medium text-inkMuted sm:col-span-1">
                {row.num}
              </span>
              <h3 className="text-base font-medium text-ink sm:col-span-4">{row.title}</h3>
              <p className="text-sm leading-relaxed text-inkSecondary sm:col-span-7">
                {row.detail}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* 3. THE PROBLEM */}
      <section className="space-y-4">
        <div className="border-b border-ink pb-2">
          <h2 className="font-serif text-2xl font-medium text-ink">
            Why traditional ajo and esusu break
          </h2>
        </div>
        <div className="divide-y divide-hairline border-b border-ink">
          {[
            {
              issue: "Organizer delays payout",
              fix: "Funds sit in AjoSafeCore, not a coordinator's wallet. The scheduled collector claims directly as soon as all members pay.",
            },
            {
              issue: "Organizer swaps the rotation order",
              fix: "Rotation order is signed with ML-DSA-65 and locked permanently onchain before round 1 opens.",
            },
            {
              issue: "Organizer disappears with the pot",
              fix: "There is no owner, withdraw, or sweep function anywhere in the contract. Stolen ECDSA keys cannot claim without the member's ML-DSA-65 key.",
            },
          ].map((row) => (
            <div
              key={row.issue}
              className="grid gap-2 py-4 sm:grid-cols-12 sm:items-baseline sm:gap-4"
            >
              <span className="font-medium text-ink sm:col-span-4">{row.issue}</span>
              <span className="text-sm text-inkSecondary sm:col-span-8">{row.fix}</span>
            </div>
          ))}
        </div>
      </section>

      {/* 4. PROOF — HEART OF THE PAGE */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-ink pb-2">
          <h2 className="font-serif text-2xl font-medium text-ink">
            Onchain proof: valid claim vs stolen-key attack
          </h2>
          <Link
            href="/arena"
            className="inline-flex items-center gap-1 font-mono text-xs text-ink underline underline-offset-4"
          >
            Open Attack Arena <ArrowRight size={14} strokeWidth={1.5} />
          </Link>
        </div>

        <p className="text-sm text-inkSecondary">
          Stamps only appear once a real transaction confirms on X Layer. Until contracts are
          deployed and proof transactions settle, transaction hashes below show dashes.
        </p>

        <div className="grid gap-6 md:grid-cols-2">
          {/* Left sheet: Settled PQ Claim */}
          <div className="ledger-sheet flex flex-col justify-between p-5">
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3 border-b border-hairline pb-3">
                <div>
                  <div className="font-mono text-xs text-inkMuted">Legitimate payout</div>
                  <h3 className="mt-1 font-serif text-xl font-medium text-ink">
                    ML-DSA-65 signed claim
                  </h3>
                </div>
                <span className="border border-hairline bg-ruled px-2 py-0.5 font-mono text-[11px] text-inkSecondary">
                  Awaiting tx
                </span>
              </div>

              <dl className="divide-y divide-hairline text-xs">
                <div className="flex justify-between py-2">
                  <dt className="text-inkSecondary">Gate contract</dt>
                  <dd className="font-mono text-ink">
                    {CONTRACTS.ajoCore ? (
                      <a
                        href={explorerAddressUrl(CONTRACTS.ajoCore)}
                        target="_blank"
                        rel="noreferrer"
                        className="underline"
                      >
                        {CONTRACTS.ajoCore.slice(0, 10)}…
                      </a>
                    ) : (
                      "—"
                    )}
                  </dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-inkSecondary">Verifier precompile</dt>
                  <dd className="font-mono text-ink">{ML_DSA_65_PRECOMPILE.slice(0, 12)}…0100</dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-inkSecondary">Required proof</dt>
                  <dd className="font-mono text-ink">1,952B key + 3,309B sig</dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-inkSecondary">Settled tx hash</dt>
                  <dd className="font-mono text-inkMuted">—</dd>
                </div>
              </dl>
            </div>

            <div className="mt-5 border-t border-hairline pt-3">
              <Link href="/circles" className="btn-paper w-full text-xs">
                Open circles to run a PQ claim
              </Link>
            </div>
          </div>

          {/* Right sheet: Blocked ECDSA Attack */}
          <div className="ledger-sheet flex flex-col justify-between p-5">
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3 border-b border-hairline pb-3">
                <div>
                  <div className="font-mono text-xs text-stampRed">Stolen wallet key test</div>
                  <h3 className="mt-1 font-serif text-xl font-medium text-ink">
                    ECDSA-only claim attempt
                  </h3>
                </div>
                <span className="border border-hairline bg-ruled px-2 py-0.5 font-mono text-[11px] text-inkSecondary">
                  Awaiting tx
                </span>
              </div>

              <dl className="divide-y divide-hairline text-xs">
                <div className="flex justify-between py-2">
                  <dt className="text-inkSecondary">Call attempted</dt>
                  <dd className="font-mono text-ink">claimPayout(…, &quot;0x&quot;, &quot;0x&quot;)</dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-inkSecondary">Contract response</dt>
                  <dd className="font-mono text-stampRed">Revert: PQSignatureRequired</dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-inkSecondary">Pot moved</dt>
                  <dd className="tabular-nums font-mono text-ink">0 {TOKEN_SHORT_SYMBOL}</dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-inkSecondary">Reverted tx hash</dt>
                  <dd className="font-mono text-inkMuted">—</dd>
                </div>
              </dl>
            </div>

            <div className="mt-5 border-t border-hairline pt-3">
              <Link href="/arena" className="btn-red w-full text-xs">
                Test an ECDSA-only attack in the Arena
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* 5. CREDIT PASSPORT */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-ink pb-2">
          <h2 className="font-serif text-2xl font-medium text-ink">
            Credit passport earned by finishing a cycle
          </h2>
          <Link
            href="/passport"
            className="inline-flex items-center gap-1 font-mono text-xs text-ink underline underline-offset-4"
          >
            Check your passport <ArrowRight size={14} strokeWidth={1.5} />
          </Link>
        </div>

        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-3 text-sm leading-relaxed text-inkSecondary lg:col-span-5">
            <p>
              Finishing an ajo cycle without missing payments mints or upgrades an onchain
              AjoCreditSBT record. Any lender on X Layer can read{" "}
              <span className="font-mono text-xs text-ink">getCreditTier(address)</span> directly.
            </p>
            <p>
              Passports are non-transferable (<span className="font-mono text-xs text-ink">transferFrom</span>{" "}
              and <span className="font-mono text-xs text-ink">safeTransferFrom</span> revert) and
              attested with stateless hash-based SLH-DSA-SHA2-128s signatures verified on precompile{" "}
              <span className="font-mono text-xs text-ink">{SLH_DSA_128S_PRECOMPILE.slice(0, 12)}…0101</span>.
            </p>
          </div>

          {/* Sample passport ledger card — explicitly labelled sample */}
          <div className="ledger-sheet p-5 lg:col-span-7">
            <div className="flex items-center justify-between border-b border-ink pb-2.5">
              <div>
                <span className="font-mono text-[11px] text-inkMuted">
                  Sample passport record (illustrative only)
                </span>
                <div className="font-serif text-xl font-medium text-ink">Silver Tier · SBT #—</div>
              </div>
              <span className="border border-hairline bg-ruled px-2 py-0.5 font-mono text-[11px] text-inkSecondary">
                Sample
              </span>
            </div>

            <div className="grid grid-cols-2 divide-y divide-hairline border-b border-ink py-1 sm:grid-cols-4 sm:divide-x sm:divide-y-0">
              <div className="py-2 sm:pr-3">
                <div className="text-[11px] text-inkMuted">Cycles</div>
                <div className="tabular-nums font-mono text-lg font-semibold text-ink">1</div>
              </div>
              <div className="py-2 sm:px-3">
                <div className="text-[11px] text-inkMuted">Settled</div>
                <div className="tabular-nums font-mono text-lg font-semibold text-ink">
                  30 {TOKEN_SHORT_SYMBOL}
                </div>
              </div>
              <div className="py-2 sm:px-3">
                <div className="text-[11px] text-inkMuted">On-time ratio</div>
                <div className="tabular-nums font-mono text-lg font-semibold text-stampGreen">
                  100.0%
                </div>
              </div>
              <div className="py-2 sm:pl-3">
                <div className="text-[11px] text-inkMuted">Streak</div>
                <div className="tabular-nums font-mono text-lg font-semibold text-ink">3</div>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-inkMuted">
              <span>Soulbound ERC-721 · Non-transferable</span>
              <span>Signature: SLH-DSA-SHA2-128s (7,856B)</span>
            </div>
          </div>
        </div>
      </section>

      {/* 6. BUSINESS MODEL IN PLAIN ROWS */}
      <section className="space-y-4">
        <div className="border-b border-ink pb-2">
          <h2 className="font-serif text-2xl font-medium text-ink">Fee ledger</h2>
        </div>
        <div className="divide-y divide-hairline border-b border-ink text-sm">
          <div className="grid gap-1 py-3.5 sm:grid-cols-12 sm:items-baseline">
            <span className="font-medium text-ink sm:col-span-4">Coordination fee</span>
            <span className="tabular-nums font-mono font-medium text-ink sm:col-span-2">
              1.00%
            </span>
            <span className="text-inkSecondary sm:col-span-6">
              Taken per round pot. 75% goes to the immutable protocol treasury, 25% rewards
              vouchers whose invitees finish with zero defaults. Hard-capped at 3.00% max in code.
            </span>
          </div>
          <div className="grid gap-1 py-3.5 sm:grid-cols-12 sm:items-baseline">
            <span className="font-medium text-ink sm:col-span-4">Slot auction cut</span>
            <span className="tabular-nums font-mono font-medium text-ink sm:col-span-2">
              10.00%
            </span>
            <span className="text-inkSecondary sm:col-span-6">
              Taken from winning pre-lock bids for earlier slots. The other 90.00% splits pro-rata
              among members who accept later slots. Losing bids refund automatically.
            </span>
          </div>
          <div className="grid gap-1 py-3.5 sm:grid-cols-12 sm:items-baseline">
            <span className="font-medium text-ink sm:col-span-4">Insurance margin</span>
            <span className="tabular-nums font-mono font-medium text-ink sm:col-span-2">
              1.00% – 4.00%
            </span>
            <span className="text-inkSecondary sm:col-span-6">
              Priced by the AI treasurer per circle risk score. At cycle completion, unused
              insurance splits 50% back to zero-default members and 50% to the protocol reserve.
            </span>
          </div>
        </div>
      </section>

      {/* 7. HONEST LIMITS */}
      <section className="space-y-3 border border-ink bg-ruled/70 p-5">
        <h2 className="font-serif text-xl font-medium text-ink">Honest limits</h2>
        <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-inkSecondary">
          <li>
            Prototype software built for a hackathon. The smart contracts have not undergone an
            external security audit.
          </li>
          <li>
            Hard prototype contribution cap: 0.01 to 100 {TOKEN_SHORT_SYMBOL} per member per round,
            3 to 10 members per circle.
          </li>
          <li>
            Your ML-DSA-65 private key stays in your browser and encrypted{" "}
            <span className="font-mono text-xs text-ink">.pqkey.json</span> file. Backing up that
            file and passphrase is your responsibility; no admin can recover a lost key or withdraw
            circle funds.
          </li>
          <li>
            Standard EVM RPC does not expose wallet creation timestamps without an indexer, so
            wallet maturity is scored from live transaction count, OKB balance, token balance, and
            PQ Shield registration.
          </li>
        </ul>
      </section>
    </div>
  );
}

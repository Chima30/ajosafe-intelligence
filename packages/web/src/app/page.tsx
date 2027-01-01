import Link from "next/link";
import {
  ArrowRight,
  Award,
  Lock,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Users,
} from "lucide-react";
import {
  ACTIVE_CHAIN_ID,
  CONTRACTS,
  explorerAddressUrl,
  IS_TESTNET,
  ML_DSA_65_PRECOMPILE,
  NETWORK_LABEL,
  SLH_DSA_128S_PRECOMPILE,
  TOKEN_SYMBOL,
} from "@/lib/contracts/config";

export default function HomePage() {
  return (
    <div className="space-y-12">
      {/* Problem-first Hero */}
      <section className="rounded-2xl border border-border bg-surface p-6 sm:p-10">
        <div
          className={`inline-flex items-center gap-2 rounded-md border px-3 py-1 font-mono text-xs ${
            IS_TESTNET
              ? "border-amber-800/80 bg-amber-950/50 text-amber-300"
              : "border-emerald-800/80 bg-emerald-950/50 text-emerald-300"
          }`}
        >
          {NETWORK_LABEL.toUpperCase()} • CHAIN ID {ACTIVE_CHAIN_ID} • ML-DSA-65 &amp; SLH-DSA
          PRECOMPILES
        </div>

        <h1 className="mt-5 max-w-3xl text-3xl font-bold tracking-tight text-white sm:text-4xl">
          Rotating savings groups lose pots to rogue organizers and stolen wallet keys—and leave
          savers with zero credit history.
        </h1>

        <p className="mt-4 max-w-2xl text-base leading-relaxed text-slate-300">
          AjoSafe Intelligence is a post-quantum rotating savings (ajo/esusu) protocol on X Layer
          mainnet where a deterministic AI Treasurer prices risk and signs rotation orders with
          ML-DSA-65, scheduled payouts require a post-quantum signature to settle, and completed
          cycles mint decade-proof SLH-DSA Credit Passports.
        </p>

        <div className="mt-7 flex flex-wrap gap-3">
          <Link href="/shield" className="btn-primary">
            <ShieldCheck className="h-4 w-4" />
            1. Set Up PQ Shield
          </Link>
          <Link href="/circles" className="btn-secondary">
            <Users className="h-4 w-4" />
            2. Create or Join a Circle
          </Link>
          <Link href="/arena" className="btn-danger">
            <ShieldAlert className="h-4 w-4" />
            Try to Steal the Pot
          </Link>
        </div>
      </section>

      {/* How it works */}
      <section className="space-y-4">
        <h2 className="text-xl font-semibold text-white">How AjoSafe Intelligence Works</h2>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <div className="card-panel space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs text-emerald-400">STEP 01</span>
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
            </div>
            <h3 className="font-semibold text-white">PQ Pre-Upgrade Shield</h3>
            <p className="text-sm text-slate-400">
              Generate an ML-DSA-65 keypair in your browser, download an AES-256-GCM encrypted
              keyfile, and bind its hash to your X Layer address in <span className="font-mono text-xs">PQKeyRegistry</span>.
            </p>
          </div>

          <div className="card-panel space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs text-emerald-400">STEP 02</span>
              <Scale className="h-4 w-4 text-emerald-400" />
            </div>
            <h3 className="font-semibold text-white">AI-Signed Rotation Lock</h3>
            <p className="text-sm text-slate-400">
              Before round 1 starts, the AI Treasurer reads live X Layer data, scores every member
              with transparent 40/25/20/15 math, and signs the locked rotation order and 1%–4%
              insurance rate with ML-DSA-65.
            </p>
          </div>

          <div className="card-panel space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs text-emerald-400">STEP 03</span>
              <Lock className="h-4 w-4 text-emerald-400" />
            </div>
            <h3 className="font-semibold text-white">PQ-Guarded Pot Claims</h3>
            <p className="text-sm text-slate-400">
              Members contribute USD₮0 each round. Claiming the pot requires a valid ML-DSA-65
              signature verified onchain by precompile <span className="font-mono text-xs">0x786C...0100</span>. ECDSA alone always reverts.
            </p>
          </div>

          <div className="card-panel space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs text-emerald-400">STEP 04</span>
              <Award className="h-4 w-4 text-emerald-400" />
            </div>
            <h3 className="font-semibold text-white">SLH-DSA Credit Passport</h3>
            <p className="text-sm text-slate-400">
              Finishing a cycle splits insurance surplus 50/50 with zero-default members and mints
              a non-transferable ERC-721 passport attested with SLH-DSA-SHA2-128s (<span className="font-mono text-xs">0x786C...0101</span>).
            </p>
          </div>
        </div>
      </section>

      {/* Business model & Hard Bounds */}
      <section className="grid gap-6 lg:grid-cols-2">
        <div className="card-panel space-y-4">
          <h2 className="text-lg font-semibold text-white">Sustainable Business Model</h2>
          <ul className="space-y-3 text-sm text-slate-300">
            <li className="flex justify-between border-b border-border pb-2">
              <span>Round coordination fee (hard-capped at 3% max in code)</span>
              <span className="font-mono text-emerald-400">1.00%</span>
            </li>
            <li className="flex justify-between border-b border-border pb-2">
              <span>Coordination fee split (Protocol / Clean Voucher Rebates)</span>
              <span className="font-mono text-emerald-400">75% / 25%</span>
            </li>
            <li className="flex justify-between border-b border-border pb-2">
              <span>Pre-lock slot auction premium (Protocol / Later-Slot Members)</span>
              <span className="font-mono text-emerald-400">10% / 90%</span>
            </li>
            <li className="flex justify-between">
              <span>Unused insurance pool at cycle end (Zero-Default Savers / Reserve)</span>
              <span className="font-mono text-emerald-400">50% / 50%</span>
            </li>
          </ul>
          <p className="text-xs text-slate-400">
            Zero admin withdraw path: protocol fees route directly to an immutable treasury address
            during settlement; member funds and insurance pools cannot be swept by any admin key.
          </p>
        </div>

        {/* Live Contract & Proof Links */}
        <div className="card-panel space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-white">Verified Onchain Contracts</h2>
            <span className="font-mono text-xs text-slate-400">
              {NETWORK_LABEL} {ACTIVE_CHAIN_ID}
            </span>
          </div>

          <div className="space-y-2.5 font-mono text-xs">
            <div className="flex flex-col justify-between gap-1 rounded-lg bg-obsidian p-2.5 sm:flex-row sm:items-center">
              <span className="text-slate-400">{TOKEN_SYMBOL} (6 dec)</span>
              {CONTRACTS.usdt0 ? (
                <a
                  href={explorerAddressUrl(CONTRACTS.usdt0)}
                  target="_blank"
                  rel="noreferrer"
                  className="truncate text-emerald-400 hover:underline"
                >
                  {CONTRACTS.usdt0}
                </a>
              ) : (
                <span className="text-amber-400">Pending testnet deployment</span>
              )}
            </div>
            <div className="flex flex-col justify-between gap-1 rounded-lg bg-obsidian p-2.5 sm:flex-row sm:items-center">
              <span className="text-slate-400">ML-DSA-65 Precompile</span>
              <span className="truncate text-slate-200">{ML_DSA_65_PRECOMPILE}</span>
            </div>
            <div className="flex flex-col justify-between gap-1 rounded-lg bg-obsidian p-2.5 sm:flex-row sm:items-center">
              <span className="text-slate-400">SLH-DSA-128s Precompile</span>
              <span className="truncate text-slate-200">{SLH_DSA_128S_PRECOMPILE}</span>
            </div>
            <div className="flex flex-col justify-between gap-1 rounded-lg bg-obsidian p-2.5 sm:flex-row sm:items-center">
              <span className="text-slate-400">PQKeyRegistry</span>
              {CONTRACTS.pqRegistry ? (
                <a
                  href={explorerAddressUrl(CONTRACTS.pqRegistry)}
                  target="_blank"
                  rel="noreferrer"
                  className="truncate text-emerald-400 hover:underline"
                >
                  {CONTRACTS.pqRegistry}
                </a>
              ) : (
                <span className="text-amber-400">
                  Pending {IS_TESTNET ? "testnet" : "mainnet"} deployment
                </span>
              )}
            </div>
            <div className="flex flex-col justify-between gap-1 rounded-lg bg-obsidian p-2.5 sm:flex-row sm:items-center">
              <span className="text-slate-400">AjoSafeCore</span>
              {CONTRACTS.ajoCore ? (
                <a
                  href={explorerAddressUrl(CONTRACTS.ajoCore)}
                  target="_blank"
                  rel="noreferrer"
                  className="truncate text-emerald-400 hover:underline"
                >
                  {CONTRACTS.ajoCore}
                </a>
              ) : (
                <span className="text-amber-400">
                  Pending {IS_TESTNET ? "testnet" : "mainnet"} deployment
                </span>
              )}
            </div>
            <div className="flex flex-col justify-between gap-1 rounded-lg bg-obsidian p-2.5 sm:flex-row sm:items-center">
              <span className="text-slate-400">AjoCreditSBT</span>
              {CONTRACTS.creditSBT ? (
                <a
                  href={explorerAddressUrl(CONTRACTS.creditSBT)}
                  target="_blank"
                  rel="noreferrer"
                  className="truncate text-emerald-400 hover:underline"
                >
                  {CONTRACTS.creditSBT}
                </a>
              ) : (
                <span className="text-amber-400">
                  Pending {IS_TESTNET ? "testnet" : "mainnet"} deployment
                </span>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Honest Limits */}
      <section className="rounded-xl border border-amber-900/60 bg-amber-950/20 p-5">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-amber-300">
          Honest Prototype Limits
        </h2>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-slate-300">
          <li>
            This is a hackathon prototype with prototype contribution caps (0.01 to 100 USD₮0 per
            round) and has not undergone a third-party smart contract security audit.
          </li>
          <li>
            Your ML-DSA-65 private key never leaves your browser. Backing up your encrypted{" "}
            <span className="font-mono text-xs">.pqkey.json</span> file and passphrase is your
            responsibility—nobody can recover a lost PQ key or bypass payout verification.
          </li>
          <li>
            Standard EVM RPC does not expose wallet creation timestamps without an external indexer,
            so wallet maturity is scored transparently from live transaction count, OKB balance,
            USD₮0 balance, and PQ Shield registration.
          </li>
        </ul>
        <div className="mt-4">
          <Link
            href="/passport"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-400 hover:underline"
          >
            Inspect your Credit Passport &amp; Proof Cards <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </section>
    </div>
  );
}

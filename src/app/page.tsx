import Link from "next/link";
import {
  Activity,
  ArrowRight,
  ClipboardCheck,
  Columns2,
  Lock,
  MessageSquareWarning,
  QrCode,
  Radio,
  ShieldCheck,
  FileSpreadsheet,
} from "lucide-react";
import { Badge, Button, Card, CardContent } from "@/components/ui/primitives";
import { isDemoMode } from "@/lib/supabase/config";

export default function HomePage() {
  const demo = isDemoMode();

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Header */}
      <header className="border-b border-slate-200 bg-white sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-md bg-teal-700 text-white flex items-center justify-center">
              <Activity className="h-5 w-5" />
            </div>
            <div>
              <div className="text-base font-bold tracking-tight text-slate-900">
                BillLive
              </div>
              <div className="text-[11px] text-slate-500 -mt-1">
                No surprise at discharge.
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {demo && <Badge variant="amber" className="hidden sm:inline-flex">DEMO Environment</Badge>}
            <Link href="/verify">
              <Button variant="outline" size="sm">
                <QrCode className="h-3.5 w-3.5" />
                QR Access
              </Button>
            </Link>
            {demo && (
              <Link href="/demo">
                <Button variant="ghost" size="sm" className="hidden sm:inline-flex">
                  <Columns2 className="h-3.5 w-3.5" />
                  Side-by-Side
                </Button>
              </Link>
            )}
            <Link href="/login">
              <Button size="sm">
                Sign In
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </Link>
          </div>
        </div>
      </header>

      {/* Hero */}
      <main className="flex-1">
        <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-14 pb-16 lg:pt-20 lg:pb-20">
          <div className="max-w-3xl">
            <Badge variant="teal" className="mb-4">
              Real-Time Hospital Billing Transparency
            </Badge>
            <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-slate-900 leading-[1.12]">
              Every hospital charge visible in real time.{" "}
              <span className="text-teal-700">No surprise at discharge.</span>
            </h1>
            <p className="mt-5 text-base sm:text-lg text-slate-600 leading-relaxed max-w-2xl">
              BillLive gives hospitalized patients and authorized family members live, itemized visibility into their running bill, lets them question questionable charges, acknowledge costly procedure estimates, and verify every correction in an append-only ledger.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/login">
                <Button size="lg">
                  Open BillLive Portal
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
              <Link href="/verify">
                <Button variant="outline" size="lg">
                  <QrCode className="h-4 w-4" />
                  Verify QR Token
                </Button>
              </Link>
              {demo && (
                <Link href="/demo">
                  <Button variant="outline" size="lg">
                    <Columns2 className="h-4 w-4" />
                    Side-by-Side Demo
                  </Button>
                </Link>
              )}
            </div>
            <p className="mt-4 text-xs text-slate-500">
              No public sign-up. Hospital administrators provision staff and billing accounts. Patients are registered at admission with a mobile number and verified via OTP (simulated in demo mode).
            </p>
          </div>

          {/* Core Guarantees Grid */}
          <div className="mt-14 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            <Card>
              <CardContent className="p-6 space-y-2.5">
                <div className="h-9 w-9 rounded-md bg-teal-50 text-teal-700 flex items-center justify-center">
                  <FileSpreadsheet className="h-5 w-5" />
                </div>
                <h2 className="text-base font-semibold text-slate-900">
                  Insert-Only Financial Ledger
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Posted charges cannot be updated or deleted by any app role. Corrections create linked reversal or adjustment rows with a mandatory reason. One charge can be reversed only once.
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-6 space-y-2.5">
                <div className="h-9 w-9 rounded-md bg-teal-50 text-teal-700 flex items-center justify-center">
                  <Radio className="h-5 w-5" />
                </div>
                <h2 className="text-base font-semibold text-slate-900">
                  Real-Time Sync & Reconnect Safety
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  New charges, reversals, queries, and approvals appear instantly via Supabase Realtime and re-fetch authoritative database rows after reconnecting. Idempotency keys block double clicks.
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-6 space-y-2.5">
                <div className="h-9 w-9 rounded-md bg-teal-50 text-teal-700 flex items-center justify-center">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <h2 className="text-base font-semibold text-slate-900">
                  PostgreSQL RLS & Integer Paise
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Row-level security guarantees patient A can never read patient B&apos;s bill. Server RPCs snapshot prices from the catalogue in integer paise — never browser floats.
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-6 space-y-2.5">
                <div className="h-9 w-9 rounded-md bg-teal-50 text-teal-700 flex items-center justify-center">
                  <ClipboardCheck className="h-5 w-5" />
                </div>
                <h2 className="text-base font-semibold text-slate-900">
                  Procedure Cost Acknowledgement
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Costly procedures cannot be billed until the patient acknowledges the estimate — or staff records a mandatory emergency override with identity, reason, and timestamp.
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-6 space-y-2.5">
                <div className="h-9 w-9 rounded-md bg-teal-50 text-teal-700 flex items-center justify-center">
                  <MessageSquareWarning className="h-5 w-5" />
                </div>
                <h2 className="text-base font-semibold text-slate-900">
                  Structured Dispute Resolution
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Patients can question any charge without erasing it. Every billing desk response, status change, and linked reversal stays permanently in the conversation history.
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-6 space-y-2.5">
                <div className="h-9 w-9 rounded-md bg-teal-50 text-teal-700 flex items-center justify-center">
                  <Lock className="h-5 w-5" />
                </div>
                <h2 className="text-base font-semibold text-slate-900">
                  Role-Isolated Operations
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Four strict roles: <code className="text-xs bg-slate-100 px-1 rounded">admin</code>,{" "}
                  <code className="text-xs bg-slate-100 px-1 rounded">staff</code> (own department only),{" "}
                  <code className="text-xs bg-slate-100 px-1 rounded">billing</code>, and{" "}
                  <code className="text-xs bg-slate-100 px-1 rounded">patient</code>. Users cannot change their own role.
                </p>
              </CardContent>
            </Card>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white py-6">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <div>BillLive — Real-Time Hospital Billing Transparency (Non-AI Core)</div>
          <div>All demonstration data, OTP verification, and insurance limits are synthetic.</div>
        </div>
      </footer>
    </div>
  );
}

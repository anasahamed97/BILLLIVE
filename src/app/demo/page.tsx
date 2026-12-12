import Link from "next/link";
import { ArrowLeft, Columns2, ShieldCheck, ExternalLink } from "lucide-react";
import { Badge, Button, Card, CardContent } from "@/components/ui/primitives";
import { isDemoMode, isSupabaseConfigured } from "@/lib/supabase/config";
import { SetupNotice } from "@/components/SetupNotice";

export default function SideBySideDemoPage() {
  const configured = isSupabaseConfigured();
  const demo = isDemoMode();

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="h-14 border-b border-slate-200 bg-white px-4 lg:px-6 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <Link href="/" className="text-xs font-medium text-slate-600 hover:text-slate-900 inline-flex items-center gap-1">
            <ArrowLeft className="h-3.5 w-3.5" />
            Home
          </Link>
          <span className="text-slate-300">|</span>
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Columns2 className="h-4 w-4 text-teal-700" />
            BillLive Side-by-Side Live Demo
          </div>
          {demo && <Badge variant="amber">Synthetic Data · Simulated OTP</Badge>}
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <ShieldCheck className="h-4 w-4 text-emerald-700" />
          Real Supabase Auth + RLS (two independent sessions)
        </div>
      </header>

      <main className="flex-1 p-4 space-y-4">
        {!configured && <SetupNotice context="Side-by-side live demo requires Supabase" />}

        <div className="rounded-md border border-teal-200 bg-teal-50/70 px-4 py-2.5 text-xs text-teal-950">
          <strong>How to run the live 2-second Realtime demo without bypassing security:</strong>{" "}
          Sign in as <strong>Billing Desk</strong> (<code className="font-mono">billing@demo.billlive.in</code>) in the left pane (or normal window) and as <strong>Patient A</strong> (<code className="font-mono">+919820011001</code> via Simulated OTP) in the right pane using an incognito/separate browser profile so both hold real, isolated Supabase Auth cookies.
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 min-h-[72vh]">
          <Card className="flex flex-col overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-900 text-white flex items-center justify-between text-xs">
              <span className="font-semibold">Left Pane — Staff / Billing Desk</span>
              <Link href="/billing/dashboard" target="_blank" className="inline-flex items-center gap-1 text-teal-300 hover:text-teal-200">
                Pop out <ExternalLink className="h-3 w-3" />
              </Link>
            </div>
            <CardContent className="p-0 flex-1 min-h-[540px]">
              <iframe src="/login" title="Staff / Billing Session" className="w-full h-full min-h-[540px] border-0" />
            </CardContent>
          </Card>

          <Card className="flex flex-col overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 bg-teal-800 text-white flex items-center justify-between text-xs">
              <span className="font-semibold">Right Pane — Patient Live Bill (Mobile View)</span>
              <Link href="/patient/dashboard" target="_blank" className="inline-flex items-center gap-1 text-teal-100 hover:text-white">
                Pop out <ExternalLink className="h-3 w-3" />
              </Link>
            </div>
            <CardContent className="p-0 flex-1 min-h-[540px]">
              <iframe src="/patient/dashboard" title="Patient Live Session" className="w-full h-full min-h-[540px] border-0" />
            </CardContent>
          </Card>
        </div>

        <div className="flex flex-wrap gap-2 justify-center text-xs text-slate-600">
          <Link href="/login">
            <Button size="sm" variant="outline">Open Full Login Page</Button>
          </Link>
          <Link href="/verify">
            <Button size="sm" variant="outline">Test QR Token Verification</Button>
          </Link>
        </div>
      </main>
    </div>
  );
}

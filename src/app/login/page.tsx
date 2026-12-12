"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Activity, ArrowLeft, KeyRound, Mail, Smartphone, ShieldCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured, isDemoMode } from "@/lib/supabase/config";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Label } from "@/components/ui/primitives";
import { SetupNotice } from "@/components/SetupNotice";

type LoginTab = "hospital" | "patient";

export default function LoginPage() {
  const router = useRouter();
  const configured = isSupabaseConfigured();
  const demo = isDemoMode();

  const [tab, setTab] = useState<LoginTab>("hospital");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [phone, setPhone] = useState("+919820011001");
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [simulatedCode, setSimulatedCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleHospitalLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const supabase = createClient();
      const { data, error: signInErr } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (signInErr) throw signInErr;

      const { data: profile, error: profErr } = await supabase
        .from("profiles")
        .select("role, active")
        .eq("id", data.user.id)
        .maybeSingle();

      if (profErr || !profile || !profile.active) {
        await supabase.auth.signOut();
        throw new Error("Account is inactive or not assigned a valid hospital role.");
      }

      const routeMap: Record<string, string> = {
        admin: "/admin/dashboard",
        billing: "/billing/dashboard",
        staff: "/staff/dashboard",
        patient: "/patient/dashboard",
      };
      router.push(routeMap[profile.role] || "/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign in failed.");
    } finally {
      setLoading(false);
    }
  }

  async function handleRequestOtp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSimulatedCode(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/patient/request-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to request OTP.");
      setOtpSent(true);
      if (data.simulated_otp) setSimulatedCode(data.simulated_otp);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send simulated OTP.");
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/patient/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, otp }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "OTP verification failed.");
      router.push(data.redirectTo || "/patient/dashboard");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-md space-y-5">
        <div className="flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to BillLive
          </Link>
          {demo && <Badge variant="amber">DEMO Mode</Badge>}
        </div>

        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-md bg-teal-700 text-white flex items-center justify-center">
            <Activity className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              Sign in to BillLive
            </h1>
            <p className="text-xs text-slate-500">
              No public sign-up. Authorized accounts only.
            </p>
          </div>
        </div>

        {!configured && <SetupNotice context="Authentication requires Supabase" />}

        <Card>
          <CardHeader className="pb-2">
            <div className="grid grid-cols-2 rounded-md bg-slate-100 p-1 gap-1">
              <button
                type="button"
                onClick={() => {
                  setTab("hospital");
                  setError(null);
                }}
                className={`rounded px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  tab === "hospital"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Staff / Billing / Admin
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab("patient");
                  setError(null);
                }}
                className={`rounded px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  tab === "patient"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Patient (OTP)
              </button>
            </div>
            <CardTitle className="pt-3 flex items-center gap-2">
              {tab === "hospital" ? (
                <>
                  <Mail className="h-4 w-4 text-teal-700" />
                  Hospital Email Sign In
                </>
              ) : (
                <>
                  <Smartphone className="h-4 w-4 text-teal-700" />
                  Patient Phone Verification
                </>
              )}
            </CardTitle>
          </CardHeader>

          <CardContent className="space-y-4">
            {error && (
              <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {error}
              </div>
            )}

            {tab === "hospital" ? (
              <form onSubmit={handleHospitalLogin} className="space-y-4">
                <div>
                  <Label htmlFor="email">Hospital Email</Label>
                  <Input
                    id="email"
                    type="email"
                    placeholder="billing@demo.billlive.in"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="password">Password</Label>
                  <Input
                    id="password"
                    type="password"
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                </div>
                <Button type="submit" className="w-full" disabled={loading || !configured}>
                  {loading ? "Signing in…" : "Sign In"}
                </Button>
              </form>
            ) : (
              <div className="space-y-4">
                <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 flex items-start gap-2">
                  <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
                  <span>
                    <strong>Simulated OTP (DEMO):</strong> No real SMS is sent. After requesting a code, the one-time demo verification code is shown on screen to complete a real Supabase login session.
                  </span>
                </div>

                {!otpSent ? (
                  <form onSubmit={handleRequestOtp} className="space-y-4">
                    <div>
                      <Label htmlFor="phone">Registered Admission Mobile Number</Label>
                      <Input
                        id="phone"
                        type="tel"
                        placeholder="+919820011001"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        required
                      />
                    </div>
                    <Button type="submit" className="w-full" disabled={loading || !configured}>
                      {loading ? "Generating simulated OTP…" : "Request Verification Code"}
                    </Button>
                  </form>
                ) : (
                  <form onSubmit={handleVerifyOtp} className="space-y-4">
                    {simulatedCode && (
                      <div className="rounded-md border border-teal-200 bg-teal-50 p-3 text-center">
                        <div className="text-[11px] font-medium text-teal-800 uppercase tracking-wider">
                          Simulated Demo OTP
                        </div>
                        <div className="mt-1 text-2xl font-bold tracking-[0.25em] text-teal-900 tabular-nums">
                          {simulatedCode}
                        </div>
                      </div>
                    )}
                    <div>
                      <Label htmlFor="otp">6-Digit Verification Code</Label>
                      <Input
                        id="otp"
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        placeholder="Enter 6-digit code"
                        value={otp}
                        onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
                        required
                      />
                    </div>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          setOtpSent(false);
                          setOtp("");
                          setSimulatedCode(null);
                        }}
                      >
                        Change
                      </Button>
                      <Button type="submit" className="flex-1" disabled={loading || otp.length !== 6}>
                        <KeyRound className="h-4 w-4" />
                        {loading ? "Verifying…" : "Verify & Open Bill"}
                      </Button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        {demo && (
          <Card className="bg-slate-900 text-slate-100 border-slate-800">
            <CardContent className="p-4 text-[11px] space-y-1.5">
              <div className="font-semibold text-teal-300 uppercase tracking-wider">
                Synthetic Demo Accounts (after seed-demo.mjs)
              </div>
              <div className="grid grid-cols-1 gap-1 font-mono text-slate-300">
                <div>Admin: admin@demo.billlive.in / BillLive#Admin2026</div>
                <div>Billing: billing@demo.billlive.in / BillLive#Bill2026</div>
                <div>Diag Staff: staff.diag@demo.billlive.in / BillLive#Staff2026</div>
                <div>Card Staff: staff.card@demo.billlive.in / BillLive#Staff2026</div>
                <div>Patient A: +919820011001 (Aarav Kulkarni · OTP)</div>
                <div>Patient B: +919820011002 (Priya Deshmukh · OTP)</div>
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}

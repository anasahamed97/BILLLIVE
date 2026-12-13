"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Activity, ArrowLeft, KeyRound, Mail } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { Button, Card, CardContent, CardHeader, Input, Label } from "@/components/ui/primitives";
import { SetupNotice } from "@/components/SetupNotice";

type LoginTab = "hospital" | "patient";

export default function LoginPage() {
  const router = useRouter();
  const configured = isSupabaseConfigured();

  const [tab, setTab] = useState<LoginTab>("hospital");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [patientEmail, setPatientEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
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
      if (signInErr) throw new Error("Invalid hospital email or password.");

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
    setInfoMessage(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/patient/request-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: patientEmail }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Unable to send verification code.");
      setOtpSent(true);
      setInfoMessage(data.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send verification code.");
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
        body: JSON.stringify({ email: patientEmail, otp }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Verification failed.");
      router.push(data.redirectTo || "/patient/dashboard");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-md space-y-5">
        <div className="flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to BillLive
          </Link>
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
                Patient (Email OTP)
              </button>
            </div>
            <h2 className="text-sm font-semibold tracking-tight text-slate-900 pt-3 flex items-center gap-2">
              <Mail className="h-4 w-4 text-teal-700" />
              {tab === "hospital" ? "Hospital Email Sign In" : "Patient Email Verification"}
            </h2>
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
                    placeholder="staff@hospital.org"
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
                <p className="text-xs text-slate-600">
                  Enter the email address registered at admission. We will send an 8-digit one-time verification code to your inbox.
                </p>

                {!otpSent ? (
                  <form onSubmit={handleRequestOtp} className="space-y-4">
                    <div>
                      <Label htmlFor="patientEmail">Registered Patient Email</Label>
                      <Input
                        id="patientEmail"
                        type="email"
                        placeholder="patient@example.com"
                        value={patientEmail}
                        onChange={(e) => setPatientEmail(e.target.value)}
                        required
                      />
                    </div>
                    <Button type="submit" className="w-full" disabled={loading || !configured}>
                      {loading ? "Sending verification code…" : "Send 8-Digit Code"}
                    </Button>
                  </form>
                ) : (
                  <form onSubmit={handleVerifyOtp} className="space-y-4">
                    {infoMessage && (
                      <div className="rounded-md border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-900">
                        {infoMessage}
                      </div>
                    )}
                    <div>
                      <Label htmlFor="otp">8-Digit Verification Code</Label>
                      <Input
                        id="otp"
                        type="text"
                        inputMode="numeric"
                        maxLength={8}
                        placeholder="Enter 8-digit code"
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
                          setInfoMessage(null);
                        }}
                      >
                        Change
                      </Button>
                      <Button type="submit" className="flex-1" disabled={loading || otp.length !== 8}>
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
      </div>
    </main>
  );
}

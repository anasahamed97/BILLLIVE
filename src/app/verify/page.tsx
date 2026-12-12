"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, KeyRound, QrCode, ShieldCheck } from "lucide-react";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Label } from "@/components/ui/primitives";

function VerifyContent() {
  const router = useRouter();
  const params = useSearchParams();
  const initialToken = params.get("t") || "";

  const [qrToken, setQrToken] = useState(initialToken);
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [simulatedCode, setSimulatedCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function requestOtp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/patient/request-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, qrToken: qrToken.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Verification request failed.");
      setOtpSent(true);
      if (data.simulated_otp) setSimulatedCode(data.simulated_otp);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to verify QR token.");
    } finally {
      setLoading(false);
    }
  }

  async function verifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/patient/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, otp, qrToken: qrToken.trim() }),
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
          <Link href="/" className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900">
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to BillLive
          </Link>
          <Badge variant="amber">Simulated OTP (DEMO)</Badge>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <QrCode className="h-5 w-5 text-teal-700" />
              Secure QR Bill Access
            </CardTitle>
            <p className="text-xs text-slate-500">
              QR codes contain only a random, expiring token — zero patient or billing data. Complete OTP verification to start an authenticated session.
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            {error && (
              <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {error}
              </div>
            )}

            {!otpSent ? (
              <form onSubmit={requestOtp} className="space-y-4">
                <div>
                  <Label htmlFor="qrToken">QR Access Token</Label>
                  <Input
                    id="qrToken"
                    placeholder="Paste random token from QR code"
                    value={qrToken}
                    onChange={(e) => setQrToken(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="phone">Registered Mobile Number</Label>
                  <Input
                    id="phone"
                    type="tel"
                    placeholder="+919820011001"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    required
                  />
                </div>
                <Button type="submit" className="w-full" disabled={loading}>
                  {loading ? "Checking token…" : "Validate Token & Send Simulated OTP"}
                </Button>
              </form>
            ) : (
              <form onSubmit={verifyOtp} className="space-y-4">
                <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900 flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-amber-700 shrink-0" />
                  DEMO: Simulated verification code (no SMS delivered).
                </div>
                {simulatedCode && (
                  <div className="rounded-md border border-teal-200 bg-teal-50 p-3 text-center">
                    <div className="text-[11px] font-medium text-teal-800 uppercase">
                      Simulated OTP
                    </div>
                    <div className="mt-1 text-2xl font-bold tracking-[0.25em] text-teal-900 tabular-nums">
                      {simulatedCode}
                    </div>
                  </div>
                )}
                <div>
                  <Label htmlFor="otp">Enter 6-Digit Code</Label>
                  <Input
                    id="otp"
                    maxLength={6}
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
                    required
                  />
                </div>
                <Button type="submit" className="w-full" disabled={loading || otp.length !== 6}>
                  <KeyRound className="h-4 w-4" />
                  {loading ? "Signing in…" : "Open My Live Bill"}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function VerifyPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-500">Loading verifier…</div>}>
      <VerifyContent />
    </Suspense>
  );
}

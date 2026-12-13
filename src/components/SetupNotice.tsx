import { AlertTriangle, Terminal } from "lucide-react";
import { Card, CardContent } from "@/components/ui/primitives";

export function SetupNotice({ context }: { context?: string }) {
  return (
    <Card className="border-amber-200 bg-amber-50/70">
      <CardContent className="p-5 flex gap-3.5 items-start">
        <AlertTriangle className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
        <div className="space-y-2 text-sm text-amber-950">
          <p className="font-semibold">
            Supabase connection not configured yet{context ? ` — ${context}` : ""}
          </p>
          <p className="text-amber-900/90 leading-relaxed">
            Copy <code className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-mono">.env.example</code> to{" "}
            <code className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-mono">.env.local</code>, add your Supabase project URL, anon key, server-only service role key, and{" "}
            <code className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-mono">BILLLIVE_TOKEN_SECRET</code>, then run the SQL migrations in{" "}
            <code className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-mono">supabase/migrations/</code>.
          </p>
          <div className="rounded-md bg-slate-900 text-slate-100 p-3 text-xs font-mono flex items-start gap-2">
            <Terminal className="h-3.5 w-3.5 text-teal-400 shrink-0 mt-0.5" />
            <div>
              <div>cp .env.example .env.local</div>
              <div>node --env-file=.env.local scripts/create-hospital.mjs</div>
              <div>npm run dev</div>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

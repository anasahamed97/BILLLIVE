import Link from "next/link";
import { Button } from "@/components/ui/primitives";

export default function NotFound() {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center px-4 text-center space-y-4">
      <div className="text-4xl font-bold text-slate-900">404</div>
      <h1 className="text-lg font-semibold text-slate-800">Page not found</h1>
      <p className="text-sm text-slate-500 max-w-sm">
        The requested BillLive route does not exist or you may not have permission to access it.
      </p>
      <Link href="/">
        <Button size="sm">Return to BillLive</Button>
      </Link>
    </div>
  );
}

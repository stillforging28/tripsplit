"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle, RefreshCw, Home } from "lucide-react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("TripSplit caught runtime error:", error);
  }, [error]);

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-[#fffbf5]">
      <div className="nb-card p-6 max-w-md w-full text-center space-y-4">
        <div className="w-12 h-12 mx-auto rounded-full bg-rose-100 border-2 border-slate-900 flex items-center justify-center">
          <AlertTriangle className="w-6 h-6 text-rose-600" />
        </div>
        <div className="space-y-1">
          <h2 className="text-xl font-black">Quick Pit Stop! 🛠️</h2>
          <p className="text-xs font-semibold text-slate-600">
            Something hiccupped on the network, but your trip data is 100% safe.
          </p>
        </div>
        <div className="flex items-center justify-center gap-2 pt-1">
          <button
            onClick={() => reset()}
            className="nb-btn bg-[#ff6b35] text-white px-4 py-2 text-xs inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Try Again
          </button>
          <Link
            href="/"
            className="nb-btn bg-white text-slate-900 px-4 py-2 text-xs inline-flex items-center gap-1.5"
          >
            <Home className="w-3.5 h-3.5" /> Home
          </Link>
        </div>
      </div>
    </div>
  );
}
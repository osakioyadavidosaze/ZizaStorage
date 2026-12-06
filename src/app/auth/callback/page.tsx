"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/utils/supabase/client";

export default function AuthCallbackPage() {
  const router = useRouter();
  const [message, setMessage] = useState("Confirming your account…");

  useEffect(() => {
    let active = true;

    async function finishAuthentication() {
      const supabase = createClient();
      const { data, error } = await supabase.auth.getSession();

      if (!active) return;
      if (error) {
        setMessage(`We couldn't finish signing in: ${error.message}`);
        return;
      }

      if (data.session) {
        router.replace("/dashboard/");
        return;
      }

      setMessage("No active session was found. Please sign in to continue.");
      router.replace("/login/");
    }

    void finishAuthentication();
    return () => {
      active = false;
    };
  }, [router]);

  return (
    <main className="grid min-h-screen place-items-center px-6 text-center">
      <p role="status" className="max-w-md text-sm text-slate-400">{message}</p>
      <Link href="/login/" className="mt-4 text-sm font-medium text-violet-300 hover:text-violet-200">
        Back to sign in
      </Link>
    </main>
  );
}

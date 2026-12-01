"use client";

import { useState } from "react";
import { Check, LoaderCircle, Sparkles, X } from "lucide-react";
import { createClient } from "@/utils/supabase/client";

const PAYSTACK_PUBLIC_KEY = "pk_live_00739a786949d26ae21d52a34cc729c6da82c801";

declare global {
  interface Window {
    PaystackPop?: {
      setup: (options: {
        key: string;
        email: string;
        amount: number;
        currency: string;
        ref: string;
        metadata: {
          custom_fields: Array<{
            display_name: string;
            variable_name: string;
            value: string;
          }>;
        };
        callback: (response: { reference: string }) => void;
        onClose: () => void;
      }) => { openIframe: () => void };
    };
  }
}

type UpgradeProModalProps = {
  email: string;
  onClose: () => void;
  onSuccess: () => void | Promise<void>;
};

const plans = [
  { id: "monthly", name: "Ziza Pro Monthly", price: 2500, detail: "₦2,500 / month" },
  { id: "lifetime", name: "Ziza Pro Lifetime", price: 10000, detail: "₦10,000 once" },
] as const;

function loadPaystackScript() {
  if (window.PaystackPop) return Promise.resolve();

  return new Promise<void>((resolve, reject) => {
    const source = "https://js.paystack.co/v2/inline.js";
    let script = document.querySelector<HTMLScriptElement>(`script[src="${source}"]`);
    if (!script) {
      script = document.createElement("script");
      script.src = source;
      script.async = true;
      document.head.appendChild(script);
    }

    script.addEventListener("load", () => resolve(), { once: true });
    script.addEventListener("error", () => reject(new Error("Paystack could not be loaded. Check your connection and try again.")), { once: true });
  });
}

export function UpgradeProModal({ email, onClose, onSuccess }: UpgradeProModalProps) {
  const [selectedPlan, setSelectedPlan] = useState<(typeof plans)[number]["id"]>("monthly");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  async function startPayment() {
    const plan = plans.find((item) => item.id === selectedPlan);
    if (!plan || !email || busy) return;

    setBusy(true);
    setErrorMessage("");
    try {
      await loadPaystackScript();
      if (!window.PaystackPop) throw new Error("Paystack checkout did not initialize.");

      window.PaystackPop.setup({
        key: PAYSTACK_PUBLIC_KEY,
        email,
        amount: plan.price * 100,
        currency: "NGN",
        ref: `zizavault-${plan.id}-${crypto.randomUUID()}`,
        metadata: {
          custom_fields: [{
            display_name: "Ziza Vault plan",
            variable_name: "ziza_vault_plan",
            value: plan.id,
          }],
        },
        callback: async ({ reference }) => {
          try {
            const { error } = await createClient().functions.invoke("verify-paystack", {
              body: { reference, plan: plan.id },
            });
            if (error) throw new Error(error.message);
            await onSuccess();
            onClose();
          } catch (error) {
            setErrorMessage(
              error instanceof Error
                ? `Payment verification failed: ${error.message}`
                : "Payment verification failed. Contact support before trying again.",
            );
            setBusy(false);
          }
        },
        onClose: () => setBusy(false),
      }).openIframe();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Could not start Paystack checkout.");
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[70] grid place-items-center bg-black/70 p-4 backdrop-blur-md"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="upgrade-title"
        className="w-full max-w-lg rounded-3xl border border-white/10 bg-[#151322] p-6 text-white shadow-2xl sm:p-8"
      >
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-violet-500/15 text-violet-300">
              <Sparkles className="h-5 w-5" />
            </span>
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-violet-300">More room to keep it all</p>
              <h2 id="upgrade-title" className="mt-1 text-2xl font-semibold">Upgrade to Ziza Pro</h2>
            </div>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close upgrade dialog" className="rounded-xl p-2 text-white/50 hover:bg-white/10 hover:text-white disabled:opacity-40">
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="mt-4 text-sm leading-6 text-white/55">Unlock 10 GB of storage across Ziza Vault and ZizaApp.</p>
        <div className="mt-6 space-y-3">
          {plans.map((plan) => (
            <button
              key={plan.id}
              type="button"
              onClick={() => setSelectedPlan(plan.id)}
              className={`flex w-full items-center justify-between rounded-2xl border p-4 text-left transition ${
                selectedPlan === plan.id ? "border-violet-400 bg-violet-500/10" : "border-white/10 bg-white/[0.03] hover:border-white/20"
              }`}
            >
              <span>
                <span className="block font-semibold">{plan.name}</span>
                <span className="mt-1 block text-sm text-white/50">{plan.detail}</span>
              </span>
              <span className={`grid h-6 w-6 place-items-center rounded-full border ${selectedPlan === plan.id ? "border-violet-400 bg-violet-500 text-white" : "border-white/20 text-transparent"}`}>
                <Check className="h-4 w-4" />
              </span>
            </button>
          ))}
        </div>

        {errorMessage && <p role="alert" className="mt-4 rounded-xl border border-rose-400/20 bg-rose-400/10 px-4 py-3 text-sm text-rose-200">{errorMessage}</p>}

        <button
          type="button"
          onClick={() => void startPayment()}
          disabled={busy || !email}
          className="mt-6 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-violet-400 px-5 text-sm font-bold text-[#151322] transition hover:bg-violet-300 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          {busy ? "Opening secure checkout…" : "Continue to secure payment"}
        </button>
        <p className="mt-4 text-center text-xs text-white/35">Payments are securely processed by Paystack.</p>
      </section>
    </div>
  );
}

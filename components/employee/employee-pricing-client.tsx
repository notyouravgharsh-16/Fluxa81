"use client";

import React, { useState, useTransition } from "react";
import {
  Tag,
  RotateCcw,
  Save,
  CheckCircle2,
  AlertCircle,
  Coins,
  IndianRupee,
  Sparkles,
  DollarSign,
  Info,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CURRENCY_OPTIONS, getCurrencySymbol } from "@/lib/format";
import { updatePricingAction, resetPricingAction } from "@/app/employee/pricing/actions";

interface EmployeePricingClientProps {
  initialPricing: {
    bwPrice: number;
    colorPrice: number;
    currency: string;
  };
}

export function EmployeePricingClient({ initialPricing }: EmployeePricingClientProps) {
  const [bwPrice, setBwPrice] = useState<string>(initialPricing.bwPrice.toString());
  const [colorPrice, setColorPrice] = useState<string>(initialPricing.colorPrice.toString());
  const [currency, setCurrency] = useState<string>(initialPricing.currency);

  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const activeSymbol = getCurrencySymbol(currency);

  const bwNum = parseFloat(bwPrice);
  const colorNum = parseFloat(colorPrice);

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const parsedBw = parseFloat(bwPrice);
    const parsedColor = parseFloat(colorPrice);

    if (isNaN(parsedBw) || parsedBw <= 0) {
      setError("Black & White price per page must be greater than 0.");
      return;
    }

    if (isNaN(parsedColor) || parsedColor <= 0) {
      setError("Color price per page must be greater than 0.");
      return;
    }

    startTransition(async () => {
      const res = await updatePricingAction({
        bwPrice: parsedBw,
        colorPrice: parsedColor,
        currency,
      });

      if (res.success) {
        setSuccess(res.message || "Pricing settings saved successfully!");
        if (res.pricing) {
          setBwPrice(res.pricing.bwPrice.toString());
          setColorPrice(res.pricing.colorPrice.toString());
          setCurrency(res.pricing.currency);
        }
      } else {
        setError(res.error || "Failed to update pricing settings.");
      }
    });
  }

  function handleReset() {
    setError(null);
    setSuccess(null);

    startTransition(async () => {
      const res = await resetPricingAction();
      if (res.success && res.pricing) {
        setBwPrice(res.pricing.bwPrice.toString());
        setColorPrice(res.pricing.colorPrice.toString());
        setCurrency(res.pricing.currency);
        setSuccess("Pricing reset to default values (B&W: ₹2, Color: ₹10, Currency: INR).");
      } else {
        setError(res.error || "Failed to reset pricing.");
      }
    });
  }

  return (
    <div className="space-y-8 max-w-5xl mx-auto">
      {/* Top Header Card */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-6 rounded-3xl bg-white/[0.03] border border-white/10 relative overflow-hidden">
        <div className="absolute top-0 right-0 p-8 opacity-5 pointer-events-none">
          <Coins className="size-32 text-accent-cyan" />
        </div>
        <div className="space-y-1 relative z-10">
          <div className="flex items-center gap-2">
            <Tag className="size-5 text-accent-cyan" />
            <h2 className="text-xl font-black tracking-wide text-white uppercase">Pricing Management</h2>
          </div>
          <p className="text-xs text-slate-400">
            Configure organization-specific page printing rates and operational currency. New print jobs will automatically use these rates.
          </p>
        </div>
        <div className="flex items-center gap-2 relative z-10">
          <Button
            type="button"

            variant="outline"
            onClick={handleReset}
            disabled={isPending}
            className="rounded-2xl border-white/10 hover:border-danger/40 hover:bg-danger/10 text-slate-300 hover:text-white text-xs font-bold gap-2 px-4 py-2"
          >
            <RotateCcw className="size-3.5" />
            Reset to Default
          </Button>
        </div>
      </div>

      {/* Alert Messages */}
      {error && (
        <div className="flex items-center gap-3 p-4 rounded-2xl bg-danger/10 border border-danger/30 text-danger text-xs font-semibold animate-fade-in">
          <AlertCircle className="size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div className="flex items-center gap-3 p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-semibold animate-fade-in">
          <CheckCircle2 className="size-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      <div className="grid gap-8 lg:grid-cols-[1.2fr_0.8fr]">
        {/* Left: Pricing Form */}
        <form onSubmit={handleSave} className="space-y-6">
          <div className="p-6 rounded-3xl bg-white/[0.02] border border-white/10 space-y-6">
            <h3 className="text-sm font-bold text-white uppercase tracking-wider border-b border-white/10 pb-3 flex items-center gap-2">
              <Coins className="size-4 text-accent-cyan" />
              Page Rates & Currency Settings
            </h3>

            {/* Currency Selector */}
            <div className="space-y-2">
              <label className="text-xs font-semibold text-slate-300 uppercase tracking-wider block">
                Default Currency <span className="text-accent-cyan">*</span>
              </label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="w-full h-12 rounded-2xl border border-white/15 bg-black/50 text-white text-sm px-4 focus:outline-none focus:border-accent-cyan transition-colors"
              >
                {CURRENCY_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code} className="bg-[#0e0e15] text-white">
                    {opt.label}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-slate-400">
                All prices across customer portal, invoices, and queue reports will display in this currency.
              </p>
            </div>

            {/* Black & White Price */}
            <div className="space-y-2">
              <label className="text-xs font-semibold text-slate-300 uppercase tracking-wider block">
                Black & White Price (per page) <span className="text-accent-cyan">*</span>
              </label>
              <div className="relative">
                <div className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 font-mono text-sm">
                  {activeSymbol}
                </div>
                <Input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={bwPrice}
                  onChange={(e) => setBwPrice(e.target.value)}
                  placeholder="2.00"
                  className="pl-10 h-12 rounded-2xl border-white/15 bg-black/50 text-white text-sm focus:border-accent-cyan"
                  required
                />
              </div>
              <p className="text-[11px] text-slate-400">
                Rate charged per single page printed in monochrome / black & white.
              </p>
            </div>

            {/* Color Price */}
            <div className="space-y-2">
              <label className="text-xs font-semibold text-slate-300 uppercase tracking-wider block">
                Color Price (per page) <span className="text-accent-cyan">*</span>
              </label>
              <div className="relative">
                <div className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 font-mono text-sm">
                  {activeSymbol}
                </div>
                <Input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={colorPrice}
                  onChange={(e) => setColorPrice(e.target.value)}
                  placeholder="10.00"
                  className="pl-10 h-12 rounded-2xl border-white/15 bg-black/50 text-white text-sm focus:border-accent-cyan"
                  required
                />
              </div>
              <p className="text-[11px] text-slate-400">
                Rate charged per single page printed in full color.
              </p>
            </div>

            {/* Action Buttons */}
            <div className="pt-4 border-t border-white/10 flex items-center justify-end gap-3">
              <Button
                type="submit"
                disabled={isPending}
                className="rounded-2xl bg-accent-cyan hover:bg-accent-cyan/80 text-black font-bold text-xs px-6 py-3 transition-all shadow-[0_0_20px_rgba(0,255,255,0.2)] gap-2"
              >
                <Save className="size-4" />
                {isPending ? "Saving..." : "Save Pricing Settings"}
              </Button>
            </div>
          </div>
        </form>

        {/* Right: Live Preview Card */}
        <div className="space-y-6">
          <div className="p-6 rounded-3xl bg-gradient-to-br from-white/[0.03] to-white/[0.01] border border-white/10 space-y-6">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-2">
                <Sparkles className="size-4 text-accent-cyan" />
                Live Pricing Preview
              </span>
              <span className="text-[10px] font-mono text-accent-cyan bg-accent-cyan/10 px-2.5 py-0.5 rounded-full">
                {currency}
              </span>
            </div>

            <p className="text-xs text-slate-400">
              Sample calculation preview for a 10-page document (1 copy):
            </p>

            <div className="space-y-3 font-mono text-xs">
              <div className="p-4 rounded-2xl bg-black/40 border border-white/10 space-y-2">
                <div className="flex justify-between items-center text-slate-300 font-sans font-semibold">
                  <span>10 Pages (Black & White)</span>
                  <span className="text-accent-cyan">
                    {!isNaN(bwNum) && bwNum > 0 ? `${activeSymbol}${(bwNum * 10).toFixed(2)}` : "—"}
                  </span>
                </div>
                <div className="text-[10px] text-slate-400">
                  Calculation: 10 pgs × 1 copy × {activeSymbol}
                  {!isNaN(bwNum) ? bwNum.toFixed(2) : "0"}
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-black/40 border border-white/10 space-y-2">
                <div className="flex justify-between items-center text-slate-300 font-sans font-semibold">
                  <span>10 Pages (Full Color)</span>
                  <span className="text-accent-cyan">
                    {!isNaN(colorNum) && colorNum > 0 ? `${activeSymbol}${(colorNum * 10).toFixed(2)}` : "—"}
                  </span>
                </div>
                <div className="text-[10px] text-slate-400">
                  Calculation: 10 pgs × 1 copy × {activeSymbol}
                  {!isNaN(colorNum) ? colorNum.toFixed(2) : "0"}
                </div>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-accent-cyan/5 border border-accent-cyan/20 space-y-2 text-xs">
              <div className="flex items-start gap-2 text-accent-cyan font-semibold">
                <Info className="size-4 shrink-0 mt-0.5" />
                <span>Existing Print Jobs Intact</span>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Existing print jobs will retain their original calculated price. Only newly submitted print jobs will automatically reflect these updated rates.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

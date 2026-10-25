"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { updateGlobalWhatsappNumber } from "@/app/developer/whatsapp/actions";
import { Loader2, Phone, Building2, CheckCircle2, AlertCircle } from "lucide-react";
import { useRouter } from "next/navigation";

export function DeveloperWhatsappClient({
  initialGlobalNumber,
  orgSettings,
}: {
  initialGlobalNumber: string | null;
  orgSettings: any[];
}) {
  const [globalNumber, setGlobalNumber] = useState(initialGlobalNumber || "");
  const [isLoading, setIsLoading] = useState(false);
  const [message, setMessage] = useState<{ text: string; isError: boolean } | null>(null);
  const router = useRouter();

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setMessage(null);
    try {
      await updateGlobalWhatsappNumber(globalNumber);
      setMessage({ text: "Global WhatsApp number updated successfully!", isError: false });
      router.refresh();
    } catch (err: any) {
      setMessage({ text: "Error updating number: " + err.message, isError: true });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl sm:text-2xl font-black text-foreground uppercase tracking-tight flex items-center gap-2.5">
          <Phone className="size-5 text-accent-cyan" />
          WhatsApp Platform Settings
        </h1>
        <p className="text-xs text-muted-foreground">
          Manage the global fallback WhatsApp dispatch number and view organization-specific overrides.
        </p>
      </div>

      <div className="rounded-2xl border border-white/[0.06] bg-surface/70 p-4 sm:p-6 shadow-2xl">
        <div className="flex items-center gap-2 mb-3 pb-3 border-b border-white/[0.04]">
          <Phone className="size-4 text-accent-cyan" />
          <h2 className="text-sm font-bold text-foreground uppercase tracking-wider">Global Platform Dispatch</h2>
        </div>
        
        <form onSubmit={handleSave} className="space-y-4">
          <div className="space-y-1.5 max-w-md">
            <label className="text-[10px] font-bold text-accent-cyan uppercase tracking-wider block">
              Default Forwarding Number
            </label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground font-mono text-xs">+</span>
              <Input
                value={globalNumber}
                onChange={(e) => setGlobalNumber(e.target.value)}
                placeholder="919999999999"
                className="pl-8 font-mono"
              />
            </div>
            <p className="text-[10px] text-muted-foreground">
              Fallback number if a specific organization has not assigned custom shop contact info.
            </p>
          </div>
          
          <Button
            type="submit"
            disabled={isLoading}
            className="text-xs h-10 px-6"
          >
            {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save Platform Number"}
          </Button>
          
          {message && (
            <div className={`flex items-center gap-2 text-xs font-semibold p-3 rounded-xl border ${
              message.isError 
                ? "bg-danger/10 border-danger/20 text-danger" 
                : "bg-success/10 border-success/20 text-success"
            }`}>
              {message.isError ? <AlertCircle className="size-4 shrink-0" /> : <CheckCircle2 className="size-4 shrink-0" />}
              <span>{message.text}</span>
            </div>
          )}
        </form>
      </div>

      <div className="rounded-2xl border border-white/[0.06] bg-surface/70 p-4 sm:p-6 shadow-2xl">
        <div className="flex items-center gap-2 mb-4 pb-3 border-b border-white/[0.04]">
          <Building2 className="size-4 text-accent-cyan" />
          <h2 className="text-sm font-bold text-foreground uppercase tracking-wider">Active Tenant Overrides</h2>
        </div>
        
        {orgSettings.length === 0 ? (
          <div className="text-center py-10 border border-dashed border-white/[0.06] rounded-xl bg-white/[0.01]">
            <p className="text-xs text-muted-foreground italic">No organizations have custom WhatsApp configurations yet.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {orgSettings.map((setting) => (
              <div key={setting.id} className="bg-surface-elevated/70 p-4 rounded-xl border border-white/[0.06] hover:border-accent-cyan/30 transition-all duration-200">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="size-9 rounded-xl bg-accent-cyan/10 flex items-center justify-center text-accent-cyan border border-accent-cyan/20 shrink-0">
                      <Building2 className="size-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-foreground truncate">
                        {setting.organization?.name || "Unknown"}
                      </p>
                      <p className="text-[9px] text-muted-foreground font-mono uppercase tracking-tight truncate">
                        ORG_{setting.organizationId.slice(0, 8)}
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="flex items-center gap-1 justify-end text-accent-cyan">
                      <Phone className="size-3" />
                      <p className="text-xs font-mono font-bold">+{setting.supportPhone}</p>
                    </div>
                    <span className="text-[8px] font-bold text-success uppercase tracking-wider mt-0.5 inline-block">Active Override</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

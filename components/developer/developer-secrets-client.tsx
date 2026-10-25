"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { upsertSecret, deleteSecret } from "@/app/developer/secrets/actions";
import { Loader2, KeyRound, Trash2, Plus, Eye, EyeOff, ShieldAlert } from "lucide-react";
import { useRouter } from "next/navigation";

export function DeveloperSecretsClient({ 
  initialSettings,
  systemSecrets = [] 
}: { 
  initialSettings: any[];
  systemSecrets?: any[];
}) {
  const [newKey, setNewKey] = useState("");
  const [newValue, setNewValue] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [visibleKeys, setVisibleKeys] = useState<Record<string, boolean>>({});
  const router = useRouter();

  const allSecrets = [
    ...systemSecrets.map(s => ({ ...s, id: `system-${s.key}` })),
    ...initialSettings.map(s => ({ ...s, isSystem: false }))
  ].sort((a, b) => a.key.localeCompare(b.key));

  const handleUpsert = async (key: string, value: string) => {
    if (!key || !value) return;
    setIsLoading(true);
    try {
      await upsertSecret(key, value);
      if (key === newKey) {
        setNewKey("");
        setNewValue("");
      }
      router.refresh();
    } finally {
      setIsLoading(false);
    }
  };

  const handleDelete = async (key: string) => {
    if (!confirm(`Are you sure you want to delete the secret "${key}"?`)) return;
    setIsLoading(true);
    try {
      await deleteSecret(key);
      router.refresh();
    } finally {
      setIsLoading(false);
    }
  };

  const toggleVisibility = (key: string) => {
    setVisibleKeys(prev => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl sm:text-2xl font-black text-foreground uppercase tracking-tight flex items-center gap-2.5">
          <KeyRound className="size-5 text-accent-cyan" />
          Platform Secrets Manager
        </h1>
        <p className="text-xs text-muted-foreground">
          Manage database configuration records and system environment credentials.
        </p>
      </div>

      {/* Warning Notice */}
      <div className="rounded-xl border border-warning/30 bg-warning/5 p-4 flex items-start gap-3">
        <ShieldAlert className="size-5 text-warning shrink-0 mt-0.5" />
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-warning">Security Protocol</h3>
          <p className="text-xs text-warning/80 mt-1 leading-relaxed">
            Secrets are loaded dynamically via <code className="font-mono bg-black/40 px-1 py-0.5 rounded text-[11px]">prisma.platformSettings</code>. Never commit runtime keys to repository source control.
          </p>
        </div>
      </div>

      {/* Add New Secret Form */}
      <div className="rounded-2xl border border-white/[0.06] bg-surface/70 p-4 sm:p-5 shadow-2xl">
        <h2 className="text-xs font-bold text-foreground uppercase tracking-wider mb-4 flex items-center gap-2">
          <Plus className="size-4 text-accent-cyan" />
          Register New Secret
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-end">
          <div className="space-y-1.5">
            <label className="text-[10px] font-bold text-accent-cyan uppercase tracking-wider">Secret Key</label>
            <Input 
              placeholder="e.g. STRIPE_SECRET_KEY"
              value={newKey}
              onChange={(e) => setNewKey(e.target.value)}
              className="font-mono text-xs"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-[10px] font-bold text-accent-cyan uppercase tracking-wider">Secret Value</label>
            <Input 
              type="password"
              placeholder="••••••••••••••••"
              value={newValue}
              onChange={(e) => setNewValue(e.target.value)}
              className="font-mono text-xs"
            />
          </div>
          <Button 
            onClick={() => handleUpsert(newKey, newValue)}
            disabled={isLoading || !newKey || !newValue}
            className="text-xs h-10"
          >
            {isLoading ? <Loader2 className="size-4 animate-spin" /> : "Save Secret"}
          </Button>
        </div>
      </div>

      {/* Configured Secrets */}
      <div className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
            Configured Records ({allSecrets.length})
          </h2>
        </div>

        <div className="grid grid-cols-1 gap-2.5">
          {allSecrets.map((setting) => (
            <div 
              key={setting.id} 
              className={`rounded-xl p-3.5 sm:p-4 border transition-all ${
                setting.isSystem 
                  ? 'bg-surface-elevated/70 border-accent-cyan/20' 
                  : 'bg-surface/70 border-white/[0.06] hover:border-white/[0.12]'
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1">
                    <KeyRound className={`size-3.5 ${setting.isSystem ? 'text-accent-cyan' : 'text-muted-foreground'}`} />
                    <span className="text-xs font-bold text-foreground uppercase tracking-wider font-mono truncate">{setting.key}</span>
                    {setting.isSystem && (
                      <span className="text-[8px] font-bold bg-accent-cyan/15 text-accent-cyan px-1.5 py-0.5 rounded border border-accent-cyan/30 uppercase tracking-tight">
                        SYSTEM ENV
                      </span>
                    )}
                  </div>
                  <div className="font-mono text-xs text-muted-foreground truncate">
                    {visibleKeys[setting.key] 
                      ? (typeof setting.value === "string" ? setting.value : JSON.stringify(setting.value)) 
                      : "••••••••••••••••••••••••"}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 self-end sm:self-center shrink-0">
                  <Button 
                    variant="ghost" 
                    size="sm" 
                    onClick={() => toggleVisibility(setting.key)}
                    className="size-8 p-0 rounded-lg text-muted-foreground hover:text-foreground"
                    aria-label={visibleKeys[setting.key] ? "Hide secret" : "Show secret"}
                  >
                    {visibleKeys[setting.key] ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </Button>
                  {!setting.isSystem && (
                    <Button 
                      variant="ghost" 
                      size="sm" 
                      onClick={() => handleDelete(setting.key)}
                      className="size-8 p-0 rounded-lg text-muted-foreground hover:text-danger hover:bg-danger/10"
                      aria-label="Delete secret"
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  )}
                </div>
              </div>
            </div>
          ))}

          {allSecrets.length === 0 && (
            <div className="text-center py-16 rounded-2xl border border-dashed border-white/[0.06] bg-surface/30">
              <p className="text-muted-foreground italic text-xs">No secrets configured yet.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

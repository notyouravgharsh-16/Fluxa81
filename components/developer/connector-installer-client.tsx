"use client";

import { useState, useEffect } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
 
import { Loader2, CheckCircle2, AlertCircle, Save, HardDrive } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

export function ConnectorInstallerClient() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [successMessage, setSuccessMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  
  const [downloadUrl, setDownloadUrl] = useState("");
  const [version, setVersion] = useState("1.0.0");
  const [fileSize, setFileSize] = useState("");
  const [releaseNotes, setReleaseNotes] = useState("");
  const [sha256, setSha256] = useState("");

  useEffect(() => {
    fetch("/api/developer/connector-installer")
      .then((res) => res.json())
      .then((data) => {
        if (data && !data.error) {
          setDownloadUrl(data.downloadUrl || "");
          setVersion(data.version || "1.0.0");
          setFileSize(data.fileSize || "");
          setReleaseNotes(data.releaseNotes || "");
          setSha256(data.sha256 || "");
        }
      })
      .catch((err) => console.error("Error loading installer", err))
      .finally(() => setLoading(false));
  }, []);

  const handleSave = async () => {
    setSaving(true);
    setSuccessMessage("");
    setErrorMessage("");

    try {
      const res = await fetch("/api/developer/connector-installer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          downloadUrl,
          version,
          fileSize,
          releaseNotes,
          sha256
        })
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to save installer configuration");
      }

      setSuccessMessage("Installer configuration updated successfully. Employee and Organization portals will now use this link.");
    } catch (err: any) {
      setErrorMessage(err.message);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="size-8 animate-spin text-accent-cyan" />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-3">
          <HardDrive className="size-8 text-accent-cyan" />
          <h1 className="text-3xl font-black tracking-tight">Desktop Connector</h1>
        </div>
        <p className="text-sm text-muted-foreground max-w-2xl">
          Manage the central configuration for the FLUXA8 Desktop Connector installer. This information is used by the Employee and Organization portals when users click "Download Installer".
        </p>
      </div>

      <Card className="border-white/5 bg-white/[0.02]">
        <CardHeader>
          <CardTitle>Installer Configuration</CardTitle>
          <CardDescription>Provide the download URL and metadata for the current production release.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <AnimatePresence>
            {successMessage && (
              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                <div className="mb-4 flex items-center gap-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 p-4 text-emerald-400">
                  <CheckCircle2 className="size-5 shrink-0" />
                  <p className="text-sm font-bold">{successMessage}</p>
                </div>
              </motion.div>
            )}
            {errorMessage && (
              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                <div className="mb-4 flex items-center gap-3 rounded-lg bg-red-500/10 border border-red-500/20 p-4 text-red-400">
                  <AlertCircle className="size-5 shrink-0" />
                  <p className="text-sm font-bold">{errorMessage}</p>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <div className="space-y-2">
            <label className="text-sm font-medium block" htmlFor="downloadUrl">Installer Download URL <span className="text-red-400">*</span></label>
            <Input 
              id="downloadUrl" 
              placeholder="https://example.com/FLUXA8-Desktop-Connector-Setup.exe" 
              value={downloadUrl}
              onChange={(e) => setDownloadUrl(e.target.value)}
              className="bg-black/40 font-mono text-sm"
            />
            <p className="text-[10px] text-muted-foreground uppercase tracking-widest font-bold">Must be a valid HTTPS URL. (e.g. GitHub Actions artifact link)</p>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-sm font-medium block" htmlFor="version">Version</label>
              <Input 
                id="version" 
                placeholder="1.0.0" 
                value={version}
                onChange={(e) => setVersion(e.target.value)}
                className="bg-black/40"
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium block" htmlFor="fileSize">File Size (Optional)</label>
              <Input 
                id="fileSize" 
                placeholder="79.0 MB" 
                value={fileSize}
                onChange={(e) => setFileSize(e.target.value)}
                className="bg-black/40"
              />
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium block" htmlFor="sha256">SHA-256 Checksum (Optional)</label>
            <Input 
              id="sha256" 
              placeholder="a1b2c3d4..." 
              value={sha256}
              onChange={(e) => setSha256(e.target.value)}
              className="bg-black/40 font-mono text-xs"
            />
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium block" htmlFor="releaseNotes">Release Notes (Optional)</label>
            <Input 
              id="releaseNotes" 
              placeholder="Production Release: Windows Print Spooler integration..." 
              value={releaseNotes}
              onChange={(e) => setReleaseNotes(e.target.value)}
              className="bg-black/40"
            />
          </div>
        </CardContent>
        <div className="bg-black/20 pt-6">
          <Button 
            onClick={handleSave} 
            disabled={saving || !downloadUrl} 
            className="w-full sm:w-auto bg-accent-cyan text-black hover:bg-accent-cyan/90 font-bold uppercase tracking-wider"
          >
            {saving ? <Loader2 className="size-4 mr-2 animate-spin" /> : <Save className="size-4 mr-2" />}
            Publish Installer Link
          </Button>
        </div>
      </Card>
    </div>
  );
}

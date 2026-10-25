import { notFound } from "next/navigation";
import { prisma } from "@/database/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ArrowLeft, Activity, Shield, Terminal, Clock, AlertCircle } from "lucide-react";
import Link from "next/link";

export default async function TracePage({ params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;

  const job = await prisma.printJob.findUnique({
    where: { id: jobId },
    include: {
      events: {
        orderBy: { createdAt: "asc" },
      },
      organization: true,
      printer: true,
    },
  });

  if (!job) notFound();

  return (
    <div className="min-h-screen bg-slate-950 text-slate-200 p-8 font-sans">
      <div className="max-w-5xl mx-auto space-y-8">
        <header className="flex items-center justify-between">
          <div className="space-y-1">
            <Link href="/" className="text-sm text-slate-400 hover:text-white flex items-center gap-2 mb-4">
              <ArrowLeft className="size-4" /> Back to App
            </Link>
            <h1 className="text-3xl font-bold tracking-tight text-white flex items-center gap-3">
              <Shield className="size-8 text-cyan-400" />
              Production Trace: {job.id.substring(0, 8)}
            </h1>
            <p className="text-slate-400">Shared Correlation ID: <code className="bg-slate-900 px-2 py-0.5 rounded text-cyan-300">{job.id}</code></p>
          </div>
          <div className="text-right space-y-1">
            <div className="text-xs font-mono text-slate-500 uppercase">Current Status</div>
            <div className="px-3 py-1 rounded-full bg-cyan-500/10 border border-cyan-500/20 text-cyan-400 font-bold text-sm">
              {job.status}
            </div>
          </div>
        </header>

        <div className="grid gap-6 md:grid-cols-3">
          <Card className="bg-slate-900 border-slate-800">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-slate-400 flex items-center gap-2">
                <Activity className="size-4" /> Print Attempt ID
              </CardTitle>
            </CardHeader>
            <CardContent>
              <code className="text-xs text-cyan-200 break-all">{job.currentPrintAttemptId || "N/A"}</code>
            </CardContent>
          </Card>
          <Card className="bg-slate-900 border-slate-800">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-slate-400 flex items-center gap-2">
                <Terminal className="size-4" /> Spooler Job ID
              </CardTitle>
            </CardHeader>
            <CardContent>
              <code className="text-xs text-cyan-200">{job.lastSpoolerJobId || "N/A"}</code>
            </CardContent>
          </Card>
          <Card className="bg-slate-900 border-slate-800">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-slate-400 flex items-center gap-2">
                <Clock className="size-4" /> Created At
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-sm font-medium text-white">{new Date(job.createdAt).toLocaleString()}</div>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <Terminal className="size-5 text-cyan-400" />
            Lifecycle Correlation Log
          </h2>
          
          <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
            <table className="w-full text-left text-sm border-collapse">
              <thead>
                <tr className="bg-slate-950 border-b border-slate-800">
                  <th className="px-4 py-3 font-semibold text-slate-400 w-48">Timestamp</th>
                  <th className="px-4 py-3 font-semibold text-slate-400 w-40">Event / Status</th>
                  <th className="px-4 py-3 font-semibold text-slate-400">Context & Diagnostics</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {job.events.map((event) => {
                  const meta = event.metadata as any || {};
                  const eventType = meta.eventType || (event.fromStatus ? `STATUS_CHANGE` : `INITIAL_STATE`);
                  
                  return (
                    <tr key={event.id} className="hover:bg-slate-800/50 transition-colors">
                      <td className="px-4 py-4 font-mono text-[11px] text-slate-500 align-top">
                        {new Date(event.createdAt).toISOString()}
                      </td>
                      <td className="px-4 py-4 align-top">
                        <div className="flex flex-col gap-1">
                          <span className="font-bold text-cyan-400 text-xs tracking-wider uppercase">
                            {eventType}
                          </span>
                          <span className="text-[10px] text-slate-500 font-medium italic">
                            to: {event.toStatus}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-4 space-y-2">
                        {event.note && <p className="text-slate-300 text-xs">{event.note}</p>}
                        {Object.keys(meta).length > 0 && (
                          <div className="bg-black/40 rounded p-2 border border-slate-700/50">
                            <pre className="text-[10px] text-cyan-300 font-mono overflow-auto max-h-40">
                              {JSON.stringify(meta, null, 2)}
                            </pre>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {job.status === "FAILED" && (
          <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-6 flex items-start gap-4">
            <AlertCircle className="size-6 text-red-400 shrink-0 mt-1" />
            <div className="space-y-2">
              <h3 className="text-lg font-bold text-white">Failure Diagnostic</h3>
              <p className="text-sm text-red-300">
                The job failed during the production pipeline. Check the last event in the correlation log above for the specific <code>errorStage</code> and <code>errorCode</code>.
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

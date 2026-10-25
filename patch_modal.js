const fs = require('fs');
const file = 'components/customer/customer-dashboard-client.tsx';
let content = fs.readFileSync(file, 'utf8');

// The block to replace: from {stagedFiles.length > 0 && showSettings && (
// to the closing </AnimatePresence> around line 1714

const startStr = "{stagedFiles.length > 0 && showSettings && (";
const endStr = "      {/* 4. RECENT JOBS TRACKING SECTION */}";

const startIndex = content.indexOf(startStr);
const endIndex = content.indexOf(endStr);

if (startIndex === -1 || endIndex === -1) {
    console.error("Could not find start or end block.");
    process.exit(1);
}

const replacement = `{stagedFiles.length > 0 && showSettings && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/90 backdrop-blur-xl p-4 sm:p-6 overflow-y-auto"
          >
            <motion.div
              initial={{ scale: 0.95, y: 30, opacity: 0 }}
              animate={{ scale: 1, y: 0, opacity: 1 }}
              exit={{ scale: 0.95, y: 30, opacity: 0 }}
              transition={{ type: "spring", stiffness: 300, damping: 25 }}
              className="relative w-full max-w-6xl bg-[#020617] border border-accent-cyan/30 rounded-[32px] p-8 shadow-[0_0_60px_-15px_rgba(6,182,212,0.3)] flex flex-col lg:flex-row gap-8 max-h-[90vh] overflow-y-auto custom-scrollbar"
            >
              {/* Close Button */}
              <button
                type="button"
                onClick={clearStagedFiles}
                className="absolute top-6 right-6 p-2.5 text-white/50 hover:text-white hover:bg-white/10 rounded-full transition-all cursor-pointer z-10"
              >
                <X className="size-6" />
              </button>

              {/* Left Column: Preview Gallery */}
              <div className="flex-1 w-full lg:w-7/12">
                <PdfPreviewGallery
                  files={stagedFiles}
                  onDeleteFile={(id) => setStagedFiles((prev) => prev.filter((f) => f.id !== id))}
                  onReplaceFile={(e) => handleFileUpload(e.target.files)}
                  activeFileIndex={activeFileIndex}
                  onSelectFile={setActiveFileIndex}
                />
              </div>

              {/* Right Column: Print Customizations */}
              <div className="flex-1 w-full lg:w-5/12 rounded-[24px] border border-white/10 bg-[#0F172A]/80 backdrop-blur-sm p-6 space-y-7 h-fit relative overflow-hidden">
                <div className="absolute top-0 right-0 p-8 opacity-5 pointer-events-none">
                  <Sparkles className="size-32 text-accent-cyan" />
                </div>
                
                <div className="flex items-center gap-3 border-b border-white/10 pb-4 relative z-10">
                  <div className="p-2 rounded-xl bg-gradient-to-br from-accent-cyan/20 to-accent-magenta/20 border border-white/5">
                    <Sparkles className="size-5 text-accent-cyan" />
                  </div>
                  <h3 className="text-xl font-black tracking-wide text-transparent bg-clip-text bg-gradient-to-r from-white to-white/70">Print Customizations</h3>
                </div>

                <form onSubmit={handlePlaceOrder} className="space-y-6 relative z-10">
                  {/* Form Job Title */}
                  <div className="space-y-2">
                    <label className="text-[10px] font-bold text-accent-cyan uppercase tracking-widest font-mono block">
                      Order Display Name
                    </label>
                    <Input
                      name="title"
                      placeholder="e.g. Presentation Final"
                      required
                      value={orderName}
                      onChange={(e) => setOrderName(e.target.value)}
                      className="rounded-xl border-white/10 bg-black/40 text-white text-sm h-12 px-4 placeholder:text-white/20 focus:border-accent-cyan/50 focus:ring-1 focus:ring-accent-cyan/50 transition-all font-medium"
                    />
                  </div>

                  {/* Black & White vs Color Premium Selector */}
                  <div className="space-y-2">
                    <label className="text-[10px] font-bold text-accent-cyan uppercase tracking-widest font-mono block">
                      Color Mode Preference
                    </label>
                    <div className="grid grid-cols-2 gap-4">
                      <button
                        type="button"
                        onClick={() => setColorMode(false)}
                        className={\`group flex flex-col items-center justify-center p-4 rounded-xl border transition-all duration-300 \${
                          !colorMode
                            ? "border-accent-cyan bg-accent-cyan/15 text-white shadow-[0_0_20px_rgba(6,182,212,0.15)] transform scale-[1.02]"
                            : "border-white/5 bg-black/30 text-white/50 hover:border-white/15 hover:text-white hover:bg-black/50"
                        }\`}
                      >
                        <span className="text-sm font-bold tracking-wide">Black & White</span>
                        <span className={\`text-[11px] mt-1 font-mono \${!colorMode ? 'text-accent-cyan/80' : 'text-white/30 group-hover:text-white/50'}\`}>₹2 per copy</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setColorMode(true)}
                        className={\`group flex flex-col items-center justify-center p-4 rounded-xl border transition-all duration-300 \${
                          colorMode
                            ? "border-accent-magenta bg-accent-magenta/15 text-white shadow-[0_0_20px_rgba(217,70,239,0.15)] transform scale-[1.02]"
                            : "border-white/5 bg-black/30 text-white/50 hover:border-white/15 hover:text-white hover:bg-black/50"
                        }\`}
                      >
                        <span className="text-sm font-bold tracking-wide">Vibrant Color</span>
                        <span className={\`text-[11px] mt-1 font-mono \${colorMode ? 'text-accent-magenta/80' : 'text-white/30 group-hover:text-white/50'}\`}>₹10 per copy</span>
                      </button>
                    </div>
                  </div>

                  {/* Copies Stepper & Range Slider */}
                  <div className="space-y-3 bg-black/20 p-4 rounded-xl border border-white/5">
                    <div className="flex items-center justify-between">
                      <label className="text-[10px] font-bold text-accent-cyan uppercase tracking-widest font-mono">
                        Number of Copies
                      </label>
                      <span className="text-sm font-black text-white bg-accent-cyan/20 border border-accent-cyan/30 px-3 py-1 rounded-lg">
                        {copies} {copies === 1 ? 'Copy' : 'Copies'}
                      </span>
                    </div>
                    <div className="flex items-center gap-4">
                      <button
                        type="button"
                        onClick={() => setCopies((c) => Math.max(1, c - 1))}
                        className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#1E293B] text-white hover:bg-[#1E293B]/80 hover:border-white/20 transition-all text-xl font-bold shadow-sm"
                      >
                        -
                      </button>
                      <input
                        type="range"
                        min={1}
                        max={50}
                        value={copies}
                        onChange={(e) => setCopies(Number(e.target.value))}
                        className="w-full h-2 bg-[#1E293B] rounded-full appearance-none cursor-pointer outline-none [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:size-5 [&::-webkit-slider-thumb]:bg-accent-cyan [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:shadow-[0_0_10px_rgba(6,182,212,0.6)] hover:[&::-webkit-slider-thumb]:scale-110 transition-all"
                        style={{
                          background: \`linear-gradient(to right, #06b6d4 0%, #06b6d4 \${(copies - 1) / 49 * 100}%, #1E293B \${(copies - 1) / 49 * 100}%, #1E293B 100%)\`
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => setCopies((c) => Math.min(50, c + 1))}
                        className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#1E293B] text-white hover:bg-[#1E293B]/80 hover:border-white/20 transition-all text-xl font-bold shadow-sm"
                      >
                        +
                      </button>
                    </div>
                  </div>

                  {/* Advanced Properties Grid */}
                  <div className="grid gap-5 grid-cols-2">
                    {/* Paper Size */}
                    <div className="space-y-2">
                      <label className="text-[9px] font-bold text-white/50 uppercase tracking-widest font-mono block">
                        Paper Size
                      </label>
                      <div className="relative">
                        <select
                          value={paperSize}
                          onChange={(e) => setPaperSize(e.target.value)}
                          className="w-full h-11 bg-black/40 border border-white/10 text-white text-sm rounded-xl px-3 outline-none focus:border-accent-cyan/50 focus:ring-1 focus:ring-accent-cyan/50 appearance-none cursor-pointer transition-all"
                        >
                          <option value="A4" className="bg-[#0F172A]">A4 Standard</option>
                          <option value="Letter" className="bg-[#0F172A]">Letter Size</option>
                          <option value="Legal" className="bg-[#0F172A]">Legal Size</option>
                        </select>
                        <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 size-4 text-white/40 pointer-events-none" />
                      </div>
                    </div>

                    {/* Print Sides */}
                    <div className="space-y-2">
                      <label className="text-[9px] font-bold text-white/50 uppercase tracking-widest font-mono block">
                        Print Sides
                      </label>
                      <div className="relative">
                        <select
                          value={duplexMode ? "double" : "single"}
                          onChange={(e) => setDuplexMode(e.target.value === "double")}
                          className="w-full h-11 bg-black/40 border border-white/10 text-white text-sm rounded-xl px-3 outline-none focus:border-accent-cyan/50 focus:ring-1 focus:ring-accent-cyan/50 appearance-none cursor-pointer transition-all"
                        >
                          <option value="double" className="bg-[#0F172A]">Double-Sided</option>
                          <option value="single" className="bg-[#0F172A]">Single-Sided</option>
                        </select>
                        <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 size-4 text-white/40 pointer-events-none" />
                      </div>
                    </div>

                    {/* Orientation */}
                    <div className="space-y-2">
                      <label className="text-[9px] font-bold text-white/50 uppercase tracking-widest font-mono block">
                        Orientation
                      </label>
                      <div className="relative">
                        <select
                          value={orientation}
                          onChange={(e) => setOrientation(e.target.value as any)}
                          className="w-full h-11 bg-black/40 border border-white/10 text-white text-sm rounded-xl px-3 outline-none focus:border-accent-cyan/50 focus:ring-1 focus:ring-accent-cyan/50 appearance-none cursor-pointer transition-all"
                        >
                          <option value="portrait" className="bg-[#0F172A]">Portrait</option>
                          <option value="landscape" className="bg-[#0F172A]">Landscape</option>
                        </select>
                        <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 size-4 text-white/40 pointer-events-none" />
                      </div>
                    </div>

                    {/* Page Range */}
                    <div className="space-y-2">
                      <label className="text-[9px] font-bold text-white/50 uppercase tracking-widest font-mono block">
                        Page Range
                      </label>
                      <Input
                        placeholder="All (e.g. 1-3, 5)"
                        value={pageRange}
                        onChange={(e) => setPageRange(e.target.value)}
                        className="w-full h-11 rounded-xl border border-white/10 bg-black/40 text-white text-sm px-3 placeholder:text-white/20 focus:border-accent-cyan/50 focus:ring-1 focus:ring-accent-cyan/50 transition-all font-medium"
                      />
                    </div>
                  </div>

                  {/* Special Instructions */}
                  <div className="space-y-2">
                    <label className="text-[9px] font-bold text-white/50 uppercase tracking-widest font-mono block">
                      Special Instructions
                    </label>
                    <Textarea
                      placeholder="Binding requests, special margin offsets..."
                      value={specialInstructions}
                      onChange={(e) => setSpecialInstructions(e.target.value)}
                      className="rounded-xl border border-white/10 bg-black/40 text-white text-sm px-4 py-3 placeholder:text-white/20 min-h-[70px] resize-none focus:border-accent-cyan/50 focus:ring-1 focus:ring-accent-cyan/50 transition-all font-medium"
                    />
                  </div>

                  {/* LIVE BILL RECEIPT */}
                  <div className="relative overflow-hidden rounded-2xl border border-[#22C55E]/30 bg-gradient-to-br from-[#0F172A] to-[#020617] p-5 space-y-4 shadow-[0_0_20px_rgba(34,197,94,0.05)]">
                    <div className="flex items-center justify-between border-b border-white/5 pb-3">
                      <span className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground font-mono">
                        Live Pricing
                      </span>
                      <span className="flex items-center gap-1.5 text-[10px] text-[#22C55E] font-mono bg-[#22C55E]/10 px-2.5 py-1 rounded-full font-bold">
                        <div className="size-1.5 rounded-full bg-[#22C55E] animate-pulse" />
                        Calculating
                      </span>
                    </div>

                    <div className="space-y-2 font-mono text-xs text-white/70">
                      <div className="flex justify-between items-center">
                        <span>Print Mode:</span>
                        <span className="text-white font-medium">
                          {colorMode
                            ? \`Color (\${formatPrice(10, orgSettings)}/pg)\`
                            : \`B/W (\${formatPrice(2, orgSettings)}/pg)\`}
                        </span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span>Configuration:</span>
                        <span className="text-white font-medium">{totalPages} pg × {copies} {copies === 1 ? 'copy' : 'copies'}</span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span>Subtotal:</span>
                        <span className="text-white font-medium">
                          {formatPrice(activeSubtotal, orgSettings)}
                        </span>
                      </div>
                      <div className="border-t border-dashed border-white/10 mt-3 pt-3 flex justify-between items-end text-sm font-sans">
                        <span className="font-bold text-white/80">Grand Total:</span>
                        <span className="text-3xl font-black text-[#22C55E] tracking-tight leading-none">
                          {formatPrice(grandTotalCost, orgSettings)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* SUBMISSION FORM ACTION BUTTON */}
                  <Button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full h-14 rounded-xl bg-[#22C55E] text-black text-sm font-black uppercase tracking-widest hover:bg-[#22C55E]/90 hover:scale-[1.02] shadow-[0_0_30px_rgba(34,197,94,0.3)] transition-all duration-300 flex items-center justify-center gap-2.5 disabled:opacity-50 disabled:hover:scale-100 disabled:shadow-none"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="size-5 animate-spin text-black" />
                        <span>Processing Order...</span>
                      </>
                    ) : (
                      <>
                        <span>Submit Print Order</span>
                        <ArrowRight className="size-5 stroke-[3]" />
                      </>
                    )}
                  </Button>
                </form>
              </div>
            </motion.div>
          </motion.div>
        )}
`;

const newContent = content.substring(0, startIndex) + replacement + "\n" + content.substring(endIndex);
fs.writeFileSync(file, newContent);
console.log('Patched modal in customer-dashboard-client.tsx');

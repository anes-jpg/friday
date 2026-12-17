import React, { useState, useMemo, useCallback } from "react";
import {
  Search,
  Trash2,
  AlertTriangle,
  X,
  Database,
  Calendar,
  Sparkles,
  CheckCircle2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { Fact } from "@/lib/types";

export interface MemoryPanelProps {
  facts: Fact[];
  onDeleteFact: (id: string) => Promise<void> | void;
  onBulkClearFacts: () => Promise<void> | void;
  onSearchQueryChange?: (query: string) => void;
  isLoading?: boolean;
  className?: string;
}

export const MemoryPanel: React.FC<MemoryPanelProps> = ({
  facts,
  onDeleteFact,
  onBulkClearFacts,
  onSearchQueryChange,
  isLoading = false,
  className,
}) => {
  const [query, setQuery] = useState<string>("");
  const [selectedFactId, setSelectedFactId] = useState<string | null>(null);
  const [showBulkClearDialog, setShowBulkClearDialog] = useState<boolean>(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);

  const handleQueryChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setQuery(val);
    onSearchQueryChange?.(val);
  };

  const filteredFacts = useMemo(() => {
    if (!query.trim()) return facts;
    const lower = query.toLowerCase();
    return facts.filter(
      (f) =>
        f.subject.toLowerCase().includes(lower) ||
        f.value.toLowerCase().includes(lower)
    );
  }, [facts, query]);

  const selectedFact = useMemo(() => {
    return filteredFacts.find((f) => f.id === selectedFactId) || filteredFacts[0] || null;
  }, [filteredFacts, selectedFactId]);

  const handleSingleDelete = useCallback(
    async (id: string) => {
      setIsProcessing(true);
      try {
        await onDeleteFact(id);
        if (selectedFactId === id) {
          setSelectedFactId(null);
        }
        setDeletingId(null);
      } finally {
        setIsProcessing(false);
      }
    },
    [onDeleteFact, selectedFactId]
  );

  const handleBulkClear = useCallback(async () => {
    setIsProcessing(true);
    try {
      await onBulkClearFacts();
      setSelectedFactId(null);
      setShowBulkClearDialog(false);
    } finally {
      setIsProcessing(false);
    }
  }, [onBulkClearFacts]);

  return (
    <div
      className={cn(
        "flex flex-col h-full bg-surface-raised border border-line rounded-xl overflow-hidden shadow-lg text-ink",
        className
      )}
      role="region"
      aria-label="Memory Management Panel"
    >
      {/* Header */}
      <div className="flex items-center justify-between p-4 border-b border-line bg-surface">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 text-signal" />
          <h2 className="font-semibold text-sm tracking-tight">Associative Memory</h2>
          <span className="text-[11px] font-mono text-ink-muted bg-surface-raised px-1.5 py-0.5 rounded border border-line tabular-telemetry">
            {filteredFacts.length}
          </span>
        </div>

        {facts.length > 0 && (
          <button
            type="button"
            onClick={() => setShowBulkClearDialog(true)}
            className="inline-flex items-center gap-1.5 text-xs text-ink-muted hover:text-rose-400 p-1.5 rounded-lg hover:bg-rose-500/10 transition-colors"
            title="Bulk clear all stored memories"
            aria-label="Clear all memory"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Clear All</span>
          </button>
        )}
      </div>

      {/* Search Input */}
      <div className="p-3 border-b border-line">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-ink-muted" />
          <input
            type="search"
            value={query}
            onChange={handleQueryChange}
            placeholder="Search knowledge graph & facts…"
            className="w-full bg-surface border border-line rounded-lg pl-9 pr-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:border-signal transition-colors font-mono"
            aria-label="Search memory facts"
          />
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {isLoading ? (
          <div className="flex items-center justify-center p-8 text-xs text-ink-muted">
            <span>Loading saved memory…</span>
          </div>
        ) : filteredFacts.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-8 text-center text-xs text-ink-muted">
            <Database className="h-8 w-8 mb-2 opacity-30" />
            <p className="font-medium text-ink">{query ? "No memories match query" : "No memories stored yet"}</p>
            <p className="mt-1 text-[11px]">
              {query ? "Try refining your search terms." : "Conversations and extracted facts will appear here."}
            </p>
          </div>
        ) : (
          filteredFacts.map((fact) => {
            const isSelected = selectedFact?.id === fact.id;
            return (
              <div
                key={fact.id}
                onClick={() => setSelectedFactId(fact.id)}
                className={cn(
                  "p-3 rounded-lg border transition-[transform,opacity] duration-180 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer select-none",
                  isSelected
                    ? "bg-surface border-signal/50 shadow-sm"
                    : "bg-surface/50 border-line hover:border-line-strong hover:bg-surface"
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold text-xs text-ink tracking-tight truncate">
                    {fact.subject}
                  </span>
                  <span className="text-[10px] text-ink-muted font-mono shrink-0 tabular-telemetry">
                    {Math.round((fact.confidence || 1) * 100)}%
                  </span>
                </div>
                <p className="text-xs text-ink-muted line-clamp-2 mt-1 leading-relaxed">
                  {fact.value}
                </p>
                <div className="flex items-center justify-between text-[10px] text-ink-muted mt-2 pt-2 border-t border-line/50">
                  <span className="flex items-center gap-1 font-mono">
                    <Calendar className="h-3 w-3" />
                    {new Date(fact.created_at).toLocaleDateString()}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDeletingId(fact.id);
                    }}
                    className="hover:text-rose-400 p-0.5 rounded transition-colors"
                    aria-label={`Delete memory: ${fact.subject}`}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Selected Fact Inspector Drawer */}
      {selectedFact && (
        <div className="p-3 border-t border-line bg-surface">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-mono uppercase tracking-wider text-ink-muted">
              Record Details
            </span>
            <span className="text-[11px] font-mono text-signal flex items-center gap-1">
              <Sparkles className="h-3 w-3" />
              {Math.round((selectedFact.confidence || 1) * 100)}% confidence
            </span>
          </div>
          <p className="text-xs font-semibold text-ink mb-1">{selectedFact.subject}</p>
          <div className="max-h-24 overflow-y-auto text-xs text-ink-muted leading-relaxed rounded bg-canvas p-2 border border-line select-text">
            {selectedFact.value}
          </div>
        </div>
      )}

      {/* Single Delete Confirmation Modal */}
      {deletingId && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="single-delete-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-none p-4"
        >
          <div className="bg-surface-raised border border-line rounded-xl p-5 max-w-sm w-full shadow-2xl animate-in fade-in duration-150">
            <div className="flex items-center gap-3 mb-3">
              <div className="h-9 w-9 rounded-lg bg-rose-500/10 text-rose-400 flex items-center justify-center border border-rose-500/20">
                <Trash2 className="h-5 w-5" />
              </div>
              <h3 id="single-delete-title" className="font-semibold text-sm text-ink">
                Delete memory record?
              </h3>
            </div>
            <p className="text-xs text-ink-muted mb-4 leading-relaxed">
              This will remove the selected associative memory fact. This action cannot be undone.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => setDeletingId(null)}
                className="px-3 py-1.5 text-xs rounded-lg border border-line bg-surface text-ink hover:bg-surface-raised transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => void handleSingleDelete(deletingId)}
                className="px-3.5 py-1.5 text-xs rounded-lg bg-rose-500 text-white font-medium hover:bg-rose-600 transition-colors"
              >
                {isProcessing ? "Deleting…" : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Clear Confirmation Modal */}
      {showBulkClearDialog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="bulk-clear-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-none p-4"
        >
          <div className="bg-surface-raised border border-line rounded-xl p-5 max-w-md w-full shadow-2xl animate-in fade-in duration-150">
            <div className="flex items-center gap-3 mb-3">
              <div className="h-10 w-10 rounded-lg bg-rose-500/10 text-rose-400 flex items-center justify-center border border-rose-500/20">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h3 id="bulk-clear-title" className="font-semibold text-sm text-ink">
                  Permanently clear all memories?
                </h3>
                <p className="text-[11px] font-mono text-ink-muted">
                  Affects {facts.length} stored record{facts.length === 1 ? "" : "s"}
                </p>
              </div>
            </div>
            <div className="rounded-lg bg-canvas border border-line p-3 mb-4 text-xs text-ink-muted leading-relaxed">
              <p className="font-medium text-rose-400 mb-1">Warning: Irreversible Operation</p>
              This will wipe all associative context, entity associations, and preference models across your local memory graph.
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => setShowBulkClearDialog(false)}
                className="px-3.5 py-1.5 text-xs rounded-lg border border-line bg-surface text-ink hover:bg-surface-raised transition-colors"
              >
                Keep memories
              </button>
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => void handleBulkClear()}
                className="px-3.5 py-1.5 text-xs rounded-lg bg-rose-500 text-white font-medium hover:bg-rose-600 transition-colors shadow-sm"
              >
                {isProcessing ? "Clearing…" : "Yes, clear all"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

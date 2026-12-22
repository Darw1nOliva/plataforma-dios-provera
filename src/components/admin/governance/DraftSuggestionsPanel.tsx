'use client';

import { useState } from 'react';
import { formatHondurasDateTime } from '@/lib/security/formatters';

export interface DraftSuggestionItem {
  id: string;
  authorName: string;
  authorRole: string;
  comment: string;
  resolved: boolean;
  resolvedByName?: string | null;
  resolvedAt?: string | null;
  createdAt: string;
}

interface DraftSuggestionsPanelProps {
  suggestions: DraftSuggestionItem[];
  canAddSuggestion: boolean;
  canResolveSuggestion: boolean;
  onAddSuggestion: (comment: string) => Promise<void>;
  onResolveSuggestion: (suggestionId: string) => Promise<void>;
}

export function DraftSuggestionsPanel({
  suggestions,
  canAddSuggestion,
  canResolveSuggestion,
  onAddSuggestion,
  onResolveSuggestion,
}: DraftSuggestionsPanelProps) {
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (comment.trim().length < 3) return;
    setSaving(true);
    try {
      await onAddSuggestion(comment.trim());
      setComment('');
    } finally {
      setSaving(false);
    }
  };

  const handleResolve = async (id: string) => {
    setResolvingId(id);
    try {
      await onResolveSuggestion(id);
    } finally {
      setResolvingId(null);
    }
  };

  if (suggestions.length === 0 && !canAddSuggestion) return null;

  return (
    <div className="no-print editorial-card-static rounded-3xl p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-sky-300">
            Revisión Interna del Departamento (Nivel 1 / 1B)
          </p>
          <h4 className="text-sm font-semibold text-crema">
            Observaciones y Sugerencias al Borrador ({suggestions.length})
          </h4>
        </div>
      </div>

      {canAddSuggestion && (
        <form onSubmit={handleCreate} className="flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Escriba una sugerencia o corrección para el OP del departamento..."
            className="admin-input flex-1 text-xs"
          />
          <button
            type="submit"
            disabled={saving || comment.trim().length < 3}
            className="rounded-xl bg-sky-500/20 border border-sky-400/40 px-4 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-500/30 disabled:opacity-50"
          >
            {saving ? 'Guardando...' : 'Agregar sugerencia'}
          </button>
        </form>
      )}

      {suggestions.length > 0 && (
        <div className="space-y-2.5">
          {suggestions.map((sug) => (
            <div
              key={sug.id}
              className={`rounded-2xl border p-3.5 text-xs ${
                sug.resolved
                  ? 'border-stone-800 bg-stone-900/30 text-stone-400'
                  : 'border-sky-400/25 bg-sky-950/20 text-crema'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-warm">
                  {sug.authorName} ({sug.authorRole}) ·{' '}
                  <span className="text-stone-400">{formatHondurasDateTime(sug.createdAt)}</span>
                </span>
                {sug.resolved ? (
                  <span className="text-[11px] text-emerald-400">
                    Atendida por {sug.resolvedByName || 'OP'}
                  </span>
                ) : (
                  canResolveSuggestion && (
                    <button
                      type="button"
                      onClick={() => handleResolve(sug.id)}
                      disabled={resolvingId === sug.id}
                      className="rounded-lg border border-emerald-400/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
                    >
                      {resolvingId === sug.id ? 'Marcando...' : 'Marcar como atendida'}
                    </button>
                  )
                )}
              </div>
              <p className="mt-1.5 leading-relaxed">{sug.comment}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
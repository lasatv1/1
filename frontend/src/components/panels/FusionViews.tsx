import { Download, Zap } from 'lucide-react';
import { incidentToMarkdownSitrep, incidentToStixBundle, type FusionIncident } from '@/lib/fusion/fusionEngine';
import { useFusionStore } from '@/state/fusionStore';
import { useGlobeStore } from '@/state/globeStore';

function downloadBlob(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportIncidentSitrep(inc: FusionIncident) {
  downloadBlob(`${inc.id.replace(/[^a-z0-9_-]/gi, '_')}-sitrep.md`, incidentToMarkdownSitrep(inc), 'text/markdown');
}

export function exportIncidentStix(inc: FusionIncident) {
  downloadBlob(`${inc.id.replace(/[^a-z0-9_-]/gi, '_')}-stix21.json`, JSON.stringify(incidentToStixBundle(inc), null, 2), 'application/json');
}

export function FusionAlertsSection() {
  const incidents = useFusionStore((s) => s.incidents);
  const selectedId = useFusionStore((s) => s.selectedId);
  const setSelectedId = useFusionStore((s) => s.setSelectedId);

  if (incidents.length === 0) {
    return <p className="text-xs text-ink-3">No active cross-domain fusion incidents right now.</p>;
  }

  return (
    <div className="flex flex-col gap-2">
      {incidents.slice(0, 12).map((inc) => {
        const open = selectedId === inc.id;
        return (
          <div key={inc.id} className="rounded-xs border border-line bg-bg-2 px-2.5 py-2 text-xs">
            <button
              type="button"
              className="flex w-full items-start gap-1.5 text-left"
              onClick={() => {
                setSelectedId(open ? null : inc.id);
                useGlobeStore.getState().flyTo(inc.lng, inc.lat, 2.2);
                useGlobeStore.getState().openTactical(inc.lng, inc.lat, 8);
              }}
            >
              <Zap size={12} className="mt-0.5 shrink-0 text-[#E07A38]" />
              <div className="min-w-0 flex-1">
                <div className="font-medium text-ink">{inc.title}</div>
                <div className="mt-0.5 text-2xs text-ink-3">
                  {inc.domains.join(' + ')} · conf {inc.confidence}% · {inc.severity.toUpperCase()}
                </div>
              </div>
            </button>
            {open && (
              <div className="mt-2 border-t border-line pt-2 text-2xs text-ink-2">
                <p>{inc.summary}</p>
                <ul className="mt-1 list-disc pl-4 text-ink-3">
                  {inc.evidence.map((ev, i) => (
                    <li key={i}>
                      <strong className="text-ink-2">{ev.source}:</strong> {ev.label}
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-ink-3">{inc.caveat}</p>
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    onClick={() => exportIncidentSitrep(inc)}
                    className="inline-flex items-center gap-1 rounded-xs border border-line px-1.5 py-0.5 text-ink hover:bg-elevated"
                  >
                    <Download size={10} /> Sitrep .md
                  </button>
                  <button
                    type="button"
                    onClick={() => exportIncidentStix(inc)}
                    className="inline-flex items-center gap-1 rounded-xs border border-line px-1.5 py-0.5 text-ink hover:bg-elevated"
                  >
                    <Download size={10} /> STIX 2.1
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

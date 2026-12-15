import React, { useState, useEffect } from 'react';
import { ShieldAlert, Plus, Trash2, RefreshCw, Search, AlertCircle, CheckCircle2, Globe2 } from 'lucide-react';

interface ScamDomain {
  _id?: string;
  domain: string;
  reason?: string;
  addedBy?: string;
  hits?: number;
  createdAt?: string;
}

// Network-wide scam domain intelligence. Domains listed here are blocked in
// every guild with scam-link protection enabled — this is the feed admins
// curate when communities report phishing campaigns.
const ScamDomainsManager: React.FC<{ token?: string }> = ({ token }) => {
  const [domains, setDomains] = useState<ScamDomain[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [newDomain, setNewDomain] = useState('');
  const [newReason, setNewReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);

  const headers = (): HeadersInit => ({
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {})
  });

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/scam-domains', { headers: headers() });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed to load scam domains');
      setDomains(data.domains || []);
    } catch (e: any) {
      setError(e?.message || 'Failed to load scam domains');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const addDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDomain.trim()) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/scam-domains', {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ domain: newDomain.trim(), reason: newReason.trim() })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed to add domain');
      setNotice(`${data.domain?.domain || newDomain} added — every protected guild blocks it within a minute.`);
      setNewDomain('');
      setNewReason('');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Failed to add domain');
    } finally {
      setSubmitting(false);
    }
  };

  const removeDomain = async (domain: string) => {
    if (!window.confirm(`Remove ${domain} from the network blocklist? Protected guilds stop blocking it within a minute.`)) return;
    setRemoving(domain);
    setError(null);
    try {
      const res = await fetch(`/api/admin/scam-domains/${encodeURIComponent(domain)}`, {
        method: 'DELETE',
        headers: headers()
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed to remove domain');
      setDomains(prev => prev.filter(d => d.domain !== domain));
    } catch (err: any) {
      setError(err?.message || 'Failed to remove domain');
    } finally {
      setRemoving(null);
    }
  };

  const filtered = domains.filter(d =>
    !search || d.domain.includes(search.toLowerCase()) || (d.reason || '').toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-6">
      <div className="bg-white border-4 border-[#141414] p-6 shadow-[-8px_8px_0px_0px_rgba(20,20,20,1)]">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-black uppercase tracking-tight flex items-center gap-2">
              <ShieldAlert className="w-6 h-6 text-rose-600" />
              Scam Domain Intelligence ({domains.length})
            </h2>
            <p className="font-mono text-xs opacity-60 uppercase mt-1">
              Domains blocked network-wide in every guild with scam-link protection enabled.
            </p>
          </div>
          <button
            onClick={() => void load()}
            className="flex items-center gap-2 px-4 py-2 bg-zinc-900 text-white rounded-xl font-mono text-[10px] uppercase font-bold hover:bg-zinc-800 transition-all"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        <form onSubmit={addDomain} className="mt-6 grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-3">
          <input
            type="text"
            value={newDomain}
            onChange={(e) => setNewDomain(e.target.value)}
            placeholder="scam-domain.example (no protocol)"
            className="bg-zinc-50 border-2 border-zinc-200 rounded-xl p-3 font-mono text-xs focus:outline-none focus:border-rose-500 focus:bg-white transition-all"
          />
          <input
            type="text"
            value={newReason}
            onChange={(e) => setNewReason(e.target.value)}
            placeholder="Reason / campaign reference (optional)"
            className="bg-zinc-50 border-2 border-zinc-200 rounded-xl p-3 font-mono text-xs focus:outline-none focus:border-rose-500 focus:bg-white transition-all"
          />
          <button
            type="submit"
            disabled={submitting || !newDomain.trim()}
            className="flex items-center justify-center gap-2 px-5 py-3 bg-rose-600 text-white rounded-xl font-mono text-[10px] uppercase font-bold hover:bg-rose-700 disabled:opacity-40 transition-all"
          >
            <Plus className="w-3.5 h-3.5" />
            {submitting ? 'Adding...' : 'Block Network-Wide'}
          </button>
        </form>

        {error && (
          <div className="mt-4 flex items-center gap-2 text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-4 py-2.5 font-mono text-xs">
            <AlertCircle className="w-4 h-4 shrink-0" /> {error}
          </div>
        )}
        {notice && (
          <div className="mt-4 flex items-center gap-2 text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5 font-mono text-xs">
            <CheckCircle2 className="w-4 h-4 shrink-0" /> {notice}
          </div>
        )}

        <div className="mt-4 relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search domains..."
            className="w-full bg-zinc-50 border-2 border-zinc-200 rounded-xl pl-10 pr-3 py-2.5 font-mono text-xs focus:outline-none focus:border-indigo-500 focus:bg-white transition-all"
          />
        </div>
      </div>

      <div className="bg-white border-4 border-[#141414] shadow-[-8px_8px_0px_0px_rgba(20,20,20,1)] overflow-hidden">
        {loading && domains.length === 0 ? (
          <div className="p-10 text-center font-mono text-xs text-zinc-400 uppercase">Loading intelligence feed...</div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center">
            <Globe2 className="w-8 h-8 text-zinc-300 mx-auto mb-3" />
            <p className="font-mono text-xs text-zinc-400 uppercase">
              {search ? 'No domains match your search' : 'No scam domains flagged yet — add the first one above'}
            </p>
          </div>
        ) : (
          <table className="w-full text-left">
            <thead>
              <tr className="border-b-2 border-zinc-100">
                <th className="px-5 py-3 font-mono text-[10px] uppercase font-bold text-zinc-400">Domain</th>
                <th className="px-5 py-3 font-mono text-[10px] uppercase font-bold text-zinc-400">Reason</th>
                <th className="px-5 py-3 font-mono text-[10px] uppercase font-bold text-zinc-400">Blocks</th>
                <th className="px-5 py-3 font-mono text-[10px] uppercase font-bold text-zinc-400">Added By</th>
                <th className="px-5 py-3 font-mono text-[10px] uppercase font-bold text-zinc-400 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((d) => (
                <tr key={d.domain} className="border-b border-zinc-50 hover:bg-zinc-50/60 transition-colors">
                  <td className="px-5 py-3 font-mono text-xs font-bold text-zinc-800">{d.domain}</td>
                  <td className="px-5 py-3 font-mono text-xs text-zinc-500 max-w-xs truncate">{d.reason || '—'}</td>
                  <td className="px-5 py-3">
                    <span className={`px-2 py-0.5 rounded-md font-mono text-[10px] font-bold ${(d.hits || 0) > 0 ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-zinc-50 text-zinc-400 border border-zinc-200'}`}>
                      {d.hits || 0}
                    </span>
                  </td>
                  <td className="px-5 py-3 font-mono text-xs text-zinc-500">{d.addedBy || '—'}</td>
                  <td className="px-5 py-3 text-right">
                    <button
                      onClick={() => void removeDomain(d.domain)}
                      disabled={removing === d.domain}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg font-mono text-[10px] uppercase font-bold hover:bg-rose-100 disabled:opacity-40 transition-all"
                    >
                      <Trash2 className="w-3 h-3" />
                      {removing === d.domain ? 'Removing...' : 'Remove'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <p className="font-mono text-[10px] text-zinc-400 uppercase text-center">
        Subdomains are covered automatically — blocking evil.example also blocks login.evil.example.
        The bot refreshes its feed every 60 seconds.
      </p>
    </div>
  );
};

export default ScamDomainsManager;

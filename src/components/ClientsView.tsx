import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CreditCard,
  Edit2,
  Facebook,
  Layers,
  Link2,
  Mail,
  Phone,
  Plus,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  createClient,
  deleteClient,
  updateAdAccountDetails,
  updateClient,
  updateFacebookPage,
} from '../services/firestoreService';
import { ShareLinkModal } from './ShareLinkModal';
import { useAuth } from '../lib/authContext';
import {
  DEFAULT_SELLING_RATE,
  resolveClientForAccount,
  resolveClientForPage,
} from '../lib/accountFilters';
import { formatCurrency } from '../lib/format';
import type { AdAccount, Client, ClientType, FacebookPage, SharedLink, ShareLinkType } from '../types';

interface ClientsViewProps {
  clients: Client[];
  accounts: AdAccount[];
  pages: FacebookPage[];
  sharedLinks: SharedLink[];
  searchQuery: string;
}

const inputCls =
  'w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-500 dark:focus:border-blue-400 focus:outline-none';

export const ClientsView: React.FC<ClientsViewProps> = ({
  clients,
  accounts,
  pages,
  sharedLinks,
  searchQuery,
}) => {
  const { can, isStrictAdmin } = useAuth();
  const canManageClients = can('manageClients');
  const canShareLinks = can('manageShareLinks');
  const canLinkAccounts = can('manageAdAccounts') || canManageClients;
  const canLinkPages = can('manageCampaigns') || canManageClients;

  const [typeTab, setTypeTab] = useState<'all' | ClientType>('all');
  const [editing, setEditing] = useState<Client | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [assignClient, setAssignClient] = useState<Client | null>(null);
  const [shareTarget, setShareTarget] = useState<{
    linkType: ShareLinkType;
    targetId: string;
    mergedPageIds?: string[];
    targetName: string;
    clientName: string;
  } | null>(null);

  const [name, setName] = useState('');
  const [clientType, setClientType] = useState<ClientType>('ad_account');
  const [sellingRateStr, setSellingRateStr] = useState(String(DEFAULT_SELLING_RATE));
  const [mergedPageIds, setMergedPageIds] = useState<string[]>([]);
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [autoBusy, setAutoBusy] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);

  const pageById = useMemo(() => new Map(pages.map((p) => [p.id, p])), [pages]);

  const unlinkedAccounts = useMemo(
    () => accounts.filter((acc) => !resolveClientForAccount(acc, clients)),
    [accounts, clients]
  );

  const unlinkedPages = useMemo(
    () => pages.filter((pg) => !resolveClientForPage(pg, clients)),
    [pages, clients]
  );

  const openCreate = (presetType: ClientType = 'ad_account') => {
    setEditing(null);
    setName('');
    setClientType(presetType);
    setSellingRateStr(String(DEFAULT_SELLING_RATE));
    setMergedPageIds([]);
    setPhone('');
    setEmail('');
    setNotes('');
    setShowAdd(true);
  };

  const openEdit = (c: Client) => {
    const inferredType: ClientType =
      c.clientType ||
      (c.mergedPageIds && c.mergedPageIds.length > 0 ? 'campaign_page' : 'ad_account');
    setEditing(c);
    setName(c.name);
    setClientType(inferredType);
    setSellingRateStr(
      c.sellingRateBdt !== undefined && c.sellingRateBdt !== null
        ? String(c.sellingRateBdt)
        : String(DEFAULT_SELLING_RATE)
    );
    setMergedPageIds(Array.isArray(c.mergedPageIds) ? c.mergedPageIds : []);
    setPhone(c.phone || '');
    setEmail(c.email || '');
    setNotes(c.notes || '');
    setShowAdd(true);
  };

  const toggleMergedPage = (pageId: string) => {
    setMergedPageIds((prev) =>
      prev.includes(pageId) ? prev.filter((id) => id !== pageId) : [...prev, pageId]
    );
  };

  const moveMergedPage = (index: number, dir: -1 | 1) => {
    setMergedPageIds((prev) => {
      const target = index + dir;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const tmp = next[index];
      next[index] = next[target];
      next[target] = tmp;
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      const parsedRate =
        sellingRateStr.trim() !== '' && Number.isFinite(Number(sellingRateStr))
          ? Math.max(0, Number(sellingRateStr))
          : null;
      const pageList = clientType === 'campaign_page' ? mergedPageIds : [];

      if (editing) {
        await updateClient(editing.id, {
          name,
          clientType,
          ...(isStrictAdmin ? { sellingRateBdt: parsedRate } : {}),
          mergedPageIds: pageList,
          phone,
          email,
          notes,
        });
      } else {
        await createClient({
          name,
          clientType,
          ...(isStrictAdmin ? { sellingRateBdt: parsedRate } : {}),
          mergedPageIds: pageList,
          phone,
          email,
          notes,
        });
      }
      setShowAdd(false);
    } finally {
      setBusy(false);
    }
  };

  const handleAutoCreateFromAccounts = async () => {
    if (unlinkedAccounts.length === 0) return;
    setAutoBusy(true);
    setBannerMsg(null);
    try {
      let created = 0;
      for (const acc of unlinkedAccounts) {
        const rate =
          acc.dollarSellingRate !== undefined && acc.dollarSellingRate !== null
            ? Number(acc.dollarSellingRate)
            : DEFAULT_SELLING_RATE;
        const cid = await createClient({
          name: acc.accountName,
          clientType: 'ad_account',
          sellingRateBdt: rate,
        });
        if (canLinkAccounts) {
          await updateAdAccountDetails(acc, { clientId: cid, clientName: acc.accountName });
        }
        created++;
      }
      setBannerMsg(`Auto-created ${created} Ad Account client(s).`);
    } finally {
      setAutoBusy(false);
    }
  };

  const handleAutoCreateFromPages = async () => {
    if (unlinkedPages.length === 0) return;
    setAutoBusy(true);
    setBannerMsg(null);
    try {
      let created = 0;
      for (const pg of unlinkedPages) {
        const cid = await createClient({
          name: pg.pageName,
          clientType: 'campaign_page',
          sellingRateBdt: DEFAULT_SELLING_RATE,
          mergedPageIds: [pg.id],
        });
        if (canLinkPages) {
          await updateFacebookPage(pg.id, { clientId: cid, clientName: pg.pageName });
        }
        created++;
      }
      setBannerMsg(`Auto-created ${created} Page-based Campaign client(s).`);
    } finally {
      setAutoBusy(false);
    }
  };

  const q = searchQuery.trim().toLowerCase();
  const getEffectiveClientType = (c: Client): ClientType => {
    if (c.clientType === 'ad_account' || c.clientType === 'campaign_page') return c.clientType;
    if (Array.isArray(c.mergedPageIds) && c.mergedPageIds.length > 0) return 'campaign_page';
    return 'ad_account';
  };

  const adAccountClientsCount = clients.filter((c) => getEffectiveClientType(c) === 'ad_account').length;
  const campaignPageClientsCount = clients.filter((c) => getEffectiveClientType(c) === 'campaign_page').length;

  const filtered = clients.filter((c) => {
    const effType = getEffectiveClientType(c);
    if (typeTab !== 'all' && effType !== typeTab) return false;
    return (
      !q ||
      c.name.toLowerCase().includes(q) ||
      (c.email || '').toLowerCase().includes(q) ||
      (c.phone || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">Client Management</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Organize Ad Account clients and Page-based Campaign clients, set per-client selling rates (৳/$), and merge multiple pages into one report link.
          </p>
        </div>

        {canManageClients && (
          <div className="flex flex-wrap items-center gap-2">
            {unlinkedAccounts.length > 0 && (
              <button
                type="button"
                disabled={autoBusy}
                onClick={handleAutoCreateFromAccounts}
                className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/60 px-3.5 py-2 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/70 disabled:opacity-50 whitespace-nowrap transition-colors"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Auto-Create Ad Account Clients ({unlinkedAccounts.length})
              </button>
            )}
            {unlinkedPages.length > 0 && (
              <button
                type="button"
                disabled={autoBusy}
                onClick={handleAutoCreateFromPages}
                className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50 dark:bg-indigo-950/60 px-3.5 py-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/70 disabled:opacity-50 whitespace-nowrap transition-colors"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Auto-Create Page Clients ({unlinkedPages.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => openCreate(typeTab === 'campaign_page' ? 'campaign_page' : 'ad_account')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#1877F2] to-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:brightness-110 whitespace-nowrap transition-all"
            >
              <Plus className="h-3.5 w-3.5" />
              Add New Client
            </button>
          </div>
        )}
      </div>

      {bannerMsg && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/50 px-4 py-3 text-sm text-emerald-800 dark:text-emerald-300">
          <span>{bannerMsg}</span>
          <button type="button" onClick={() => setBannerMsg(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Segmented Client Type Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 rounded-xl bg-slate-200/70 dark:bg-slate-800 p-1">
          {[
            { id: 'all' as const, label: `All Clients (${clients.length})` },
            { id: 'ad_account' as const, label: `Ad Account Clients (${adAccountClientsCount})` },
            { id: 'campaign_page' as const, label: `Ad Campaign Clients — By Page (${campaignPageClientsCount})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setTypeTab(tab.id)}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                typeTab === tab.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-12 text-center">
          <Users className="mx-auto h-8 w-8 text-slate-300 dark:text-slate-600" />
          <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">No Clients Found</h3>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Create Ad Account clients or Page-based Campaign clients, or use the Auto-Create buttons above.
          </p>
          {canManageClients && (
            <button
              type="button"
              onClick={() => openCreate(typeTab === 'campaign_page' ? 'campaign_page' : 'ad_account')}
              className="mt-4 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
            >
              Add Client
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {filtered.map((client) => {
            const effType = getEffectiveClientType(client);
            const sellingRate =
              client.sellingRateBdt !== undefined && client.sellingRateBdt !== null
                ? Number(client.sellingRateBdt)
                : DEFAULT_SELLING_RATE;

            const clientAccounts = accounts.filter(
              (a) => a.clientId === client.id || a.clientName.toLowerCase() === client.name.toLowerCase()
            );

            // Ordered mergedPageIds first, then any extra assigned pages
            const orderedIds = Array.isArray(client.mergedPageIds) ? client.mergedPageIds : [];
            const assignedExtraPages = pages.filter(
              (p) =>
                !orderedIds.includes(p.id) &&
                (p.clientId === client.id || p.clientName.toLowerCase() === client.name.toLowerCase())
            );
            const orderedPages = [
              ...orderedIds.map((id) => pageById.get(id)).filter((p): p is FacebookPage => Boolean(p)),
              ...assignedExtraPages,
            ];
            const orderedPageIds = orderedPages.map((p) => p.id);

            return (
              <div
                key={client.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xs hover:border-blue-200 dark:hover:border-blue-800/80 hover:shadow-md transition-all flex flex-col justify-between gap-5"
              >
                <div>
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3.5 min-w-0">
                      <div
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-white shadow-xs ${
                          effType === 'campaign_page'
                            ? 'bg-gradient-to-br from-indigo-600 to-violet-600'
                            : 'bg-gradient-to-br from-[#1877F2] to-indigo-600'
                        }`}
                      >
                        {client.name.slice(0, 2).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-lg font-bold text-slate-900 dark:text-white truncate">{client.name}</h3>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <span
                            className={`font-semibold ${
                              effType === 'campaign_page'
                                ? 'text-indigo-700 dark:text-indigo-400'
                                : 'text-blue-700 dark:text-blue-400'
                            }`}
                          >
                            {effType === 'campaign_page' ? 'Campaign Page Client' : 'Ad Account Client'}
                          </span>
                          {isStrictAdmin && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                                Sell Rate: ৳{sellingRate.toFixed(2)}/$
                              </span>
                            </>
                          )}
                        </div>
                        {(client.phone || client.email) && (
                          <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                            {client.phone && (
                              <span className="inline-flex items-center gap-1">
                                <Phone className="h-3 w-3" />
                                {client.phone}
                              </span>
                            )}
                            {client.email && (
                              <span className="inline-flex items-center gap-1">
                                <Mail className="h-3 w-3" />
                                {client.email}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {canManageClients && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setAssignClient(client)}
                          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                        >
                          Assign Assets
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(client)}
                          className="rounded-lg border border-slate-200 dark:border-slate-700 p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
                          aria-label="Edit client"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(`Remove client "${client.name}"?`)) {
                              void deleteClient(client.id, client.name);
                            }
                          }}
                          className="rounded-lg border border-slate-200 dark:border-slate-700 p-1.5 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 transition-colors"
                          aria-label="Delete client"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  {client.notes && (
                    <p className="mt-3 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{client.notes}</p>
                  )}

                  {/* Assigned Ad Accounts */}
                  {(effType === 'ad_account' || clientAccounts.length > 0) && (
                    <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2">
                      <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                        <CreditCard className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                        Assigned Ad Accounts ({clientAccounts.length})
                      </div>
                      {clientAccounts.length === 0 ? (
                        <p className="text-xs text-slate-400 dark:text-slate-500">No Ad Accounts assigned</p>
                      ) : (
                        <div className="space-y-1.5">
                          {clientAccounts.map((acc) => (
                            <div
                              key={acc.id}
                              className="flex items-center justify-between rounded-xl bg-slate-50 dark:bg-slate-800/70 px-3 py-2 text-xs"
                            >
                              <div>
                                <span className="font-semibold text-slate-900 dark:text-white">{acc.accountName}</span>
                                <span className="text-slate-500 dark:text-slate-400 ml-2 tabular-nums">
                                  {formatCurrency(acc.remainingLimit)} left
                                </span>
                              </div>
                              {canShareLinks && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setShareTarget({
                                      linkType: 'ad_account',
                                      targetId: acc.id,
                                      targetName: acc.accountName,
                                      clientName: client.name,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                                >
                                  <Link2 className="h-3 w-3" />
                                  Account Link
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Assigned / Merged Facebook Pages */}
                  {(effType === 'campaign_page' || orderedPages.length > 0) && (
                    <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                          <Facebook className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                          Facebook Pages ({orderedPages.length})
                        </div>

                        {canShareLinks && orderedPages.length >= 2 && (
                          <button
                            type="button"
                            onClick={() =>
                              setShareTarget({
                                linkType: 'campaign_report',
                                targetId: orderedPageIds[0],
                                mergedPageIds: orderedPageIds,
                                targetName: orderedPages.map((p) => p.pageName).join(' + '),
                                clientName: client.name,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/70"
                          >
                            <Layers className="h-3 w-3" />
                            Merged Report Link ({orderedPages.length})
                          </button>
                        )}
                      </div>

                      {orderedPages.length === 0 ? (
                        <p className="text-xs text-slate-400 dark:text-slate-500">
                          No Facebook Pages assigned. Edit client to pick 1 or more pages.
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {orderedPages.map((pg, idx) => (
                            <div
                              key={pg.id}
                              className="flex items-center justify-between rounded-xl bg-slate-50 dark:bg-slate-800/70 px-3 py-2 text-xs"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                {orderedPages.length > 1 && (
                                  <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">
                                    #{idx + 1}
                                  </span>
                                )}
                                <span className="font-semibold text-slate-900 dark:text-white truncate">
                                  {pg.pageName}
                                </span>
                                {orderedPages.length > 1 && (
                                  <span className="text-[11px] text-slate-400">
                                    {idx === 0 ? '(Top)' : '(Below)'}
                                  </span>
                                )}
                              </div>
                              {canShareLinks && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setShareTarget({
                                      linkType: 'campaign_report',
                                      targetId: pg.id,
                                      targetName: pg.pageName,
                                      clientName: client.name,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 font-semibold text-blue-600 dark:text-blue-400 hover:underline shrink-0"
                                >
                                  <Link2 className="h-3 w-3" />
                                  Page Link
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Client Modal */}
      {showAdd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <form
            onSubmit={handleSubmit}
            className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                {editing ? 'Edit Client' : 'Add New Client'}
              </h3>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Client Type *
                </label>
                <select
                  value={clientType}
                  onChange={(e) => setClientType(e.target.value as ClientType)}
                  className={inputCls}
                >
                  <option value="ad_account">Ad Account Client</option>
                  <option value="campaign_page">Ad Campaign Client (By Page)</option>
                </select>
              </div>
              {isStrictAdmin && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Dollar Selling Rate (৳ / $1)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={sellingRateStr}
                    onChange={(e) => setSellingRateStr(e.target.value)}
                    placeholder="e.g. 135"
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Client Name *</label>
              <input
                required
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={clientType === 'campaign_page' ? 'e.g. Style Craft Studio' : 'e.g. Style Bazar'}
                className={inputCls}
              />
            </div>

            {clientType === 'campaign_page' && (
              <div className="space-y-2.5 rounded-xl border border-indigo-200/70 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20 p-3.5">
                <div>
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Link &amp; Merge Facebook Pages (Top-to-Bottom Order)
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Select 1, 2, or more pages for this client. Page #1 shows at top and others below when generating a merged share link.
                  </p>
                </div>

                <div className="space-y-1 max-h-40 overflow-y-auto">
                  {pages.length === 0 ? (
                    <p className="text-xs text-slate-400">No Facebook Pages synced yet.</p>
                  ) : (
                    pages.map((pg) => {
                      const checked = mergedPageIds.includes(pg.id);
                      return (
                        <label
                          key={pg.id}
                          className="flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs cursor-pointer"
                        >
                          <span className="font-medium text-slate-900 dark:text-white truncate">{pg.pageName}</span>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleMergedPage(pg.id)}
                            className="h-4 w-4 accent-indigo-600"
                          />
                        </label>
                      );
                    })
                  )}
                </div>

                {mergedPageIds.length > 1 && (
                  <div className="space-y-1 pt-1">
                    <div className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                      Merged Display Order:
                    </div>
                    {mergedPageIds.map((pid, idx) => {
                      const pg = pageById.get(pid);
                      if (!pg) return null;
                      return (
                        <div
                          key={pid}
                          className="flex items-center justify-between rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs"
                        >
                          <span>
                            <strong className="font-mono text-indigo-600 dark:text-indigo-400">#{idx + 1}</strong>{' '}
                            {pg.pageName}
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveMergedPage(idx, -1)}
                              className="rounded border border-slate-200 dark:border-slate-700 p-1 disabled:opacity-30"
                              aria-label="Move page up"
                            >
                              <ArrowUp className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === mergedPageIds.length - 1}
                              onClick={() => moveMergedPage(idx, 1)}
                              className="rounded border border-slate-200 dark:border-slate-700 p-1 disabled:opacity-30"
                              aria-label="Move page down"
                            >
                              <ArrowDown className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Phone Number</label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+880 1..."
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Email</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="client@company.com"
                  className={inputCls}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Notes</label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Billing terms, reporting cadence…"
                className={inputCls}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
              >
                {busy ? 'Saving…' : 'Save Client'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Assign Assets Modal */}
      {assignClient && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-5 max-h-[80vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                  Assign Assets to {assignClient.name}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Toggle Ad Accounts and Facebook Pages linked to this client.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssignClient(null)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">Ad Accounts</h4>
              {accounts.length === 0 ? (
                <p className="text-xs text-slate-400 dark:text-slate-500">No Ad Accounts created yet.</p>
              ) : (
                accounts.map((acc) => {
                  const isAssigned = acc.clientId === assignClient.id;
                  return (
                    <label
                      key={acc.id}
                      className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/70"
                    >
                      <span>
                        <strong className="text-slate-900 dark:text-white">{acc.accountName}</strong>
                        <span className="ml-2 text-xs font-mono text-slate-500 dark:text-slate-400">
                          {acc.metaAccountId}
                        </span>
                      </span>
                      <input
                        type="checkbox"
                        checked={isAssigned}
                        onChange={(e) =>
                          updateAdAccountDetails(acc, {
                            clientId: e.target.checked ? assignClient.id : '',
                            clientName: e.target.checked ? assignClient.name : acc.clientName,
                          })
                        }
                        className="h-4 w-4 accent-blue-600"
                      />
                    </label>
                  );
                })
              )}
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">Facebook Pages</h4>
              {pages.length === 0 ? (
                <p className="text-xs text-slate-400 dark:text-slate-500">No Facebook Pages created yet.</p>
              ) : (
                pages.map((pg) => {
                  const isAssigned = pg.clientId === assignClient.id;
                  return (
                    <label
                      key={pg.id}
                      className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/70"
                    >
                      <span className="font-semibold text-slate-900 dark:text-white">{pg.pageName}</span>
                      <input
                        type="checkbox"
                        checked={isAssigned}
                        onChange={(e) =>
                          updateFacebookPage(pg.id, {
                            clientId: e.target.checked ? assignClient.id : '',
                            clientName: e.target.checked ? assignClient.name : pg.clientName,
                          })
                        }
                        className="h-4 w-4 accent-blue-600"
                      />
                    </label>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      <ShareLinkModal
        open={!!shareTarget}
        onClose={() => setShareTarget(null)}
        linkType={shareTarget?.linkType || 'ad_account'}
        targetId={shareTarget?.targetId || ''}
        mergedPageIds={shareTarget?.mergedPageIds}
        pages={pages}
        targetName={shareTarget?.targetName || ''}
        clientName={shareTarget?.clientName || ''}
        existingLinks={sharedLinks}
      />
    </div>
  );
};

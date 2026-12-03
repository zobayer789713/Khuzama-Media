import React, { useState } from 'react';
import {
  CreditCard,
  Edit2,
  Facebook,
  Link2,
  Mail,
  Phone,
  Plus,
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
import { formatCurrency } from '../lib/format';
import type { AdAccount, Client, FacebookPage, SharedLink, ShareLinkType } from '../types';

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
  const { can } = useAuth();
  const canManageClients = can('manageClients');
  const canShareLinks = can('manageShareLinks');

  const [editing, setEditing] = useState<Client | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [assignClient, setAssignClient] = useState<Client | null>(null);
  const [shareTarget, setShareTarget] = useState<{
    linkType: ShareLinkType;
    targetId: string;
    targetName: string;
    clientName: string;
  } | null>(null);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setPhone('');
    setEmail('');
    setNotes('');
    setShowAdd(true);
  };

  const openEdit = (c: Client) => {
    setEditing(c);
    setName(c.name);
    setPhone(c.phone || '');
    setEmail(c.email || '');
    setNotes(c.notes || '');
    setShowAdd(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      if (editing) {
        await updateClient(editing.id, { name, phone, email, notes });
      } else {
        await createClient({ name, phone, email, notes });
      }
      setShowAdd(false);
    } finally {
      setBusy(false);
    }
  };

  const q = searchQuery.trim().toLowerCase();
  const filtered = clients.filter(
    (c) =>
      !q ||
      c.name.toLowerCase().includes(q) ||
      (c.email || '').toLowerCase().includes(q) ||
      (c.phone || '').toLowerCase().includes(q)
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">Client Management</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Manage client profiles, assign multiple Ad Accounts or Facebook Pages, and generate private report links.
          </p>
        </div>

        {canManageClients && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#1877F2] to-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:brightness-110 whitespace-nowrap transition-all"
          >
            <Plus className="h-3.5 w-3.5" />
            Add New Client
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-12 text-center">
          <Users className="mx-auto h-8 w-8 text-slate-300 dark:text-slate-600" />
          <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">No Clients Registered</h3>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Create a client profile to organize Ad Accounts, Facebook Pages, and private sharing links in one place.
          </p>
          {canManageClients && (
            <button
              type="button"
              onClick={openCreate}
              className="mt-4 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
            >
              Add First Client
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {filtered.map((client) => {
            const clientAccounts = accounts.filter(
              (a) => a.clientId === client.id || a.clientName.toLowerCase() === client.name.toLowerCase()
            );
            const clientPages = pages.filter(
              (p) => p.clientId === client.id || p.clientName.toLowerCase() === client.name.toLowerCase()
            );

            return (
              <div
                key={client.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xs hover:border-blue-200 dark:hover:border-blue-800/80 hover:shadow-md transition-all flex flex-col justify-between gap-5"
              >
                <div>
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3.5 min-w-0">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#1877F2] to-indigo-600 text-sm font-bold text-white shadow-xs">
                        {client.name.slice(0, 2).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-lg font-bold text-slate-900 dark:text-white truncate">{client.name}</h3>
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

                  {/* Assigned Facebook Pages */}
                  <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                      <Facebook className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                      Assigned Facebook Pages ({clientPages.length})
                    </div>
                    {clientPages.length === 0 ? (
                      <p className="text-xs text-slate-400 dark:text-slate-500">No Facebook Pages assigned</p>
                    ) : (
                      <div className="space-y-1.5">
                        {clientPages.map((pg) => (
                          <div
                            key={pg.id}
                            className="flex items-center justify-between rounded-xl bg-slate-50 dark:bg-slate-800/70 px-3 py-2 text-xs"
                          >
                            <span className="font-semibold text-slate-900 dark:text-white">{pg.pageName}</span>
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
                                className="inline-flex items-center gap-1 font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                              >
                                <Link2 className="h-3 w-3" />
                                Campaign Report Link
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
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
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-4"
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

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Client Name *</label>
              <input
                required
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Zarvi Studio"
                className={inputCls}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Phone Number</label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+1 555 0192"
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
                rows={3}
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
        targetName={shareTarget?.targetName || ''}
        clientName={shareTarget?.clientName || ''}
        existingLinks={sharedLinks}
      />
    </div>
  );
};

import React, { useMemo, useState } from 'react';
import {
  Check,
  Edit2,
  Mail,
  Plus,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  X,
} from 'lucide-react';
import { BOOTSTRAP_ADMIN_EMAIL, useAuth } from '../lib/authContext';
import {
  countEnabledPermissions,
  EMPTY_PERMISSIONS,
  PERMISSION_DEFINITIONS,
  ROLE_LABELS,
  ROLE_PRESETS,
} from '../lib/permissions';
import { formatDateShort, formatDateTime } from '../lib/format';
import { createTeamUser, deleteTeamUser, updateTeamUser } from '../services/firestoreService';
import type { PermissionKey, TeamRole, TeamUser, TeamUserStatus, UserPermissions } from '../types';

interface UsersViewProps {
  teamUsers: TeamUser[];
  searchQuery: string;
}

const inputCls =
  'w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-500 dark:focus:border-blue-400 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed';

function detectMatchingRole(perms: UserPermissions): TeamRole {
  const presetEntries = Object.entries(ROLE_PRESETS) as Array<[Exclude<TeamRole, 'custom'>, UserPermissions]>;
  for (const [roleKey, preset] of presetEntries) {
    const keys = Object.keys(preset) as PermissionKey[];
    if (keys.every((k) => Boolean(perms[k]) === Boolean(preset[k]))) {
      return roleKey;
    }
  }
  return 'custom';
}

export const UsersView: React.FC<UsersViewProps> = ({ teamUsers, searchQuery }) => {
  const { user, isSuperAdmin } = useAuth();
  const currentUserEmail = (user?.email || '').trim().toLowerCase();

  const [roleFilter, setRoleFilter] = useState<'All' | TeamRole>('All');
  const [statusFilter, setStatusFilter] = useState<'All' | TeamUserStatus>('All');
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<TeamUser | null>(null);
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<TeamRole>('manager');
  const [status, setStatus] = useState<TeamUserStatus>('Active');
  const [permissions, setPermissions] = useState<UserPermissions>({ ...ROLE_PRESETS.manager });
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const openCreateModal = () => {
    setBannerError(null);
    setEditingUser(null);
    setEmail('');
    setDisplayName('');
    setRole('manager');
    setStatus('Active');
    setPermissions({ ...ROLE_PRESETS.manager });
    setNotes('');
    setModalOpen(true);
  };

  const openEditModal = (target: TeamUser) => {
    setBannerError(null);
    setEditingUser(target);
    setEmail(target.email);
    setDisplayName(target.displayName);
    setRole(target.role);
    setStatus(target.status);
    setPermissions({ ...target.permissions });
    setNotes(target.notes || '');
    setModalOpen(true);
  };

  const handleSelectRole = (nextRole: TeamRole) => {
    setRole(nextRole);
    if (nextRole !== 'custom') {
      setPermissions({ ...ROLE_PRESETS[nextRole] });
    }
  };

  const handleTogglePermission = (key: PermissionKey) => {
    setPermissions((prev) => {
      const next: UserPermissions = { ...prev, [key]: !prev[key] };
      if (key === 'manageAdAccounts' && next.manageAdAccounts) {
        next.viewAdAccounts = true;
      }
      if (key === 'viewAdAccounts' && !next.viewAdAccounts) {
        next.manageAdAccounts = false;
      }
      if (key === 'manageCampaigns' && next.manageCampaigns) {
        next.viewCampaigns = true;
      }
      if (key === 'viewCampaigns' && !next.viewCampaigns) {
        next.manageCampaigns = false;
      }
      setRole(detectMatchingRole(next));
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) {
      setBannerError('Please enter the user display name.');
      return;
    }
    if (!editingUser && !email.trim()) {
      setBannerError('Please enter a valid Google email address.');
      return;
    }

    setBusy(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      if (editingUser) {
        await updateTeamUser(editingUser.id, {
          displayName,
          role,
          status,
          permissions,
          notes,
        });
        setBannerSuccess(`Updated access & permissions for ${editingUser.email}.`);
      } else {
        const createdEmail = await createTeamUser({
          email,
          displayName,
          role,
          status,
          permissions,
          notes,
        });
        setBannerSuccess(
          `User ${createdEmail} created. They can now sign in with Google using this exact email.`
        );
      }
      setModalOpen(false);
    } catch (err: any) {
      setBannerError(err?.message || 'Unable to save user permissions.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleStatus = async (target: TeamUser) => {
    const isOwner = target.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
    if (isOwner) {
      setBannerError('The primary workspace owner cannot be suspended.');
      return;
    }
    if (target.email.toLowerCase() === currentUserEmail && target.status === 'Active') {
      if (!window.confirm('Suspending your own account will immediately revoke your console access. Continue?')) {
        return;
      }
    }
    const nextStatus: TeamUserStatus = target.status === 'Active' ? 'Suspended' : 'Active';
    setBannerError(null);
    try {
      await updateTeamUser(target.id, {
        displayName: target.displayName,
        role: target.role,
        status: nextStatus,
        permissions: target.permissions,
        notes: target.notes,
      });
      setBannerSuccess(`${target.displayName} marked as ${nextStatus}.`);
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to update user status.');
    }
  };

  const handleDelete = async (target: TeamUser) => {
    if (target.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) {
      setBannerError('The primary workspace owner cannot be deleted.');
      return;
    }
    if (target.email.toLowerCase() === currentUserEmail) {
      setBannerError('You cannot delete your own currently signed-in account.');
      return;
    }
    if (!window.confirm(`Remove "${target.displayName}" (${target.email}) from Khuzama Media?`)) return;
    setBannerError(null);
    try {
      await deleteTeamUser(target);
      setBannerSuccess(`Removed ${target.email}.`);
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to delete user.');
    }
  };

  const q = searchQuery.trim().toLowerCase();
  const filteredUsers = useMemo(() => {
    return teamUsers.filter((u) => {
      const matchRole = roleFilter === 'All' || u.role === roleFilter;
      const matchStatus = statusFilter === 'All' || u.status === statusFilter;
      const matchQ =
        !q ||
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q);
      return matchRole && matchStatus && matchQ;
    });
  }, [teamUsers, roleFilter, statusFilter, q]);

  const totalCount = teamUsers.length;
  const activeCount = teamUsers.filter((u) => u.status === 'Active').length;
  const suspendedCount = teamUsers.filter((u) => u.status === 'Suspended').length;
  const adminCount = teamUsers.filter((u) => u.role === 'admin' || u.permissions.manageUsers).length;

  const groupedDefinitions = useMemo(() => {
    const groups: Array<{
      name: 'Workspace' | 'Ad Accounts' | 'Campaigns & Clients' | 'Administration';
      items: typeof PERMISSION_DEFINITIONS;
    }> = [
      { name: 'Workspace', items: [] },
      { name: 'Ad Accounts', items: [] },
      { name: 'Campaigns & Clients', items: [] },
      { name: 'Administration', items: [] },
    ];
    for (const def of PERMISSION_DEFINITIONS) {
      const grp = groups.find((g) => g.name === def.group);
      if (grp) grp.items.push(def);
    }
    return groups;
  }, []);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">Users &amp; Permissions</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Create team accounts by Google email, assign role presets, and enforce granular permissions across UI, database, and Meta API endpoints.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#1877F2] to-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:brightness-110 whitespace-nowrap transition-all self-start lg:self-auto"
        >
          <UserPlus className="h-4 w-4" />
          Create User
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Total Team Users</span>
            <Users className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">{totalCount}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Active Access</span>
            <UserCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">{activeCount}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Suspended</span>
            <UserX className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-amber-600 dark:text-amber-400 tabular-nums">{suspendedCount}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>User Admins</span>
            <ShieldCheck className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">{adminCount}</div>
        </div>
      </div>

      {bannerError && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/50 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>{bannerError}</span>
          </div>
          <button type="button" onClick={() => setBannerError(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {bannerSuccess && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/50 px-4 py-3 text-sm text-emerald-800 dark:text-emerald-300">
          <span>{bannerSuccess}</span>
          <button type="button" onClick={() => setBannerSuccess(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 rounded-xl bg-slate-200/70 dark:bg-slate-800 p-1">
            {(['All', 'Active', 'Suspended'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  statusFilter === st
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as 'All' | TeamRole)}
            aria-label="Filter by role"
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:border-blue-500 focus:outline-none"
          >
            <option value="All">All Roles</option>
            <option value="admin">Admin (Full Access)</option>
            <option value="manager">Manager</option>
            <option value="analyst">Analyst</option>
            <option value="viewer">Viewer</option>
            <option value="custom">Custom</option>
          </select>
        </div>

        <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          Showing {filteredUsers.length} of {teamUsers.length} users
        </span>
      </div>

      {/* Users List */}
      {filteredUsers.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-12 text-center">
          <Users className="mx-auto h-8 w-8 text-slate-300 dark:text-slate-600" />
          <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">No Team Users Match Filter</h3>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Create a user with their Google email address and select the exact permissions they need.
          </p>
          <button
            type="button"
            onClick={openCreateModal}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
          >
            <Plus className="h-4 w-4" />
            Create User
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredUsers.map((member) => {
            const isOwner = member.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
            const isSelf = member.email.toLowerCase() === currentUserEmail;
            const canEditMember = !isOwner || isSuperAdmin;
            const enabledList = PERMISSION_DEFINITIONS.filter((def) => member.permissions[def.key]);
            const enabledCount = countEnabledPermissions(member.permissions);

            return (
              <article
                key={member.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xs hover:border-blue-200 dark:hover:border-blue-800/80 transition-all"
              >
                <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-5">
                  {/* Left: User Identity */}
                  <div className="flex items-start gap-3.5 min-w-0 xl:w-80 shrink-0">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#1877F2] to-indigo-600 text-sm font-bold text-white shadow-xs">
                      {member.displayName.slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">
                          {member.displayName}
                        </h3>
                        {isOwner && (
                          <span className="rounded-md bg-indigo-50 dark:bg-indigo-950/70 border border-indigo-200 dark:border-indigo-800 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-indigo-700 dark:text-indigo-300">
                            Owner
                          </span>
                        )}
                        {isSelf && !isOwner && (
                          <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                            You
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                        <Mail className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate font-mono">{member.email}</span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          {ROLE_LABELS[member.role]}
                        </span>
                        <span aria-hidden="true" className="text-slate-400">·</span>
                        <span
                          className={`font-semibold ${
                            member.status === 'Active'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {member.status}
                        </span>
                        <span aria-hidden="true" className="text-slate-400">·</span>
                        <span className="text-slate-500 dark:text-slate-400">
                          {member.lastLoginAt
                            ? `Last login ${formatDateTime(member.lastLoginAt)}`
                            : `Added ${formatDateShort(member.createdAt)} (Pending sign-in)`}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Middle: Enabled Permissions Overview */}
                  <div className="flex-1 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                        <Shield className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                        Granted Permissions ({enabledCount}/{PERMISSION_DEFINITIONS.length})
                      </span>
                    </div>

                    {enabledList.length === 0 ? (
                      <p className="text-xs text-slate-400 dark:text-slate-500">
                        No permissions assigned yet.
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {enabledList.map((perm) => (
                          <span
                            key={perm.key}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200"
                          >
                            <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                            {perm.label}
                          </span>
                        ))}
                      </div>
                    )}

                    {member.notes && (
                      <p className="text-xs text-slate-500 dark:text-slate-400">Note: {member.notes}</p>
                    )}
                  </div>

                  {/* Right: Actions */}
                  <div className="flex flex-wrap items-center gap-2 xl:justify-end shrink-0">
                    {canEditMember && (
                      <button
                        type="button"
                        onClick={() => openEditModal(member)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition-colors"
                      >
                        <Edit2 className="h-3.5 w-3.5" />
                        Edit Permissions
                      </button>
                    )}

                    {!isOwner && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleToggleStatus(member)}
                          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                            member.status === 'Active'
                              ? 'border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/60'
                              : 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60'
                          }`}
                        >
                          {member.status === 'Active' ? (
                            <>
                              <UserX className="h-3.5 w-3.5" />
                              Suspend
                            </>
                          ) : (
                            <>
                              <UserCheck className="h-3.5 w-3.5" />
                              Activate
                            </>
                          )}
                        </button>

                        {!isSelf && (
                          <button
                            type="button"
                            onClick={() => handleDelete(member)}
                            title="Delete User"
                            className="rounded-xl border border-slate-200 dark:border-slate-700 p-2 text-slate-400 dark:text-slate-500 hover:border-red-200 dark:hover:border-red-800 hover:text-red-600 dark:hover:text-red-400 transition-colors"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Modal: Create / Edit User & Permissions */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <form
            onSubmit={handleSubmit}
            className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                  {editingUser ? `Edit Permissions — ${editingUser.displayName}` : 'Create New Team User'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Assign a role preset or customize exact permissions for this user.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Display Name *
                </label>
                <input
                  required
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="e.g. Rahim Hasan"
                  className={inputCls}
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Google Email Address *
                </label>
                <input
                  required
                  type="email"
                  disabled={!!editingUser}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="teammate@gmail.com"
                  className={`${inputCls} font-mono`}
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Role Preset
                </label>
                <select
                  value={role}
                  onChange={(e) => handleSelectRole(e.target.value as TeamRole)}
                  className={inputCls}
                >
                  <option value="admin">Admin (Full Access)</option>
                  <option value="manager">Account &amp; Campaign Manager</option>
                  <option value="analyst">Campaign Analyst</option>
                  <option value="viewer">Read-Only Viewer</option>
                  <option value="custom">Custom Permissions</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Account Status
                </label>
                <select
                  value={status}
                  disabled={editingUser?.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()}
                  onChange={(e) => setStatus(e.target.value as TeamUserStatus)}
                  className={inputCls}
                >
                  <option value="Active">Active</option>
                  <option value="Suspended">Suspended</option>
                </select>
              </div>
            </div>

            {/* Granular Permissions Grid */}
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                    Permissions ({countEnabledPermissions(permissions)} of {PERMISSION_DEFINITIONS.length} enabled)
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Selecting a preset fills defaults; toggling any item switches to Custom if needed.
                  </p>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => handleSelectRole('admin')}
                    className="font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    Select All
                  </button>
                  <span className="text-slate-300 dark:text-slate-700">|</span>
                  <button
                    type="button"
                    onClick={() => {
                      setPermissions({ ...EMPTY_PERMISSIONS });
                      setRole('custom');
                    }}
                    className="font-semibold text-slate-500 dark:text-slate-400 hover:underline"
                  >
                    Clear All
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {groupedDefinitions.map((group) => (
                  <div
                    key={group.name}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3.5 space-y-2.5"
                  >
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {group.name}
                    </div>
                    <div className="space-y-2">
                      {group.items.map((perm) => {
                        const checked = Boolean(permissions[perm.key]);
                        return (
                          <label
                            key={perm.key}
                            className={`flex items-start gap-2.5 rounded-xl border p-2.5 cursor-pointer transition-colors ${
                              checked
                                ? 'border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900'
                                : 'border-slate-200/80 dark:border-slate-800 bg-white/60 dark:bg-slate-900/50 hover:bg-white dark:hover:bg-slate-900'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => handleTogglePermission(perm.key)}
                              className="mt-0.5 h-4 w-4 rounded accent-blue-600 shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-slate-900 dark:text-white leading-snug">
                                {perm.label}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                                {perm.description}
                              </div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Internal Note (Optional)
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Media buyer assigned to retail clients"
                className={inputCls}
              />
            </div>

            <div className="rounded-xl border border-blue-200/70 dark:border-blue-900/70 bg-blue-50/70 dark:bg-blue-950/40 px-3.5 py-2.5 text-xs text-blue-800 dark:text-blue-200 leading-relaxed">
              Created users simply sign in with Google using the exact email address entered above. Access and Meta API permissions take effect immediately.
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
              >
                {busy ? 'Saving…' : editingUser ? 'Save Permissions' : 'Create User'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

import { useEffect, useState, type FormEvent } from 'react';
import { Copy, KeyRound, Plus, Shield, Trash2, UserCog, X } from 'lucide-react';
import { api } from '../api';
import type { AdminUserSummary, InviteCodeItem, RegistrationMode } from '../types';

interface AdminPanelProps {
  currentUserId: string;
  initialRegistrationMode?: RegistrationMode;
  onNotify: (msg: string) => void;
}

export function AdminPanel({
  currentUserId,
  initialRegistrationMode = 'invite',
  onNotify,
}: AdminPanelProps) {
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [invites, setInvites] = useState<InviteCodeItem[]>([]);
  const [regMode, setRegMode] = useState<RegistrationMode>(initialRegistrationMode);
  const [loading, setLoading] = useState(true);
  const [inviteNote, setInviteNote] = useState('');
  const [inviteMaxUses, setInviteMaxUses] = useState(1);
  const [inviteDays, setInviteDays] = useState('7');
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [resetUserId, setResetUserId] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState('');

  useEffect(() => {
    setRegMode(initialRegistrationMode);
  }, [initialRegistrationMode]);

  async function loadAll() {
    setLoading(true);
    try {
      const [uRes, iRes] = await Promise.all([api.getAdminUsers(), api.getAdminInvites()]);
      setUsers(uRes.users);
      setInvites(iRes.invites);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load admin data');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function handleRegModeChange(next: RegistrationMode) {
    try {
      await api.updateAdminSettings({ registration_mode: next });
      setRegMode(next);
      onNotify(`Registration set to ${next}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update registration mode');
    }
  }

  async function handleCreateInvite(e: FormEvent) {
    e.preventDefault();
    setCreatingInvite(true);
    try {
      const days = Number(inviteDays);
      const res = await api.createAdminInvite({
        note: inviteNote.trim() || undefined,
        maxUses: inviteMaxUses,
        expiresInDays: Number.isFinite(days) && days > 0 ? days : null,
      });
      setInvites((prev) => [res.invite, ...prev]);
      setInviteNote('');
      try {
        await navigator.clipboard.writeText(res.invite.code);
        onNotify(`Invite ${res.invite.code} created & copied`);
      } catch {
        onNotify(`Invite ${res.invite.code} created`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create invite');
    } finally {
      setCreatingInvite(false);
    }
  }

  async function handleRevokeInvite(code: string) {
    try {
      await api.revokeAdminInvite(code);
      setInvites((prev) => prev.map((i) => (i.code === code ? { ...i, revoked: true } : i)));
      onNotify(`Revoked ${code}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to revoke invite');
    }
  }

  async function handleToggleRole(u: AdminUserSummary) {
    const nextRole = u.role === 'admin' ? 'user' : 'admin';
    try {
      await api.updateAdminUser(u.id, { role: nextRole });
      setUsers((prev) => prev.map((x) => (x.id === u.id ? { ...x, role: nextRole } : x)));
      onNotify(`${u.username} is now ${nextRole}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update role');
    }
  }

  async function handleResetPassword(e: FormEvent) {
    e.preventDefault();
    if (!resetUserId || resetPassword.length < 6) {
      onNotify('Password must be at least 6 characters');
      return;
    }
    try {
      await api.updateAdminUser(resetUserId, { newPassword: resetPassword });
      setResetUserId(null);
      setResetPassword('');
      onNotify('Password reset');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to reset password');
    }
  }

  async function handleDeleteUser(u: AdminUserSummary) {
    if (!window.confirm(`Delete user "${u.username}" and all their personal data? Shared catalog stays intact.`)) {
      return;
    }
    try {
      await api.deleteAdminUser(u.id);
      setUsers((prev) => prev.filter((x) => x.id !== u.id));
      onNotify(`Deleted ${u.username}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete user');
    }
  }

  return (
    <div className="space-y-5">
      {/* Registration Mode */}
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4 text-[var(--brand)]" />
          <h3 className="text-sm font-bold text-[var(--text)]">Registration Mode</h3>
        </div>
        <p className="text-xs text-[var(--text-muted)]">
          Control who can create new accounts on this DropSignal instance.
        </p>
        <div className="grid grid-cols-3 gap-2">
          {([
            { id: 'invite', label: 'Invite only', desc: 'Requires code' },
            { id: 'open', label: 'Open', desc: 'Anyone can join' },
            { id: 'closed', label: 'Closed', desc: 'No new signups' },
          ] as const).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => handleRegModeChange(opt.id)}
              className={`rounded-xl border px-3 py-2.5 text-left transition cursor-pointer ${
                regMode === opt.id
                  ? 'border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--text)]'
                  : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              <div className="text-xs font-bold">{opt.label}</div>
              <div className="text-[10px] opacity-75 mt-0.5">{opt.desc}</div>
            </button>
          ))}
        </div>
      </div>

      {/* Invite Codes */}
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-[var(--brand)]" />
          <h3 className="text-sm font-bold text-[var(--text)]">Invite Codes</h3>
        </div>
        <form onSubmit={handleCreateInvite} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
          <input
            type="text"
            value={inviteNote}
            onChange={(e) => setInviteNote(e.target.value)}
            placeholder="Note (e.g. Friend's name)"
            className="sm:col-span-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--text)]"
          />
          <div className="flex gap-2">
            <input
              type="number"
              min={1}
              max={100}
              value={inviteMaxUses}
              onChange={(e) => setInviteMaxUses(Number(e.target.value) || 1)}
              title="Max uses"
              className="w-16 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-2 py-2 text-xs text-[var(--text)]"
            />
            <select
              value={inviteDays}
              onChange={(e) => setInviteDays(e.target.value)}
              className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-2 py-2 text-xs text-[var(--text)]"
            >
              <option value="1">1 day</option>
              <option value="7">7 days</option>
              <option value="30">30 days</option>
              <option value="0">No expiry</option>
            </select>
          </div>
          <button
            type="submit"
            disabled={creatingInvite}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold px-3 py-2 hover:opacity-90 disabled:opacity-60 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Generate
          </button>
        </form>

        {invites.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">No invite codes yet.</p>
        ) : (
          <div className="divide-y divide-[var(--border)] border border-[var(--border)] rounded-xl overflow-hidden">
            {invites.map((inv) => {
              const exhausted = inv.uses >= inv.maxUses;
              const expired = Boolean(inv.expiresAt && Date.parse(inv.expiresAt) < Date.now());
              const inactive = inv.revoked || exhausted || expired;
              return (
                <div key={inv.code} className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-[var(--bg)]/50">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className={`font-mono text-xs font-bold ${inactive ? 'line-through opacity-50' : 'text-[var(--text)]'}`}>
                        {inv.code}
                      </span>
                      <span className="text-[10px] text-[var(--text-muted)]">
                        {inv.uses}/{inv.maxUses} used
                      </span>
                      {inv.revoked && <span className="text-[10px] text-red-400 font-semibold">Revoked</span>}
                      {!inv.revoked && expired && <span className="text-[10px] text-amber-400 font-semibold">Expired</span>}
                      {!inv.revoked && !expired && exhausted && <span className="text-[10px] text-[var(--text-muted)] font-semibold">Used</span>}
                    </div>
                    {inv.note && <div className="text-[11px] text-[var(--text-muted)] truncate">{inv.note}</div>}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {!inactive && (
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(inv.code);
                          onNotify(`Copied ${inv.code}`);
                        }}
                        className="p-1.5 rounded-lg border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
                        title="Copy invite code"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {!inv.revoked && (
                      <button
                        type="button"
                        onClick={() => handleRevokeInvite(inv.code)}
                        className="p-1.5 rounded-lg border border-[var(--border)] text-[var(--text-muted)] hover:text-red-400 cursor-pointer"
                        title="Revoke invite code"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Users */}
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <UserCog className="w-4 h-4 text-[var(--brand)]" />
          <h3 className="text-sm font-bold text-[var(--text)]">Users ({users.length})</h3>
        </div>
        {loading ? (
          <p className="text-xs text-[var(--text-muted)]">Loading users…</p>
        ) : (
          <div className="divide-y divide-[var(--border)] border border-[var(--border)] rounded-xl overflow-hidden">
            {users.map((u) => {
              const isSelf = u.id === currentUserId;
              return (
                <div key={u.id} className="p-3.5 bg-[var(--bg)]/50 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-[var(--text)]">{u.username}</span>
                        <span
                          className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded-full ${
                            u.role === 'admin'
                              ? 'bg-[var(--brand-soft)] text-[var(--brand)]'
                              : 'bg-[var(--surface-raised)] text-[var(--text-muted)]'
                          }`}
                        >
                          {u.role}
                        </span>
                        {isSelf && <span className="text-[10px] text-[var(--text-muted)]">(you)</span>}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {u.artistCount} tracked artist{u.artistCount === 1 ? '' : 's'}
                      </div>
                    </div>
                    {!isSelf && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleToggleRole(u)}
                          className="text-[11px] font-semibold px-2.5 py-1 rounded-lg border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
                        >
                          Make {u.role === 'admin' ? 'user' : 'admin'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setResetUserId(resetUserId === u.id ? null : u.id);
                            setResetPassword('');
                          }}
                          className="text-[11px] font-semibold px-2.5 py-1 rounded-lg border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
                        >
                          Reset password
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteUser(u)}
                          className="p-1.5 rounded-lg border border-[var(--border)] text-[var(--text-muted)] hover:text-red-400 cursor-pointer"
                          title={`Delete ${u.username}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                  {resetUserId === u.id && (
                    <form onSubmit={handleResetPassword} className="flex gap-2 pt-1">
                      <input
                        type="password"
                        value={resetPassword}
                        onChange={(e) => setResetPassword(e.target.value)}
                        placeholder="New password (min 6 chars)"
                        className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs text-[var(--text)]"
                        required
                      />
                      <button
                        type="submit"
                        className="rounded-lg bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold px-3 py-1.5 cursor-pointer"
                      >
                        Save
                      </button>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

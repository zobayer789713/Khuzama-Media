import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { User, onAuthStateChanged, signInWithPopup, signOut as fbSignOut } from 'firebase/auth';
import { doc, getDoc, onSnapshot, serverTimestamp, setDoc, Timestamp, updateDoc } from 'firebase/firestore';
import { auth, db, googleAuthProvider } from './firebase';
import { EMPTY_PERMISSIONS, FULL_PERMISSIONS, normalizePermissions } from './permissions';
import type { PermissionKey, TeamRole, TeamUser, TeamUserStatus, UserPermissions } from '../types';

export const BOOTSTRAP_ADMIN_EMAIL = 'hridoy.az789@gmail.com';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  hasAccess: boolean;
  isSuspended: boolean;
  teamUser: TeamUser | null;
  permissions: UserPermissions;
  can: (perm: PermissionKey) => boolean;
  authError: string | null;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  getToken: () => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function toDateVal(val: any): Date {
  if (!val) return new Date();
  if (val instanceof Timestamp) return val.toDate();
  if (val instanceof Date) return val;
  if (typeof val?.toDate === 'function') return val.toDate();
  return new Date(val);
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [hasAccess, setHasAccess] = useState(false);
  const [isSuspended, setIsSuspended] = useState(false);
  const [teamUser, setTeamUser] = useState<TeamUser | null>(null);
  const [permissions, setPermissions] = useState<UserPermissions>(EMPTY_PERMISSIONS);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    let teamUnsub: (() => void) | null = null;

    const authUnsub = onAuthStateChanged(auth, async (nextUser) => {
      if (teamUnsub) {
        teamUnsub();
        teamUnsub = null;
      }

      setUser(nextUser);
      setAuthError(null);

      if (!nextUser || !nextUser.emailVerified || !nextUser.email) {
        setIsSuperAdmin(false);
        setHasAccess(false);
        setIsSuspended(false);
        setTeamUser(null);
        setPermissions(EMPTY_PERMISSIONS);
        setLoading(false);
        return;
      }

      const emailLower = nextUser.email.trim().toLowerCase();
      const superAdmin = emailLower === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
      setIsSuperAdmin(superAdmin);

      if (superAdmin) {
        setHasAccess(true);
        setIsSuspended(false);
        setPermissions({ ...FULL_PERMISSIONS });
        setLoading(false);

        // Sync bootstrap admin doc & super-admin team_users record in background
        try {
          const adminRef = doc(db, 'admins', nextUser.uid);
          const adminSnap = await getDoc(adminRef);
          if (!adminSnap.exists()) {
            await setDoc(adminRef, {
              uid: nextUser.uid,
              email: emailLower,
              displayName: nextUser.displayName || 'Agency Owner',
              role: 'admin',
              createdAt: serverTimestamp(),
            });
          }

          const teamRef = doc(db, 'team_users', emailLower);
          const teamSnap = await getDoc(teamRef);
          if (!teamSnap.exists()) {
            await setDoc(teamRef, {
              id: emailLower,
              email: emailLower,
              displayName: nextUser.displayName || 'Agency Owner',
              role: 'admin',
              status: 'Active',
              permissions: { ...FULL_PERMISSIONS },
              notes: 'Primary Workspace Owner',
              uid: nextUser.uid,
              lastLoginAt: serverTimestamp(),
              createdByEmail: emailLower,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else {
            await updateDoc(teamRef, {
              uid: nextUser.uid,
              lastLoginAt: serverTimestamp(),
            });
          }
        } catch {
          // Non-fatal background sync
        }
        return;
      }

      // Non-owner verified user: subscribe to their /team_users/{emailLower} record
      setLoading(true);
      let syncedLogin = false;
      const teamRef = doc(db, 'team_users', emailLower);

      teamUnsub = onSnapshot(
        teamRef,
        async (snap) => {
          if (!snap.exists()) {
            setTeamUser(null);
            setHasAccess(false);
            setIsSuspended(false);
            setPermissions(EMPTY_PERMISSIONS);
            setLoading(false);
            return;
          }

          const v = snap.data();
          const status = (v.status as TeamUserStatus) || 'Suspended';
          const role = (v.role as TeamRole) || 'viewer';
          const resolvedPerms = normalizePermissions(v.permissions, role);

          const mapped: TeamUser = {
            id: v.id || snap.id,
            email: v.email || emailLower,
            displayName: v.displayName || nextUser.displayName || emailLower,
            role,
            status,
            permissions: resolvedPerms,
            notes: v.notes || '',
            uid: v.uid || null,
            lastLoginAt: v.lastLoginAt ? toDateVal(v.lastLoginAt) : null,
            createdByEmail: v.createdByEmail || BOOTSTRAP_ADMIN_EMAIL,
            createdAt: toDateVal(v.createdAt),
            updatedAt: toDateVal(v.updatedAt),
          };

          setTeamUser(mapped);

          if (status !== 'Active') {
            setHasAccess(false);
            setIsSuspended(true);
            setPermissions(EMPTY_PERMISSIONS);
            setLoading(false);
            return;
          }

          setHasAccess(true);
          setIsSuspended(false);
          setPermissions(resolvedPerms);
          setLoading(false);

          if (!syncedLogin) {
            syncedLogin = true;
            try {
              await updateDoc(teamRef, {
                uid: nextUser.uid,
                lastLoginAt: serverTimestamp(),
              });
            } catch {
              // Non-fatal login timestamp sync
            }
          }
        },
        () => {
          setTeamUser(null);
          setHasAccess(false);
          setIsSuspended(false);
          setPermissions(EMPTY_PERMISSIONS);
          setLoading(false);
        }
      );
    });

    return () => {
      authUnsub();
      if (teamUnsub) teamUnsub();
    };
  }, []);

  const signIn = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err: any) {
      setAuthError(err?.message || 'Sign-in failed. Please try again.');
    }
  };

  const signOut = async () => {
    setAuthError(null);
    await fbSignOut(auth);
  };

  const getToken = async () => {
    if (!auth.currentUser) return null;
    return auth.currentUser.getIdToken();
  };

  const can = useCallback(
    (perm: PermissionKey) => {
      if (isSuperAdmin) return true;
      if (!hasAccess) return false;
      return Boolean(permissions[perm]);
    },
    [isSuperAdmin, hasAccess, permissions]
  );

  const isAdmin = isSuperAdmin || (hasAccess && (teamUser?.role === 'admin' || permissions.manageUsers));

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isAdmin,
        isSuperAdmin,
        hasAccess,
        isSuspended,
        teamUser,
        permissions,
        can,
        authError,
        signIn,
        signOut,
        getToken,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

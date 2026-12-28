import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  EmailAuthProvider,
  User,
  createUserWithEmailAndPassword,
  linkWithCredential,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as fbSignOut,
  updatePassword,
  updateProfile,
} from 'firebase/auth';
import { doc, getDoc, onSnapshot, serverTimestamp, setDoc, Timestamp, updateDoc } from 'firebase/firestore';
import { auth, db, googleAuthProvider } from './firebase';
import { EMPTY_PERMISSIONS, FULL_PERMISSIONS, normalizePermissions } from './permissions';
import type { PermissionKey, TeamRole, TeamUser, TeamUserStatus, UserPermissions } from '../types';

export const BOOTSTRAP_ADMIN_EMAIL = 'hridoy.az789@gmail.com';
export const BOOTSTRAP_ADMIN_EMAILS = ['hridoy.az789@gmail.com', 'bunonghar17@gmail.com'] as const;

export function isBootstrapAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  return BOOTSTRAP_ADMIN_EMAILS.some((adminEmail) => adminEmail.toLowerCase() === normalized);
}

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  isAdmin: boolean;
  isStrictAdmin: boolean;
  isSuperAdmin: boolean;
  hasAccess: boolean;
  isSuspended: boolean;
  needsEmailVerification: boolean;
  hasPasswordProvider: boolean;
  teamUser: TeamUser | null;
  permissions: UserPermissions;
  can: (perm: PermissionKey) => boolean;
  authError: string | null;
  clearAuthError: () => void;
  signIn: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (email: string, password: string, displayName?: string) => Promise<{ verificationSent: boolean }>;
  sendPasswordReset: (email: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshUserVerification: () => Promise<boolean>;
  linkOrUpdatePassword: (newPassword: string) => Promise<void>;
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

export function formatFirebaseAuthError(err: any): string {
  const code = String(err?.code || '');
  switch (code) {
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not enabled in Firebase Authentication yet. Enable Email/Password in Firebase Console -> Authentication -> Sign-in method, or use One-Click Google Sign-In above.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid Gmail or password. If this Gmail normally uses Google Sign-In, sign in once with Google above and set a password in Settings, or use "Forgot / Set Password?".';
    case 'auth/email-already-in-use':
      return 'An account already exists for this email. Try Sign In with Password, reset your password, or use One-Click Google Sign-In.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    case 'auth/too-many-requests':
      return 'Too many attempts right now. Please wait a moment or use One-Click Google Sign-In.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in popup was closed before completing.';
    case 'auth/popup-blocked':
      return 'Sign-in pop-up was blocked by your browser. Please allow pop-ups and try again.';
    case 'auth/unauthorized-domain':
      return `This preview domain (${typeof window !== 'undefined' ? window.location.hostname : ''}) is not in Firebase Authorized Domains yet. Add it in Firebase Console -> Authentication -> Settings -> Authorized domains, or sign in with Gmail & Password.`;
    case 'auth/requires-recent-login':
      return 'For security, please sign out and sign back in with Google before setting or changing your password.';
    case 'auth/provider-already-linked':
      return 'A password login is already linked to this account.';
    default:
      return err?.message || 'Authentication failed. Please try again.';
  }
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
  const [providerVersion, setProviderVersion] = useState(0);
  const teamUnsubRef = useRef<(() => void) | null>(null);

  const clearTeamUnsub = useCallback(() => {
    if (teamUnsubRef.current) {
      teamUnsubRef.current();
      teamUnsubRef.current = null;
    }
  }, []);

  const evaluateUser = useCallback(
    async (nextUser: User | null) => {
      clearTeamUnsub();
      setUser(nextUser);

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
      const superAdmin = isBootstrapAdminEmail(emailLower);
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
              notes: 'Workspace Super Admin',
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

      teamUnsubRef.current = onSnapshot(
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
    },
    [clearTeamUnsub]
  );

  useEffect(() => {
    const authUnsub = onAuthStateChanged(auth, (nextUser) => {
      setAuthError(null);
      void evaluateUser(nextUser);
    });

    return () => {
      authUnsub();
      clearTeamUnsub();
    };
  }, [clearTeamUnsub, evaluateUser]);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const signIn = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err: any) {
      setAuthError(formatFirebaseAuthError(err));
    }
  };

  const signInWithEmail = async (email: string, password: string) => {
    setAuthError(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      const msg = 'Please enter both your Gmail/email and password.';
      setAuthError(msg);
      throw new Error(msg);
    }
    try {
      await signInWithEmailAndPassword(auth, trimmedEmail, password);
    } catch (err: any) {
      const msg = formatFirebaseAuthError(err);
      setAuthError(msg);
      throw new Error(msg);
    }
  };

  const registerWithEmail = async (
    email: string,
    password: string,
    displayName?: string
  ): Promise<{ verificationSent: boolean }> => {
    setAuthError(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      const msg = 'Please enter both your Gmail/email and a password (6+ characters).';
      setAuthError(msg);
      throw new Error(msg);
    }
    try {
      const cred = await createUserWithEmailAndPassword(auth, trimmedEmail, password);
      if (displayName?.trim()) {
        await updateProfile(cred.user, { displayName: displayName.trim().slice(0, 120) });
      }
      let verificationSent = false;
      if (!cred.user.emailVerified) {
        try {
          await sendEmailVerification(cred.user);
          verificationSent = true;
        } catch {
          verificationSent = false;
        }
      }
      return { verificationSent };
    } catch (err: any) {
      const msg = formatFirebaseAuthError(err);
      setAuthError(msg);
      throw new Error(msg);
    }
  };

  const sendPasswordReset = async (email: string) => {
    setAuthError(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      const msg = 'Enter your Gmail/email address first so we can send a password setup/reset link.';
      setAuthError(msg);
      throw new Error(msg);
    }
    try {
      await sendPasswordResetEmail(auth, trimmedEmail);
    } catch (err: any) {
      const msg = formatFirebaseAuthError(err);
      setAuthError(msg);
      throw new Error(msg);
    }
  };

  const resendVerificationEmail = async () => {
    if (!auth.currentUser) throw new Error('No signed-in user.');
    try {
      await sendEmailVerification(auth.currentUser);
    } catch (err: any) {
      throw new Error(formatFirebaseAuthError(err));
    }
  };

  const refreshUserVerification = async (): Promise<boolean> => {
    if (!auth.currentUser) return false;
    await auth.currentUser.reload();
    await auth.currentUser.getIdToken(true);
    const updatedUser = auth.currentUser;
    await evaluateUser(updatedUser);
    return Boolean(updatedUser?.emailVerified);
  };

  const linkOrUpdatePassword = async (newPassword: string) => {
    const current = auth.currentUser;
    if (!current || !current.email) {
      throw new Error('Sign in with your account first.');
    }
    if (newPassword.length < 6) {
      throw new Error('Password must be at least 6 characters long.');
    }
    const alreadyHasPassword = current.providerData.some((p) => p.providerId === 'password');
    try {
      if (alreadyHasPassword) {
        await updatePassword(current, newPassword);
      } else {
        const cred = EmailAuthProvider.credential(current.email, newPassword);
        await linkWithCredential(current, cred);
      }
      await current.reload();
      setProviderVersion((v) => v + 1);
    } catch (err: any) {
      throw new Error(formatFirebaseAuthError(err));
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

  const isStrictAdmin = isSuperAdmin || (hasAccess && teamUser?.role === 'admin');
  const isAdmin = isSuperAdmin || (hasAccess && (teamUser?.role === 'admin' || permissions.manageUsers));
  const needsEmailVerification = Boolean(user && user.email && !user.emailVerified);
  const hasPasswordProvider = React.useMemo(
    () => Boolean(user?.providerData?.some((p) => p.providerId === 'password')),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user, providerVersion]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isAdmin,
        isStrictAdmin,
        isSuperAdmin,
        hasAccess,
        isSuspended,
        needsEmailVerification,
        hasPasswordProvider,
        teamUser,
        permissions,
        can,
        authError,
        clearAuthError,
        signIn,
        signInWithEmail,
        registerWithEmail,
        sendPasswordReset,
        resendVerificationEmail,
        refreshUserVerification,
        linkOrUpdatePassword,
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

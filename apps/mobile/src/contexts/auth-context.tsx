import { createContext, useContext, useEffect, useRef, useState, useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Session, User } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";

interface Membership {
  id: string;
  organization_id: string;
  role: string;
  status: string;
}

interface AuthContextType {
  session: Session | null;
  user: User | null;
  memberships: Membership[];
  activeOrgId: string | null;
  isLoading: boolean;
  authError: string | null;
  reloadMemberships: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<{ error?: string }>;
  signUp: (email: string, password: string, fullName: string) => Promise<{ error?: string }>;
  signOut: () => Promise<void>;
  setActiveOrg: (orgId: string) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [activeOrgId, setActiveOrgId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const currentUser = useRef<string | null>(null),
    loadedFor = useRef<string | null>(null),
    revision = useRef(0);
  const invalidateRequests = useCallback(() => {
    ++revision.current;
    loadedFor.current = null;
  }, []);
  const loadMemberships = useCallback(async (userId: string) => {
    if (loadedFor.current === userId) return;
    loadedFor.current = userId;
    const request = ++revision.current;
    setIsLoading(true);
    setAuthError(null);
    try {
      const { data, error } = await supabase
        .from("memberships")
        .select("id, organization_id, role, status")
        .eq("user_id", userId)
        .eq("status", "active");
      if (error) throw error;
      if (request !== revision.current || currentUser.current !== userId) return;
      const mems = (data ?? []) as Membership[];
      setMemberships(mems);
      setActiveOrgId((previous) =>
        mems.some((m) => m.organization_id === previous)
          ? previous
          : (mems[0]?.organization_id ?? null),
      );
    } catch {
      if (request !== revision.current || currentUser.current !== userId) return;
      loadedFor.current = null;
      setMemberships([]);
      setActiveOrgId(null);
      setAuthError("Não foi possível carregar suas organizações. Tente novamente.");
    } finally {
      if (request === revision.current && currentUser.current === userId) setIsLoading(false);
    }
  }, []);
  useEffect(() => {
    let alive = true,
      eventSeen = false;
    const apply = (next: Session | null) => {
      if (!alive) return;
      const id = next?.user.id ?? null;
      if (currentUser.current !== id) {
        ++revision.current;
        currentUser.current = id;
        loadedFor.current = null;
        queryClient.clear();
        setMemberships([]);
        setActiveOrgId(null);
        setAuthError(null);
      }
      setSession(next);
      if (id) void loadMemberships(id);
      else setIsLoading(false);
    };
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, next) => {
      eventSeen = true;
      apply(next);
    });
    void supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (!alive || eventSeen) return;
        if (error) {
          setAuthError("Não foi possível verificar a sessão. Tente novamente.");
          setIsLoading(false);
          return;
        }
        apply(data.session);
      })
      .catch(() => {
        if (alive && !eventSeen) {
          setAuthError("Não foi possível verificar a sessão. Tente novamente.");
          setIsLoading(false);
        }
      });
    return () => {
      alive = false;
      invalidateRequests();
      subscription.unsubscribe();
    };
  }, [loadMemberships, queryClient, invalidateRequests]);
  async function reloadMemberships() {
    loadedFor.current = null;
    try {
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;
      if (!data.session) {
        currentUser.current = null;
        setSession(null);
        setAuthError(null);
        setIsLoading(false);
        queryClient.clear();
        return;
      }
      if (currentUser.current !== data.session.user.id) {
        ++revision.current;
        queryClient.clear();
        setMemberships([]);
        setActiveOrgId(null);
      }
      currentUser.current = data.session.user.id;
      setSession(data.session);
      await loadMemberships(data.session.user.id);
    } catch {
      setAuthError("Não foi possível verificar a sessão. Tente novamente.");
      setIsLoading(false);
    }
  }
  async function signIn(email: string, password: string) {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return error ? { error: error.message } : {};
  }
  async function signUp(email: string, password: string, fullName: string) {
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { full_name: fullName } },
    });
    return error ? { error: error.message } : {};
  }
  async function signOut() {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    ++revision.current;
    currentUser.current = null;
    loadedFor.current = null;
    queryClient.clear();
    setSession(null);
    setMemberships([]);
    setActiveOrgId(null);
    setAuthError(null);
  }
  function setActiveOrg(orgId: string) {
    if (!memberships.some((m) => m.organization_id === orgId && m.status === "active"))
      throw new Error("Organização indisponível");
    setActiveOrgId(orgId);
  }
  return (
    <AuthContext.Provider
      value={{
        session,
        user: session?.user ?? null,
        memberships,
        activeOrgId,
        isLoading,
        authError,
        reloadMemberships,
        signIn,
        signUp,
        signOut,
        setActiveOrg,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth deve ser usado dentro de AuthProvider");
  return ctx;
}

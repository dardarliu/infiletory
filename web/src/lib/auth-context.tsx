"use client";

import { createContext, useContext, useState, useEffect, useCallback, ReactNode } from "react";
import { login as apiLogin, register as apiRegister, logout as apiLogout, setAccessToken } from "./api";

type User = {
  email: string;
  username?: string;
  display_name?: string;
};

type AuthContextType = {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, username?: string) => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const AUTH_URL = process.env.NEXT_PUBLIC_AUTH_URL!;
    fetch(`${AUTH_URL}/api/v1/refresh`, {
      method: "POST",
      credentials: "include",
    })
      .then(async (res) => {
        if (res.ok) {
          const data = await res.json();
          setAccessToken(data.access_token);
          // Decode JWT payload for user info
          const payload = JSON.parse(atob(data.access_token.split(".")[1]));
          setUser({
            email: payload.email,
            username: payload.username,
            display_name: payload.display_name,
          });
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const data = await apiLogin(email, password);
    const payload = JSON.parse(atob(data.access_token.split(".")[1]));
    setUser({
      email: payload.email,
      username: payload.username,
      display_name: payload.display_name,
    });
  }, []);

  const register = useCallback(async (email: string, password: string, username?: string) => {
    await apiRegister(email, password, username);
    // Registration requires email verification — don't set user
  }, []);

  const logout = useCallback(async () => {
    await apiLogout();
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}

"use client";

import { useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";

export default function RegisterPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);
  const { register } = useAuth();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await register(email, password);
      setSuccess(true);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  if (success) {
    return (
      <div className="flex min-h-dvh items-center justify-center px-4">
        <div className="w-full max-w-xs text-center space-y-4">
          <h1 className="text-xl font-semibold">infiletory</h1>
          <p className="text-xs text-[#737373]">check your email to verify your account, then sign in.</p>
          <Link href="/login" className="inline-block text-xs text-[#fafafa] hover:underline">
            go to sign in
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh items-center justify-center px-4">
      <div className="w-full max-w-xs space-y-6">
        <div className="text-center">
          <h1 className="text-xl font-semibold">infiletory</h1>
          <p className="text-xs text-[#737373] mt-1">create your account</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          {error && (
            <p className="text-xs text-red-400 text-center">{error}</p>
          )}
          <input
            type="email"
            placeholder="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            className="w-full bg-transparent border border-[#333] px-3 py-2 text-xs placeholder:text-[#525252] focus:outline-none focus:border-[#555]"
          />
          <input
            type="password"
            placeholder="password (12+ characters)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={12}
            className="w-full bg-transparent border border-[#333] px-3 py-2 text-xs placeholder:text-[#525252] focus:outline-none focus:border-[#555]"
          />
          <button
            type="submit"
            disabled={loading}
            className="w-full border border-[#333] py-2 text-xs hover:bg-[#111] disabled:opacity-50"
          >
            {loading ? "creating account..." : "create account"}
          </button>
        </form>

        <p className="text-center text-xs text-[#525252]">
          already have an account?{" "}
          <Link href="/login" className="text-[#fafafa] hover:underline">
            sign in
          </Link>
        </p>
      </div>
    </div>
  );
}

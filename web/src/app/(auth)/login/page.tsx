"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [errorCode, setErrorCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [showForgot, setShowForgot] = useState(false);
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotSent, setForgotSent] = useState(false);
  const { login } = useAuth();
  const router = useRouter();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setErrorCode("");
    setLoading(true);
    try {
      await login(email, password);
      router.push("/");
    } catch (err: any) {
      setError(err.message);
      setErrorCode(err.code || "");
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotPassword(e: React.FormEvent) {
    e.preventDefault();
    setForgotLoading(true);
    const AUTH_URL = process.env.NEXT_PUBLIC_AUTH_URL!;
    await fetch(`${AUTH_URL}/api/v1/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: forgotEmail }),
    }).catch(() => {});
    setForgotLoading(false);
    setForgotSent(true);
  }

  if (showForgot) {
    return (
      <div className="flex min-h-dvh items-center justify-center px-4">
        <div className="w-full max-w-xs space-y-6">
          <div className="text-center">
            <h1 className="text-xl font-semibold">infiletory</h1>
            <p className="text-xs text-[#737373] mt-1">reset your password</p>
          </div>

          {forgotSent ? (
            <div className="text-center space-y-4">
              <p className="text-xs text-[#737373]">if an account with that email exists, we've sent a reset link.</p>
              <button
                onClick={() => { setShowForgot(false); setForgotSent(false); setForgotEmail(""); }}
                className="text-xs text-[#fafafa] hover:underline"
              >
                back to sign in
              </button>
            </div>
          ) : (
            <form onSubmit={handleForgotPassword} className="space-y-3">
              <input
                type="email"
                placeholder="email"
                value={forgotEmail}
                onChange={(e) => setForgotEmail(e.target.value)}
                required
                className="w-full bg-transparent border border-[#333] px-3 py-2 text-xs placeholder:text-[#525252] focus:outline-none focus:border-[#555]"
              />
              <button
                type="submit"
                disabled={forgotLoading}
                className="w-full border border-[#333] py-2 text-xs hover:bg-[#111] disabled:opacity-50"
              >
                {forgotLoading ? "sending..." : "send reset link"}
              </button>
              <p className="text-center">
                <button
                  type="button"
                  onClick={() => setShowForgot(false)}
                  className="text-xs text-[#525252] hover:underline"
                >
                  back to sign in
                </button>
              </p>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh items-center justify-center px-4">
      <div className="w-full max-w-xs space-y-6">
        <div className="text-center">
          <h1 className="text-xl font-semibold">infiletory</h1>
          <p className="text-xs text-[#737373] mt-1">sign in to your account</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          {error && (
            <div className="text-center">
              <p className="text-xs text-red-400">{error}</p>
              {errorCode === "email_not_verified" && (
                <p className="text-xs text-[#525252] mt-1">check your inbox for a verification link.</p>
              )}
              {errorCode === "invalid_credentials" && (
                <p className="text-xs text-[#525252] mt-1">if unsuccessful, wait 15 minutes and try again.</p>
              )}
            </div>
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
            placeholder="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            className="w-full bg-transparent border border-[#333] px-3 py-2 text-xs placeholder:text-[#525252] focus:outline-none focus:border-[#555]"
          />
          <button
            type="submit"
            disabled={loading}
            className="w-full border border-[#333] py-2 text-xs hover:bg-[#111] disabled:opacity-50"
          >
            {loading ? "signing in..." : "sign in"}
          </button>
        </form>

        <div className="text-center space-y-2">
          <button
            onClick={() => setShowForgot(true)}
            className="text-xs text-[#525252] hover:underline"
          >
            forgot password?
          </button>
          <p className="text-xs text-[#525252]">
            no account?{" "}
            <Link href="/register" className="text-[#fafafa] hover:underline">
              register
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}

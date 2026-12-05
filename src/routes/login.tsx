import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { GROK_PROVIDERS, authClient, authEnabled, signIn } from "@/lib/auth/client";

export const Route = createFileRoute("/login")({ component: Login });

function Login() {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onEmail(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === "up") {
        const res = await authClient.signUp.email({ email, password, name: name || email, callbackURL: "/" });
        if (res.error) throw new Error(res.error.message || "Sign up failed");
      } else {
        const res = await authClient.signIn.email({ email, password, callbackURL: "/" });
        if (res.error) throw new Error(res.error.message || "Sign in failed");
      }
      window.location.href = "/";
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center px-4 py-10">
      <div className="w-full max-w-md rounded-card border border-line bg-surface p-6">
        <p className="font-display text-2xl text-primary">Meridian</p>
        <h1 className="mt-1 font-display text-3xl">{mode === "up" ? "Create your workspace" : "Sign in"}</h1>
        <p className="mt-1 text-sm text-muted">Lists and notes stay on your account.</p>
        {authEnabled ? (
          <>
            <div className="mt-4 space-y-2">
              {GROK_PROVIDERS.map((p) => (
                <button
                  key={p.providerId}
                  type="button"
                  onClick={() => signIn(p.providerId, { callbackURL: "/" })}
                  className="w-full rounded-xl border border-line px-4 py-3 text-sm hover:bg-bg"
                >
                  Continue with {p.label}
                </button>
              ))}
            </div>
            <form onSubmit={onEmail} className="mt-4 space-y-2">
              {mode === "up" && (
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Name"
                  className="w-full rounded-xl border border-line bg-bg px-3 py-3"
                  aria-label="Name"
                />
              )}
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email"
                className="w-full rounded-xl border border-line bg-bg px-3 py-3"
                aria-label="Email"
              />
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                className="w-full rounded-xl border border-line bg-bg px-3 py-3"
                aria-label="Password"
              />
              {error && <p className="text-sm text-accent">{error}</p>}
              <button type="submit" disabled={busy} className="w-full rounded-xl bg-primary py-3 text-primary-fg">
                {busy ? "Working…" : mode === "up" ? "Create account" : "Sign in with email"}
              </button>
            </form>
            <button
              type="button"
              className="mt-3 text-sm text-muted underline"
              onClick={() => setMode(mode === "up" ? "in" : "up")}
            >
              {mode === "up" ? "Already have an account?" : "Need an account?"}
            </button>
          </>
        ) : (
          <p className="mt-4 text-sm text-muted">Sign-in is disabled.</p>
        )}
      </div>
    </main>
  );
}

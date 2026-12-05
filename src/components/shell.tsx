import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { SignedIn, SignedOut, UserButton } from "@/lib/auth/gates";

export function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-line bg-surface/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3">
          <Link to="/" className="font-display text-xl tracking-tight text-primary">
            Meridian
          </Link>
          <nav className="flex items-center gap-1 text-sm">
            <Link to="/" className="rounded-full px-3 py-2 text-ink hover:bg-bg" activeOptions={{ exact: true }}>
              Search
            </Link>
            <Link to="/lists" search={{ id: "" }} className="rounded-full px-3 py-2 text-ink hover:bg-bg">
              Pipeline
            </Link>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <SignedOut>
              <Link
                to="/login"
                className="rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-fg"
              >
                Sign in
              </Link>
            </SignedOut>
            <SignedIn>
              <UserButton />
            </SignedIn>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-5">{children}</main>
    </div>
  );
}

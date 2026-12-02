"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { createClient } from "@/lib/supabase/client";

export type NavItem = { href: string; label: string };
/** A dropdown in the link bar (e.g. "Settings ▾"); on phones its links are listed in the ☰ menu. */
export type NavGroup = { label: string; items: NavItem[] };
export type NavEntry = NavItem | NavGroup;
const isGroup = (e: NavEntry): e is NavGroup => "items" in e;

// Responsive header:
//  • default (staff boards): link bar from 1280px (xl); below that logo + account menu + ☰
//  • compact (admin, grouped dropdowns): link bar from 768px (md); ☰ only below 768px.
//    Between 768 and 1023px the "PingBoard" wordmark and the role label are hidden to make room
//    (the role is still in the account menu).
// The account menu (email, role, sign out) keeps the bar from overflowing.
export function TopNav({
  items,
  email,
  roleLabel,
  home,
  backTo,
  compact = false,
}: {
  items: NavEntry[];
  email: string;
  roleLabel: string;
  home: string;
  backTo?: NavItem;
  compact?: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false); // nav menu (small screens)
  const [acct, setAcct] = useState(false); // account menu
  const [group, setGroup] = useState<string | null>(null); // open dropdown in the link bar
  const acctRef = useRef<HTMLDivElement>(null);

  // close menus on navigation (reset while rendering, as React recommends, instead of in an effect)
  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) {
    setLastPath(pathname);
    setOpen(false);
    setAcct(false);
    setGroup(null);
  }

  // close the account menu on outside click / Escape
  useEffect(() => {
    if (!acct) return;
    const onDown = (e: MouseEvent) => {
      if (acctRef.current && !acctRef.current.contains(e.target as Node)) setAcct(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setAcct(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [acct]);

  async function signOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  const isActive = (href: string) =>
    pathname === href || (href !== home && pathname.startsWith(href));
  const initial = (email[0] ?? "?").toUpperCase();
  const flat = items.flatMap((e) => (isGroup(e) ? e.items : [e])); // ☰ menu lists every link

  // Tailwind needs whole class names, so each breakpoint variant is spelled out.
  const cls = compact
    ? { left: "lg:gap-5", bar: "hidden md:flex", toggle: "md:hidden", word: "md:hidden lg:inline", role: "hidden sm:block md:hidden lg:block" }
    : { left: "xl:gap-5", bar: "hidden xl:flex", toggle: "xl:hidden", word: "", role: "hidden sm:block" };

  const pill = (
    <motion.span
      layoutId="nav-pill"
      className="absolute inset-0 -z-10 rounded-full bg-accent-soft"
      transition={{ type: "spring", stiffness: 400, damping: 32 }}
    />
  );

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-surface/80 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
        <div className={`flex min-w-0 items-center gap-3 ${cls.left}`}>
          {backTo && (
            <Link
              href={backTo.href}
              className="flex shrink-0 items-center gap-1.5 rounded-full border border-line bg-canvas px-3 py-2 font-ui text-xs font-semibold text-muted transition-all hover:-translate-x-0.5 hover:border-accent hover:text-accent"
              title={`Back to ${backTo.label}`}
            >
              <span aria-hidden className="text-sm leading-none">←</span>
              <span className="hidden sm:inline">{backTo.label}</span>
            </Link>
          )}
          <Link href={home} className="flex shrink-0 items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/niat-shield.png" alt="NIAT" className="h-9 w-auto shrink-0" />
            <span className={`font-ui text-base font-extrabold tracking-tight text-ink ${cls.word}`}>PingBoard</span>
          </Link>

          <nav className={`items-center gap-0.5 ${cls.bar}`}>
            {items.map((it, i) => {
              if (isGroup(it)) {
                return (
                  <NavDropdown
                    key={it.label}
                    group={it}
                    open={group === it.label}
                    onOpenChange={(o) => setGroup(o ? it.label : null)}
                    isActive={isActive}
                    alignRight={i === items.length - 1}
                    pill={pill}
                  />
                );
              }
              const active = isActive(it.href);
              return (
                <Link
                  key={it.href}
                  href={it.href}
                  aria-current={active ? "page" : undefined}
                  className={`relative whitespace-nowrap rounded-full px-2.5 py-2 font-ui text-sm font-medium transition-colors ${
                    active ? "text-ink" : "text-muted hover:text-ink"
                  }`}
                >
                  {active && pill}
                  {it.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {/* account menu */}
          <div ref={acctRef} className="relative">
            <button
              onClick={() => setAcct((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={acct}
              className="flex items-center gap-2 rounded-full border border-line py-1 pl-1 pr-2.5 transition-colors hover:border-accent"
              title={email}
            >
              <span className="grid h-7 w-7 place-items-center rounded-full bg-accent font-ui text-xs font-bold text-white">
                {initial}
              </span>
              <span className={`max-w-[10rem] truncate font-ui text-xs font-semibold text-ink ${cls.role}`}>{roleLabel}</span>
              <span aria-hidden className="text-[10px] text-muted">▾</span>
            </button>
            {acct && (
              <div role="menu" className="absolute right-0 top-full z-50 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-line bg-surface p-2 shadow-[var(--shadow-card)]">
                <div className="px-3 py-2">
                  <p className="font-ui text-sm font-semibold text-ink [overflow-wrap:anywhere]">{email}</p>
                  <p className="mt-0.5 text-[11px] uppercase tracking-wider text-muted">{roleLabel}</p>
                </div>
                <button
                  role="menuitem"
                  onClick={signOut}
                  className="mt-1 w-full rounded-xl px-3 py-2 text-left font-ui text-sm font-semibold text-danger transition-colors hover:bg-red-50"
                >
                  Sign out
                </button>
              </div>
            )}
          </div>

          {/* nav menu toggle (below the link-bar breakpoint) */}
          <button
            onClick={() => setOpen((v) => !v)}
            className={`grid h-9 w-9 place-items-center rounded-lg border border-line ${cls.toggle}`}
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
          >
            <span className="text-lg leading-none text-ink">{open ? "✕" : "≡"}</span>
          </button>
        </div>
      </div>

      {open && (
        <nav className={`grid max-h-[calc(100vh-4rem)] grid-cols-2 gap-1 overflow-y-auto border-t border-line px-4 py-3 sm:grid-cols-3 md:grid-cols-4 ${cls.toggle}`}>
          {flat.map((it) => (
            <Link
              key={it.href}
              href={it.href}
              onClick={() => setOpen(false)}
              className={`rounded-lg px-3 py-2.5 font-ui text-sm ${
                isActive(it.href) ? "bg-accent-soft font-semibold text-ink" : "text-muted hover:bg-canvas hover:text-ink"
              }`}
            >
              {it.label}
            </Link>
          ))}
        </nav>
      )}
    </header>
  );
}

/** One "Group ▾" in the link bar. Opens on click; keyboard: Enter / Space / ↓ open and focus the
 *  first link, ↑ ↓ Home End move, Esc closes (focus back on the button), Tab closes. */
function NavDropdown({
  group, open, onOpenChange, isActive, alignRight, pill,
}: {
  group: NavGroup;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isActive: (href: string) => boolean;
  alignRight: boolean;
  pill: React.ReactNode;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const focusFirst = useRef(false);
  const active = group.items.some((it) => isActive(it.href));
  const menuId = `nav-menu-${group.label.toLowerCase().replace(/\W+/g, "-")}`;

  const links = () => Array.from(menuRef.current?.querySelectorAll<HTMLAnchorElement>("a[role=menuitem]") ?? []);

  // keyboard-opened → focus the first link once the menu is on screen
  useEffect(() => {
    if (open && focusFirst.current) {
      focusFirst.current = false;
      links()[0]?.focus();
    }
  }, [open]);

  // close on outside click
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) onOpenChange(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open, onOpenChange]);

  function onMenuKey(e: React.KeyboardEvent) {
    const list = links();
    const at = list.indexOf(document.activeElement as HTMLAnchorElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      list[(at + step + list.length) % list.length]?.focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      list[e.key === "Home" ? 0 : list.length - 1]?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onOpenChange(false);
      btnRef.current?.focus();
    } else if (e.key === "Tab") {
      onOpenChange(false);
    }
  }

  return (
    <div ref={wrapRef} className="relative">
      <button
        ref={btnRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        // detail === 0 → Enter / Space (no pointer): move focus into the menu
        onClick={(e) => {
          if (!open && e.detail === 0) focusFirst.current = true;
          onOpenChange(!open);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            focusFirst.current = true;
            onOpenChange(true);
          } else if (e.key === "Escape" && open) {
            onOpenChange(false);
          }
        }}
        className={`relative flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-2 font-ui text-sm font-medium transition-colors ${
          active || open ? "text-ink" : "text-muted hover:text-ink"
        }`}
      >
        {active && pill}
        {group.label}
        <span aria-hidden className={`text-[10px] transition-transform ${open ? "rotate-180" : ""}`}>▾</span>
      </button>
      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={group.label}
          onKeyDown={onMenuKey}
          className={`absolute top-full z-50 mt-2 min-w-[11rem] rounded-2xl border border-line bg-surface p-1.5 shadow-[var(--shadow-card)] ${
            alignRight ? "right-0" : "left-0"
          }`}
        >
          {group.items.map((it) => {
            const on = isActive(it.href);
            return (
              <Link
                key={it.href}
                href={it.href}
                role="menuitem"
                aria-current={on ? "page" : undefined}
                onClick={() => onOpenChange(false)}
                className={`block whitespace-nowrap rounded-xl px-3 py-2 font-ui text-sm outline-none transition-colors focus-visible:bg-canvas focus-visible:text-ink ${
                  on ? "bg-accent-soft font-semibold text-ink" : "text-muted hover:bg-canvas hover:text-ink"
                }`}
              >
                {it.label}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

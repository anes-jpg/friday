"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUpRight, Menu, X } from "lucide-react";

export function SiteNavigation() {
  const [open, setOpen] = useState(false);
  return <header className="site-header wrap">
    <Link className="wordmark" href="/" aria-label="FRIDAY home" onClick={() => setOpen(false)}><img src="/friday-logo.svg" alt="" width="32" height="32" />FRIDAY<span className="wordmark-period">.</span></Link>
    <button className="menu-button" type="button" aria-label={open ? "Close navigation" : "Open navigation"} aria-expanded={open} aria-controls="site-navigation" onClick={() => setOpen(!open)}>{open ? <X size={22} /> : <Menu size={22} />}</button>
    <nav id="site-navigation" className={open ? "site-navigation is-open" : "site-navigation"} aria-label="Main navigation">
      <Link href="/#workspace" onClick={() => setOpen(false)}>The workspace</Link>
      <Link href="/workflow" onClick={() => setOpen(false)}>How it works</Link>
      <Link href="/privacy" onClick={() => setOpen(false)}>Privacy & control</Link>
      <a className="nav-action" href="/friday-product-brief.txt" download onClick={() => setOpen(false)}>Product brief <ArrowDown size={15} /></a>
    </nav>
  </header>;
}

export function SiteFooter() {
  return <footer className="site-footer wrap">
    <div><Link className="wordmark" href="/" aria-label="FRIDAY home"><img src="/friday-logo.svg" alt="" width="28" height="28" />FRIDAY.</Link><p>Your voice. Your desktop. Your work.</p></div>
    <nav aria-label="Footer navigation"><Link href="/workflow">Workflow <ArrowUpRight size={14} /></Link><Link href="/privacy">Privacy & control <ArrowUpRight size={14} /></Link><a href="/friday-product-brief.txt" download>Product brief <ArrowDown size={14} /></a><a href="/licenses.txt">Asset licenses</a></nav>
    <div className="footer-bottom"><span>Windows desktop software</span><span>Product preview · 2026</span></div>
  </footer>;
}

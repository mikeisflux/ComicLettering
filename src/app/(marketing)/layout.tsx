import Link from "next/link";
import Script from "next/script";
import { preload } from "react-dom";
import "../marketing.css";
import { getSessionUser } from "@/lib/auth";
import MobileNav from "./_components/MobileNav";

export default async function MarketingLayout({ children }: { children: React.ReactNode }) {
  /* the headline face — fetched before the H1 paints, or it flashes the fallback */
  preload("/fonts/Bangers-400.woff2", { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
  const user = await getSessionUser();
  return (
    <div className="mkt">
      <header className="mktHeader">
        <Link href="/" className="mktLogo">Letter<span>My</span>Comic</Link>
        <nav className="mktNav" aria-label="Main">
          <Link href="/features">Features</Link>
          <Link href="/pricing">Pricing</Link>
          <Link href="/get-the-app">Get the App</Link>
          <Link href="/blog">Blog</Link>
          <Link href="/faq">FAQ</Link>
          <Link href="/contact">Contact</Link>
        </nav>
        {user ? (
          <>
            {user.isAdmin && <Link href="/admin" className="ghost">Admin</Link>}
            <Link href="/account" className="ghost">Account</Link>
            <Link href="/app" className="cta">Open Studio</Link>
          </>
        ) : (
          <>
            <Link href="/login" className="ghost">Sign in</Link>
            <Link href="/signup" className="cta">Get Started</Link>
          </>
        )}
        <MobileNav signedIn={!!user} isAdmin={!!user?.isAdmin} />
      </header>
      {children}
      <footer className="mktFooter">
        <div className="cols">
          <div>
            <div className="foot-brand">LetterMyComic</div>
            <p>Professional comic lettering,<br />right in your browser.</p>
          </div>
          <div>
            <div className="foot-h">Product</div>
            <Link href="/features">Features</Link>
            <Link href="/pricing">Pricing</Link>
            <Link href="/get-the-app">Get the App</Link>
            <Link href="/blog">Blog</Link>
            <Link href="/faq">FAQ</Link>
            <Link href="/contact">Contact</Link>
            <Link href="/report-a-bug">Report a bug</Link>
          </div>
          <div>
            <div className="foot-h">Comic lettering</div>
            <Link href="/comic-lettering-software">Comic lettering software</Link>
            <Link href="/manga-lettering">Manga lettering</Link>
            <Link href="/comic-book-lettering">Comic book lettering</Link>
            <Link href="/comic-book-fonts">Comic book fonts</Link>
            <Link href="/credits">Credits</Link>
          </div>
          <div>
            <Link href="/login">Sign in</Link>
            <Link href="/signup">Create account</Link>
            <Link href="/account">My account</Link>
            <Link href="/app">Open the studio</Link>
          </div>
        </div>
        {/* the Divinity Comics network strip (served by IndieCrowdfund):
            the loader fills this div with a self-sizing iframe; marketing
            pages only — the /app studio has its own layout */}
        <div className="netStrip" data-icf-network data-layout="strip" data-theme="light"
          data-exclude="lettermycomic" data-from="lettermycomic" />
        <Script src="https://indiecrowdfund.com/embed/network.js" strategy="lazyOnload" />
        <div className="legal">
          © {new Date().getFullYear()} LetterMyComic. All rights reserved.
          {" · "}<Link href="/privacy">Privacy Policy</Link>
          {" · "}<Link href="/terms">Terms of Service</Link>
        </div>
      </footer>
    </div>
  );
}

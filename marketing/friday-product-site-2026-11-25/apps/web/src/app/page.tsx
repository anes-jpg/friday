import Link from "next/link";
import { ArrowDown, ArrowRight, ArrowUpRight, AudioLines, Files, ShieldCheck, PencilRuler, Code2, Waypoints } from "lucide-react";
import { WorkflowDemo } from "@/components/product/workflow-demo";

export default function Home() {
  return <main id="main">
    <section className="hero wrap" aria-labelledby="hero-title">
      <div className="hero-copy"><p className="eyebrow"><span className="windows-mark" aria-hidden="true"><i /><i /><i /><i /></span>A desktop operator for Windows</p>
        <h1 id="hero-title">Turn a request<br />into finished work.</h1>
        <p className="hero-description">Speak your next step. Bring your projects and sources.<br className="desktop-break" /> FRIDAY puts the plan, the work and the result in one place.</p>
        <div className="hero-actions"><Link className="button button-light" href="/workflow">See how it works <ArrowUpRight size={18} /></Link><a className="button button-quiet" href="#workspace">Explore the workspace <ArrowDown size={16} /></a></div>
      </div>
      <div className="product-window hero-window"><div className="window-bar"><span className="window-controls" aria-hidden="true"><i /><i /><i /></span><span>FRIDAY / Your desktop, with a little more direction.</span><span className="window-platform">Windows</span></div><img className="product-screen" src="/images/friday-home.webp" alt="The actual FRIDAY Windows app, showing voice and typed input, project workspaces and recent results." width="1600" height="860" fetchPriority="high" /></div>
      <div className="product-principles"><span><AudioLines size={18} />Voice first. Typing welcome.</span><span><Files size={18} />Work stays with its project.</span><span><ShieldCheck size={18} />Review before consequential actions.</span></div>
    </section>

    <section className="workflow-section paper" aria-labelledby="workflow-heading"><div className="wrap workflow-grid"><div className="section-copy"><p className="eyebrow">A request, with a clear path.</p><h2 id="workflow-heading">You ask.<br />The work unfolds.</h2><p>A useful assistant should make its work easy to follow. FRIDAY keeps four things visible: what it heard, what it plans, what it is doing and what changed.</p><Link className="text-link" href="/workflow">Walk through the workflow <ArrowRight size={18} /></Link><div className="section-footnote"><span>01 — 04</span><p>Try the example. Nothing runs on your computer.</p></div></div><WorkflowDemo /></div></section>

    <section className="workspace-section wrap" id="workspace" aria-labelledby="workspace-heading"><div className="section-heading"><div><p className="eyebrow">Context that stays close.</p><h2 id="workspace-heading">One project.<br />The whole picture.</h2></div><p>Your brief, source material, files and conversations belong together. Move from the question to the next useful piece of work without starting from scratch.</p></div>
      <div className="workspace-editorial"><div className="workspace-side"><span className="instrument">Inside the workspace</span><h3>Keep the idea.<br />Carry it through.</h3><ul><li><span>01</span><div><strong>Bring the context</strong><p>Keep notes and selected sources with the project they explain.</p></div></li><li><span>02</span><div><strong>Shape the output</strong><p>Plan website pages, compose a brand board or work with project files.</p></div></li><li><span>03</span><div><strong>Review the result</strong><p>Inspect changes, run local checks and return to the work history.</p></div></li></ul></div><div className="workspace-media"><img src="/images/friday-builder.webp" alt="FRIDAY’s actual website Builder with a saved product-site brief and guided website options." width="1600" height="860" loading="lazy" /></div></div>
    </section>

    <section className="possibilities wrap" aria-labelledby="possibilities-heading"><div className="section-heading compact-heading"><div><p className="eyebrow">Useful in more than one way.</p><h2 id="possibilities-heading">A workspace for<br />the work you do.</h2></div></div><div className="capability-list">
      <article><Code2 size={27} strokeWidth={1.4} /><h3>Build for the web.</h3><p>Start with a website brief and page plan. Review local setup, implementation, checks and preview as distinct steps.</p><span>Websites & code</span></article>
      <article><PencilRuler size={27} strokeWidth={1.4} /><h3>Give ideas a form.</h3><p>Compose identity boards, keep original artwork and prepare brand tokens and licensed font handoffs.</p><span>Brand Studio</span></article>
      <article><Waypoints size={27} strokeWidth={1.4} /><h3>Make context useful.</h3><p>Bring research and selected sources into a project. Keep the evidence beside the work it informs.</p><span>Projects & sources</span></article>
    </div></section>

    <section className="control-section wrap" aria-labelledby="control-heading"><div className="control-rule" /><div className="control-grid"><p className="eyebrow">Your machine. Your decisions.</p><div><h2 id="control-heading">Help that keeps<br />you in the loop.</h2><p>Speech stays local. Model connections are your choice. Consequential actions wait for explicit confirmation, and active local work has a stop control.</p><Link className="text-link" href="/privacy">Explore privacy & control <ArrowUpRight size={18} /></Link></div><div className="control-statement"><ShieldCheck size={36} strokeWidth={1.2} /><p>See the plan.<br />Review the change.<br />Choose what runs.</p></div></div></section>

    <section className="faq-section wrap" aria-labelledby="faq-heading"><div><p className="eyebrow">Before we get to work.</p><h2 id="faq-heading">A few good<br />questions.</h2></div><div className="faq-list">
      <details><summary>What is FRIDAY?<span aria-hidden="true">+</span></summary><p>FRIDAY is a voice-first desktop operator for Windows. It brings project context, reviewed actions and work history into a single workspace. You can type whenever you prefer.</p></details>
      <details><summary>Does all AI processing happen on my computer?<span aria-hidden="true">+</span></summary><p>Speech recognition and synthesis are local. Language-model requests use the endpoint you configure, which may be local or remote. A remote provider receives the material included in that request.</p></details>
      <details><summary>Does a website publish automatically?<span aria-hidden="true">+</span></summary><p>No. Website work starts locally. Dependency installation, commands and previews are reviewed actions. Publication and any live services need separate setup and authorization.</p></details>
      <details><summary>Can I download FRIDAY from this website?<span aria-hidden="true">+</span></summary><p>This is a product preview. A public installer, price and support offer are not published here. You can explore the workflow and download the product brief.</p></details>
    </div></section>

    <section className="closing paper"><div className="wrap closing-inner"><p className="eyebrow">Less between you and the next step.</p><h2>Bring an idea.<br />Give it somewhere to go.</h2><div className="hero-actions"><Link className="button button-dark" href="/workflow">Explore FRIDAY <ArrowUpRight size={18} /></Link><a className="button button-paper" href="/friday-product-brief.txt" download>Download product brief <ArrowDown size={16} /></a></div><p className="closing-note">Windows desktop software · Product preview</p></div></section>
  </main>;
}

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowDownToLine,
  ArrowRight,
  ArrowUp,
  Bookmark,
  Check,
  ChevronRight,
  Circle,
  Copy,
  FileText,
  FolderOpen,
  Lightbulb,
  ListChecks,
  Mic,
  Paperclip,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import type { ViewProps } from "../types";
import { Badge, Button, IconButton } from "../ui";
import "./AssistantView.css";

type ScenarioId = "launch" | "week" | "research" | "writing";
type TurnPhase = "planning" | "doing" | "complete" | "cancelled";
type ArtifactKind = "document" | "checklist" | "notes";

interface Artifact {
  id: string;
  title: string;
  subtitle: string;
  kind: ArtifactKind;
  eyebrow: string;
  summary: string;
  sections: { title: string; text: string }[];
}

interface Scenario {
  id: ScenarioId;
  label: string;
  detail: string;
  prompt: string;
  plan: string[];
  response: string;
  artifact: Omit<Artifact, "id">;
}

interface Turn {
  id: number;
  prompt: string;
  scenario: ScenarioId;
  source: "typed" | "voice";
  phase: TurnPhase;
  step: number;
  elapsed: number;
  context: boolean;
}

const SCENARIOS: Scenario[] = [
  {
    id: "launch",
    label: "Make a plan",
    detail: "From a big idea to a clear next step",
    prompt: "Turn my ideas into a simple launch plan.",
    plan: ["Find the goal and the audience", "Break the work into a realistic week", "Put the next steps in a useful brief"],
    response: "Here’s a little structure for a big idea. I’ve put together a sample seven-day plan, with one useful outcome each day and space to make it your own.",
    artifact: {
      title: "A quieter kind of launch",
      subtitle: "7-day plan · Draft",
      kind: "document",
      eyebrow: "LAUNCH PLAN / SAMPLE",
      summary: "Build one useful thing. Share it with the right people. Learn what deserves to come next.",
      sections: [
        { title: "01 — Find your north star", text: "Days 1–2: Write one sentence about who this is for and what it helps them do. Choose a small first audience of five people." },
        { title: "02 — Make the smallest useful version", text: "Days 3–4: Build the core experience and a simple page explaining it. Save nice-to-have features for a later list." },
        { title: "03 — Share, listen, adjust", text: "Days 5–7: Invite your first five people to try it. Ask what helped, what confused them, and what they would come back for." },
        { title: "Your next step", text: "Finish this sentence: “I’m making ___ for ___, so they can ___.” That is enough to begin." },
      ],
    },
  },
  {
    id: "week",
    label: "Clear my head",
    detail: "Give all those open tabs a little order",
    prompt: "Help me shape a calmer, more focused week.",
    plan: ["Separate priorities from nice-to-haves", "Make room for focused work and breaks", "Write a small, flexible weekly checklist"],
    response: "Let’s give the week a little breathing room. This sample plan makes space for one meaningful priority a day, with a short Friday reset to carry the good parts forward.",
    artifact: {
      title: "Your week, simplified",
      subtitle: "Weekly rhythm · 5 focus days",
      kind: "checklist",
      eyebrow: "WEEKLY RESET / SAMPLE",
      summary: "A good week does not need to be a full week. Start with what matters, and leave a little room around it.",
      sections: [
        { title: "Monday · Choose", text: "Write down your three outcomes for the week. Pick the one that would make the biggest difference and reserve a focused hour." },
        { title: "Tuesday & Wednesday · Make", text: "Use your best hour for the main priority. Group smaller tasks into one afternoon block. Take a real break between the two." },
        { title: "Thursday · Connect", text: "Share your progress, collect feedback, and resolve anything that needs another person. Keep one block free for the unexpected." },
        { title: "Friday · Close the loops", text: "Capture unfinished ideas, celebrate one thing that moved forward, and choose an easy starting point for Monday." },
      ],
    },
  },
  {
    id: "research",
    label: "Explore an idea",
    detail: "A fresh perspective on what’s next",
    prompt: "Help me explore an idea for a small creative business.",
    plan: ["Frame a question worth exploring", "Compare three possible directions", "Collect assumptions to check next"],
    response: "I’ve sketched three directions to explore and the questions that would make each one clearer. These are sample ideas, so the next useful step is a real conversation with a potential customer.",
    artifact: {
      title: "Ideas worth exploring",
      subtitle: "Idea brief · 3 directions",
      kind: "notes",
      eyebrow: "IDEA BRIEF / SAMPLE",
      summary: "Start with a small audience and a problem you understand. A useful question will take you further than a perfect pitch.",
      sections: [
        { title: "01 — A local creative directory", text: "Help people find trusted makers nearby. Check whether recommendations are hard to find and how makers currently meet new clients." },
        { title: "02 — A thoughtful weekly digest", text: "Curate a few genuinely useful resources for one niche. Ask five people which sources they trust and what they keep missing." },
        { title: "03 — A tiny productized service", text: "Offer one clearly scoped creative outcome at a fixed price. Test the brief with a potential client before building a full website." },
        { title: "What to verify", text: "Who has this problem today? What do they do instead? How often does it happen? The answers here are still assumptions; this demo does not perform web research." },
      ],
    },
  },
  {
    id: "writing",
    label: "Find the words",
    detail: "Make a first draft feel more like you",
    prompt: "Draft a warm, simple introduction for my new project.",
    plan: ["Choose a clear, friendly tone", "Draft a short project introduction", "Add a gentle invitation to try it"],
    response: "Here’s a warm starting point. The sample keeps the idea simple, gives your reader a reason to care, and ends with an invitation you can adjust to sound like you.",
    artifact: {
      title: "A small hello",
      subtitle: "Project introduction · First draft",
      kind: "document",
      eyebrow: "FIRST DRAFT / SAMPLE",
      summary: "A friendly introduction for something you have been quietly working on.",
      sections: [
        { title: "The opening", text: "Hello! I’ve been working on a small idea that I’m excited to share with you. It started with a simple question: could this everyday thing feel a little easier?" },
        { title: "The idea", text: "This project brings the useful parts together in one calm place, so you can spend less time figuring things out and more time doing what matters to you." },
        { title: "The invitation", text: "It’s early, and that’s part of the fun. I’d love for you to take a look and tell me what feels useful, what feels missing, or what you’d like to see next." },
        { title: "Make it yours", text: "Replace “this project” with its name, add the problem it solves, and include one personal detail about why you started." },
      ],
    },
  },
];

const INITIAL_ARTIFACTS: Artifact[] = [
  { ...SCENARIOS[0].artifact, id: "sample-launch" },
  { ...SCENARIOS[1].artifact, id: "sample-week" },
];

function scenarioForPrompt(prompt: string): Scenario {
  const normalized = prompt.toLowerCase();
  if (/week|day|focus|calm|organ|schedule|priorit/.test(normalized)) return SCENARIOS[1];
  if (/research|explor|business|compar|discover/.test(normalized)) return SCENARIOS[2];
  if (/writ|draft|word|introduction|email|hello|tone/.test(normalized)) return SCENARIOS[3];
  return SCENARIOS[0];
}

function artifactText(artifact: Artifact): string {
  return `${artifact.title}\n\n${artifact.summary}\n\n${artifact.sections.map((section) => `${section.title}\n${section.text}`).join("\n\n")}`;
}

function ArtifactIcon({ kind }: { kind: ArtifactKind }) {
  if (kind === "checklist") return <ListChecks size={19} aria-hidden="true" />;
  if (kind === "notes") return <Lightbulb size={19} aria-hidden="true" />;
  return <FileText size={19} aria-hidden="true" />;
}

export default function AssistantView({ onNotify, onNavigate, initialPrompt }: ViewProps) {
  const [draft, setDraft] = useState(initialPrompt ?? "");
  const [voiceDraft, setVoiceDraft] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [artifacts, setArtifacts] = useState<Artifact[]>(INITIAL_ARTIFACTS);
  const [selectedArtifact, setSelectedArtifact] = useState<Artifact | null>(null);
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [contextAttached, setContextAttached] = useState(false);
  const [contextPickerOpen, setContextPickerOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const ticker = useRef<ReturnType<typeof setInterval> | null>(null);
  const activeRun = useRef<number | null>(null);
  const nextId = useRef(1);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const busy = turns.some((turn) => turn.phase === "planning" || turn.phase === "doing");
  const latestTurn = turns.at(-1);
  const latestScenario = SCENARIOS.find((scenario) => scenario.id === latestTurn?.scenario);
  const taskAnnouncement = latestTurn?.phase === "planning" ? "Sample task plan is ready." : latestTurn?.phase === "doing" ? `Doing: ${latestScenario?.plan[latestTurn.step] ?? "Preparing your draft"}.` : latestTurn?.phase === "complete" ? "Sample task complete. Your draft is ready." : latestTurn?.phase === "cancelled" ? "Sample task stopped. Retry is available." : "";

  useEffect(() => {
    if (!initialPrompt) return;
    setDraft(initialPrompt);
    setVoiceDraft(false);
    composerRef.current?.focus();
  }, [initialPrompt]);

  function clearTimers() {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    if (ticker.current !== null) clearInterval(ticker.current);
    ticker.current = null;
  }

  useEffect(() => () => {
    timers.current.forEach(clearTimeout);
    if (ticker.current !== null) clearInterval(ticker.current);
    activeRun.current = null;
  }, []);

  useEffect(() => {
    if (turns.length > 0) endRef.current?.scrollIntoView({ block: "nearest" });
  }, [turns.length, turns.at(-1)?.phase]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (selectedArtifact && dialog && !dialog.open) dialog.showModal();
    if (!selectedArtifact && dialog?.open) dialog.close();
  }, [selectedArtifact]);

  function startTurn(prompt: string, source: Turn["source"] = "typed") {
    const text = prompt.trim();
    if (!text || activeRun.current !== null) return;
    const id = nextId.current++;
    const scenario = scenarioForPrompt(text);
    const startedAt = Date.now();
    activeRun.current = id;
    setTurns((current) => [...current, { id, prompt: text, scenario: scenario.id, source, phase: "planning", step: 0, elapsed: 0, context: contextAttached }]);
    setDraft("");
    setVoiceDraft(false);
    setContextPickerOpen(false);
    const advance = (step: number) => {
      if (activeRun.current !== id) return;
      setTurns((current) => current.map((turn) => turn.id === id ? { ...turn, phase: "doing", step } : turn));
    };
    timers.current = [
      setTimeout(() => advance(0), 600),
      setTimeout(() => advance(1), 1800),
      setTimeout(() => advance(2), 3100),
      setTimeout(() => {
        if (activeRun.current !== id) return;
        clearTimers();
        activeRun.current = null;
        setTurns((current) => current.map((turn) => turn.id === id ? { ...turn, phase: "complete", elapsed: 4 } : turn));
        setArtifacts((current) => [{ ...scenario.artifact, id: `turn-${id}` }, ...current]);
      }, 4400),
    ];
    ticker.current = setInterval(() => {
      if (activeRun.current !== id) return;
      setTurns((current) => current.map((turn) => turn.id === id ? { ...turn, elapsed: Math.floor((Date.now() - startedAt) / 1000) } : turn));
    }, 1000);
  }

  function cancelTurn() {
    const id = activeRun.current;
    clearTimers();
    activeRun.current = null;
    setTurns((current) => current.map((turn) => turn.id === id ? { ...turn, phase: "cancelled" } : turn));
    onNotify("Sample task stopped. You can retry whenever you’re ready.");
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    startTurn(draft, voiceDraft ? "voice" : "typed");
  }

  function choosePrompt(prompt: string) {
    setDraft(prompt);
    setVoiceDraft(false);
    composerRef.current?.focus();
  }

  function sampleVoice() {
    setDraft("Help me shape a calmer, more focused week.");
    setVoiceDraft(true);
    setDetailsOpen(false);
    composerRef.current?.focus();
    onNotify("Sample utterance added. Edit it or send when you’re ready.");
  }

  function newConversation() {
    clearTimers();
    activeRun.current = null;
    setTurns([]);
    setDraft("");
    setVoiceDraft(false);
    composerRef.current?.focus();
    onNotify("A fresh conversation is ready. Your sample artifacts are still on your desk.");
  }

  async function copyArtifact(artifact: Artifact) {
    try {
      await navigator.clipboard.writeText(artifactText(artifact));
      onNotify("Draft copied to your clipboard.");
    } catch {
      onNotify("Clipboard access was unavailable. You can select and copy the preview text.");
    }
  }

  function downloadArtifact(artifact: Artifact) {
    const url = URL.createObjectURL(new Blob([artifactText(artifact)], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${artifact.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.txt`;
    link.click();
    URL.revokeObjectURL(url);
    onNotify("Your sample draft was prepared for download.");
  }

  function undoArtifact(artifact: Artifact) {
    setArtifacts((current) => current.filter((item) => item.id !== artifact.id));
    setPinnedIds((current) => current.filter((id) => id !== artifact.id));
    onNotify("Sample draft removed from your desk. Restore is available in the conversation.");
  }

  return (
    <div className="assistant-view">
      <p className="assistant-sr-only" role="status" aria-live="polite">{taskAnnouncement}</p>
      <div className="assistant-main">
        <header className="assistant-toolbar">
          <div className="assistant-toolbar-title"><span className="assistant-small-mark"><Sparkles size={17} aria-hidden="true" /></span><span>Assistant</span><Badge tone="neutral">Local demo</Badge></div>
          <Button tone="quiet" onClick={newConversation} disabled={turns.length === 0 && !draft}><Plus size={16} aria-hidden="true" /> New chat</Button>
        </header>

        <div className={`assistant-conversation${turns.length === 0 ? " is-empty" : ""}`}>
          {turns.length === 0 ? (
            <section className="assistant-welcome" aria-labelledby="assistant-welcome-title">
              <div className="assistant-welcome-heading"><div className="assistant-greeting-label"><div className="assistant-greeting-mark" aria-hidden="true"><Sparkles size={22} strokeWidth={1.5} /></div><p className="assistant-eyebrow">Your thinking space</p></div><h1 id="assistant-welcome-title">Where shall we start today?</h1><p className="assistant-welcome-copy">A big idea. A loose end. A thought worth following.</p></div>
              <div className="assistant-start-card"><div className="assistant-start-card-meta"><span>FRIDAY</span><span>A FRESH PERSPECTIVE</span></div><h2>Good work starts<br /><em>with a little clarity.</em></h2><p>Tell me what’s on your mind.<br />We’ll find the next step together.</p><button type="button" onClick={() => choosePrompt(SCENARIOS[0].prompt)}>Start with a plan <ArrowRight size={16} aria-hidden="true" /></button><span className="assistant-start-card-art" aria-hidden="true"><span /><span /><span /></span></div>
              <div className="assistant-suggestions">
                {SCENARIOS.map((scenario) => (
                  <button type="button" className={`assistant-suggestion assistant-suggestion-${scenario.id}`} key={scenario.id} onClick={() => choosePrompt(scenario.prompt)}>
                    <span className="assistant-suggestion-icon" aria-hidden="true">{scenario.id === "launch" ? <ListChecks size={19} /> : scenario.id === "week" ? <Circle size={19} /> : scenario.id === "research" ? <Lightbulb size={19} /> : <FileText size={19} />}</span>
                    <span><strong>{scenario.label}</strong><small>{scenario.detail}</small></span>
                    <ArrowRight size={16} className="assistant-suggestion-arrow" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </section>
          ) : (
            <div className="assistant-turns" aria-label="Conversation">
              {turns.map((turn) => {
                const scenario = SCENARIOS.find((item) => item.id === turn.scenario) ?? SCENARIOS[0];
                const artifact = artifacts.find((item) => item.id === `turn-${turn.id}`);
                const running = turn.phase === "planning" || turn.phase === "doing";
                return (
                  <article className="assistant-turn" key={turn.id}>
                    <div className="assistant-user-message"><span className="assistant-message-meta">{turn.source === "voice" ? "Heard · sample utterance" : "You"}</span><p>{turn.prompt}</p>{turn.context && <small><Paperclip size={12} aria-hidden="true" /> Launch notes included</small>}</div>
                    <div className="assistant-reply"><span className="assistant-reply-mark"><Sparkles size={17} aria-hidden="true" /></span><div className="assistant-reply-content"><span className="assistant-message-meta">Friday <span>· Sample response</span></span>
                      {turn.phase === "complete" ? <p className="assistant-response-text">{scenario.response}</p> : <p className="assistant-response-text">{turn.phase === "cancelled" ? "Paused right here. Your request is safe to try again." : "Let’s make a little room for this. Here’s the plan."}</p>}
                      <div className={`assistant-task-card${running ? " is-running" : ""}`}>
                        <div className="assistant-task-heading"><span>{turn.phase === "complete" ? <Check size={15} aria-hidden="true" /> : turn.phase === "cancelled" ? <Square size={13} aria-hidden="true" /> : <ListChecks size={15} aria-hidden="true" />}<strong>{turn.phase === "complete" ? "Plan complete" : turn.phase === "cancelled" ? "Plan stopped" : "Plan"}</strong></span><small>{turn.phase === "planning" ? "Getting ready" : turn.phase === "doing" ? `Doing · ${turn.elapsed}s` : `${turn.elapsed}s`}</small></div>
                        <ol className="assistant-plan">{scenario.plan.map((step, index) => <li key={step} className={turn.phase === "complete" || index < turn.step ? "is-done" : turn.phase === "doing" && index === turn.step ? "is-current" : ""}><span className="assistant-plan-dot" aria-hidden="true">{turn.phase === "complete" || index < turn.step ? <Check size={11} /> : <span />}</span><span>{step}</span>{turn.phase === "doing" && index === turn.step && <small>Doing</small>}</li>)}</ol>
                        {running && <button type="button" className="assistant-stop-task" onClick={cancelTurn}><Square size={11} aria-hidden="true" /> Stop task</button>}
                      </div>
                      {turn.phase === "complete" && <div className="assistant-result"><span className="assistant-message-meta">Result</span>{artifact ? <><button type="button" className="assistant-result-card" onClick={() => setSelectedArtifact(artifact)}><span className="assistant-file-icon"><ArtifactIcon kind={artifact.kind} /></span><span><strong>{artifact.title}</strong><small>{artifact.subtitle} · Open preview</small></span><ArrowRight size={18} aria-hidden="true" /></button><p className="assistant-result-note">A sample draft is ready on your desk. Make it yours before using it.</p><button type="button" className="assistant-undo" onClick={() => undoArtifact(artifact)}><RotateCcw size={12} aria-hidden="true" /> Undo draft</button></> : <div className="assistant-result-undone"><p>Draft removed from your desk.</p><button type="button" className="assistant-undo" onClick={() => { setArtifacts((current) => [{ ...scenario.artifact, id: `turn-${turn.id}` }, ...current]); onNotify("Sample draft restored to your desk."); }}>Restore draft</button></div>}</div>}
                      {!running && <div className="assistant-reply-actions"><button type="button" disabled={busy} onClick={() => startTurn(turn.prompt, turn.source)}><RotateCcw size={13} aria-hidden="true" />{turn.phase === "cancelled" ? "Retry task" : "Try again"}</button><button type="button" onClick={() => choosePrompt(turn.prompt)}>Edit request</button></div>}
                    </div></div>
                  </article>
                );
              })}
              <div ref={endRef} />
            </div>
          )}
        </div>

        <div className="assistant-composer-zone">
          <form className={`assistant-composer${busy ? " is-busy" : ""}`} onSubmit={submit}>
            {(voiceDraft || contextAttached) && <div className="assistant-composer-chips">{voiceDraft && <span><Mic size={12} aria-hidden="true" /> Heard · editable sample</span>}{contextAttached && <button type="button" onClick={() => setContextAttached(false)} aria-label="Remove launch notes context"><FileText size={12} aria-hidden="true" /> Launch notes <X size={12} aria-hidden="true" /></button>}</div>}
            <label className="assistant-sr-only" htmlFor="assistant-prompt">Message Friday</label>
            <textarea ref={composerRef} id="assistant-prompt" value={draft} onChange={(event) => setDraft(event.target.value)} rows={2} maxLength={2000} placeholder="Ask anything, or just start a thought…" onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); startTurn(draft, voiceDraft ? "voice" : "typed"); } }} />
            <div className="assistant-composer-controls">
              <div className="assistant-composer-left"><div className="assistant-context-wrap"><button type="button" className="assistant-context-button" aria-expanded={contextPickerOpen} aria-controls="assistant-context-picker" onClick={() => setContextPickerOpen((open) => !open)}><Plus size={17} aria-hidden="true" /><span>Add context</span></button>{contextPickerOpen && <div className="assistant-context-picker" id="assistant-context-picker"><strong>A little background helps</strong><p>Attach a sample note to this conversation.</p><button type="button" onClick={() => { setContextAttached((attached) => !attached); setContextPickerOpen(false); }}><FileText size={16} aria-hidden="true" /><span>Launch notes<small>Sample project context</small></span>{contextAttached ? <Check size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}</button></div>}</div><span className="assistant-composer-divider" /><span className="assistant-mode-label"><Sparkles size={13} aria-hidden="true" /> A thoughtful start</span></div>
              <div className="assistant-composer-right"><IconButton label="Simulate a sample voice utterance" onClick={sampleVoice} disabled={busy}><Mic size={18} aria-hidden="true" /></IconButton>{busy ? <button type="button" className="assistant-send-button is-stopping" onClick={cancelTurn} aria-label="Stop sample task"><Square size={15} aria-hidden="true" /></button> : <button type="submit" className="assistant-send-button" disabled={!draft.trim()} aria-label="Send message"><ArrowUp size={20} aria-hidden="true" /></button>}</div>
            </div>
          </form>
          <div className="assistant-composer-footnote"><span>Sample replies. Your voice button simulates an utterance.</span><button type="button" onClick={() => setDetailsOpen((open) => !open)} aria-expanded={detailsOpen}>About this demo</button></div>
          {detailsOpen && <div className="assistant-demo-details"><strong>A little preview of what’s possible.</strong><p>Try the prompts, edit a sample utterance, stop a task, or open a draft. Replies are prewritten examples; this screen does not contact an AI provider or use your microphone.</p><Button tone="quiet" onClick={sampleVoice}><Mic size={14} aria-hidden="true" /> Try sample voice</Button></div>}
        </div>
      </div>

      <aside className="assistant-context-panel" aria-label="Conversation context and artifacts">
        <div className="assistant-context-heading"><span><FolderOpen size={16} aria-hidden="true" /> On your desk</span><span className="assistant-count">{artifacts.length}</span></div>
        <p className="assistant-context-intro">A home for the things<br />we make together.</p>
        <div className="assistant-desk-list">{artifacts.map((artifact) => <button type="button" key={artifact.id} className="assistant-desk-artifact" onClick={() => setSelectedArtifact(artifact)}><span className={`assistant-desk-cover assistant-cover-${artifact.kind}`}><span className="assistant-cover-label">{artifact.kind === "checklist" ? "A LITTLE ORDER" : artifact.kind === "notes" ? "A NEW DIRECTION" : "A CLEARER PICTURE"}</span><strong>{artifact.title}</strong><span className="assistant-cover-bottom"><ArtifactIcon kind={artifact.kind} /><span>YOUR NEXT CHAPTER</span></span>{pinnedIds.includes(artifact.id) && <Bookmark className="assistant-pinned-mark" size={14} aria-label="Pinned" />}</span><span className="assistant-desk-artifact-name">{artifact.title}<ChevronRight size={14} aria-hidden="true" /></span><span className="assistant-desk-artifact-meta">{artifact.subtitle}</span></button>)}</div>
        <div className="assistant-desk-footer"><span className="assistant-desk-footer-icon"><FolderOpen size={18} aria-hidden="true" /></span><strong>Good ideas need a home.</strong><p>Bring your work together in a space that feels like yours.</p><button type="button" onClick={() => onNavigate("projects")}>Find your projects <ArrowRight size={14} aria-hidden="true" /></button></div>
      </aside>

      <dialog ref={dialogRef} className="assistant-artifact-dialog" onCancel={() => setSelectedArtifact(null)} onClose={() => setSelectedArtifact(null)} aria-labelledby="assistant-artifact-title">
        {selectedArtifact && <><div className="assistant-artifact-dialog-header"><span className="assistant-artifact-dialog-kind"><ArtifactIcon kind={selectedArtifact.kind} /> Sample draft</span><IconButton label="Close artifact preview" onClick={() => setSelectedArtifact(null)}><X size={18} aria-hidden="true" /></IconButton></div><article className="assistant-artifact-paper"><span className="assistant-artifact-eyebrow">{selectedArtifact.eyebrow}</span><h2 id="assistant-artifact-title">{selectedArtifact.title}</h2><p className="assistant-artifact-summary">{selectedArtifact.summary}</p>{selectedArtifact.sections.map((section) => <section key={section.title}><h3>{section.title}</h3><p>{section.text}</p></section>)}</article><div className="assistant-artifact-dialog-footer"><Button tone="quiet" onClick={() => { const pinned = pinnedIds.includes(selectedArtifact.id); setPinnedIds((ids) => pinned ? ids.filter((id) => id !== selectedArtifact.id) : [...ids, selectedArtifact.id]); onNotify(pinned ? "Draft unpinned from this chat." : "Draft pinned to this chat."); }}><Bookmark size={15} aria-hidden="true" />{pinnedIds.includes(selectedArtifact.id) ? "Unpin" : "Pin to chat"}</Button><div><IconButton label="Copy artifact text" onClick={() => void copyArtifact(selectedArtifact)}><Copy size={16} aria-hidden="true" /></IconButton><Button tone="secondary" onClick={() => downloadArtifact(selectedArtifact)}><ArrowDownToLine size={15} aria-hidden="true" /> Download draft</Button></div></div></>}
      </dialog>
    </div>
  );
}

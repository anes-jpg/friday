import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, ArrowUp, Check, CheckCheck, ChevronRight, Copy, Download, FileText, FolderPlus, ListChecks, Mic, Paperclip, RotateCcw, Square, WandSparkles, X } from "lucide-react";
import type { PageId } from "../types";
import "./LightConversation.css";

interface LightConversationProps {
  initialPrompt?: string;
  onNavigate: (page: PageId) => void;
  onNotify: (message: string) => void;
}

type TaskPhase = "planning" | "doing" | "complete" | "cancelled";
type InputSource = "typed" | "voice";

interface SampleFile { id: string; name: string; detail: string }
interface DraftResult { title: string; summary: string; items: string[] }
interface ConversationTurn {
  id: number;
  request: string;
  source: InputSource;
  files: SampleFile[];
  phase: TaskPhase;
  step: number;
  elapsed: number;
  plan: string[];
  result: DraftResult;
  undone: boolean;
}

const DRAFT_KEY = "friday-air:light:assistant-draft";
const SAMPLE_FILES: SampleFile[] = [
  { id: "notes", name: "Notes.txt", detail: "A few thoughts to organize · sample" },
  { id: "plan", name: "Daily plan.md", detail: "Three priorities for the day · sample" },
  { id: "project", name: "Project outline.md", detail: "An outline to build on · sample" },
];
const DAY_RESULT: DraftResult = {
  title: "Daily plan",
  summary: "A sample plan with three priorities and a little space between them.",
  items: ["Choose one thing you want to move forward today. Give it your first focused hour.", "Group smaller tasks into a short afternoon block. Leave time for a proper break.", "Close the day by noting what changed and the next small step. Move unfinished work forward deliberately."],
};
const PROJECT_RESULT: DraftResult = {
  title: "Project outline",
  summary: "A simple sample outline for turning an idea into a first useful version.",
  items: ["Describe the person this project helps and the problem it solves in one sentence.", "Choose the smallest useful outcome you could complete first. Keep the other ideas in a later list.", "Share the first version with someone who could use it. Ask what was clear and what needs work."],
};
const CREATIVE_RESULT: DraftResult = {
  title: "Creative brief",
  summary: "A sample starting point for a small creative piece.",
  items: ["Choose the one idea or feeling you want the piece to communicate.", "Collect three references, then sketch a simple beginning, middle, and ending.", "Make a short first version. Review it once for clarity and once for the details."],
};

function readDraft(): string {
  try { return localStorage.getItem(DRAFT_KEY)?.slice(0, 4000) ?? ""; } catch { return ""; }
}

function greeting(): string {
  const hour = new Date().getHours();
  return hour >= 5 && hour < 12 ? "Good morning." : hour >= 12 && hour < 18 ? "Good afternoon." : "Good evening.";
}

function draftFor(request: string): DraftResult {
  if (/project|build|website|business|idea/i.test(request)) return PROJECT_RESULT;
  if (/make|creat|video|design|write|draft/i.test(request)) return CREATIVE_RESULT;
  return DAY_RESULT;
}

function FridayDots({ active = false }: { active?: boolean }) {
  return <svg className={`light-friday-dots${active ? " is-active" : ""}`} viewBox="0 0 48 48" aria-hidden="true">{Array.from({ length: 81 }, (_, index) => {
    const x = index % 9;
    const y = Math.floor(index / 9);
    const distance = Math.hypot(x - 4, y - 4);
    return distance <= 4.2 ? <circle key={index} cx={4 + x * 5} cy={4 + y * 5} r={distance > 3 ? 1.05 : 1.45} opacity={distance > 3 ? 0.55 : 0.9} fill="currentColor" /> : null;
  })}</svg>;
}

export default function LightConversation({ initialPrompt, onNavigate, onNotify }: LightConversationProps) {
  const [draft, setDraft] = useState(() => initialPrompt?.trim() ? initialPrompt.slice(0, 4000) : readDraft());
  const [source, setSource] = useState<InputSource>("typed");
  const [files, setFiles] = useState<SampleFile[]>([]);
  const [turns, setTurns] = useState<ConversationTurn[]>([]);
  const [sheet, setSheet] = useState<"files" | DraftResult | null>(null);
  const [fileSelection, setFileSelection] = useState<string[]>([]);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const ticker = useRef<ReturnType<typeof setInterval> | null>(null);
  const activeId = useRef<number | null>(null);
  const nextId = useRef(1);
  const lastTurn = turns.at(-1);
  const busy = lastTurn?.phase === "planning" || lastTurn?.phase === "doing";
  const status = lastTurn?.phase === "planning" ? "Plan ready." : lastTurn?.phase === "doing" ? `Doing: ${lastTurn.plan[lastTurn.step]}.` : lastTurn?.phase === "complete" ? "Sample result ready." : lastTurn?.phase === "cancelled" ? "Task stopped. You can retry." : "";

  useEffect(() => {
    if (initialPrompt) { setDraft(initialPrompt.slice(0, 4000)); setSource("typed"); }
  }, [initialPrompt]);

  useEffect(() => {
    try { localStorage.setItem(DRAFT_KEY, draft); } catch { /* Storage is optional in the local preview. */ }
  }, [draft]);

  useEffect(() => () => {
    timers.current.forEach(clearTimeout);
    if (ticker.current !== null) clearInterval(ticker.current);
    activeId.current = null;
  }, []);

  useEffect(() => {
    if (turns.length) endRef.current?.scrollIntoView({ block: "nearest" });
  }, [turns.length, lastTurn?.phase]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (sheet !== null && dialog && !dialog.open) dialog.showModal();
    if (sheet === null && dialog?.open) dialog.close();
  }, [sheet]);

  function clearTimers() {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    if (ticker.current !== null) clearInterval(ticker.current);
    ticker.current = null;
  }

  function run(request: string, requestSource: InputSource = source, attachedFiles = files) {
    if (!request.trim() || activeId.current !== null) return;
    const id = nextId.current++;
    const result = draftFor(request);
    const started = Date.now();
    activeId.current = id;
    setTurns((current) => [...current, { id, request: request.trim(), source: requestSource, files: attachedFiles, phase: "planning", step: 0, elapsed: 0, plan: ["Review your request and sample context", result === DAY_RESULT ? "Arrange three clear priorities" : result === PROJECT_RESULT ? "Outline the first useful version" : "Shape a short creative brief", "Prepare a draft for you to review"], result, undone: false }]);
    setDraft("");
    setSource("typed");
    const advance = (step: number) => {
      if (activeId.current !== id) return;
      setTurns((current) => current.map((turn) => turn.id === id ? { ...turn, phase: "doing", step } : turn));
    };
    timers.current = [
      setTimeout(() => advance(0), 500),
      setTimeout(() => advance(1), 1500),
      setTimeout(() => advance(2), 2500),
      setTimeout(() => {
        if (activeId.current !== id) return;
        clearTimers();
        activeId.current = null;
        setTurns((current) => current.map((turn) => turn.id === id ? { ...turn, phase: "complete", elapsed: Math.floor((Date.now() - started) / 1000) } : turn));
      }, 3600),
    ];
    ticker.current = setInterval(() => {
      if (activeId.current !== id) return;
      setTurns((current) => current.map((turn) => turn.id === id ? { ...turn, elapsed: Math.floor((Date.now() - started) / 1000) } : turn));
    }, 1000);
  }

  function stop() {
    const id = activeId.current;
    clearTimers();
    activeId.current = null;
    setTurns((current) => current.map((turn) => turn.id === id ? { ...turn, phase: "cancelled" } : turn));
    onNotify("Sample task stopped. No draft was added.");
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    run(draft);
  }

  function tryVoice() {
    setDraft("Plan my day with three clear priorities.");
    setSource("voice");
    promptRef.current?.focus();
    onNotify("Sample voice text added. You can edit it before sending.");
  }

  function chooseDay() {
    setDraft("Plan my day with three clear priorities.");
    setSource("typed");
    promptRef.current?.focus();
  }

  function resultText(result: DraftResult) {
    return `${result.title}\n\n${result.summary}\n\n${result.items.map((item, index) => `${index + 1}. ${item}`).join("\n\n")}`;
  }

  async function copyResult(result: DraftResult) {
    try { await navigator.clipboard.writeText(resultText(result)); onNotify("Sample draft copied."); }
    catch { onNotify("Clipboard unavailable. You can select the draft text to copy it."); }
  }

  function downloadResult(result: DraftResult) {
    const url = URL.createObjectURL(new Blob([resultText(result)], { type: "text/plain;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${result.title.toLowerCase().replaceAll(" ", "-")}.txt`;
    anchor.click();
    URL.revokeObjectURL(url);
    onNotify("Sample draft prepared for download.");
  }

  const composer = <div className="light-composer-group"><form className="light-composer" onSubmit={submit}>
    {(source === "voice" || files.length > 0) && <div className="light-context-chips">{source === "voice" && <span><Mic size={13} aria-hidden="true" />Heard · sample voice</span>}{files.map((file) => <button type="button" key={file.id} aria-label={`Remove ${file.name}`} onClick={() => setFiles((current) => current.filter((item) => item.id !== file.id))}><FileText size={13} aria-hidden="true" />{file.name}<X size={12} aria-hidden="true" /></button>)}</div>}
    <label className="light-visually-hidden" htmlFor="light-friday-prompt">Message Friday</label>
    <textarea ref={promptRef} id="light-friday-prompt" rows={2} maxLength={4000} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Ask Friday, or describe what you need…" onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); run(draft); } }} />
    <div className="light-composer-actions"><button type="button" className="light-icon-control" aria-label="Attach sample files" title="Attach sample files" onClick={() => { setFileSelection(files.map((file) => file.id)); setSheet("files"); }}><Paperclip size={19} aria-hidden="true" /></button><div><button type="button" className="light-voice-control" onClick={tryVoice} disabled={busy}><Mic size={17} aria-hidden="true" />Sample voice</button>{busy ? <button type="button" className="light-send-control" onClick={stop} aria-label="Stop task"><Square size={15} aria-hidden="true" /></button> : <button type="submit" className="light-send-control" aria-label="Send message" disabled={!draft.trim()}><ArrowUp size={20} aria-hidden="true" /></button>}</div></div>
  </form><p className="light-demo-note">Local demo · Replies are simulated. Voice uses a sample.</p></div>;

  return <div className="light-conversation">
    <p role="status" aria-live="polite" className="light-visually-hidden">{status}</p>
    <div className="light-conversation-scroll">
      {turns.length === 0 ? <section className="light-conversation-welcome" aria-labelledby="light-welcome-heading"><div className="light-welcome-greeting"><FridayDots /><h1 id="light-welcome-heading">{greeting()}</h1><p>What would you like to do?</p></div>{composer}<div className="light-practical-starts" aria-label="Get started"><button type="button" onClick={chooseDay}><ListChecks size={18} aria-hidden="true" />Plan my day</button><button type="button" onClick={() => onNavigate("projects")}><FolderPlus size={18} aria-hidden="true" />Start a project</button><button type="button" onClick={() => onNavigate("studio")}><WandSparkles size={18} aria-hidden="true" />Make something</button></div><section className="light-recent-work" aria-labelledby="light-recent-title"><div className="light-recent-heading"><h2 id="light-recent-title">Recent sample work</h2><button type="button" onClick={() => onNavigate("library")}>View all<ArrowRight size={14} aria-hidden="true" /></button></div>{[DAY_RESULT, PROJECT_RESULT].map((result) => <button type="button" className="light-recent-row" key={result.title} onClick={() => setSheet(result)}><span className="light-recent-icon"><FileText size={18} aria-hidden="true" /></span><span><strong>{result.title}</strong><small>{result === DAY_RESULT ? "Three priorities to start with" : "A first step for a new idea"}</small></span><ChevronRight size={17} aria-hidden="true" /></button>)}</section></section> : <div className="light-turns">{turns.map((turn) => {
        const active = turn.phase === "planning" || turn.phase === "doing";
        return <article className="light-turn" key={turn.id}><div className="light-heard"><div><span>Heard</span>{turn.source === "voice" && <small>Sample voice</small>}</div><p>{turn.request}</p>{turn.files.length > 0 && <small className="light-heard-files"><Paperclip size={13} aria-hidden="true" />{turn.files.map((file) => file.name).join(", ")}</small>}</div><div className="light-friday-reply"><div className="light-reply-heading"><FridayDots active={active} /><strong>Friday</strong><span>Sample response</span></div><section className="light-task-plan" aria-label={`Plan for request ${turn.id}`}><div className="light-task-plan-heading"><h2>{turn.phase === "complete" ? <CheckCheck size={17} aria-hidden="true" /> : <ListChecks size={17} aria-hidden="true" />}Plan</h2><span>{turn.phase === "planning" ? "Ready" : turn.phase === "doing" ? `Doing · ${turn.elapsed}s` : turn.phase === "cancelled" ? "Stopped" : `Complete · ${turn.elapsed}s`}</span></div><ol>{turn.plan.map((step, index) => <li key={step} className={turn.phase === "complete" || index < turn.step ? "is-complete" : turn.phase === "doing" && index === turn.step ? "is-doing" : ""}><span className="light-step-mark" aria-hidden="true">{turn.phase === "complete" || index < turn.step ? <Check size={12} /> : <span />}</span><span>{step}</span>{turn.phase === "doing" && index === turn.step && <small>Doing</small>}</li>)}</ol>{active && <button type="button" className="light-text-control" onClick={stop}><Square size={12} aria-hidden="true" />Stop task</button>}</section>{turn.phase === "complete" && <section className="light-task-result"><h2>Result</h2>{turn.undone ? <><p>The sample draft was removed.</p><button type="button" className="light-text-control" onClick={() => { setTurns((current) => current.map((item) => item.id === turn.id ? { ...item, undone: false } : item)); onNotify("Sample draft restored."); }}><RotateCcw size={14} aria-hidden="true" />Restore draft</button></> : <><p>{turn.result.summary}</p><button type="button" className="light-result-file" onClick={() => setSheet(turn.result)}><span className="light-recent-icon"><FileText size={20} aria-hidden="true" /></span><span><strong>{turn.result.title}</strong><small>Sample draft · Open preview</small></span><ArrowRight size={17} aria-hidden="true" /></button><button type="button" className="light-text-control" onClick={() => { setTurns((current) => current.map((item) => item.id === turn.id ? { ...item, undone: true } : item)); onNotify("Sample draft removed."); }}><RotateCcw size={14} aria-hidden="true" />Undo draft</button></>}</section>}{turn.phase === "cancelled" && <div className="light-cancelled-result"><h2>Result</h2><p>Task stopped. No draft was added.</p><button type="button" className="light-text-control" disabled={busy} onClick={() => run(turn.request, turn.source, turn.files)}><RotateCcw size={14} aria-hidden="true" />Retry</button></div>}</div></article>;
      })}<div ref={endRef} /></div>}
    </div>
    {turns.length > 0 && <div className="light-conversation-footer">{composer}</div>}
    <dialog ref={dialogRef} className="light-conversation-dialog" onCancel={() => setSheet(null)} onClose={() => setSheet(null)} aria-labelledby="light-dialog-title">{sheet !== null && <><div className="light-dialog-heading"><h2 id="light-dialog-title">{sheet === "files" ? "Add context" : sheet.title}</h2><button type="button" className="light-icon-control" aria-label="Close preview" onClick={() => setSheet(null)}><X size={19} aria-hidden="true" /></button></div>{sheet === "files" ? <><p className="light-dialog-description">Choose sample files to include with your message.</p><div className="light-demo-files">{SAMPLE_FILES.map((file) => <label key={file.id}><input type="checkbox" checked={fileSelection.includes(file.id)} onChange={() => setFileSelection((current) => current.includes(file.id) ? current.filter((id) => id !== file.id) : [...current, file.id])} /><FileText size={20} aria-hidden="true" /><span><strong>{file.name}</strong><small>{file.detail}</small></span></label>)}</div><div className="light-dialog-actions"><button type="button" className="light-secondary-control" onClick={() => { setSheet(null); onNavigate("library"); }}>Open library</button><button type="button" className="light-primary-control" disabled={fileSelection.length === 0} onClick={() => { setFiles(SAMPLE_FILES.filter((file) => fileSelection.includes(file.id))); setSheet(null); onNotify(`${fileSelection.length} sample ${fileSelection.length === 1 ? "file" : "files"} attached.`); }}>Attach files</button></div></> : <><p className="light-dialog-description">{sheet.summary}</p><ol className="light-draft-items">{sheet.items.map((item) => <li key={item}>{item}</li>)}</ol><p className="light-draft-disclaimer">This is sample content for the demo. Review and adjust it before use.</p><div className="light-dialog-actions"><button type="button" className="light-secondary-control" onClick={() => void copyResult(sheet)}><Copy size={16} aria-hidden="true" />Copy text</button><button type="button" className="light-primary-control" onClick={() => downloadResult(sheet)}><Download size={16} aria-hidden="true" />Download draft</button></div></>}</>}</dialog>
  </div>;
}

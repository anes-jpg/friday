"use client";

import { useState } from "react";
import { ArrowRight, Check, RotateCcw, FileText, FolderOpen } from "lucide-react";

const steps = [
  { name: "Heard", title: "Start with what you need.", detail: "Speak or type a request. Review the words before they become the work." },
  { name: "Plan", title: "Know what happens next.", detail: "See the steps, the files involved and the actions that need your confirmation." },
  { name: "Doing", title: "Follow the actual work.", detail: "Keep the current step and its progress in view. Stop an active request when you need to." },
  { name: "Result", title: "Keep something useful.", detail: "Review the output and its history. Supported reversible actions include an undo receipt." },
] as const;

export function WorkflowDemo() {
  const [active, setActive] = useState(0);
  return <div className="contract-demo">
    <div className="demo-toolbar"><span className="demo-label">Interactive walkthrough</span><span>Illustrative example</span></div>
    <div className="demo-steps" aria-label="Walkthrough steps">{steps.map((step, index) => <button type="button" key={step.name} aria-pressed={active === index} aria-controls="demo-content" onClick={() => setActive(index)}><span className="step-number">0{index + 1}</span>{step.name}{index < active && <Check size={14} />}</button>)}</div>
    <div className="demo-content" id="demo-content" aria-live="polite" aria-atomic="true">
      <div className="sample-prompt"><span className="sample-avatar">You</span><p>“Turn my notes into a project brief.”</p></div>
      {active === 0 && <div className="sample-output"><span className="instrument">01 / Heard</span><h3>A clear starting point.</h3><p>Turn my notes into a project brief.</p><div className="sample-source"><FileText size={17} /><span>Project notes</span><span>Selected source</span></div></div>}
      {active === 1 && <div className="sample-output"><span className="instrument">02 / Plan</span><h3>Three steps. In plain sight.</h3><ol className="sample-plan"><li><span>1</span>Read the selected project notes</li><li><span>2</span>Draft the brief in the project folder</li><li><span>3</span>Show the file for review</li></ol><p className="sample-note">A file change is reviewed before it runs.</p></div>}
      {active === 2 && <div className="sample-output"><span className="instrument">03 / Doing</span><h3>One step at a time.</h3><div className="sample-current"><span className="active-indicator" /><div><strong>Drafting the project brief</strong><small>Example of an active step</small></div></div><p>The desktop app shows real progress here. This walkthrough runs no commands.</p></div>}
      {active === 3 && <div className="sample-output"><span className="instrument">04 / Result</span><h3>A result you can return to.</h3><div className="sample-file"><FolderOpen size={25} /><div><strong>Project brief.md</strong><small>Example output · saved with its project</small></div><Check size={18} /></div><p>Keep the result, inspect the changes and find the original request in history.</p></div>}
    </div>
    <div className="demo-footer"><span>Explore the steps at your own pace.</span><button className="text-button" type="button" onClick={() => setActive(active === 3 ? 0 : active + 1)}>{active === 3 ? <>Restart <RotateCcw size={16} /></> : <>Next step <ArrowRight size={17} /></>}</button></div>
  </div>;
}

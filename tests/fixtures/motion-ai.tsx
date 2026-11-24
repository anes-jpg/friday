import { useState } from "react"
import { createRoot } from "react-dom/client"
import { FridayMotion } from "../../src/components/motion/FridayMotion"
import { MotionRegion } from "../../src/components/motion/MotionRegion"
import { PerspectiveTilt, Magnetic, SpringChip } from "../../src/components/motion/MouseInteractions"
import { MotionCard, KineticScanline } from "../../src/components/motion/MotionCard"
import { SpotlightCard } from "../../src/components/motion/SpotlightCard"
import { BlurText } from "../../src/components/motion/BlurText"
import { CountUp } from "../../src/components/motion/CountUp"
import { Progress } from "../../src/components/ui/progress"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "../../src/components/ui/accordion"
import { OverwatchWhisperToast } from "../../src/surfaces/os/OverwatchWhisperToast"
import { WatermelonCollapsibleDrawer, WatermelonSegmentedTabs, LiquidToggle, MagneticSelect, SloshSlider, SlideConfirm, AnimatedTaskRow, ProgressTicks } from "../../src/surfaces/console/BenchoWatermelonPrimitives"
import { useSettings } from "../../src/lib/settings"
import { applyMotionPreference, type MotionPreference } from "../../src/lib/motion-preference"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/motion-system.css"

function mode(motion: MotionPreference) {
  const state=useSettings.getState(),appearance={...state.saved.appearance,motion,reducedMotion:motion === "reduced"}
  useSettings.setState({saved:{...state.saved,appearance}});applyMotionPreference(appearance)
}
const api={mode};declare global {interface Window {motionQa:typeof api}};window.motionQa=api
mode("system")
function Fixture() {
  const [tab,setTab]=useState("one"),[checked,setChecked]=useState(false),[value,setValue]=useState(30),[confirmed,setConfirmed]=useState(0),[toast,setToast]=useState(false)
  return <FridayMotion><div className="friday-workspace"><main className="w-full overflow-auto p-8"><div className="max-w-3xl mx-auto grid gap-4">
    <h1>FRIDAY Motion verification</h1><label>Retained draft<input aria-label="Retained draft"/></label>
    <WatermelonSegmentedTabs tabs={[{id:"one",label:"First"},{id:"two",label:"Second"}]} value={tab} onChange={setTab}/>
    <MotionRegion changeKey={tab} className="motion-qa-region"><label>Panel draft<input aria-label="Panel draft"/></label><p>Panel {tab}</p></MotionRegion>
    <WatermelonCollapsibleDrawer header="Disclosure"><button>Disclosure action</button></WatermelonCollapsibleDrawer>
    <div><LiquidToggle checked={checked} onChange={setChecked}/></div>
    <MagneticSelect options={["one","two","three"]} value={tab} onChange={setTab}/>
    <SloshSlider label="Test level" value={value} onChange={setValue}/><SlideConfirm label="Fixture confirmation" onConfirm={()=>setConfirmed(value=>value+1)}/><output>Confirmations {confirmed}</output>
    <Progress aria-label="Fixture progress" value={value} max={200}/>
    <Accordion type="single" collapsible><AccordionItem value="qa"><AccordionTrigger>Radix disclosure</AccordionTrigger><AccordionContent><button>Radix disclosure action</button></AccordionContent></AccordionItem></Accordion>
    <div className="transition-all border" data-testid="legacy-transition">Shared transition policy</div><span className="animate-spin" data-testid="legacy-spinner">Finite state feedback</span>
    <button onClick={()=>setToast(true)}>Show notification</button><OverwatchWhisperToast items={toast ? [{id:"qa",category:"recommendation",title:"Local notification",summary:"Fixture only",suggestion:"Review the local change",timestamp:0}]:[]} onDismiss={()=>setToast(false)}/>
    <AnimatedTaskRow id="qa" text="Local fixture task" done={checked} onToggle={()=>setChecked(!checked)}/><ProgressTicks completed={checked}/>
    <div data-testid="tilt"><PerspectiveTilt><button className="p-8">Tilt target</button></PerspectiveTilt></div>
    <div data-testid="magnet"><Magnetic><button className="p-8">Magnet target</button></Magnetic></div>
    <MotionCard><button className="p-8">Motion card</button></MotionCard><SpotlightCard><button className="p-8">Surface feedback</button></SpotlightCard>
    <SpringChip onClick={()=>setValue(value+1)}>Tactile chip</SpringChip><BlurText text="Finite transform and opacity only"/><CountUp to={value}/><KineticScanline/>
  </div></main></div></FridayMotion>
}
createRoot(document.getElementById("root")!).render(<Fixture/>);

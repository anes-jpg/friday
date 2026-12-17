import { useState } from "react"
import { createRoot } from "react-dom/client"
import { toast as showToast } from "sonner"
import { FridayMotion } from "../../src/components/motion/FridayMotion"
import { MotionRegion } from "../../src/components/motion/MotionRegion"
import { PerspectiveTilt, Magnetic, SpringChip } from "../../src/components/motion/MouseInteractions"
import { MotionCard, KineticScanline } from "../../src/components/motion/MotionCard"
import { SpotlightCard } from "../../src/components/motion/SpotlightCard"
import { BlurText } from "../../src/components/motion/BlurText"
import { CountUp } from "../../src/components/motion/CountUp"
import { Progress } from "../../src/components/ui/progress"
import { Checkbox } from "../../src/components/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../src/components/ui/select"
import { ScrollArea } from "../../src/components/ui/scroll-area"
import { AnimatedCircularProgressBar } from "../../src/components/magic/animated-circular-progress-bar"
import { AudioSpectrumVisualizer } from "../../src/components/telemetry/AudioSpectrumVisualizer"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "../../src/components/ui/accordion"
import { OverwatchWhisperToast } from "../../src/surfaces/os/OverwatchWhisperToast"
import { EntityDossierDrawer, type DossierEntity } from "../../src/surfaces/os/EntityDossierDrawer"
import { WatermelonCollapsibleDrawer, WatermelonSegmentedTabs, LiquidToggle, MagneticSelect, SloshSlider, SlideConfirm, AnimatedTaskRow, ProgressTicks } from "../../src/surfaces/console/BenchoWatermelonPrimitives"
import { useSettings } from "../../src/lib/settings"
import { useFridayStore } from "../../src/lib/store"
import { applyMotionPreference, type MotionPreference } from "../../src/lib/motion-preference"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/motion-system.css"

function mode(motion: MotionPreference) {
  const state=useSettings.getState(),appearance={...state.saved.appearance,motion,reducedMotion:motion === "reduced"}
  useSettings.setState({saved:{...state.saved,appearance}});applyMotionPreference(appearance)
}
const api={mode,audio:(level:number,active:boolean)=>useFridayStore.setState({level,orbState:active ? "listening" : "idle"})};declare global {interface Window {motionQa:typeof api}};window.motionQa=api
mode("system")
function Fixture() {
  const [tab,setTab]=useState("one"),[checked,setChecked]=useState(false),[value,setValue]=useState(30),[confirmed,setConfirmed]=useState(0),[toast,setToast]=useState(false),[dossier,setDossier]=useState<DossierEntity|null>(null),[toastActions,setToastActions]=useState(0)
  return <FridayMotion><div className="friday-workspace"><main className="w-full overflow-auto p-8"><div className="max-w-3xl mx-auto grid gap-4">
    <h1>FRIDAY Motion verification</h1><label>Retained draft<input aria-label="Retained draft"/></label>
    <WatermelonSegmentedTabs tabs={[{id:"one",label:"First"},{id:"two",label:"Second"}]} value={tab} onChange={setTab}/>
    <MotionRegion changeKey={tab} className="motion-qa-region"><label>Panel draft<input aria-label="Panel draft"/></label><p>Panel {tab}</p></MotionRegion>
    <WatermelonCollapsibleDrawer header="Disclosure"><button>Disclosure action</button></WatermelonCollapsibleDrawer>
    <div><LiquidToggle checked={checked} onChange={setChecked}/></div>
    <MagneticSelect options={["one","two","three"]} value={tab} onChange={setTab}/>
    <SloshSlider label="Test level" value={value} onChange={setValue}/><SlideConfirm label="Fixture confirmation" onConfirm={()=>setConfirmed(value=>value+1)}/><output>Confirmations {confirmed}</output>
    <Progress aria-label="Fixture progress" value={value} max={200}/>
    <Select value={tab} onValueChange={setTab}><SelectTrigger aria-label="Shared select"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="one">First option</SelectItem><SelectItem value="two">Second option</SelectItem></SelectContent></Select>
    <Checkbox aria-label="Shared checkbox" checked={checked} onCheckedChange={next=>setChecked(next === true)}/>
    <ScrollArea className="h-24"><div className="h-48">Shared scroll area content</div></ScrollArea>
    <div data-testid="shared-gauge"><AnimatedCircularProgressBar value={value} max={200} gaugePrimaryColor="hsl(var(--ink))" gaugeSecondaryColor="hsl(var(--line))"/></div>
    <div data-testid="shared-spectrum"><AudioSpectrumVisualizer/></div><div data-testid="single-spectrum"><AudioSpectrumVisualizer barCount={1}/></div>
    <Accordion type="single" collapsible><AccordionItem value="qa"><AccordionTrigger>Radix disclosure</AccordionTrigger><AccordionContent><button>Radix disclosure action</button></AccordionContent></AccordionItem></Accordion>
    <div className="transition-all border" data-testid="legacy-transition">Shared transition policy</div><span className="animate-spin" data-testid="legacy-spinner">Finite state feedback</span>
    <button onClick={()=>setToast(true)}>Show notification</button><OverwatchWhisperToast items={toast ? [{id:"qa",category:"recommendation",title:"Local notification",summary:"Fixture only",suggestion:"Review the local change",timestamp:0}]:[]} onDismiss={()=>setToast(false)}/>
    <button onClick={()=>showToast("Shared notification",{id:"shared-notification",description:"Fixture notification action",duration:Infinity,closeButton:true,action:{label:"Review notification",onClick:()=>setToastActions(count=>count+1)},cancel:{label:"Later",onClick:()=>setToastActions(count=>count-1)}})}>Show shared notification</button><output aria-label="Shared notification actions">{toastActions}</output>
    <button onClick={()=>showToast.loading("Shared operation pending",{id:"shared-pending",duration:Infinity})}>Show pending notification</button><button onClick={()=>showToast.dismiss()}>Dismiss shared notifications</button>
    <button onClick={()=>setDossier({id:"fixture-target",name:"Synthetic telemetry target",type:"satellite",details:{status:"nominal",altitude_km:540}})}>Show telemetry dossier</button>
    <EntityDossierDrawer entity={dossier} onClose={()=>setDossier(null)}/>
    <AnimatedTaskRow id="qa" text="Local fixture task" done={checked} onToggle={()=>setChecked(!checked)}/><ProgressTicks completed={checked}/>
    <div data-testid="tilt"><PerspectiveTilt><button className="p-8">Tilt target</button></PerspectiveTilt></div>
    <div data-testid="magnet"><Magnetic><button className="p-8">Magnet target</button></Magnetic></div>
    <MotionCard><button className="p-8">Motion card</button></MotionCard><SpotlightCard><button className="p-8">Surface feedback</button></SpotlightCard>
    <SpringChip onClick={()=>setValue(value+1)}>Tactile chip</SpringChip><BlurText text="Finite transform and opacity only"/><CountUp to={value}/><KineticScanline/>
  </div></main></div></FridayMotion>
}
createRoot(document.getElementById("root")!).render(<Fixture/>);

import { UserRound } from "lucide-react"
import { useId } from "react"
import { ProjectIconGlyph } from "@/components/project/ProjectIdentity"
import type { FolderColorId, ProjectIconId } from "@/lib/projects"
import "@/styles/hq-folder.css"

interface HQFolderProps {
  name: string
  tone: Exclude<FolderColorId, "auto">
  personal: boolean
  icon?: ProjectIconId
}

const pocket = "M6 38Q5 27 16 27H49C61 27 61 40 73 40H128Q139 40 138 51L134 95Q133 105 123 105H21Q11 105 10 95Z"

function Inserts({ icon, personal }: Pick<HQFolderProps, "icon" | "personal">) {
  if (personal) return <>
    <g transform="rotate(-14 52 45)">
      <path d="M23 16Q23 9 30 9H66L81 24V76H23Z" fill="#fefeff" />
      <path d="M66 9V20Q66 24 70 24H81Z" fill="#dae2ee" />
      <path d="M32 18H53M32 24H49M32 30H68" stroke="#becbd7" strokeWidth="2.5" strokeLinecap="round" />
    </g>
    <g transform="rotate(10 92 45)">
      <path d="M61 21Q61 14 68 14H107L123 30V78H61Z" fill="#f9faff" stroke="#dbe2e8" />
      <path d="M107 14V26Q107 30 111 30H123Z" fill="#dce5f1" />
      <path d="M71 23H95M71 29H89M71 35H103" stroke="#c3cbd4" strokeWidth="2.5" strokeLinecap="round" />
      <rect x="71" y="43" width="42" height="26" rx="4" fill="#8aa2ba" />
    </g>
  </>

  if (icon === "design") return <>
    <rect x="23" y="15" width="40" height="58" rx="7" fill="#596be9" stroke="white" strokeWidth="3" transform="rotate(-22 43 44)" />
    <rect x="85" y="15" width="36" height="55" rx="7" fill="#ffc54e" stroke="white" strokeWidth="3" transform="rotate(15 103 43)" />
    <g transform="rotate(-6 71 32)">
      <rect x="49" y="6" width="44" height="60" rx="8" fill="#dceaff" stroke="white" strokeWidth="3" />
      <text x="71" y="30" textAnchor="middle" className="hq-folder-type">Aa</text>
      <circle cx="71" cy="49" r="12" fill="#f98156" />
    </g>
  </>

  if (icon === "code" || icon === "website") return <>
    <g transform="rotate(-12 58 42)">
      <rect x="23" y="9" width="70" height="62" rx="7" fill="#162440" stroke="white" strokeWidth="4" />
      <path d="M32 18L37 22L32 26M41 26H49" fill="none" stroke="#78deff" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M54 21H77M32 33H61" stroke="#93a6d5" strokeWidth="3" strokeLinecap="round" />
    </g>
    <g transform="rotate(8 92 42)">
      <rect x="66" y="16" width="56" height="63" rx="7" fill="#264db4" stroke="white" strokeWidth="4" />
      <path d="M75 25H85M80 31H95M90 37H107" stroke="#93ecfe" strokeWidth="3.5" strokeLinecap="round" />
      <path d="M91 25H108M101 31H111" stroke="#ffba77" strokeWidth="3.5" strokeLinecap="round" />
    </g>
  </>

  if (icon === "research") return <>
    <g transform="rotate(-14 53 43)">
      <rect x="25" y="9" width="55" height="63" rx="7" fill="#18344b" stroke="white" strokeWidth="4" />
      <path d="M32 28L42 20L50 24L67 15" stroke="#82d5f0" strokeWidth="3" fill="none" />
      <circle cx="67" cy="15" r="3.5" fill="#fac46f" />
    </g>
    <g transform="rotate(9 89 47)">
      <rect x="60" y="15" width="61" height="64" rx="7" fill="#fff9ed" stroke="white" strokeWidth="4" />
      <path d="M69 24H95M69 30H87" stroke="#adb5c9" strokeWidth="3" strokeLinecap="round" />
      <circle cx="105" cy="29" r="8" fill="#f4845a" />
      <path d="M105 29V21A8 8 0 0 1 113 29Z" fill="#436799" />
      <path d="M74 51V65M86 45V65M98 38V65" stroke="#f6ad52" strokeWidth="8" />
    </g>
  </>

  return <>
    <g transform="rotate(-15 53 40)">
      <rect x="25" y="10" width="54" height="62" rx="7" fill="#4c86cd" stroke="white" strokeWidth="4" />
      <circle cx="60" cy="23" r="7" fill="#ffe6bf" />
      <path d="M28 36L44 22L62 38L76 28V62H28Z" fill="#b3dcf2" />
    </g>
    <g transform="rotate(7 93 46)">
      <rect x="65" y="15" width="55" height="62" rx="7" fill="#273546" stroke="white" strokeWidth="4" />
      <path d="M68 34Q80 24 89 28T117 22V71H68Z" fill="#ef9269" />
      <circle cx="100" cy="35" r="11" fill="#ffcb88" />
    </g>
  </>
}

export function HQFolder({ name, tone, personal, icon = "folder" }: HQFolderProps) {
  const id = useId()
  const paint = (layer: string) => `url(#${id}-${layer})`
  const right = icon === "design" || icon === "website" || icon === "clients"
  const stickerX = right ? 85 : 31
  const stickerY = personal ? 49 : 54 + (name.length % 3) * 3

  const glyph = personal ? <UserRound size={26} strokeWidth={1.8} /> : <ProjectIconGlyph icon={icon} kind="general" size={26} />
  return <svg className="hq-folder" data-tone={tone} viewBox="0 0 144 112" width="144" height="112" aria-hidden="true" focusable="false">
    <defs>
      <g id={id + "-papers"}><Inserts icon={icon} personal={personal} /></g>
      <clipPath id={id + "-clip"}><path d={pocket} /></clipPath>
      <clipPath id={id + "-opening"}><path d="M6 0H138V51Q139 40 128 40H73C61 40 61 27 49 27H16Q5 27 6 38Z" /></clipPath>
      <filter id={id + "-frost"} x="-25%" y="-25%" width="150%" height="160%" colorInterpolationFilters="sRGB">
        <feGaussianBlur stdDeviation="7" />
      </filter>
      <linearGradient id={id + "-face"} x2=".12" y2="1">
        <stop stopColor="var(--pocket-light)" stopOpacity=".83" />
        <stop offset=".45" stopColor="var(--pocket-light)" stopOpacity=".54" />
        <stop offset=".82" stopColor="var(--pocket-mid)" stopOpacity=".67" />
        <stop offset="1" stopColor="var(--pocket-light)" stopOpacity=".78" />
      </linearGradient>
      <linearGradient id={id + "-fold"}>
        <stop stopColor="white" stopOpacity=".31" />
        <stop offset=".2" stopColor="white" stopOpacity=".03" />
        <stop offset=".55" stopColor="white" stopOpacity=".13" />
        <stop offset=".88" stopColor="white" stopOpacity=".04" />
        <stop offset="1" stopColor="white" stopOpacity=".34" />
      </linearGradient>
      <linearGradient id={id + "-edge"} x2=".2" y2="1">
        <stop stopColor="white" stopOpacity=".8" />
        <stop offset=".38" stopColor="white" stopOpacity=".37" />
        <stop offset="1" stopColor="white" stopOpacity=".22" />
      </linearGradient>
      <radialGradient id={id + "-shadow"}>
        <stop stopOpacity=".48" />
        <stop offset="1" stopOpacity="0" />
      </radialGradient>
    </defs>
    <ellipse cx="72" cy="102" rx="72" ry="10" fill={paint("shadow")} />
    <rect x="12" y="17" width="120" height="82" rx="11" fill="var(--pocket-deep)" stroke={paint("edge")} />
    <use href={"#" + id + "-papers"} clipPath={paint("opening")} />
    <g clipPath={paint("clip")}>
      <path d={pocket} fill="var(--pocket-deep)" />
      <use href={"#" + id + "-papers"} filter={paint("frost")} />
      <path d={pocket} fill={paint("face")} />
      <path d={pocket} fill={paint("fold")} />
      <path d="M16 37Q15 32 22 32H47C58 32 59 45 72 45H124Q131 45 130 52L127 89Q126 96 119 96H25Q18 96 18 89Z" fill="var(--pocket-deep)" opacity=".12" />
      <path d="M18 91Q19 96 25 96H119Q126 96 127 89" stroke="white" strokeOpacity=".24" fill="none" strokeLinecap="round" />
    </g>
    <path d={pocket} fill="none" stroke={paint("edge")} />
    <g transform={`translate(${stickerX} ${stickerY}) rotate(${right ? 8 : -8} 13 13)`} className="hq-folder-glyph">
      {glyph}
      {glyph}
    </g>
  </svg>
}

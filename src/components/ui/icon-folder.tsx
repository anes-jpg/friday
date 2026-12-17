import { useId } from "react"
import { McpServiceMark } from "@/components/extensions/McpServiceMark"
import "@/styles/icon-folder.css"

export interface FolderIcon {
  label: string
  brand: string
}

interface IconFolderProps {
  title: string
  tags?: string[]
  icons?: FolderIcon[]
  metadata?: string
  empty?: boolean
}

// Geometry and brand marks adapted from the component supplied by the user.
const FRONT_PATH = "M0 102a20 20 0 0 1 20-20h65c22 0 28 24 54 24h261a20 20 0 0 1 20 20v74a20 20 0 0 1-20 20H20a20 20 0 0 1-20-20Z"
const BACK_PATH = "M18 40a16 16 0 0 1 16-16h55c14 0 13 15 27 15h83a16 16 0 0 1 16 16v57H18Z"

function FolderBrandGlyph({ brand }: { brand: string }) {
  if (brand === "figma") return <svg viewBox="0 0 200 300" aria-hidden="true"><path fill="#0acf83" d="M50 300c27.6 0 50-22.4 50-50v-50H50c-27.6 0-50 22.4-50 50s22.4 50 50 50z" /><path fill="#a259ff" d="M0 150c0-27.6 22.4-50 50-50h50v100H50c-27.6 0-50-22.4-50-50z" /><path fill="#f24e1e" d="M0 50C0 22.4 22.4 0 50 0h50v100H50C22.4 100 0 77.6 0 50z" /><path fill="#ff7262" d="M100 0h50c27.6 0 50 22.4 50 50s-22.4 50-50 50h-50V0z" /><path fill="#1abcfe" d="M200 150c0 27.6-22.4 50-50 50s-50-22.4-50-50 22.4-50 50-50 50 22.4 50 50z" /></svg>
  if (brand === "higgsfield") return <svg viewBox="40 40 432 432" aria-hidden="true"><path fill="#0a0a0a" d="M419.055 253.911L418.753 250.505C415.893 217.823 395.28 156.334 338.099 156.334C295.668 156.334 263.614 199.548 235.326 237.647C212.754 268.158 193.196 294.333 171.676 294.333C165.956 293.715 158.585 290.771 154.073 284.112C150.009 278.069 148.957 270.326 151.062 261.032C154.37 246.318 173.332 232.688 193.343 218.129C204.325 210.386 215.613 202.176 223.438 194.278C246.011 171.82 257.446 155.557 257.446 129.383C257.446 103.21 243.453 90.1964 231.716 84.6198C208.242 73.471 173.785 79.9756 151.817 99.4937C148.508 102.593 145.195 105.532 142.185 108.32C120.065 128.611 105.17 142.397 71.0117 131.861V174.298C116.304 194.899 154.375 155.557 168.821 137.437C179.954 125.512 191.691 118.541 200.421 118.541H200.874C204.787 118.696 208.095 120.246 210.506 123.034C214.419 127.683 215.924 133.104 215.169 139.142C213.513 151.845 200.723 166.71 177.249 182.974C149.712 202.025 103.669 233.931 100.055 274.046C97.3457 302.857 111.792 331.664 134.364 342.813C187.028 368.523 219.082 324.227 253.085 277.452C279.117 241.364 303.795 207.136 338.103 207.136C368.949 207.136 380.385 233.465 380.385 250.039V253.294L377.375 253.911C302.591 267.542 261.812 339.718 261.812 373.016C261.812 406.317 289.198 434.817 322.903 434.817C362.328 434.817 411.079 400.122 418.905 302.546L419.207 298.986H450.354V253.915L419.055 253.911ZM378.276 303.936C372.259 362.326 343.215 389.588 325.611 389.588C317.636 389.588 306.504 382.771 306.504 370.073C306.504 355.826 327.117 312.612 373.462 299.758L378.879 298.364L378.276 303.936Z" /></svg>
  if (brand === "hotjar") return <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#fff" d="M10.119 9.814C12.899 8.27 16.704 6.155 16.704 0h-4.609c0 3.444-1.676 4.375-4.214 5.786C5.1 7.33 1.295 9.444 1.295 15.6h4.61c0-3.444 1.676-4.376 4.214-5.786zM18.096 8.4c0 3.444-1.677 4.376-4.215 5.785-2.778 1.544-6.585 3.66-6.585 9.815h4.609c0-3.444 1.676-4.376 4.214-5.786 2.78-1.544 6.586-3.658 6.586-9.814h-4.609z" /></svg>
  if (brand === "aftereffects") return <svg viewBox="28 26 200 200" aria-hidden="true"><path fill="#99f" d="M102.843 149.333H63.172L55.1 174.454a2.02 2.02 0 0 1-1.901 1.547L32.947 176q-1.72 0-1.202-1.89l34.347-98.509l.343-1.035l.114-.354l.23-.74c.114-.382.228-.787.343-1.226c.45-2.291.68-4.62.687-6.955a1.063 1.063 0 0 1 1.202-1.202h27.306q1.2 0 1.374.859l38.983 109.335q.515 1.718-1.03 1.717h-22.326a1.59 1.59 0 0 1-1.717-1.202zm-33.488-21.181h27.134l-.387-1.277l-.621-2.022l-.909-2.896l-1.745-5.467l-1.662-5.254l-3.092-9.789a336 336 0 0 0-2.46-8.138l-.878-3.096l-.948-3.393l-.866-3.147h-.172a139 139 0 0 1-3.136 12.23l-1.16 3.723l-2.79 9l-1.414 4.585q-.383 1.242-.765 2.456l-.76 2.398l-.756 2.342l-.752 2.284l-.748 2.227q-.559 1.65-1.113 3.234m130.518 11.404h-33.831a24.1 24.1 0 0 0 3.263 9.461a17.67 17.67 0 0 0 7.813 6.44a32.6 32.6 0 0 0 13.653 2.676a62 62 0 0 0 11.077-1.216a40.8 40.8 0 0 0 9.523-2.482q.859-.685.86.858v16.315c.028.445-.061.889-.259 1.288c-.196.312-.46.576-.772.773a43.7 43.7 0 0 1-10.64 3.17a75.5 75.5 0 0 1-15.113 1.287q-11.814 0-19.917-3.545l-.52-.233a36.4 36.4 0 0 1-13.394-10.132a39.7 39.7 0 0 1-7.385-13.996A55.1 55.1 0 0 1 142 134.678a54.1 54.1 0 0 1 2.662-16.916a44.2 44.2 0 0 1 7.985-14.597a38.4 38.4 0 0 1 12.88-10.133c5.037-2.46 10.991-3.343 17.860-3.343a38.8 38.8 0 0 1 16.573 3.263a29.2 29.2 0 0 1 11.248 8.495a39 39 0 0 1 6.354 12.107a43.2 43.2 0 0 1 2.061 13.052q0 3.78-.257 6.87l-.153 1.764l-.16 1.674l-.095.848l-.022.179a1.556 1.556 0 0 1-1.545 1.374l-.471.01l-.587.03l-.457.033l-1.068.091l-.938.093q-.383.04-.795.075l-.851.067l-.909.06l-.965.05l-1.022.043l-.533.018l-1.107.03c-1.095.027-2.217-.041-3.368-.125l-1.746-.128a40 40 0 0 0-2.7-.106m-33.831-15.645h23.386l1.992-.013l1.354-.019l.877-.02l.984-.034a6 6 0 0 0 2.49-.825v-1.03a13.7 13.7 0 0 0-.686-3.95a14.03 14.03 0 0 0-13.910-9.790a14.92 14.92 0 0 0-14.169 8.072a24.8 24.8 0 0 0-2.318 7.61" /></svg>
  if (brand === "maze") return <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="white" d="M1.126 16.547c-1.5013-1.4881-1.5013-3.9009 0-5.389l4.0778-4.042c1.2692-1.258 3.205-1.4525 4.6803-.5836.4564.2687.4524.8852.077 1.2573-.3753.372-.988.34-1.4975.1923-.6524-.1891-1.386-.0287-1.9006.4813l-4.0777 4.0419a1.8935 1.8935 0 0 0 0 2.6945c.7506.744 1.9678.744 2.7184 0l8.1555-8.0836c1.5014-1.4882 3.9355-1.4882 5.437 0l4.0778 4.0418c1.5013 1.4881 1.5013 3.901 0 5.389-1.5014 1.4882-3.9356 1.4882-5.437 0l-1.3593-1.3472-1.699 1.684c-1.2692 1.258-3.205 1.4526-4.6804.5837-.4563-.2687-.4523-.8852-.077-1.2573.3754-.372.988-.34 1.4975-.1923.6524.1892 1.386.0287 1.9006-.4813l1.7476-1.7322c.724-.7175 1.8975-.7175 2.6214 0l1.4078 1.3954c.7507.744 1.9678.744 2.7186 0a1.8936 1.8936 0 0 0 0-2.6945l-4.0779-4.0419c-.7507-.744-1.9678-.744-2.7185 0L6.563 16.5471c-1.5014 1.4882-3.9356 1.4881-5.437 0" /></svg>
  if (brand === "mixpanel") return <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="white" d="M6.967 9.996h3.053c-.763-.477-1.048-1.145-1.431-2.384L7.443 3.366C6.919 1.458 6.49.551 4.39.551H.004v1.145h.621c1.286 0 1.431.477 1.814 1.908L3.44 7.326c.524 1.814 1.337 2.67 3.53 2.67h-.003Zm7.06 0h3.053c2.194 0 2.956-.86 3.484-2.67l1.001-3.722c.382-1.431.57-1.908 1.814-1.908H24V.551h-4.34c-2.146 0-2.576.86-3.053 2.815l-1.145 4.246c-.384 1.286-.673 1.907-1.435 2.384Zm-4.007 4.008h4.007V9.996H10.02v4.008ZM0 23.449h4.39c2.1 0 2.529-.907 3.053-2.815l1.146-4.246c.383-1.239.668-1.907 1.431-2.384H6.967c-2.194 0-3.007.86-3.531 2.67l-1.001 3.722c-.383 1.431-.524 1.907-1.814 1.907H0v1.146Zm19.65 0h4.343v-1.146h-.622c-1.239 0-1.431-.476-1.814-1.907l-1.001-3.722c-.524-1.814-1.286-2.67-3.483-2.67h-3.046c.762.477 1.041 1.098 1.424 2.384l1.145 4.246c.477 1.955.907 2.815 3.054 2.815Z" /></svg>
  return <McpServiceMark id={brand} />
}

function FolderIconTray({ icons }: { icons: FolderIcon[] }) {
  return <span className="icon-folder-tray">
    {icons.map(icon => <span className="icon-folder-mini-icon" key={icon.brand} data-brand={icon.brand}>
      <span className="icon-folder-brand-mark"><FolderBrandGlyph brand={icon.brand} /></span>
    </span>)}
  </span>
}

export function IconFolder({ title, tags = [], icons = [], metadata, empty = false }: IconFolderProps) {
  const id = useId().replace(/:/g, "")
  const visibleIcons = icons.slice(0, 4)
  const visibleTags = tags.filter(tag => !visibleIcons.some(icon => icon.label.toLowerCase() === tag.toLowerCase()))
  const iconCount = visibleIcons.length

  return <span className={"icon-folder" + (empty ? " is-empty" : "")} aria-hidden="true" title={tags.length ? tags.join(", ") : undefined}>
    <svg className="icon-folder-shapes icon-folder-back-layer" viewBox="0 0 420 220" preserveAspectRatio="none">
      <defs>
        <clipPath id={`icon-folder-clip-${id}`}><path d={FRONT_PATH} /></clipPath>
        <linearGradient id={`icon-folder-back-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="white" stopOpacity=".055" />
          <stop offset=".6" stopColor="white" stopOpacity=".018" />
          <stop offset="1" stopColor="black" stopOpacity=".12" />
        </linearGradient>
        <linearGradient id={`icon-folder-front-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="white" stopOpacity=".09" />
          <stop offset=".42" stopColor="white" stopOpacity=".025" />
          <stop offset="1" stopColor="black" stopOpacity=".08" />
        </linearGradient>
        <linearGradient id={`icon-folder-rim-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="white" stopOpacity=".42" />
          <stop offset=".35" stopColor="white" stopOpacity=".12" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path className="icon-folder-back" fill={`url(#icon-folder-back-${id})`} d={BACK_PATH} />
    </svg>
    {!empty && <span className="icon-folder-papers"><span /><span /><span /></span>}
    <span className={`icon-folder-icon-stack icon-folder-icon-count-${iconCount}`}>
      {visibleIcons.map(icon => <span className="icon-folder-icon" key={icon.brand} data-brand={icon.brand} title={icon.label}>
        <span className="icon-folder-brand-mark"><FolderBrandGlyph brand={icon.brand} /></span>
      </span>)}
    </span>
    <svg className="icon-folder-shapes icon-folder-front-layer" viewBox="0 0 420 220" preserveAspectRatio="none">
      <path className="icon-folder-pocket-base" d={FRONT_PATH} />
      <foreignObject x="0" y="82" width="420" height="138" clipPath={`url(#icon-folder-clip-${id})`}><div className="icon-folder-glass" /></foreignObject>
      <path className="icon-folder-pocket" fill={`url(#icon-folder-front-${id})`} d={FRONT_PATH} />
      <path className="icon-folder-pocket-rim" stroke={`url(#icon-folder-rim-${id})`} d={FRONT_PATH} />
    </svg>
    <span className="icon-folder-content">
      <strong dir="auto">{title}</strong>
      {(visibleIcons.length > 0 || metadata) && <span className="icon-folder-meta">{visibleIcons.length > 0 && <FolderIconTray icons={visibleIcons} />}{metadata && <span className="icon-folder-metadata">{metadata}</span>}</span>}
      {visibleTags.length > 0 && <span className="icon-folder-tags">{visibleTags.slice(0, 4).map(tag => <span className="icon-folder-tag" key={tag}>{tag}</span>)}</span>}
    </span>
    {empty && <span className="icon-folder-add-mark" />}
  </span>
}

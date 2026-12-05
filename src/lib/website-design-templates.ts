export const websiteDesignTemplateIds = ["local-services", "studio", "creative-practice", "wellness", "architecture", "hospitality", "restaurant", "chef-counter", "food-journal", "shop", "learning", "property", "nonprofit", "software", "publication"] as const

export type WebsiteDesignTemplateId = typeof websiteDesignTemplateIds[number]
export const websiteDesignSectors = ["Local services", "Creative", "Wellness", "Architecture", "Food & hospitality", "Retail", "Learning", "Homes & property", "Community & nonprofit", "Software", "Editorial & publishing"] as const
export type WebsiteDesignSector = typeof websiteDesignSectors[number]

export type WebsiteDesignTemplate = {
  id: WebsiteDesignTemplateId
  name: string
  sector: WebsiteDesignSector
  audience: string
  description: string
  pattern: string
  sourceLabel: string
  sourceUrl: string
  inspoCaptureUrl?: string
  theme: string
  markup: string
  colors: { paper: string; ink: string; muted: string; edge: string; accent: string; plate: string }
}

const styles = `
* { box-sizing: border-box; }
body { margin: 0; background: var(--paper); color: var(--ink); font: 14px/1.55 Inter, ui-sans-serif, system-ui, sans-serif; }
a { color: inherit; text-decoration: none; }
.site { width: min(100% - 48px, 1120px); margin: 0 auto; }
.site-nav { display: flex; justify-content: space-between; align-items: center; gap: 24px; min-height: 70px; border-bottom: 1px solid var(--edge); }
.brand { font-size: 14px; font-weight: 700; letter-spacing: -.02em; }
.nav-links { display: flex; gap: 22px; color: var(--muted); font-size: 12px; }
.eyebrow { margin: 0; color: var(--muted); font: 10px/1.4 ui-monospace, monospace; letter-spacing: .08em; text-transform: uppercase; }
.hero { padding: 56px 0 36px; }
.hero h1 { max-width: 12ch; margin: 12px 0; font-size: clamp(38px, 7vw, 76px); line-height: .98; letter-spacing: -.06em; font-weight: 520; text-wrap: balance; }
.hero p { max-width: 52ch; margin: 0; color: var(--muted); }
.actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 22px; }
.action { display: inline-flex; min-height: 40px; align-items: center; justify-content: center; padding: 0 14px; border: 1px solid var(--edge); border-radius: 999px; font-size: 12px; }
.action-primary { background: var(--ink); border-color: var(--ink); color: var(--paper); }
.photo-slot { display: grid; min-height: 220px; place-items: center; border: 1px solid var(--edge); border-radius: 14px; background: linear-gradient(140deg, color-mix(in srgb, var(--accent) 10%, var(--plate)), var(--plate)); color: var(--muted); font-size: 11px; }
.section { padding: 30px 0; border-top: 1px solid var(--edge); }
.section-head { display: flex; justify-content: space-between; align-items: baseline; gap: 16px; margin-bottom: 16px; }
.section h2 { margin: 0; font-size: 22px; line-height: 1.15; letter-spacing: -.04em; font-weight: 560; }
.section-head > span { color: var(--muted); font-size: 11px; }
.service-grid { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 10px; }
.service-card { min-height: 112px; padding: 16px; border: 1px solid var(--edge); border-radius: 12px; background: var(--plate); }
.service-card strong { display: block; margin: 10px 0 4px; font-size: 14px; font-weight: 560; }
.service-card p { max-width: 38ch; margin: 0; color: var(--muted); font-size: 11px; }
.service-card.lead { grid-column: span 6; grid-row: span 2; display: flex; min-height: 234px; flex-direction: column; justify-content: space-between; background: color-mix(in srgb, var(--accent) 7%, var(--plate)); }
.service-card.wide { grid-column: span 6; }
.service-card.small { grid-column: span 3; }
.split { display: grid; grid-template-columns: minmax(0, .85fr) minmax(0, 1.15fr); gap: 28px; align-items: start; }
.split h2 { max-width: 15ch; font-size: clamp(25px, 4vw, 42px); line-height: 1.04; letter-spacing: -.05em; }
.steps { margin: 0; padding: 0; list-style: none; border-top: 1px solid var(--edge); }
.steps li { display: grid; grid-template-columns: 32px minmax(0,1fr); gap: 10px; padding: 12px 0; border-bottom: 1px solid var(--edge); }
.steps li span { color: var(--muted); font: 10px/20px ui-monospace, monospace; }
.steps li strong { font-size: 12px; font-weight: 540; }
.split-hero { display: grid; grid-template-columns: minmax(0, .82fr) minmax(0, 1.18fr); align-items: end; gap: 28px; padding: 48px 0 32px; }
.split-hero h1 { max-width: 8ch; margin: 10px 0 14px; font-size: clamp(42px, 7vw, 84px); line-height: .92; letter-spacing: -.065em; font-weight: 510; }
.work-grid { display: grid; grid-template-columns: repeat(12, minmax(0,1fr)); gap: 10px; }
.work-card { grid-column: span 4; }
.work-card:first-child { grid-column: span 8; }
.work-card .photo-slot { min-height: 170px; }
.work-card strong { display: block; margin-top: 8px; font-size: 12px; font-weight: 550; }
.info-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.info-card { padding: 16px; border: 1px solid var(--edge); border-radius: 12px; background: var(--plate); }
.info-card h3 { margin: 7px 0; font-size: 14px; font-weight: 550; }
.info-card p { margin: 0; color: var(--muted); font-size: 11px; }
.hospitality-hero { position: relative; display: grid; min-height: 290px; align-items: end; margin: 22px 0 28px; padding: 24px; overflow: hidden; border-radius: 16px; background: #252723; color: #f4efe6; }
.hospitality-hero .photo-slot { position: absolute; inset: 0; min-height: 0; border: 0; border-radius: 0; background: linear-gradient(180deg, transparent 25%, rgb(10 11 9 / .68)), color-mix(in srgb, var(--accent) 18%, #252723); color: rgb(255 255 255 / .7); }
.hospitality-copy { position: relative; z-index: 1; max-width: 560px; }
.hospitality-copy h1 { margin: 10px 0; font-size: clamp(40px, 7vw, 74px); line-height: .94; letter-spacing: -.055em; font-weight: 520; }
.hospitality-copy p { max-width: 48ch; margin: 0; color: rgb(244 239 230 / .78); }
.hospitality .section { border-color: color-mix(in srgb, var(--ink) 18%, transparent); }
.menu-list { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 0 24px; }
.menu-item { display: flex; justify-content: space-between; gap: 14px; padding: 14px 0; border-bottom: 1px solid var(--edge); }
.menu-item strong { font-size: 12px; font-weight: 540; }
.menu-item span { color: var(--muted); font-size: 10px; }
.shop-hero { display: grid; grid-template-columns: minmax(0, .9fr) minmax(0, 1.1fr); gap: 20px; align-items: center; padding: 26px 0 34px; }
.shop-hero h1 { max-width: 10ch; }
.category-row { display: grid; grid-template-columns: repeat(4, minmax(0,1fr)); gap: 10px; }
.category { display: grid; gap: 9px; color: var(--muted); font-size: 11px; }
.category .photo-slot { min-height: 116px; border-radius: 10px; }
.product-grid { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 12px; }
.product .photo-slot { min-height: 170px; }
.product strong { display: block; margin-top: 8px; font-size: 12px; font-weight: 540; }
.product small { color: var(--muted); font-size: 10px; }
.wellness .site-nav .brand { font-family: Georgia, 'Times New Roman', serif; font-size: 18px; font-weight: 500; letter-spacing: -.035em; }
.wellness-hero { display: grid; grid-template-columns: minmax(0, 1.08fr) minmax(0, .92fr); gap: clamp(20px, 4vw, 56px); align-items: center; padding: 34px 0 54px; }
.wellness-hero .photo-slot { min-height: 420px; border: 0; border-radius: 2px; background: linear-gradient(145deg, #ded2c4, #c6b5a2 54%, #e8dfd4); color: #51483e; }
.wellness-copy { max-width: 470px; padding: 12px 0; }
.wellness-copy .eyebrow { color: var(--accent); }
.wellness-copy h1 { max-width: 9ch; margin: 14px 0 16px; font: 400 clamp(38px, 5vw, 66px)/.98 Georgia, 'Times New Roman', serif; letter-spacing: -.045em; text-wrap: balance; }
.wellness-copy > p:not(.eyebrow) { max-width: 46ch; color: var(--muted); font-size: 14px; line-height: 1.7; }
.wellness .action-primary { background: var(--accent); border-color: var(--accent); color: #fffaf5; }
.wellness-intro { display: grid; grid-template-columns: minmax(0, .8fr) minmax(0, 1.2fr); gap: 36px; align-items: start; }
.wellness-intro h2 { max-width: 13ch; font: 400 clamp(28px, 3.6vw, 44px)/1.06 Georgia, 'Times New Roman', serif; letter-spacing: -.035em; }
.wellness-intro > p { max-width: 58ch; margin: 0; color: var(--muted); font-size: 14px; line-height: 1.75; }
.wellness-options { display: grid; grid-template-columns: 1.15fr .85fr; gap: 0 32px; border-top: 1px solid var(--edge); }
.wellness-option { display: grid; grid-template-columns: 38px minmax(0, 1fr); gap: 10px; padding: 17px 0; border-bottom: 1px solid var(--edge); }
.wellness-option > span { color: var(--accent); font: 11px/1.5 ui-monospace, monospace; }
.wellness-option h3 { margin: 0 0 4px; font: 400 19px/1.2 Georgia, 'Times New Roman', serif; }
.wellness-option p { margin: 0; color: var(--muted); font-size: 12px; }
.architecture .site { width: min(100% - 48px, 1240px); }
.architecture .site-nav { min-height: 64px; }
.architecture-hero { margin: 18px 0 12px; }
.architecture-hero .photo-slot { min-height: clamp(290px, 43vw, 560px); border: 0; border-radius: 2px; background: linear-gradient(125deg, #d8d1c4, #bcb8ab 46%, #e5dfd2); color: #48463f; }
.architecture-project-heading { display: flex; justify-content: space-between; gap: 18px; align-items: baseline; padding: 8px 0 24px; border-bottom: 1px solid var(--edge); }
.architecture-project-heading h1 { max-width: 18ch; margin: 0; font: 400 clamp(18px, 2.2vw, 28px)/1.1 Georgia, 'Times New Roman', serif; letter-spacing: -.025em; }
.architecture-project-heading p { margin: 0; color: var(--muted); font: 10px/1.5 ui-monospace, monospace; text-align: right; text-transform: uppercase; letter-spacing: .06em; }
.architecture-intro { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, .9fr); gap: 30px; align-items: end; padding: 36px 0 18px; }
.architecture-intro h2 { max-width: 13ch; margin: 0; font: 400 clamp(32px, 5vw, 62px)/.99 Georgia, 'Times New Roman', serif; letter-spacing: -.045em; }
.architecture-intro p { max-width: 54ch; margin: 0; color: var(--muted); font-size: 13px; line-height: 1.75; }
.architecture-project-grid { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 30px 14px; }
.architecture-project { min-width: 0; margin: 0; }
.architecture-project:nth-child(4n + 1), .architecture-project:nth-child(4n + 4) { grid-column: span 7; }
.architecture-project:nth-child(4n + 2), .architecture-project:nth-child(4n + 3) { grid-column: span 5; }
.architecture-project:nth-child(4n + 1) .photo-slot, .architecture-project:nth-child(4n + 4) .photo-slot { min-height: 330px; }
.architecture-project:nth-child(4n + 2) .photo-slot, .architecture-project:nth-child(4n + 3) .photo-slot { min-height: 270px; }
.architecture-project:nth-child(2) { margin-top: 48px; }
.architecture-project:nth-child(3) { margin-top: -28px; }
.architecture-project .photo-slot { border-radius: 2px; }
.architecture-project figcaption { display: flex; justify-content: space-between; gap: 14px; align-items: baseline; padding: 9px 0 0; }
.architecture-project figcaption strong { font: 400 17px/1.2 Georgia, 'Times New Roman', serif; }
.architecture-project figcaption span { color: var(--muted); font: 10px/1.4 ui-monospace, monospace; text-align: right; }
.architecture .steps { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 22px; border-top: 0; }
.architecture .steps li { grid-template-columns: 1fr; gap: 8px; align-content: start; border-top: 1px solid var(--edge); border-bottom: 0; }
.architecture .steps li span { color: var(--accent); }
.architecture .steps li strong { font: 400 18px/1.25 Georgia, 'Times New Roman', serif; }
.learning-hero { position: relative; display: grid; min-height: 280px; align-items: end; margin: 18px 0 28px; padding: 26px; overflow: hidden; border-radius: 12px; background: #494137; color: #fffaf2; }
.learning-hero .photo-slot { position: absolute; inset: 0; min-height: 0; border: 0; border-radius: 0; background: linear-gradient(90deg, rgb(28 26 23 / .72), rgb(28 26 23 / .18)), color-mix(in srgb, var(--accent) 32%, #494137); color: rgb(255 250 242 / .75); }
.learning-copy { position: relative; z-index: 1; max-width: 620px; }
.learning-copy h1 { max-width: 10ch; margin: 10px 0 12px; font-size: clamp(42px, 8vw, 82px); line-height: .94; letter-spacing: -.06em; font-weight: 620; text-wrap: balance; }
.learning-copy > p:not(.eyebrow) { max-width: 48ch; color: rgb(255 250 242 / .84); }
.learning .section { display: grid; grid-template-columns: minmax(0,.8fr) minmax(0,1.2fr); gap: 24px; align-items: start; }
.learning .section > .section-head { display: block; }
.learning-sessions { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 10px; }
.learning-session { display: grid; gap: 12px; padding: 16px; border: 1px solid var(--edge); border-radius: 12px; background: var(--plate); }
.learning-session .eyebrow { color: var(--accent); }
.learning-session h3 { margin: 0; font: 400 22px/1.15 Georgia, 'Times New Roman', serif; }
.learning-session p { margin: 0; color: var(--muted); font-size: 11px; }
.property-hero { position: relative; display: grid; min-height: 300px; align-items: end; margin: 18px 0 28px; padding: 26px; overflow: hidden; border-radius: 12px; background: #4b433b; color: #fffaf2; }
.property-hero .photo-slot { position: absolute; inset: 0; min-height: 0; border: 0; border-radius: 0; background: linear-gradient(90deg, rgb(32 27 23 / .72), rgb(32 27 23 / .12)), color-mix(in srgb, var(--accent) 32%, #4b433b); color: rgb(255 250 242 / .75); }
.property-copy { position: relative; z-index: 1; max-width: 600px; }
.property-copy h1 { max-width: 11ch; margin: 10px 0; font: 400 clamp(42px, 7vw, 72px)/.96 Georgia, 'Times New Roman', serif; letter-spacing: -.05em; text-wrap: balance; }
.property-copy > p:not(.eyebrow) { max-width: 48ch; color: rgb(255 250 242 / .84); }
.property-grid { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 18px 12px; }
.property-listing { min-width: 0; }
.property-listing .photo-slot { min-height: 180px; border-radius: 8px; }
.property-listing h3 { margin: 10px 0 4px; font: 400 20px/1.2 Georgia, 'Times New Roman', serif; }
.property-listing p { margin: 0; color: var(--muted); font-size: 11px; }
.property-listing .property-meta { display: flex; justify-content: space-between; gap: 10px; padding: 9px 0; border-bottom: 1px solid var(--edge); font: 10px/1.5 ui-monospace, monospace; }
.creative-practice .practice-hero { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-items: center; gap: 32px; min-height: 370px; padding: 36px 0; }
.practice-copy { max-width: 500px; }
.practice-copy h1 { margin: 12px 0; font: 400 clamp(40px, 6.5vw, 76px)/.96 Georgia, 'Times New Roman', serif; letter-spacing: -.05em; text-wrap: balance; }
.practice-scene { position: relative; display: grid; min-height: 320px; margin: 0; place-items: center; overflow: hidden; background: #e1e0db; }
.practice-orb { position: absolute; width: min(54%, 220px); aspect-ratio: 1; border-radius: 50%; background: radial-gradient(circle at 35% 28%, #faf9f6, #a6a6a0 54%, #555650 100%); box-shadow: inset -18px -20px 34px rgb(0 0 0 / .2); }
.practice-orb:nth-child(2) { width: min(29%, 120px); transform: translate(-120%, 80%); background: radial-gradient(circle at 35% 28%, #f9f8f4, #bbb9b1 58%, #77756e); }
.practice-orb:nth-child(3) { width: min(24%, 98px); transform: translate(135%, 72%); background: radial-gradient(circle at 35% 28%, #fff, #c9c7c0 58%, #85837c); }
.practice-services { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.practice-service { min-height: 120px; padding: 16px 0; border-top: 1px solid var(--edge); }
.practice-service strong { display: block; margin: 8px 0; font: 400 18px/1.2 Georgia, 'Times New Roman', serif; }
.restaurant .site-nav, .food-journal .site-nav { border-color: var(--edge); }
.restaurant-hero { display: grid; grid-template-columns: minmax(0, .8fr) minmax(0, 1.2fr); align-items: center; gap: 24px; padding: 32px 0 38px; }
.restaurant-copy h1 { max-width: 9ch; margin: 12px 0; font-size: clamp(44px, 7vw, 82px); line-height: .9; letter-spacing: -.065em; font-weight: 700; text-wrap: balance; }
.restaurant-copy > p:not(.eyebrow) { max-width: 42ch; color: var(--muted); }
.restaurant-hero .photo-slot { min-height: clamp(340px, 44vw, 540px); border: 0; border-radius: 14px; background: linear-gradient(135deg, #d99443, #9c4c2c 54%, #512b23); color: #fff8ed; }
.restaurant-menu-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 28px; }
.restaurant-menu-item { display: grid; gap: 5px; padding: 14px 0; border-bottom: 1px solid var(--edge); }
.restaurant-menu-item strong { font-size: 13px; font-weight: 600; }
.restaurant-menu-item span { color: var(--muted); font-size: 11px; }
.chef-counter .site-nav { justify-content: center; min-height: 78px; }
.chef-counter .site-nav .brand { margin-right: auto; }
.chef-hero { position: relative; display: grid; min-height: min(62vw, 560px); align-items: end; margin: 16px 0 32px; padding: 30px; overflow: hidden; border-radius: 14px; background: #262321; color: #f3eee5; }
.chef-hero .photo-slot { position: absolute; inset: 0; min-height: 0; border: 0; border-radius: 0; background: linear-gradient(90deg, rgb(22 20 19 / .76), rgb(22 20 19 / .12)), radial-gradient(ellipse at 75% 45%, #536766 0, #a04f36 28%, #32231f 72%); color: rgb(255 255 255 / .82); }
.chef-copy { position: relative; z-index: 1; max-width: 620px; }
.chef-copy h1 { max-width: 9ch; margin: 10px 0; font: 400 clamp(46px, 8vw, 96px)/.9 Georgia, 'Times New Roman', serif; letter-spacing: -.055em; text-wrap: balance; }
.chef-copy > p:not(.eyebrow) { max-width: 48ch; color: rgb(243 238 229 / .84); }
.chef-counter .action-primary { background: #a64d34; border-color: #a64d34; color: #fff9f2; }
.food-journal .site-nav { align-items: center; }
.journal-brand { font-size: clamp(30px, 5vw, 54px); font-weight: 800; letter-spacing: -.075em; color: var(--accent); }
.journal-intro { display: flex; justify-content: space-between; align-items: end; gap: 24px; padding: 26px 0 20px; border-bottom: 2px solid var(--ink); }
.journal-intro h1 { max-width: 9ch; margin: 0; font-size: clamp(38px, 7vw, 78px); line-height: .92; letter-spacing: -.06em; font-weight: 700; }
.journal-intro > p { max-width: 34ch; margin: 0; color: var(--muted); }
.journal-grid { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 14px; padding: 22px 0; }
.journal-story { min-width: 0; }
.journal-story.lead { grid-column: span 8; grid-row: span 2; }
.journal-story.side { grid-column: span 4; }
.journal-story .photo-slot { min-height: 150px; border-radius: 4px; }
.journal-story.lead .photo-slot { min-height: 345px; }
.journal-story h2, .journal-story h3 { margin: 10px 0 5px; font: 500 20px/1.1 Georgia, 'Times New Roman', serif; }
.journal-story.lead h2 { max-width: 16ch; font-size: clamp(25px, 4vw, 42px); }
.journal-story p { margin: 0; color: var(--muted); font-size: 11px; }
.journal-tag { color: var(--accent); font: 10px/1.4 ui-monospace, monospace; text-transform: uppercase; letter-spacing: .06em; }
.nonprofit .site-nav, .software .site-nav, .publication .site-nav { flex-wrap: wrap; padding: 16px 0; }
.nonprofit .brand, .software .brand, .publication .brand { min-width: 0; overflow-wrap: anywhere; }
.nonprofit .nav-links, .software .nav-links, .publication .nav-links { flex-wrap: wrap; }
.campaign-hero { max-width: 850px; margin: 0 auto; padding: 64px 0 40px; text-align: center; }
.campaign-hero h1 { margin: 16px 0; font: 400 clamp(40px, 7vw, 84px)/1.02 Georgia, 'Times New Roman', serif; letter-spacing: -.045em; text-wrap: balance; }
.campaign-hero > p:not(.eyebrow) { max-width: 56ch; margin: 0 auto; color: var(--muted); }
.campaign-hero .actions { justify-content: center; }
.nonprofit .action-primary { background: var(--accent); border-color: var(--accent); color: #fffaf5; }
.campaign-projects { display: grid; grid-template-columns: 1fr 1.4fr 1fr; gap: 16px; align-items: start; padding-bottom: 40px; }
.campaign-project { min-width: 0; margin: 0; }
.campaign-project:nth-child(2) { margin-top: 32px; }
.campaign-project .photo-slot { min-height: 230px; border-radius: 4px; background: var(--plate); }
.campaign-project:nth-child(2) .photo-slot { min-height: 280px; }
.campaign-project figcaption { padding-top: 12px; font-size: 13px; }
.campaign-report { display: grid; grid-template-columns: .8fr 1.2fr; gap: 32px; padding: 32px; background: var(--ink); color: var(--paper); }
.campaign-report h2 { margin: 10px 0; font: 400 32px/1.12 Georgia, 'Times New Roman', serif; }
.campaign-report p { margin: 0; }
.campaign-report .eyebrow { color: var(--paper); }
.software-hero { display: grid; grid-template-columns: 1.1fr .9fr; gap: 40px; align-items: end; padding: 64px 0 40px; }
.software-hero h1 { margin: 16px 0; font-size: clamp(40px, 6.5vw, 76px); line-height: 1.02; letter-spacing: -.055em; font-weight: 550; text-wrap: balance; }
.software-hero > p { max-width: 45ch; margin: 0 0 8px; color: var(--muted); }
.software .action-primary { background: var(--accent); border-color: var(--accent); color: #0e1721; }
.software-product { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr); gap: 16px; padding-bottom: 40px; }
.software-product > * { min-width: 0; }
.software-product .photo-slot { min-height: 310px; border-radius: 12px; background: var(--plate); }
.software-capabilities { display: grid; align-content: start; gap: 0; border-top: 1px solid var(--edge); }
.software-capability { padding: 20px 0; border-bottom: 1px solid var(--edge); }
.software-capability h2 { margin: 8px 0; font-size: 20px; line-height: 1.2; font-weight: 550; }
.software-capability p { margin: 0; color: var(--muted); font-size: 13px; }
.software .steps { border-top: 0; }
.publication-masthead { margin: 24px 0 0; padding: 8px 0 22px; border-bottom: 3px solid var(--ink); }
.publication-masthead h1 { margin: 12px 0; font: 400 clamp(42px, 9vw, 102px)/.95 Georgia, 'Times New Roman', serif; letter-spacing: -.055em; overflow-wrap: anywhere; }
.publication-masthead > p:not(.eyebrow) { max-width: 60ch; color: var(--muted); }
.publication-lead { display: grid; grid-template-columns: minmax(0, .85fr) minmax(0, 1.15fr); gap: 32px; padding: 28px 0 36px; }
.publication-lead h2 { margin: 12px 0; font: 400 clamp(28px, 4vw, 48px)/1.06 Georgia, 'Times New Roman', serif; letter-spacing: -.025em; }
.publication-lead p { color: var(--muted); }
.publication-lead .photo-slot { min-height: 320px; border-radius: 0; background: var(--plate); }
.publication .journal-tag { color: var(--accent); }
.publication-stories { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 24px; }
.publication-story { padding-top: 16px; border-top: 1px solid var(--ink); }
.publication-story h3 { margin: 10px 0; font: 400 24px/1.15 Georgia, 'Times New Roman', serif; }
.publication-story p { margin: 0; color: var(--muted); font-size: 13px; }
.nonprofit main, .software main, .publication main { overflow-wrap: anywhere; }
.site-footer { display: flex; justify-content: space-between; gap: 18px; padding: 18px 0 32px; border-top: 1px solid var(--edge); color: var(--muted); font-size: 11px; }
@media (max-width: 640px) {
  .site { width: min(100% - 32px, 1120px); }
  .nav-links { gap: 10px; }
  .wellness .site-nav { flex-direction: column; align-items: flex-start; gap: 8px; padding: 12px 0; }
  .wellness .site-nav .brand { max-width: 100%; }
  .wellness .nav-links { flex-wrap: wrap; gap: 8px 12px; max-width: 100%; }
  .wellness .nav-links a { white-space: nowrap; }
  .hero { padding-top: 38px; }
  .split, .split-hero, .shop-hero { grid-template-columns: minmax(0, 1fr); }
  .service-card.lead, .service-card.wide { grid-column: span 12; }
  .service-card.small { grid-column: span 6; }
  .work-card, .work-card:first-child { grid-column: span 12; }
  .work-card .photo-slot, .product .photo-slot { min-height: 140px; }
  .info-grid, .menu-list { grid-template-columns: minmax(0,1fr); }
  .category-row { grid-template-columns: repeat(2, minmax(0,1fr)); }
  .product-grid { grid-template-columns: repeat(2, minmax(0,1fr)); }
  .wellness-hero, .wellness-intro, .architecture-intro { grid-template-columns: minmax(0,1fr); }
  .creative-practice .practice-hero, .restaurant-hero { grid-template-columns: minmax(0,1fr); }
  .practice-scene { min-height: 250px; }
  .practice-services { grid-template-columns: minmax(0,1fr); }
  .restaurant-hero .photo-slot { min-height: 250px; }
  .restaurant-menu-grid { grid-template-columns: minmax(0,1fr); }
  .chef-counter .site-nav { justify-content: space-between; }
  .chef-counter .site-nav .brand { margin-right: 0; }
  .chef-hero { min-height: 380px; padding: 20px; }
  .journal-intro { align-items: flex-start; flex-direction: column; gap: 12px; }
  .journal-grid { grid-template-columns: minmax(0,1fr); }
  .journal-story.lead, .journal-story.side { grid-column: 1; grid-row: auto; }
  .journal-story.lead .photo-slot { min-height: 230px; }
  .wellness .site-nav { align-items: flex-start; flex-direction: column; gap: 10px; justify-content: center; padding: 14px 0; }
  .wellness .nav-links { flex-wrap: wrap; gap: 8px 16px; }
  .wellness-hero { padding-top: 22px; }
  .wellness-hero .photo-slot { min-height: 270px; }
  .wellness-options { grid-template-columns: minmax(0,1fr); }
  .architecture-hero .photo-slot { min-height: 270px; }
  .architecture-project-heading { align-items: start; flex-direction: column; }
  .architecture-project-heading p { text-align: left; }
  .architecture-project-grid { grid-template-columns: minmax(0,1fr); gap: 22px; }
  .architecture-project:nth-child(n) { grid-column: 1; margin-top: 0; }
  .architecture-project:nth-child(n) .photo-slot { min-height: 240px; }
  .architecture .steps { grid-template-columns: minmax(0,1fr); gap: 6px; }
  .learning .section { grid-template-columns: minmax(0,1fr); gap: 12px; }
  .learning-sessions, .property-grid { grid-template-columns: minmax(0,1fr); }
  .learning-hero .photo-slot, .property-hero .photo-slot { min-height: 240px; }
  .site-footer { flex-direction: column; }
  .campaign-hero { padding: 38px 0 24px; }
  .campaign-projects, .campaign-report, .software-hero, .software-product, .publication-lead, .publication-stories { grid-template-columns: minmax(0, 1fr); }
  .campaign-projects { gap: 24px; }
  .campaign-project:nth-child(2) { margin-top: 0; }
  .campaign-project:nth-child(n) .photo-slot { min-height: 220px; }
  .campaign-report { gap: 16px; padding: 24px; }
  .software-hero { gap: 12px; padding-top: 38px; }
  .software-product .photo-slot, .publication-lead .photo-slot { min-height: 230px; }
  .publication-lead { gap: 16px; }
}
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { scroll-behavior: auto !important; } }
`

const commonFooter = `<footer class="site site-footer"><span>{{BUSINESS_NAME}}</span><span>{{VERIFIED_CONTACT_DETAILS}}</span></footer>`

export const websiteDesignTemplates: readonly WebsiteDesignTemplate[] = [
  {
    id: "local-services",
    name: "Local services",
    sector: "Local services",
    audience: "Consultants, studios, and service businesses",
    description: "A clear offer, an irregular services grid, and a visible path to contact.",
    pattern: "Inspo features/bento + features/workbench",
    sourceLabel: "Exo Ape · split-studio reference",
    sourceUrl: "https://exoape.com",
    theme: "warm paper · ink · restrained terracotta",
    colors: { paper: "#f3f1eb", ink: "#20231f", muted: "#656b64", edge: "#d8d7d0", accent: "#93583f", plate: "#fffefa" },
    markup: `<header class="site site-nav"><a class="brand" href="#top">{{BUSINESS_NAME}}</a><nav class="nav-links" aria-label="Main navigation"><a href="#services">Services</a><a href="#approach">Approach</a><a href="#contact">Contact</a></nav></header>
<main id="top" class="site"><section class="hero"><p class="eyebrow">{{VERIFIED_SERVICE_AREA}}</p><h1>{{VERIFIED_OFFER}}</h1><p>{{VERIFIED_SHORT_DESCRIPTION}}</p><div class="actions"><a class="action action-primary" href="#contact">Talk with us</a><a class="action" href="#services">Explore services</a></div></section>
<section id="services" class="section"><div class="section-head"><h2>Ways we can help</h2><span>Only verified services</span></div><div class="service-grid"><article class="service-card lead"><span class="eyebrow">01 · {{VERIFIED_SERVICE_CATEGORY}}</span><div><strong>{{VERIFIED_PRIMARY_SERVICE}}</strong><p>{{VERIFIED_SERVICE_DESCRIPTION}}</p></div></article><article class="service-card small"><span class="eyebrow">02</span><strong>{{VERIFIED_SERVICE}}</strong></article><article class="service-card small"><span class="eyebrow">03</span><strong>{{VERIFIED_SERVICE}}</strong></article><article class="service-card wide"><span class="eyebrow">04 · A good next step</span><strong>Tell us what you need</strong><p>Replace this note with a real next step from the business owner.</p></article></div></section>
<section id="approach" class="section split"><div><p class="eyebrow">How it works</p><h2>A useful answer, before a big commitment.</h2></div><ol class="steps"><li><span>01</span><strong>{{VERIFIED_FIRST_STEP}}</strong></li><li><span>02</span><strong>{{VERIFIED_SECOND_STEP}}</strong></li><li><span>03</span><strong>{{VERIFIED_NEXT_STEP}}</strong></li></ol></section>
<section id="contact" class="section"><div class="section-head"><h2>Find the right next step</h2><span>Contact and hours from approved sources</span></div><div class="info-grid"><article class="info-card"><p class="eyebrow">Location</p><h3>{{VERIFIED_ADDRESS_OR_SERVICE_AREA}}</h3><p>{{VERIFIED_OPENING_HOURS}}</p></article><article class="info-card"><p class="eyebrow">Get in touch</p><h3>{{VERIFIED_PHONE_OR_EMAIL}}</h3><p>{{VERIFIED_CONTACT_INSTRUCTIONS}}</p></article></div></section></main>${commonFooter}`,
  },
  {
    id: "studio",
    name: "Studio & portfolio",
    sector: "Creative",
    audience: "Creative studios, makers, and independent professionals",
    description: "A split introduction leads into selected work, services, and a straightforward inquiry.",
    pattern: "Inspo split-studio + features/workbench",
    sourceLabel: "Exo Ape · split-studio reference",
    sourceUrl: "https://exoape.com",
    theme: "cool mineral · slate · quiet blue-green",
    colors: { paper: "#eef1ef", ink: "#1e2625", muted: "#68716d", edge: "#d4dbd7", accent: "#426d6a", plate: "#fbfcfa" },
    markup: `<header class="site site-nav"><a class="brand" href="#top">{{BUSINESS_NAME}}</a><nav class="nav-links" aria-label="Main navigation"><a href="#work">Selected work</a><a href="#services">Services</a><a href="#contact">Contact</a></nav></header>
<main id="top" class="site"><section class="split-hero"><div><p class="eyebrow">{{VERIFIED_STUDIO_LOCATION_OR_SCOPE}}</p><h1>{{VERIFIED_STUDIO_POSITIONING}}</h1><p>{{VERIFIED_SHORT_DESCRIPTION}}</p><div class="actions"><a class="action action-primary" href="#contact">Start a conversation</a></div></div><div class="photo-slot" role="img" aria-label="Replace with an approved image from this business">Studio image · add an approved photo</div></section>
<section id="work" class="section"><div class="section-head"><h2>Selected work</h2><span>Use only approved projects</span></div><div class="work-grid"><article class="work-card"><div class="photo-slot" role="img" aria-label="Approved project image placeholder">Project image</div><strong>{{VERIFIED_PROJECT_NAME}}</strong></article><article class="work-card"><div class="photo-slot" role="img" aria-label="Approved project image placeholder">Project image</div><strong>{{VERIFIED_PROJECT_NAME}}</strong></article><article class="work-card"><div class="photo-slot" role="img" aria-label="Approved project image placeholder">Project image</div><strong>{{VERIFIED_PROJECT_NAME}}</strong></article></div></section>
<section id="services" class="section split"><div><p class="eyebrow">What we do</p><h2>Good work, explained clearly.</h2><p>{{VERIFIED_SERVICE_SUMMARY}}</p></div><ul class="steps"><li><span>01</span><strong>{{VERIFIED_SERVICE}}</strong></li><li><span>02</span><strong>{{VERIFIED_SERVICE}}</strong></li><li><span>03</span><strong>{{VERIFIED_SERVICE}}</strong></li></ul></section>
<section id="contact" class="section"><div class="section-head"><h2>Make an inquiry</h2><span>Use a real contact route</span></div><div class="info-grid"><article class="info-card"><p class="eyebrow">Contact</p><h3>{{VERIFIED_EMAIL_OR_PHONE}}</h3><p>{{VERIFIED_RESPONSE_EXPECTATION}}</p></article><article class="info-card"><p class="eyebrow">Based in</p><h3>{{VERIFIED_LOCATION}}</h3><p>{{VERIFIED_REMOTE_WORK_DETAILS}}</p></article></div></section></main>${commonFooter}`,
  },
  {
    id: "creative-practice",
    name: "Creative practice",
    sector: "Creative",
    audience: "Independent designers, brand studios, and digital practices",
    description: "A spacious editorial statement, sculptural art direction, selected work, and a clear inquiry route.",
    pattern: "Inspo quiet serif hero + sculptural visual + project shelf",
    sourceLabel: "Inspo capture · Geex Arts",
    sourceUrl: "https://geex-arts.com/",
    inspoCaptureUrl: "https://0nme3pk5am3urwa9.public.blob.vercel-storage.com/captures/geex-arts-com/full.1440.webp?v=1779918215",
    theme: "warm limestone · charcoal · sculpted neutral forms",
    colors: { paper: "#c0beb9", ink: "#45433e", muted: "#74716a", edge: "#a8a69f", accent: "#45433e", plate: "#d5d3ce" },
    markup: `<header class="site site-nav"><a class="brand" href="#top">{{BUSINESS_NAME}}</a><nav class="nav-links" aria-label="Main navigation"><a href="#work">Work</a><a href="#practice">Practice</a><a href="#contact">Contact</a></nav></header>
<main id="top" class="site creative-practice"><section class="practice-hero"><div class="practice-copy"><p class="eyebrow">{{VERIFIED_STUDIO_LOCATION_OR_SCOPE}}</p><h1>{{VERIFIED_STUDIO_POSITIONING}}</h1><p>{{VERIFIED_SHORT_DESCRIPTION}}</p><div class="actions"><a class="action action-primary" href="#contact">Start a conversation</a><a class="action" href="#work">Selected work</a></div></div><figure class="practice-scene" aria-label="Abstract sculptural artwork"><span class="practice-orb" aria-hidden="true"></span><span class="practice-orb" aria-hidden="true"></span><span class="practice-orb" aria-hidden="true"></span></figure></section>
<section id="practice" class="section"><div class="section-head"><div><p class="eyebrow">What we make</p><h2>A practice built around the brief.</h2></div><span>Use the studio’s real capabilities</span></div><div class="practice-services"><article class="practice-service"><span class="eyebrow">01</span><strong>{{VERIFIED_SERVICE}}</strong><p>{{VERIFIED_SERVICE_DESCRIPTION}}</p></article><article class="practice-service"><span class="eyebrow">02</span><strong>{{VERIFIED_SERVICE}}</strong><p>{{VERIFIED_SERVICE_DESCRIPTION}}</p></article><article class="practice-service"><span class="eyebrow">03</span><strong>{{VERIFIED_SERVICE}}</strong><p>{{VERIFIED_SERVICE_DESCRIPTION}}</p></article></div></section>
<section id="work" class="section"><div class="section-head"><h2>Selected work</h2><span>Approved projects and imagery only</span></div><div class="work-grid"><article class="work-card"><div class="photo-slot" role="img" aria-label="Replace with an approved project image">Approved project image</div><strong>{{VERIFIED_PROJECT_NAME}}</strong></article><article class="work-card"><div class="photo-slot" role="img" aria-label="Replace with an approved project image">Approved project image</div><strong>{{VERIFIED_PROJECT_NAME}}</strong></article><article class="work-card"><div class="photo-slot" role="img" aria-label="Replace with an approved project image">Approved project image</div><strong>{{VERIFIED_PROJECT_NAME}}</strong></article></div></section>
<section id="contact" class="section"><div class="section-head"><h2>Discuss a project</h2><span>Contact details from the owner</span></div><div class="info-grid"><article class="info-card"><p class="eyebrow">Get in touch</p><h3>{{VERIFIED_EMAIL_OR_PHONE}}</h3><p>{{VERIFIED_CONTACT_INSTRUCTIONS}}</p></article><article class="info-card"><p class="eyebrow">Studio</p><h3>{{VERIFIED_LOCATION}}</h3><p>{{VERIFIED_REMOTE_WORK_DETAILS}}</p></article></div></section></main>${commonFooter}`,
  },
  {
    id: "wellness",
    name: "Wellness & care",
    sector: "Wellness",
    audience: "Counsellors, therapists, and wellbeing practices",
    description: "A warm editorial introduction, clear practice details, and an easy path to learn or get in touch.",
    pattern: "Inspo editorial image + quiet long-form pacing",
    sourceLabel: "Psyche · editorial reference",
    sourceUrl: "https://psyche.co",
    theme: "warm paper · forest ink · soft terracotta",
    colors: { paper: "#f5f1eb", ink: "#2c3029", muted: "#686c64", edge: "#ddd6cc", accent: "#98634c", plate: "#fcfaf6" },
    markup: `<header class="site site-nav"><a class="brand" href="#top">{{BUSINESS_NAME}}</a><nav class="nav-links" aria-label="Main navigation"><a href="#approach">Approach</a><a href="#options">Ways to work</a><a href="#visit">Visit</a><a href="#contact">Contact</a></nav></header>
<main id="top" class="site wellness"><section class="wellness-hero"><div class="photo-slot" role="img" aria-label="Replace with an approved practice or practitioner photograph">Approved practice photograph · add an image you have permission to use</div><div class="wellness-copy"><p class="eyebrow">{{VERIFIED_PRACTICE_SCOPE}}</p><h1>{{VERIFIED_PRACTICE_NAME_OR_POSITIONING}}</h1><p>{{VERIFIED_PRACTICE_INTRODUCTION}}</p><div class="actions"><a class="action action-primary" href="#contact">Get in touch</a><a class="action" href="#approach">Learn about the approach</a></div></div></section>
<section id="approach" class="section wellness-intro"><div><p class="eyebrow">A place to begin</p><h2>{{VERIFIED_APPROACH_HEADING}}</h2></div><p>{{VERIFIED_APPROACH_DESCRIPTION}}</p></section>
<section id="options" class="section"><div class="section-head"><h2>Ways to work together</h2><span>Practice details provided by the owner</span></div><div class="wellness-options"><article class="wellness-option"><span>01</span><div><h3>{{VERIFIED_SUPPORT_OPTION}}</h3><p>{{VERIFIED_OPTION_DETAILS}}</p></div></article><article class="wellness-option"><span>02</span><div><h3>{{VERIFIED_SUPPORT_OPTION}}</h3><p>{{VERIFIED_OPTION_DETAILS}}</p></div></article><article class="wellness-option"><span>03</span><div><h3>{{VERIFIED_SUPPORT_OPTION}}</h3><p>{{VERIFIED_OPTION_DETAILS}}</p></div></article><article class="wellness-option"><span>04</span><div><h3>{{VERIFIED_SUPPORT_OPTION}}</h3><p>{{VERIFIED_OPTION_DETAILS}}</p></div></article></div></section>
<section id="visit" class="section split"><div><p class="eyebrow">Practical details</p><h2>Know what to expect.</h2></div><ol class="steps"><li><span>01</span><strong>{{VERIFIED_FIRST_STEP}}</strong></li><li><span>02</span><strong>{{VERIFIED_SECOND_STEP}}</strong></li><li><span>03</span><strong>{{VERIFIED_NEXT_STEP}}</strong></li></ol></section>
<section id="contact" class="section"><div class="section-head"><h2>Start with a question</h2><span>Use only a verified contact route</span></div><div class="info-grid"><article class="info-card"><p class="eyebrow">Where</p><h3>{{VERIFIED_LOCATION_OR_REMOTE_DETAILS}}</h3><p>{{VERIFIED_ACCESSIBILITY_DETAILS}}</p></article><article class="info-card"><p class="eyebrow">Get in touch</p><h3>{{VERIFIED_EMAIL_OR_PHONE}}</h3><p>{{VERIFIED_CONTACT_INSTRUCTIONS}}</p></article></div></section></main>${commonFooter}`,
  },
  {
    id: "architecture",
    name: "Architecture & interiors",
    sector: "Architecture",
    audience: "Architecture, interiors, and spatial design studios",
    description: "A quiet project-first landing, a varied work gallery, and concise studio information.",
    pattern: "Inspo full-bleed project image + asymmetric portfolio",
    sourceLabel: "Norm Architects · project-first reference",
    sourceUrl: "https://normarchitects.com",
    theme: "chalk · warm stone · dark umber",
    colors: { paper: "#f4f2ec", ink: "#292b27", muted: "#686b64", edge: "#d9d6cc", accent: "#896b47", plate: "#fbfaf6" },
    markup: `<header class="site site-nav"><a class="brand" href="#top">{{BUSINESS_NAME}}</a><nav class="nav-links" aria-label="Main navigation"><a href="#studio">Studio</a><a href="#projects">Projects</a><a href="#process">Process</a><a href="#contact">Contact</a></nav></header>
<main id="top" class="site architecture"><section class="architecture-hero" aria-label="Featured project photograph"><div class="photo-slot" role="img" aria-label="Replace with an approved photograph of a completed project">Featured project photograph · add an approved image</div></section>
<div class="architecture-project-heading"><h1>{{VERIFIED_FEATURED_PROJECT_NAME}}</h1><p>{{VERIFIED_FEATURED_PROJECT_TYPE}} · {{VERIFIED_FEATURED_PROJECT_LOCATION}}</p></div>
<section id="studio" class="architecture-intro"><div><p class="eyebrow">{{VERIFIED_STUDIO_LOCATION_OR_SCOPE}}</p><h2>{{VERIFIED_STUDIO_POSITIONING}}</h2></div><p>{{VERIFIED_STUDIO_DESCRIPTION}}</p></section>
<section id="projects" class="section"><div class="section-head"><h2>Selected projects</h2><span>Approved work and project details</span></div><div class="architecture-project-grid"><figure class="architecture-project"><div class="photo-slot" role="img" aria-label="Approved project photograph placeholder">Project photograph · add an approved image</div><figcaption><strong>{{VERIFIED_PROJECT_NAME}}</strong><span>{{VERIFIED_PROJECT_TYPE}} · {{VERIFIED_LOCATION}}</span></figcaption></figure><figure class="architecture-project"><div class="photo-slot" role="img" aria-label="Approved project photograph placeholder">Project photograph · add an approved image</div><figcaption><strong>{{VERIFIED_PROJECT_NAME}}</strong><span>{{VERIFIED_PROJECT_TYPE}} · {{VERIFIED_LOCATION}}</span></figcaption></figure><figure class="architecture-project"><div class="photo-slot" role="img" aria-label="Approved project photograph placeholder">Project photograph · add an approved image</div><figcaption><strong>{{VERIFIED_PROJECT_NAME}}</strong><span>{{VERIFIED_PROJECT_TYPE}} · {{VERIFIED_LOCATION}}</span></figcaption></figure><figure class="architecture-project"><div class="photo-slot" role="img" aria-label="Approved project photograph placeholder">Project photograph · add an approved image</div><figcaption><strong>{{VERIFIED_PROJECT_NAME}}</strong><span>{{VERIFIED_PROJECT_TYPE}} · {{VERIFIED_LOCATION}}</span></figcaption></figure></div></section>
<section id="process" class="section"><div class="section-head"><h2>How the studio works</h2><span>Describe the real project process</span></div><ol class="steps"><li><span>01</span><strong>{{VERIFIED_FIRST_STEP}}</strong></li><li><span>02</span><strong>{{VERIFIED_SECOND_STEP}}</strong></li><li><span>03</span><strong>{{VERIFIED_NEXT_STEP}}</strong></li></ol></section>
<section id="contact" class="section"><div class="section-head"><h2>Talk about a project</h2><span>Use a real contact route</span></div><div class="info-grid"><article class="info-card"><p class="eyebrow">Studio</p><h3>{{VERIFIED_STUDIO_LOCATION}}</h3><p>{{VERIFIED_SERVICE_AREA_OR_REMOTE_DETAILS}}</p></article><article class="info-card"><p class="eyebrow">Contact</p><h3>{{VERIFIED_EMAIL_OR_PHONE}}</h3><p>{{VERIFIED_CONTACT_INSTRUCTIONS}}</p></article></div></section></main>${commonFooter}`,
  },
  {
    id: "hospitality",
    name: "Food & hospitality",
    sector: "Food & hospitality",
    audience: "Restaurants, cafés, bars, and neighborhood venues",
    description: "A welcoming photo-led entry with menu, hours, address, and visit details easy to find.",
    pattern: "Inspo photo-led hero + editorial section pacing",
    sourceLabel: "Death & Co · hospitality reference",
    sourceUrl: "https://deathandcompany.com",
    theme: "charcoal · warm linen · muted copper",
    colors: { paper: "#20211e", ink: "#f3eee5", muted: "#bdb7ac", edge: "#4a4943", accent: "#b47d54", plate: "#292a26" },
    markup: `<header class="site site-nav"><a class="brand" href="#top">{{BUSINESS_NAME}}</a><nav class="nav-links" aria-label="Main navigation"><a href="#menu">Menu</a><a href="#visit">Visit</a><a href="#contact">Contact</a></nav></header>
<main id="top" class="site hospitality"><section class="hospitality-hero"><div class="photo-slot" role="img" aria-label="Replace with an approved venue photograph">Venue image · add an approved photo</div><div class="hospitality-copy"><p class="eyebrow">{{VERIFIED_NEIGHBORHOOD_OR_CITY}}</p><h1>{{VERIFIED_VENUE_OFFER}}</h1><p>{{VERIFIED_VENUE_DESCRIPTION}}</p><div class="actions"><a class="action action-primary" href="#menu">View the menu</a><a class="action" href="#visit">Plan a visit</a></div></div></section>
<section id="menu" class="section"><div class="section-head"><h2>Menu</h2><span>Current menu, confirmed by the owner</span></div><div class="menu-list"><div class="menu-item"><strong>{{VERIFIED_MENU_ITEM}}</strong><span>{{VERIFIED_MENU_NOTE}}</span></div><div class="menu-item"><strong>{{VERIFIED_MENU_ITEM}}</strong><span>{{VERIFIED_MENU_NOTE}}</span></div><div class="menu-item"><strong>{{VERIFIED_MENU_ITEM}}</strong><span>{{VERIFIED_MENU_NOTE}}</span></div><div class="menu-item"><strong>{{VERIFIED_MENU_ITEM}}</strong><span>{{VERIFIED_MENU_NOTE}}</span></div></div></section>
<section id="visit" class="section"><div class="section-head"><h2>Visit us</h2><span>Confirm details before publishing</span></div><div class="info-grid"><article class="info-card"><p class="eyebrow">Address</p><h3>{{VERIFIED_STREET_ADDRESS}}</h3><p>{{VERIFIED_DIRECTIONS_OR_TRANSIT}}</p></article><article class="info-card"><p class="eyebrow">Hours</p><h3>{{VERIFIED_OPENING_HOURS}}</h3><p>{{VERIFIED_ACCESSIBILITY_OR_RESERVATION_DETAILS}}</p></article></div></section>
<section id="contact" class="section"><div class="section-head"><h2>Questions or reservations</h2><span>Use only an existing contact channel</span></div><a class="action action-primary" href="#contact">{{VERIFIED_RESERVATION_OR_CONTACT_ACTION}}</a></section></main>${commonFooter}`,
  },
  {
    id: "restaurant",
    name: "Restaurant & menu",
    sector: "Food & hospitality",
    audience: "Restaurants, takeaways, and casual neighborhood food businesses",
    description: "An original, photo-led adaptation uses an owner-supplied food image beside the headline, followed by a verified menu and practical visit details.",
    pattern: "Original adaptation: oversized food-photo bay + stacked headline + clear menu path",
    sourceLabel: "Inspo capture · Chipotle hero",
    sourceUrl: "https://chipotle.com",
    inspoCaptureUrl: "https://0nme3pk5am3urwa9.public.blob.vercel-storage.com/captures/chipotle-com/full.1440.webp?v=1779109439",
    theme: "warm stone · dark umber · roasted orange",
    colors: { paper: "#eee9e0", ink: "#2e241f", muted: "#756357", edge: "#d6c8b8", accent: "#ad4f2f", plate: "#faf6ef" },
    markup: `<header class="site site-nav"><a class="brand" href="#top">{{BUSINESS_NAME}}</a><nav class="nav-links" aria-label="Main navigation"><a href="#menu">Menu</a><a href="#visit">Visit</a><a href="#contact">Contact</a></nav></header>
<main id="top" class="site restaurant"><section class="restaurant-hero"><div class="restaurant-copy"><p class="eyebrow">{{VERIFIED_NEIGHBORHOOD_OR_CITY}}</p><h1>{{VERIFIED_VENUE_OFFER}}</h1><p>{{VERIFIED_VENUE_DESCRIPTION}}</p><div class="actions"><a class="action action-primary" href="#menu">Explore the menu</a><a class="action" href="#visit">Find us</a></div></div><div class="photo-slot" role="img" aria-label="Add an approved photograph of the food or dining room">Food photograph · add an approved image</div></section>
<section id="menu" class="section"><div class="section-head"><div><p class="eyebrow">On the menu</p><h2>Menu highlights</h2></div><span>Confirm current dishes and details</span></div><div class="restaurant-menu-grid"><article class="restaurant-menu-item"><strong>{{VERIFIED_MENU_ITEM}}</strong><span>{{VERIFIED_MENU_NOTE}}</span></article><article class="restaurant-menu-item"><strong>{{VERIFIED_MENU_ITEM}}</strong><span>{{VERIFIED_MENU_NOTE}}</span></article><article class="restaurant-menu-item"><strong>{{VERIFIED_MENU_ITEM}}</strong><span>{{VERIFIED_MENU_NOTE}}</span></article><article class="restaurant-menu-item"><strong>{{VERIFIED_MENU_ITEM}}</strong><span>{{VERIFIED_MENU_NOTE}}</span></article></div></section>
<section id="visit" class="section"><div class="section-head"><h2>Come by</h2><span>Address, hours, and access details from the owner</span></div><div class="info-grid"><article class="info-card"><p class="eyebrow">Find us</p><h3>{{VERIFIED_STREET_ADDRESS}}</h3><p>{{VERIFIED_DIRECTIONS_OR_TRANSIT}}</p></article><article class="info-card"><p class="eyebrow">Opening hours</p><h3>{{VERIFIED_OPENING_HOURS}}</h3><p>{{VERIFIED_ACCESSIBILITY_OR_RESERVATION_DETAILS}}</p></article></div></section>
<section id="contact" class="section"><div class="section-head"><h2>Order or ask a question</h2><span>Keep only contact routes that actually work</span></div><p>{{VERIFIED_ORDERING_INSTRUCTIONS}}</p><a class="action action-primary" href="#contact">{{VERIFIED_ORDERING_OR_CONTACT_ACTION}}</a></section></main>${commonFooter}`,
  },
  {
    id: "chef-counter",
    name: "Chef’s table & tasting room",
    sector: "Food & hospitality",
    audience: "Chef-led restaurants, tasting rooms, and intimate dining experiences",
    description: "An atmospheric photo-led introduction, concise experience details, and practical booking information from the venue.",
    pattern: "Inspo centered hospitality navigation + immersive image + quiet details",
    sourceLabel: "Inspo capture · Atomix dining room",
    sourceUrl: "https://atomixnyc.com",
    inspoCaptureUrl: "https://0nme3pk5am3urwa9.public.blob.vercel-storage.com/captures/atomixnyc-com/full.1440.webp?v=1777901034",
    theme: "deep umber · linen · muted teal and rust",
    colors: { paper: "#201f20", ink: "#f3eee5", muted: "#c3b9ad", edge: "#4a4441", accent: "#c95535", plate: "#2a2928" },
    markup: `<header class="site site-nav"><a class="brand" href="#top">{{BUSINESS_NAME}}</a><nav class="nav-links" aria-label="Main navigation"><a href="#experience">Experience</a><a href="#visit">Visit</a><a href="#contact">Contact</a></nav></header>
<main id="top" class="site chef-counter"><section class="chef-hero"><div class="photo-slot" role="img" aria-label="Add an approved photograph of the dining room, dishes, or chef">Dining experience · add an approved image</div><div class="chef-copy"><p class="eyebrow">{{VERIFIED_NEIGHBORHOOD_OR_CITY}}</p><h1>{{VERIFIED_TASTING_EXPERIENCE_NAME}}</h1><p>{{VERIFIED_EXPERIENCE_DESCRIPTION}}</p><div class="actions"><a class="action action-primary" href="#contact">{{VERIFIED_RESERVATION_OR_CONTACT_ACTION}}</a><a class="action" href="#experience">Discover the experience</a></div></div></section>
<section id="experience" class="section split"><div><p class="eyebrow">At the table</p><h2>{{VERIFIED_EXPERIENCE_HEADING}}</h2><p>{{VERIFIED_EXPERIENCE_DETAILS}}</p></div><ol class="steps"><li><span>01</span><strong>{{VERIFIED_FIRST_STEP}}</strong></li><li><span>02</span><strong>{{VERIFIED_SECOND_STEP}}</strong></li><li><span>03</span><strong>{{VERIFIED_NEXT_STEP}}</strong></li></ol></section>
<section id="visit" class="section"><div class="section-head"><h2>Plan your visit</h2><span>Use current guest information</span></div><div class="info-grid"><article class="info-card"><p class="eyebrow">Location</p><h3>{{VERIFIED_STREET_ADDRESS}}</h3><p>{{VERIFIED_DIRECTIONS_OR_TRANSIT}}</p></article><article class="info-card"><p class="eyebrow">Hours & access</p><h3>{{VERIFIED_OPENING_HOURS}}</h3><p>{{VERIFIED_ACCESSIBILITY_OR_RESERVATION_DETAILS}}</p></article></div></section>
<section id="contact" class="section"><div class="section-head"><h2>Ask the restaurant</h2><span>Reservations and questions</span></div><p>{{VERIFIED_RESERVATION_INSTRUCTIONS}}</p><a class="action action-primary" href="#contact">{{VERIFIED_EMAIL_OR_PHONE}}</a></section></main>${commonFooter}`,
  },
  {
    id: "food-journal",
    name: "Food journal & neighborhood guide",
    sector: "Food & hospitality",
    audience: "Restaurants, cafés, bakeries, and food makers with stories to share",
    description: "An editorial food-story layout pairs one featured story with smaller updates, menu links, and local visit details.",
    pattern: "Inspo editorial wordmark + asymmetric feature story grid",
    sourceLabel: "Inspo capture · Eater editorial layout",
    sourceUrl: "https://eater.com",
    inspoCaptureUrl: "https://0nme3pk5am3urwa9.public.blob.vercel-storage.com/captures/eater-com/full.1440.webp?v=1779109714",
    theme: "paper white · ink · precise tomato red",
    colors: { paper: "#fbfaf7", ink: "#191817", muted: "#65615c", edge: "#d9d4cc", accent: "#c43c2d", plate: "#f0ede7" },
    markup: `<header class="site site-nav"><a class="journal-brand" href="#top">{{BUSINESS_NAME}}</a><nav class="nav-links" aria-label="Main navigation"><a href="#stories">Stories</a><a href="#menu">Menu</a><a href="#visit">Visit</a></nav></header>
<main id="top" class="site food-journal"><section class="journal-intro"><div><p class="eyebrow">{{VERIFIED_CUISINE_OR_CITY}}</p><h1>Food stories.</h1></div><p>{{VERIFIED_STORY_INTRO}}</p></section>
<section id="stories" class="journal-grid" aria-label="Food stories"><article class="journal-story lead"><div class="photo-slot" role="img" aria-label="Add an approved image for the featured food story">Featured story image</div><span class="journal-tag">{{VERIFIED_STORY_CATEGORY}}</span><h2>{{VERIFIED_FEATURED_STORY_TITLE}}</h2><p>{{VERIFIED_FEATURED_STORY_SUMMARY}}</p></article><article class="journal-story side"><div class="photo-slot" role="img" aria-label="Add an approved image for this story">Story image</div><span class="journal-tag">{{VERIFIED_STORY_CATEGORY}}</span><h3>{{VERIFIED_STORY_TITLE}}</h3><p>{{VERIFIED_STORY_SUMMARY}}</p></article><article class="journal-story side"><div class="photo-slot" role="img" aria-label="Add an approved image for this story">Story image</div><span class="journal-tag">{{VERIFIED_STORY_CATEGORY}}</span><h3>{{VERIFIED_STORY_TITLE}}</h3><p>{{VERIFIED_STORY_SUMMARY}}</p></article></section>
<section id="menu" class="section split"><div><p class="eyebrow">What’s on the table</p><h2>The menu.</h2><p>{{VERIFIED_MENU_INTRO}}</p><a class="action action-primary" href="#visit">See menu and visit details</a></div><div class="restaurant-menu-grid"><article class="restaurant-menu-item"><strong>{{VERIFIED_MENU_ITEM}}</strong><span>{{VERIFIED_MENU_NOTE}}</span></article><article class="restaurant-menu-item"><strong>{{VERIFIED_MENU_ITEM}}</strong><span>{{VERIFIED_MENU_NOTE}}</span></article><article class="restaurant-menu-item"><strong>{{VERIFIED_MENU_ITEM}}</strong><span>{{VERIFIED_MENU_NOTE}}</span></article><article class="restaurant-menu-item"><strong>{{VERIFIED_MENU_ITEM}}</strong><span>{{VERIFIED_MENU_NOTE}}</span></article></div></section>
<section id="visit" class="section"><div class="section-head"><h2>Find us in {{VERIFIED_NEIGHBORHOOD_OR_CITY}}</h2><span>Owner-confirmed venue information</span></div><div class="info-grid"><article class="info-card"><p class="eyebrow">Address</p><h3>{{VERIFIED_STREET_ADDRESS}}</h3><p>{{VERIFIED_DIRECTIONS_OR_TRANSIT}}</p></article><article class="info-card"><p class="eyebrow">Hours</p><h3>{{VERIFIED_OPENING_HOURS}}</h3><p>{{VERIFIED_EMAIL_OR_PHONE}}</p></article></div></section></main>${commonFooter}`,
  },
  {
    id: "shop",
    name: "Shop & product",
    sector: "Retail",
    audience: "Independent retailers, makers, and product businesses",
    description: "Clear category browsing and a product shelf, with pricing and purchase steps added only from verified details.",
    pattern: "Inspo category shelf + bento product composition",
    sourceLabel: "Good Eggs · commerce reference",
    sourceUrl: "https://goodeggs.com",
    theme: "warm white · charcoal · restrained leaf",
    colors: { paper: "#f8f6ef", ink: "#27271f", muted: "#716f62", edge: "#dedbd0", accent: "#54735b", plate: "#fffefa" },
    markup: `<header class="site site-nav"><a class="brand" href="#top">{{BUSINESS_NAME}}</a><nav class="nav-links" aria-label="Main navigation"><a href="#collections">Collections</a><a href="#products">Products</a><a href="#contact">Contact</a></nav></header>
<main id="top" class="site"><section class="shop-hero"><div class="hero"><p class="eyebrow">{{VERIFIED_SHOP_CATEGORY}}</p><h1>{{VERIFIED_SHOP_HEADLINE}}</h1><p>{{VERIFIED_SHOP_DESCRIPTION}}</p><div class="actions"><a class="action action-primary" href="#collections">Explore the collection</a></div></div><div class="photo-slot" role="img" aria-label="Replace with an approved product or shop image">Shop image · add an approved photo</div></section>
<section id="collections" class="section"><div class="section-head"><h2>Browse collections</h2><span>Categories from the business</span></div><div class="category-row"><a class="category" href="#products"><span class="photo-slot" role="img" aria-label="Approved collection image placeholder">Collection image</span>{{VERIFIED_CATEGORY}}</a><a class="category" href="#products"><span class="photo-slot" role="img" aria-label="Approved collection image placeholder">Collection image</span>{{VERIFIED_CATEGORY}}</a><a class="category" href="#products"><span class="photo-slot" role="img" aria-label="Approved collection image placeholder">Collection image</span>{{VERIFIED_CATEGORY}}</a><a class="category" href="#products"><span class="photo-slot" role="img" aria-label="Approved collection image placeholder">Collection image</span>{{VERIFIED_CATEGORY}}</a></div></section>
<section id="products" class="section"><div class="section-head"><h2>Featured products</h2><span>Do not invent prices or availability</span></div><div class="product-grid"><article class="product"><div class="photo-slot" role="img" aria-label="Approved product image placeholder">Product image</div><strong>{{VERIFIED_PRODUCT_NAME}}</strong><small>{{VERIFIED_PRODUCT_DESCRIPTION}}</small></article><article class="product"><div class="photo-slot" role="img" aria-label="Approved product image placeholder">Product image</div><strong>{{VERIFIED_PRODUCT_NAME}}</strong><small>{{VERIFIED_PRODUCT_DESCRIPTION}}</small></article><article class="product"><div class="photo-slot" role="img" aria-label="Approved product image placeholder">Product image</div><strong>{{VERIFIED_PRODUCT_NAME}}</strong><small>{{VERIFIED_PRODUCT_DESCRIPTION}}</small></article></div></section>
<section id="contact" class="section"><div class="section-head"><h2>Pickup, delivery, or questions</h2><span>Connect only real commerce behavior</span></div><div class="info-grid"><article class="info-card"><p class="eyebrow">Shop details</p><h3>{{VERIFIED_ADDRESS_OR_DELIVERY_AREA}}</h3><p>{{VERIFIED_OPENING_HOURS}}</p></article><article class="info-card"><p class="eyebrow">Contact</p><h3>{{VERIFIED_EMAIL_OR_PHONE}}</h3><p>{{VERIFIED_ORDERING_INSTRUCTIONS}}</p></article></div></section></main>${commonFooter}`,
  },
  {
    id: "learning",
    name: "Learning & workshops",
    sector: "Learning",
    audience: "Course providers, community programs, and workshop hosts",
    description: "A workshop-led introduction, session details, and a clear inquiry path without implying a booking system.",
    pattern: "Inspo split-studio · workshop-led image and headline",
    sourceLabel: "CIID · learning and workshop reference",
    sourceUrl: "https://ciid.dk",
    theme: "warm stone · ink · muted terracotta",
    colors: { paper: "#f2f0eb", ink: "#252521", muted: "#69675f", edge: "#d8d4ca", accent: "#a05120", plate: "#fbfaf7" },
    markup: `<header class="site site-nav"><a class="brand" href="#top">{{BUSINESS_NAME}}</a><nav class="nav-links" aria-label="Main navigation"><a href="#program">Program</a><a href="#sessions">Sessions</a><a href="#about">About</a><a href="#contact">Contact</a></nav></header>
<main id="top" class="site learning"><section class="learning-hero"><div class="photo-slot" role="img" aria-label="Replace with an approved photograph of a real class, workshop, or learning space">Approved workshop photograph · add an image you have permission to use</div><div class="learning-copy"><p class="eyebrow">{{VERIFIED_PROGRAM_SCOPE_OR_LOCATION}}</p><h1>{{VERIFIED_LEARNING_POSITIONING}}</h1><p>{{VERIFIED_PROGRAM_INTRODUCTION}}</p><div class="actions"><a class="action action-primary" href="#sessions">Explore sessions</a><a class="action" href="#about">How learning works</a></div></div></section>
<section id="program" class="section"><div class="section-head"><p class="eyebrow">The approach</p><h2>{{VERIFIED_PROGRAM_HEADING}}</h2></div><p>{{VERIFIED_PROGRAM_DESCRIPTION}}</p></section>
<section id="sessions" class="section"><div class="section-head"><p class="eyebrow">Dates and details from the organizer</p><h2>Upcoming sessions</h2><p>Replace each card with confirmed dates, formats, and prerequisites.</p></div><div class="learning-sessions"><article class="learning-session"><p class="eyebrow">{{VERIFIED_SESSION_FORMAT}}</p><h3>{{VERIFIED_SESSION_NAME}}</h3><p>{{VERIFIED_SESSION_DATE_AND_TIME}} · {{VERIFIED_SESSION_LOCATION_OR_ONLINE}}</p><p>{{VERIFIED_SESSION_DESCRIPTION}}</p></article><article class="learning-session"><p class="eyebrow">{{VERIFIED_SESSION_FORMAT}}</p><h3>{{VERIFIED_SESSION_NAME}}</h3><p>{{VERIFIED_SESSION_DATE_AND_TIME}} · {{VERIFIED_SESSION_LOCATION_OR_ONLINE}}</p><p>{{VERIFIED_SESSION_DESCRIPTION}}</p></article></div></section>
<section id="about" class="section"><div class="section-head"><p class="eyebrow">The people behind the program</p><h2>Meet the facilitators</h2></div><div class="info-grid"><article class="info-card"><p class="eyebrow">Facilitator</p><h3>{{VERIFIED_FACILITATOR_NAME}}</h3><p>{{VERIFIED_FACILITATOR_BIO}}</p></article><article class="info-card"><p class="eyebrow">What to expect</p><h3>{{VERIFIED_LEARNING_FORMAT}}</h3><p>{{VERIFIED_PARTICIPATION_DETAILS}}</p></article></div></section>
<section id="contact" class="section"><div class="section-head"><p class="eyebrow">Questions before joining?</p><h2>Talk with the organizer</h2></div><div class="info-grid"><article class="info-card"><h3>{{VERIFIED_EMAIL_OR_PHONE}}</h3><p>{{VERIFIED_CONTACT_INSTRUCTIONS}}</p></article><article class="info-card"><h3>{{VERIFIED_ACCESS_INFORMATION}}</h3><p>Use details confirmed by the organizer.</p></article></div></section></main>${commonFooter}`,
  },
  {
    id: "property",
    name: "Homes & property",
    sector: "Homes & property",
    audience: "Property advisors, home finders, and independent agencies",
    description: "A photo-led introduction and curated home cards with facts and enquiry routes supplied by the owner.",
    pattern: "Inspo marquee-hero · photo-led home discovery",
    sourceLabel: "HUMAHOME · home discovery reference",
    sourceUrl: "https://humahome.com",
    theme: "warm limestone · deep umber · muted clay",
    colors: { paper: "#eeece1", ink: "#352e2a", muted: "#756c61", edge: "#d8d1c5", accent: "#a55f4d", plate: "#f7f5ec" },
    markup: `<header class="site site-nav"><a class="brand" href="#top">{{BUSINESS_NAME}}</a><nav class="nav-links" aria-label="Main navigation"><a href="#homes">Homes</a><a href="#approach">How it works</a><a href="#about">About</a><a href="#contact">Contact</a></nav></header>
<main id="top" class="site"><section class="property-hero"><div class="photo-slot" role="img" aria-label="Replace with an approved photograph of a real home">Approved home photograph · add an image you have permission to use</div><div class="property-copy"><p class="eyebrow">{{VERIFIED_PROPERTY_SCOPE_OR_REGION}}</p><h1>{{VERIFIED_HOME_DISCOVERY_HEADLINE}}</h1><p>{{VERIFIED_HOME_DISCOVERY_DESCRIPTION}}</p><div class="actions"><a class="action action-primary" href="#homes">Explore homes</a><a class="action" href="#approach">How the service works</a></div></div></section>
<section id="homes" class="section"><div class="section-head"><div><p class="eyebrow">Selected homes · owner-confirmed details</p><h2>Find a place that fits.</h2></div><span>Replace sample structure with verified listings</span></div><div class="property-grid"><article class="property-listing"><div class="photo-slot" role="img" aria-label="Approved photograph of a listed home">Home photograph · add an approved image</div><div class="property-meta"><span>{{VERIFIED_PROPERTY_TYPE}}</span><span>{{VERIFIED_PROPERTY_REGION}}</span></div><h3>{{VERIFIED_PROPERTY_NAME}}</h3><p>{{VERIFIED_PROPERTY_DESCRIPTION}}</p><p class="property-meta">{{VERIFIED_PRICE_OR_ENQUIRE_FOR_PRICE}} <span>{{VERIFIED_BEDROOMS_OR_PROPERTY_DETAILS}}</span></p></article><article class="property-listing"><div class="photo-slot" role="img" aria-label="Approved photograph of a listed home">Home photograph · add an approved image</div><div class="property-meta"><span>{{VERIFIED_PROPERTY_TYPE}}</span><span>{{VERIFIED_PROPERTY_REGION}}</span></div><h3>{{VERIFIED_PROPERTY_NAME}}</h3><p>{{VERIFIED_PROPERTY_DESCRIPTION}}</p><p class="property-meta">{{VERIFIED_PRICE_OR_ENQUIRE_FOR_PRICE}} <span>{{VERIFIED_BEDROOMS_OR_PROPERTY_DETAILS}}</span></p></article></div></section>
<section id="approach" class="section split"><div><p class="eyebrow">A considered search</p><h2>{{VERIFIED_PROPERTY_SERVICE_HEADING}}</h2><p>{{VERIFIED_PROPERTY_SERVICE_DESCRIPTION}}</p></div><ol class="steps"><li><span>01</span><strong>{{VERIFIED_FIRST_STEP}}</strong></li><li><span>02</span><strong>{{VERIFIED_SECOND_STEP}}</strong></li><li><span>03</span><strong>{{VERIFIED_NEXT_STEP}}</strong></li></ol></section>
<section id="about" class="section"><div class="section-head"><p class="eyebrow">Local knowledge</p><h2>{{VERIFIED_AGENCY_OR_ADVISOR_BIO_HEADING}}</h2></div><p>{{VERIFIED_AGENCY_OR_ADVISOR_BIO}}</p></section>
<section id="contact" class="section"><div class="section-head"><p class="eyebrow">A first conversation</p><h2>Tell us what you are looking for.</h2></div><div class="info-grid"><article class="info-card"><p class="eyebrow">Get in touch</p><h3>{{VERIFIED_EMAIL_OR_PHONE}}</h3><p>{{VERIFIED_CONTACT_INSTRUCTIONS}}</p></article><article class="info-card"><p class="eyebrow">Areas covered</p><h3>{{VERIFIED_SERVICE_AREA}}</h3><p>{{VERIFIED_PROPERTY_SERVICE_DETAILS}}</p></article></div></section></main>${commonFooter}`,
  },
  {
    id: "nonprofit",
    name: "Community & nonprofit",
    sector: "Community & nonprofit",
    audience: "Community organizations, nonprofits, and local campaigns",
    description: "A shared mission, a staggered project shelf, and an honest progress report with ways to get involved.",
    pattern: "Original adaptation · centered campaign statement + staggered project shelf + reporting band",
    sourceLabel: "Inspo capture · Ecologi",
    sourceUrl: "https://ecologi.com",
    inspoCaptureUrl: "https://0nme3pk5am3urwa9.public.blob.vercel-storage.com/captures/ecologi-com/full.1440.webp?v=1777918942",
    theme: "warm parchment · deep ink · muted rust",
    colors: { paper: "#f4f1e9", ink: "#292923", muted: "#68685d", edge: "#d7d3c7", accent: "#945236", plate: "#e9e4d7" },
    markup: `<header class="site site-nav"><a class="brand" href="#top">{{BUSINESS_NAME}}</a><nav class="nav-links" aria-label="Main navigation"><a href="#projects">Projects</a><a href="#progress">Progress</a><a href="#participate">Get involved</a><a href="#contact">Contact</a></nav></header>
<main id="top" class="site"><section class="campaign-hero"><p class="eyebrow">{{VERIFIED_CAMPAIGN_SCOPE_OR_LOCATION}}</p><h1>{{VERIFIED_CAMPAIGN_HEADLINE}}</h1><p>{{VERIFIED_CAMPAIGN_DESCRIPTION}}</p><div class="actions"><a class="action action-primary" href="#participate">Get involved</a><a class="action" href="#projects">See the projects</a></div></section>
<section id="projects" aria-labelledby="projects-heading"><div class="section-head"><h2 id="projects-heading">The work in our community</h2><span>{{VERIFIED_PROJECT_SCOPE}}</span></div><div class="campaign-projects"><figure class="campaign-project"><div class="photo-slot" role="img" aria-label="Approved photograph of the first community project">Community project photograph</div><figcaption><strong>{{VERIFIED_FIRST_PROJECT_NAME}}</strong><p>{{VERIFIED_FIRST_PROJECT_DESCRIPTION}}</p></figcaption></figure><figure class="campaign-project"><div class="photo-slot" role="img" aria-label="Approved photograph of the featured community project">Featured project photograph</div><figcaption><strong>{{VERIFIED_FEATURED_PROJECT_NAME}}</strong><p>{{VERIFIED_FEATURED_PROJECT_DESCRIPTION}}</p></figcaption></figure><figure class="campaign-project"><div class="photo-slot" role="img" aria-label="Approved photograph of the next community project">Community project photograph</div><figcaption><strong>{{VERIFIED_NEXT_PROJECT_NAME}}</strong><p>{{VERIFIED_NEXT_PROJECT_DESCRIPTION}}</p></figcaption></figure></div></section>
<section id="progress" class="campaign-report"><div><p class="eyebrow">{{VERIFIED_REPORTING_PERIOD}}</p><h2>Where the work stands.</h2></div><div><p>{{VERIFIED_PROJECT_PROGRESS}}</p><p>{{VERIFIED_REPORTING_SOURCE_AND_METHOD}}</p></div></section>
<section id="participate" class="section split"><div><p class="eyebrow">Take part</p><h2>{{VERIFIED_PARTICIPATION_HEADING}}</h2><p>{{VERIFIED_PARTICIPATION_INTRODUCTION}}</p></div><ol class="steps"><li><span>01</span><strong>{{VERIFIED_PARTICIPATION_OPPORTUNITY}}</strong></li><li><span>02</span><strong>{{VERIFIED_ELIGIBILITY_AND_ACCESS_DETAILS}}</strong></li><li><span>03</span><strong>{{VERIFIED_PARTICIPATION_NEXT_STEP}}</strong></li></ol></section>
<section id="contact" class="section"><div class="section-head"><h2>Talk with the team</h2><span>{{VERIFIED_ORGANIZATION_NAME}}</span></div><div class="info-grid"><article class="info-card"><p class="eyebrow">Contact</p><h3>{{VERIFIED_EMAIL_OR_PHONE}}</h3><p>{{VERIFIED_CONTACT_INSTRUCTIONS}}</p></article><article class="info-card"><p class="eyebrow">Meet us</p><h3>{{VERIFIED_ADDRESS_OR_SERVICE_AREA}}</h3><p>{{VERIFIED_MEETING_OR_VISITING_DETAILS}}</p></article></div></section></main>${commonFooter}`,
  },
  {
    id: "software",
    name: "Software product",
    sector: "Software",
    audience: "Software teams, developer tools, and independent product makers",
    description: "A direct product introduction, one clear interface preview, and capabilities tied to real use cases.",
    pattern: "Original adaptation · product-led introduction + asymmetric interface and capability grid",
    sourceLabel: "Inspo capture · Novu",
    sourceUrl: "https://novu.co",
    inspoCaptureUrl: "https://0nme3pk5am3urwa9.public.blob.vercel-storage.com/captures/novu-co/full.1440.webp?v=1780314206",
    theme: "cool white · graphite · quiet sky blue",
    colors: { paper: "#f2f4f6", ink: "#19232e", muted: "#5b6775", edge: "#d4dce3", accent: "#9ac9e8", plate: "#e3e9ee" },
    markup: `<header class="site site-nav"><a class="brand" href="#top">{{BUSINESS_NAME}}</a><nav class="nav-links" aria-label="Main navigation"><a href="#product">Product</a><a href="#uses">Use cases</a><a href="#setup">Getting started</a><a href="#contact">Contact</a></nav></header>
<main id="top" class="site"><section class="software-hero"><div><p class="eyebrow">{{VERIFIED_PRODUCT_CATEGORY}}</p><h1>{{VERIFIED_PRODUCT_POSITIONING}}</h1><div class="actions"><a class="action action-primary" href="#product">Explore the product</a><a class="action" href="#contact">Talk with the team</a></div></div><p>{{VERIFIED_PRODUCT_DESCRIPTION}}</p></section>
<section id="product" class="software-product" aria-label="Product interface and capabilities"><div class="photo-slot" role="img" aria-label="Approved screenshot showing the actual software interface">Product interface · add an approved screenshot</div><div class="software-capabilities"><article class="software-capability"><p class="eyebrow">01 · {{VERIFIED_FIRST_CAPABILITY_CATEGORY}}</p><h2>{{VERIFIED_FIRST_CAPABILITY}}</h2><p>{{VERIFIED_FIRST_CAPABILITY_DESCRIPTION}}</p></article><article class="software-capability"><p class="eyebrow">02 · {{VERIFIED_SECOND_CAPABILITY_CATEGORY}}</p><h2>{{VERIFIED_SECOND_CAPABILITY}}</h2><p>{{VERIFIED_SECOND_CAPABILITY_DESCRIPTION}}</p></article><article class="software-capability"><p class="eyebrow">03 · {{VERIFIED_THIRD_CAPABILITY_CATEGORY}}</p><h2>{{VERIFIED_THIRD_CAPABILITY}}</h2><p>{{VERIFIED_THIRD_CAPABILITY_DESCRIPTION}}</p></article></div></section>
<section id="uses" class="section split"><div><p class="eyebrow">Built for your work</p><h2>{{VERIFIED_USE_CASE_HEADING}}</h2><p>{{VERIFIED_USE_CASE_INTRODUCTION}}</p></div><div class="info-grid"><article class="info-card"><p class="eyebrow">{{VERIFIED_FIRST_AUDIENCE}}</p><h3>{{VERIFIED_FIRST_USE_CASE}}</h3><p>{{VERIFIED_FIRST_USE_CASE_DESCRIPTION}}</p></article><article class="info-card"><p class="eyebrow">{{VERIFIED_SECOND_AUDIENCE}}</p><h3>{{VERIFIED_SECOND_USE_CASE}}</h3><p>{{VERIFIED_SECOND_USE_CASE_DESCRIPTION}}</p></article></div></section>
<section id="setup" class="section split"><div><p class="eyebrow">Getting started</p><h2>{{VERIFIED_SETUP_HEADING}}</h2><p>{{VERIFIED_SUPPORTED_PLATFORMS_AND_INTEGRATIONS}}</p></div><ol class="steps"><li><span>01</span><strong>{{VERIFIED_FIRST_SETUP_STEP}}</strong></li><li><span>02</span><strong>{{VERIFIED_SECOND_SETUP_STEP}}</strong></li><li><span>03</span><strong>{{VERIFIED_FIRST_PRODUCT_WORKFLOW}}</strong></li></ol></section>
<section id="contact" class="section"><div class="section-head"><h2>Find the right next step</h2><span>{{VERIFIED_PRODUCT_AVAILABILITY}}</span></div><div class="info-grid"><article class="info-card"><p class="eyebrow">Product questions</p><h3>{{VERIFIED_PRODUCT_CONTACT}}</h3><p>{{VERIFIED_PRODUCT_CONTACT_INSTRUCTIONS}}</p></article><article class="info-card"><p class="eyebrow">Technical help</p><h3>{{VERIFIED_SUPPORT_CONTACT}}</h3><p>{{VERIFIED_SUPPORT_SCOPE_AND_HOURS}}</p></article></div></section></main>${commonFooter}`,
  },
  {
    id: "publication",
    name: "Editorial & publication",
    sector: "Editorial & publishing",
    audience: "Independent publishers, community journals, and editorial teams",
    description: "A generous masthead, a lead story beside photography, and a clear reading order for community reporting.",
    pattern: "Original adaptation · oversized editorial masthead + split lead story + ruled story index",
    sourceLabel: "Inspo capture · ProPublica",
    sourceUrl: "https://propublica.org",
    inspoCaptureUrl: "https://0nme3pk5am3urwa9.public.blob.vercel-storage.com/captures/propublica-org/full.1440.webp?v=1779110775",
    theme: "warm newsprint · black ink · muted brick",
    colors: { paper: "#f7f5f0", ink: "#242421", muted: "#686860", edge: "#d7d4cb", accent: "#a54434", plate: "#e6e2d8" },
    markup: `<header class="site site-nav"><a class="brand" href="#top">{{BUSINESS_NAME}}</a><nav class="nav-links" aria-label="Main navigation"><a href="#featured-story">Featured</a><a href="#stories">Latest stories</a><a href="#about">About</a><a href="#contact">Contact</a></nav></header>
<main id="top" class="site"><section class="publication-masthead"><p class="eyebrow">{{VERIFIED_PUBLICATION_SCOPE_OR_LOCATION}}</p><h1>{{BUSINESS_NAME}}</h1><p>{{VERIFIED_PUBLICATION_PURPOSE}}</p></section>
<article id="featured-story" class="publication-lead"><div><span class="journal-tag">{{VERIFIED_FEATURED_STORY_CATEGORY}}</span><h2>{{VERIFIED_FEATURED_STORY_TITLE}}</h2><p>{{VERIFIED_FEATURED_STORY_SUMMARY}}</p><p>{{VERIFIED_FEATURED_STORY_AUTHOR}} · {{VERIFIED_FEATURED_STORY_PUBLICATION_DATE}}</p><p>{{VERIFIED_FEATURED_STORY_EXCERPT}}</p></div><div class="photo-slot" role="img" aria-label="Approved editorial photograph for the featured story">Featured story photograph · use an approved image</div></article>
<section id="stories" class="section"><div class="section-head"><h2>More from the journal</h2><span>{{VERIFIED_EDITION_OR_PUBLICATION_DATE}}</span></div><div class="publication-stories"><article class="publication-story"><span class="journal-tag">{{VERIFIED_FIRST_STORY_CATEGORY}}</span><h3>{{VERIFIED_FIRST_STORY_TITLE}}</h3><p>{{VERIFIED_FIRST_STORY_SUMMARY}}</p><p>{{VERIFIED_FIRST_STORY_AUTHOR_AND_DATE}}</p></article><article class="publication-story"><span class="journal-tag">{{VERIFIED_SECOND_STORY_CATEGORY}}</span><h3>{{VERIFIED_SECOND_STORY_TITLE}}</h3><p>{{VERIFIED_SECOND_STORY_SUMMARY}}</p><p>{{VERIFIED_SECOND_STORY_AUTHOR_AND_DATE}}</p></article><article class="publication-story"><span class="journal-tag">{{VERIFIED_THIRD_STORY_CATEGORY}}</span><h3>{{VERIFIED_THIRD_STORY_TITLE}}</h3><p>{{VERIFIED_THIRD_STORY_SUMMARY}}</p><p>{{VERIFIED_THIRD_STORY_AUTHOR_AND_DATE}}</p></article></div></section>
<section id="about" class="section split"><div><p class="eyebrow">About the journal</p><h2>{{VERIFIED_EDITORIAL_MISSION_HEADING}}</h2><p>{{VERIFIED_EDITORIAL_MISSION}}</p></div><div class="info-grid"><article class="info-card"><p class="eyebrow">Our coverage</p><h3>{{VERIFIED_COVERAGE_AREA}}</h3><p>{{VERIFIED_EDITORIAL_TEAM}}</p></article><article class="info-card"><p class="eyebrow">Editorial standards</p><h3>{{VERIFIED_EDITORIAL_STANDARDS_HEADING}}</h3><p>{{VERIFIED_EDITORIAL_STANDARDS_AND_CORRECTIONS_POLICY}}</p></article></div></section>
<section id="contact" class="section"><div class="section-head"><h2>Contact the desk</h2><span>{{VERIFIED_CONTACT_EXPECTATIONS}}</span></div><div class="info-grid"><article class="info-card"><p class="eyebrow">Story ideas and questions</p><h3>{{VERIFIED_EDITORIAL_CONTACT}}</h3><p>{{VERIFIED_SUBMISSION_INSTRUCTIONS}}</p></article><article class="info-card"><p class="eyebrow">Corrections</p><h3>{{VERIFIED_CORRECTIONS_CONTACT}}</h3><p>{{VERIFIED_CORRECTIONS_INSTRUCTIONS}}</p></article></div></section></main>${commonFooter}`,
  },
]

export function filterWebsiteDesignTemplates(query: string, sector: WebsiteDesignSector | "all" = "all"): WebsiteDesignTemplate[] {
  const normalizedQuery = query.trim().toLowerCase()
  return websiteDesignTemplates.filter(template => {
    if (sector !== "all" && template.sector !== sector) return false
    if (!normalizedQuery) return true
    const searchable = [template.name, template.sector, template.audience, template.description, template.pattern, template.sourceLabel].join(" ").toLowerCase()
    return searchable.includes(normalizedQuery)
  })
}

export function websiteDesignTemplate(id: WebsiteDesignTemplateId): WebsiteDesignTemplate {
  return websiteDesignTemplates.find(template => template.id === id) ?? websiteDesignTemplates[0]
}

export function websiteDesignTemplateSource(id: WebsiteDesignTemplateId): string {
  const template = websiteDesignTemplate(id)
  const { paper, ink, muted, edge, accent, plate } = template.colors
  const colorScheme = template.id === "hospitality" || template.id === "chef-counter" ? "dark" : "light"
  return `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>{{BUSINESS_NAME}} · website starter</title>\n<style>\n:root { color-scheme: ${colorScheme}; --paper: ${paper}; --ink: ${ink}; --muted: ${muted}; --edge: ${edge}; --accent: ${accent}; --plate: ${plate}; }\n${styles}\n</style>\n</head>\n<body class="${template.id}">\n<!-- Layout reference: ${template.pattern}. Visual reference: ${template.sourceLabel} (${template.sourceUrl}). This is original starter markup; replace placeholders and use only approved business facts and assets. -->\n${template.markup}\n</body>\n</html>`
}

export type PageId = 'home'|'assistant'|'projects'|'studio'|'flows'|'explore'|'library';
export type AirTheme = 'daylight'|'nightfall'|'bloom';
export interface ViewProps { onNotify:(message:string)=>void; onNavigate:(page:PageId)=>void; initialPrompt?:string; }

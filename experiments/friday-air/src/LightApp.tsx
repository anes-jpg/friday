import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Home, MessageCircle, FolderKanban, Clapperboard, GitBranch, Library, Search, Plus, ChevronRight, Bell, ArrowUpRight, PanelRight, Settings, Command, X, FileText, Check, LayoutGrid, List, SlidersHorizontal } from 'lucide-react';
import { Button, IconButton, Modal } from './ui';
import type { PageId } from './types';
import LightConversation from './views/LightConversation';
import LightWidgets from './views/LightWidgets';
import StudioView from './views/StudioView';
import FlowsView from './views/FlowsView';

type Space = { id:string; name:string; kind:'Workspace'|'Video'|'Routine'; description:string; color:string };
const starterSpaces:Space[] = [
  { id:'friday-air', name:'Friday Air', kind:'Workspace', description:'Design notes and the next version of Friday.', color:'lavender' },
  { id:'weekend-film', name:'Weekend film', kind:'Video', description:'A short film, from the first scene to the final cut.', color:'peach' },
  { id:'daily-briefing', name:'Daily briefing', kind:'Routine', description:'A simple routine for the start of your day.', color:'sage' },
];
const nav = [
  {id:'home' as PageId,label:'Home',icon:Home},
  {id:'assistant' as PageId,label:'Talk to Friday',icon:MessageCircle},
  {id:'projects' as PageId,label:'Workspaces',icon:FolderKanban},
  {id:'studio' as PageId,label:'Studio',icon:Clapperboard},
  {id:'flows' as PageId,label:'Automations',icon:GitBranch},
  {id:'library' as PageId,label:'Library',icon:Library},
];
const sampleFiles = [
  {name:'Getting started.md',type:'Guide',text:'# Welcome to Friday Air\n\nThis is your separate UI playground.\n\nTry a message, add a reminder, save a note, or start a focus timer. Everything here belongs to this demo.\n\nUse the Studio and Automations spaces to explore the interactive editors.'},
  {name:'Design notes.md',type:'Notes',text:'# Friday Air\n\nLight surfaces. Readable controls. A welcoming assistant.\n\nKeep everyday information close in the widget rail, and give the current conversation room to breathe.'},
  {name:'First cut.json',type:'Video',text:'{\n  "project": "Weekend film",\n  "format": "Demo storyboard",\n  "scenes": 4\n}'},
];
function getSpaces():Space[] { try { const value:unknown=JSON.parse(localStorage.getItem('friday-air:light:spaces')||'null'); if(Array.isArray(value)&&value.every(x=>typeof x==='object'&&x!==null&&'id'in x&&typeof x.id==='string'&&'name'in x&&typeof x.name==='string'&&'description'in x&&typeof x.description==='string'&&'kind'in x&&['Workspace','Video','Routine'].includes(String(x.kind))&&'color'in x&&typeof x.color==='string')) return value as Space[]; } catch {} return starterSpaces; }
function initialPage():PageId { const p=new URLSearchParams(location.search).get('view'); return nav.some(n=>n.id===p)?p as PageId:'home'; }
function download(name:string,text:string){ const url=URL.createObjectURL(new Blob([text],{type:'text/plain'})); const a=document.createElement('a'); a.href=url; a.download=name; a.click(); setTimeout(()=>URL.revokeObjectURL(url),1000); }
function FridayMark(){ return <svg viewBox="0 0 32 32" aria-hidden="true"><rect x="3" y="3" width="26" height="26" rx="9" fill="currentColor"/><path d="M11 22V10h11M11 15h8" fill="none" stroke="white" strokeWidth="2.2" strokeLinecap="round"/></svg>; }

export default function LightApp(){
 const [page,setPage]=useState<PageId>(initialPage),[spaces,setSpaces]=useState(getSpaces),[initialPrompt,setInitialPrompt]=useState('');
 const [widgetsOpen,setWidgetsOpen]=useState(()=>window.matchMedia('(min-width:651px)').matches),[dialog,setDialog]=useState<'search'|'new'|'settings'|'notifications'|'review'|null>(null);
 const [query,setQuery]=useState(''),[name,setName]=useState(''),[kind,setKind]=useState<Space['kind']>('Workspace'),[selected,setSelected]=useState<Space|null>(null),[file,setFile]=useState<typeof sampleFiles[number]|null>(null),[list,setList]=useState(false),[toast,setToast]=useState(''),[feedback,setFeedback]=useState('');
 const [conversationKey,setConversationKey]=useState(0);
 const toastTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const notify=useCallback((message:string)=>{setToast(message);if(toastTimer.current)clearTimeout(toastTimer.current);toastTimer.current=setTimeout(()=>setToast(''),4500);},[]);
 const navigate=useCallback((next:PageId)=>{setPage(next==='explore'?'projects':next);setDialog(null);setSelected(null);setQuery('');if(!window.matchMedia('(min-width:651px)').matches)setWidgetsOpen(false);},[]);
 const ask=useCallback((prompt:string)=>{setConversationKey(value=>value+1);setInitialPrompt(prompt);navigate('assistant');},[navigate]);
 useEffect(()=>{const url=new URL(location.href);url.searchParams.delete('concept');url.searchParams.set('theme','light');url.searchParams.set('view',page);history.replaceState(null,'',url);},[page]);
 useEffect(()=>{try{localStorage.setItem('friday-air:light:spaces',JSON.stringify(spaces));}catch{}},[spaces]);
 useEffect(()=>{const key=(event:KeyboardEvent)=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();setQuery('');setDialog('search');}if(event.altKey&&/^[1-6]$/.test(event.key)){event.preventDefault();navigate(nav[Number(event.key)-1].id);}};document.addEventListener('keydown',key);return()=>{document.removeEventListener('keydown',key);if(toastTimer.current)clearTimeout(toastTimer.current);};},[navigate]);
 function createSpace(event:FormEvent){event.preventDefault();if(!name.trim())return;const space:Space={id:crypto.randomUUID(),name:name.trim(),kind,description:'Your notes, files, and conversations in one place.',color:kind==='Video'?'peach':kind==='Routine'?'sage':'lavender'};setSpaces(old=>[space,...old]);setName('');navigate('projects');notify(`${space.name} created`);}
 function openSpace(space:Space){if(space.kind==='Video')navigate('studio');else if(space.kind==='Routine')navigate('flows');else setSelected(space);}
 const visibleSpaces=spaces.filter(space=>space.name.toLowerCase().includes(query.toLowerCase()));
 const props={onNavigate:navigate,onNotify:notify};
 return <div className="air-app light-app" data-theme="light">
  <aside className="light-sidebar" aria-label="Workspace navigation">
   <button className="light-brand" aria-label="Friday Air home" onClick={()=>navigate('home')}><FridayMark/><span>friday <small>air</small></span></button>
   <button className="light-space-switcher" onClick={()=>setDialog('settings')}><span className="light-personal-avatar">P</span><span>Personal space<small>Just for you</small></span><ChevronRight size={14}/></button>
   <button className="light-new-chat" aria-label="New conversation" onClick={()=>{setConversationKey(value=>value+1);setInitialPrompt('');navigate('assistant');}}><Plus size={17}/><span>New conversation</span></button>
   <nav aria-label="Main navigation">{nav.map(item=><button key={item.id} title={item.label} aria-label={item.label} aria-current={page===item.id?'page':undefined} className={page===item.id?'active':''} onClick={()=>navigate(item.id)}><item.icon size={19}/><span>{item.label}</span>{item.id==='projects'&&<small>{spaces.length}</small>}</button>)}</nav>
   <div className="light-pinned"><div><span>Your workspaces</span><IconButton label="New workspace" onClick={()=>setDialog('new')}><Plus size={15}/></IconButton></div>{spaces.slice(0,3).map(space=><button key={space.id} onClick={()=>openSpace(space)}><span className={`light-space-dot ${space.color}`}/><span>{space.name}</span></button>)}</div>
   <div className="light-sidebar-bottom"><button aria-label="Share your feedback" onClick={()=>setDialog('review')}><MessageCircle size={18}/><span>Share your feedback</span></button><button aria-label="Settings" onClick={()=>setDialog('settings')}><Settings size={18}/><span>Settings</span></button><div className="light-demo-label"><span/>Friday Air · UI preview</div></div>
  </aside>
  <div className="light-workspace">
   <header className="light-topbar"><div className="light-breadcrumb"><span>Personal</span><ChevronRight size={14}/><strong>{nav.find(item=>item.id===page)?.label}</strong></div><button className="light-search-trigger" aria-label="Search anything" onClick={()=>{setQuery('');setDialog('search');}}><Search size={16}/><span>Search anything</span><kbd>Ctrl K</kbd></button><div className="light-header-actions"><IconButton label="Notifications" onClick={()=>setDialog('notifications')}><Bell size={18}/></IconButton><button className={`light-widget-toggle ${widgetsOpen?'active':''}`} aria-pressed={widgetsOpen} onClick={()=>setWidgetsOpen(value=>!value)}><PanelRight size={18}/><span>Your day</span></button></div></header>
   <div className={`light-body ${widgetsOpen?'show-widgets':''} ${page==='studio'||page==='flows'?'editor-page':''}`}>
    <main className="light-center" id="main-content">
     {(page==='home'||page==='assistant')&&<LightConversation key={`${page}-${conversationKey}`} {...props} initialPrompt={page==='assistant'?initialPrompt:undefined}/>}
     {page==='projects'&&<section className="light-space-page"><div className="light-page-heading"><div><h1>Workspaces</h1><p>A place for each thing you’re working on.</p></div><Button tone="primary" onClick={()=>setDialog('new')}><Plus size={16}/>New workspace</Button></div><div className="light-page-tools"><label><Search size={17}/><input aria-label="Find a workspace" placeholder="Find a workspace" value={query} onChange={e=>setQuery(e.target.value)}/></label><IconButton label={list?'Show workspace grid':'Show workspace list'} onClick={()=>setList(value=>!value)}>{list?<LayoutGrid size={17}/>:<List size={17}/>}</IconButton></div><div className={`light-space-grid ${list?'as-list':''}`}>{visibleSpaces.map(space=><button key={space.id} className="light-space-card" onClick={()=>openSpace(space)}><div className={`light-space-cover ${space.color}`}>{space.kind==='Video'?<Clapperboard/>:space.kind==='Routine'?<GitBranch/>:<FolderKanban/>}<span>{space.kind}</span></div><div><h2>{space.name}</h2><p>{space.description}</p><span>Open workspace<ArrowUpRight size={15}/></span></div></button>)}</div>{!visibleSpaces.length&&<div className="light-empty"><FolderKanban size={30}/><h2>No matching workspace</h2><p>Try a different name or create a new one.</p></div>}</section>}
     {page==='studio'&&<StudioView {...props}/>}
     {page==='flows'&&<FlowsView {...props}/>}
     {page==='library'&&<section className="light-space-page"><div className="light-page-heading"><div><h1>Library</h1><p>Notes and files you can come back to.</p></div><Button onClick={()=>ask('Help me organize my notes and files')}><SlidersHorizontal size={16}/>Organize</Button></div><div className="light-page-tools"><label><Search size={17}/><input aria-label="Search library files" placeholder="Search files" value={query} onChange={e=>setQuery(e.target.value)}/></label><span>Sample files</span></div><div className="light-file-list">{sampleFiles.filter(item=>item.name.toLowerCase().includes(query.toLowerCase())).map(item=><button key={item.name} onClick={()=>setFile(item)}><span className="light-file-icon"><FileText size={22}/></span><span><strong>{item.name}</strong><small>{item.type} · Friday Air</small></span><ArrowUpRight size={17}/></button>)}</div></section>}
    </main>
    <aside className="light-widget-rail" aria-label="Widget sidebar" hidden={!widgetsOpen}><LightWidgets onAsk={ask} {...props}/></aside>
   </div>
  </div>
  <div id="air-overlay-root"/>
  {toast&&<div className="light-toast" role="status"><Check size={17}/>{toast}<IconButton label="Dismiss notification" onClick={()=>setToast('')}><X size={15}/></IconButton></div>}
  <Modal open={dialog==='search'} onOpenChange={open=>{if(!open)setDialog(null);}} title="Find anything" description="Search pages and workspaces. Press Alt + 1–6 to switch views."><div className="light-command-input"><Search size={18}/><input autoFocus aria-label="Search Friday Air" value={query} placeholder="Where would you like to go?" onChange={e=>setQuery(e.target.value)}/><Command size={17}/></div><div className="light-command-list">{nav.filter(item=>item.label.toLowerCase().includes(query.toLowerCase())).map(item=><button key={item.id} onClick={()=>navigate(item.id)}><item.icon size={18}/>{item.label}<ChevronRight size={15}/></button>)}{visibleSpaces.map(space=><button key={space.id} onClick={()=>{setDialog(null);openSpace(space);}}><FolderKanban size={18}/>{space.name}<small>Workspace</small></button>)}</div></Modal>
  <Modal open={dialog==='new'} onOpenChange={open=>{if(!open)setDialog(null);}} title="New workspace" description="Keep a project’s notes, files, and conversations together."><form className="light-new-space-form" onSubmit={createSpace}><label>Workspace name<input autoFocus required maxLength={80} value={name} onChange={e=>setName(e.target.value)} placeholder="What are you working on?"/></label><label>Type<select value={kind} onChange={e=>setKind(e.target.value as Space['kind'])}><option>Workspace</option><option>Video</option><option>Routine</option></select></label><Button type="submit" tone="primary"><Plus size={16}/>Create workspace</Button></form></Modal>
  <Modal open={selected!==null} onOpenChange={open=>{if(!open)setSelected(null);}} title={selected?.name||'Workspace'} description={selected?.description||'Your project space'}><div className="light-project-detail"><span className="light-detail-label">Next step</span><h3>Give Friday some context</h3><p>Start with what you’re making, or add a note to the widget rail.</p><Button tone="primary" onClick={()=>{ask(`Help me plan the next steps for ${selected?.name||'my project'}`);}}><MessageCircle size={16}/>Talk about this project</Button><Button onClick={()=>{navigate('library');}}>Open project files<ArrowUpRight size={16}/></Button></div></Modal>
  <Modal open={file!==null} onOpenChange={open=>{if(!open)setFile(null);}} title={file?.name||'File'} description="Sample file from the Friday Air demo."><pre className="light-file-preview">{file?.text}</pre><Button onClick={()=>{if(file)download(file.name,file.text);}}>Download file<ArrowUpRight size={15}/></Button></Modal>
  <Modal open={dialog==='settings'} onOpenChange={open=>{if(!open)setDialog(null);}} title="Personal space" description="A light workspace, with the things you use close by."><div className="light-setting-row"><div><strong>Side widgets</strong><p>Show reminders, notes, focus, and your work.</p></div><input type="checkbox" aria-label="Show side widgets" checked={widgetsOpen} onChange={e=>setWidgetsOpen(e.target.checked)}/></div><div className="light-setting-row"><div><strong>Light appearance</strong><p>Designed for this Friday Air preview.</p></div><span className="light-appearance-swatch"/></div><p className="light-settings-note">This demo has separate sample workspaces and browser storage. Assistant responses and automations are previews.</p></Modal>
  <Modal open={dialog==='notifications'} onOpenChange={open=>{if(!open)setDialog(null);}} title="You’re up to date" description="Your notifications will appear here."><div className="light-empty"><Bell size={32}/><p>For now, try a widget or start a conversation.</p><Button onClick={()=>{navigate('home');}}>Back to Friday</Button></div></Modal>
  <Modal open={dialog==='review'} onOpenChange={open=>{if(!open)setDialog(null);}} title="What feels right?" description="Leave a note about the light layout, widgets, or anything you’d change."><label className="light-feedback">Your feedback<textarea value={feedback} onChange={e=>setFeedback(e.target.value)} rows={5} placeholder="What should we keep or change?"/></label><Button tone="primary" onClick={()=>{download('friday-air-light-feedback.txt',`Friday Air Light\n\n${feedback}`);setDialog(null);notify('Feedback downloaded');}}>Save feedback</Button></Modal>
 </div>;
}

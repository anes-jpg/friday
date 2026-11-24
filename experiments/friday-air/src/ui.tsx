import { useRef, type ComponentProps, type ReactNode } from 'react';
import { Dialog } from 'radix-ui';
import { X, ArrowUpRight } from 'lucide-react';
import { clsx } from 'clsx';
export function Button({tone='secondary',className,...props}:ComponentProps<'button'>&{tone?:'primary'|'secondary'|'quiet'}) {return <button type="button" className={clsx('button',`button-${tone}`,className)} {...props}/>}
export function IconButton({label,className,...props}:ComponentProps<'button'>&{label:string}) {return <button type="button" aria-label={label} title={label} className={clsx('icon-button',className)} {...props}/>}
export function Badge({children,tone='neutral'}:{children:ReactNode;tone?:'neutral'|'green'|'blue'|'orange'}) {return <span className={clsx('badge',`badge-${tone}`)}>{children}</span>}
export function SectionHeading({title,description,children}:{title:string;description?:string;children?:ReactNode}) {return <div className="section-heading"><div><h2>{title}</h2>{description&&<p>{description}</p>}</div><div className="section-actions">{children}</div></div>}
export function AirMark({className=''}:{className?:string}) {return <svg className={clsx('air-mark',className)} viewBox="0 0 40 40" fill="none" aria-hidden="true"><path d="M8 27 22 7l-3 17 13-10-10 19 1-13L8 27Z" fill="currentColor"/></svg>}
export function Modal({open,onOpenChange,title,description,children,className=''}:{open:boolean;onOpenChange:(open:boolean)=>void;title:string;description:string;children:ReactNode;className?:string}) {
 const opener=useRef<HTMLElement|null>(null);
 return <Dialog.Root open={open} onOpenChange={onOpenChange}><Dialog.Portal container={document.getElementById('air-overlay-root')}><Dialog.Overlay className="modal-overlay"/><Dialog.Content className={clsx('modal-content',className)} onOpenAutoFocus={()=>{opener.current=document.activeElement instanceof HTMLElement?document.activeElement:null}} onCloseAutoFocus={event=>{if(opener.current?.isConnected){event.preventDefault();opener.current.focus()}}}><Dialog.Title>{title}</Dialog.Title><Dialog.Description>{description}</Dialog.Description>{children}<Dialog.Close asChild><IconButton label="Close dialog" className="modal-close"><X/></IconButton></Dialog.Close></Dialog.Content></Dialog.Portal></Dialog.Root>
}
export function TextLink({children,onClick}:{children:ReactNode;onClick:()=>void}) {return <button className="text-link" onClick={onClick}>{children}<ArrowUpRight size={15}/></button>}

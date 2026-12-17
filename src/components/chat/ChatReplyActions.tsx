import { Clapperboard, FileText } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"

interface ChatReplyActionsProps {
  onKeepArtifact: () => void
  onMakeVideo: () => void
  videoDisabled?: boolean
}

/** Quiet extensions to the existing answer toolbar; drafts stay conversation-owned. */
export function ChatReplyActions({ onKeepArtifact, onMakeVideo, videoDisabled = false }: ChatReplyActionsProps) {
  return <TooltipProvider delayDuration={400}>
    <Tooltip><TooltipTrigger asChild><Button type="button" variant="ghost" size="icon-sm" aria-label="Keep as artifact" onClick={onKeepArtifact}><FileText aria-hidden="true" /></Button></TooltipTrigger><TooltipContent>Keep as artifact</TooltipContent></Tooltip>
    <Tooltip><TooltipTrigger asChild><Button type="button" variant="ghost" size="icon-sm" aria-label="Make a video from this reply" disabled={videoDisabled} onClick={onMakeVideo}><Clapperboard aria-hidden="true" /></Button></TooltipTrigger><TooltipContent>Make a video from this reply</TooltipContent></Tooltip>
  </TooltipProvider>
}

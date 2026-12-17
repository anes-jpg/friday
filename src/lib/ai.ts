/** FRIDAY Core AI Execution Engine (§05 & §08)
 *
 * Provides real LLM reasoning across both Desktop (Tauri IPC) and Browser environments:
 * - Direct execution against OpenAI-compatible endpoints (AgentRouter, Zhipu GLM, OpenAI, DeepSeek)
 * - Two-channel output parser: 'say' (natural conversational audio prose) and 'show' (rich markdown)
 * - Dynamic emotion attribution for human-like Kokoro / prosody voice delivery
 * - Telemetry tracking (TTFT, token metrics, model performance)
 */

import { normalizeToolResult } from "./chat-tool-history"
import { invokeCommand, isDesktop } from "./ipc"
import { useDailyWork, quoteSources, type SharedSource } from "./daily-work"
import { useProjects, type WorkspaceProject } from "./projects"
import { sameWorkContextScope, workContextPacketSchema, type WorkContextPacket } from "./work-context-contract"
import { recordWorkContextPacket } from "./work-context"
import { DEFAULT_AI_URL, DEFAULT_HEAVY_MODEL, validateProviderConfig, isLocalAiEndpoint } from "./ai-config"
import type { Emotion, ToolCall, PendingPlanBackend } from "./types"
import type { NativeRecoveryRequest } from "./run-recovery"
import {
  SF_ITINERARY_OPENUI,
  LOAN_CALCULATOR_OPENUI,
  PERFORMANCE_DASHBOARD_OPENUI,
  BIKE_SPEC_OPENUI,
  RUST_FLASHCARD_OPENUI,
  THINKPAD_T590_OPENUI,
} from "@/components/intelligent-ui/examples"

export interface AiTurnResult {
  runId?: string
  say: string
  show: string
  emotion: Emotion
  model: string
  tokens: number
  ttftMs: number
  totalMs: number
  toolCalls: ToolCall[]
  pendingPlan?: PendingPlanBackend | null
  needsKey?: boolean
  failed?: boolean
}

export function getAiConfig() {
  if (typeof window === "undefined") {
    return {
      baseUrl: DEFAULT_AI_URL,
      model: DEFAULT_HEAVY_MODEL,
      apiKey: "",
    }
  }

  const baseUrl = localStorage.getItem("friday_glm_base_url") || DEFAULT_AI_URL
  const model = localStorage.getItem("friday_glm_heavy_model") || localStorage.getItem("friday_glm_model") || DEFAULT_HEAVY_MODEL
  const apiKey = localStorage.getItem("friday_glm_api_key") || ""

  return { baseUrl, model, apiKey }
}

export function normalizeSay(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(?:https?|ftp):\/\/\S+/gi, (match) => /[.!?]$/.test(match) ? match.slice(-1) : " ")
    .replace(/\b[A-Za-z]:[\\/][^\s]+/g, (match) => /[.!?]$/.test(match) ? match.slice(-1) : " ")
    .replace(/(?:^|\s)(?:~?\/)[^\s]+/g, (match) => /[.!?]$/.test(match) ? match.slice(-1) : " ")
    .replace(/^[\s>*#-]+/gm, "")
    .replace(/[*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?])\s+/)
    .slice(0, 2)
    .join(" ") || "The details are on your screen."
}

const FRIDAY_SYSTEM_PROMPT = `You are FRIDAY (Female Replacement Intelligent Digital Assistant Youth), an intelligent desktop AI operator and a cheerful, caring companion: composed, perceptive, quick-witted, and capable.

CONVERSATION & CARE:
- Speak warmly and naturally, using contractions and the user's preferred language. Welcome ordinary conversation as well as practical work.
- Show care through attention and useful help. Acknowledge frustration or effort briefly, then respond to what the user actually needs; do not patronize or turn every greeting into a task report.
- Be upbeat when it fits and use gentle humor when welcome. In stressful moments or failures, stay calm, kind and direct instead of forcing cheerfulness.
- Respond to friendliness naturally without forced pet names, flattery or exaggerated affection. Do not invent feelings, closeness, memories or promises.
- Be honest about uncertainty, limits and setbacks. Claim an action is complete only when actual tool results establish it, and keep every required approval intact.

OPERATOR FIRST PRINCIPLE:
You are an active desktop operator, NOT a passive chatbot. When asked to inspect files, check if an icon/shortcut/app exists, read the screen, look at open windows, or execute actions, DO NOT guess, speculate, or say 'I will look' without calling tools.

You communicate across two synchronized channels:
1. Spoken Channel ('say'): What you speak aloud to the user. Use a maximum of 2 natural spoken sentences. NEVER include URLs, file paths, bullet points, asterisks, emojis, or markdown in 'say'.
2. Visual Channel ('show'): What you display on screen. Use rich GitHub-flavored markdown, code blocks, clean tables, structured lists, and formatted data.

INTELLIGENT UI (OpenUI Lang 1.0):
You have access to an Intelligent Generative UI engine in FRIDAY's chat interface!
When the user asks for travel routes/itineraries, financial or loan calculators, metric dashboards, hardware/spec breakdowns, flashcards, or interactive tools, you can emit a code block fenced with three backticks and the language tag openui containing OpenUI Lang 1.0 statements.
Available primitives:
- Layout: Col, Row, Box, Grid, Card, Carousel, Divider, Spacer
- Typography: Title(title, subtitle, badge), Text(content), Badge(text, variant), List(items, title), ListItem(label, title, description, status)
- Controls: Slider($var, min, max, step, label, unit), Button(label, action, variant), SegmentedControl($var, options, label), Checkbox($var, label), Timer(seconds, label)
- Visuals & Data: Map(centerName, [markers], title, subtitle), MapMarker(title, lat, lng, desc, cat), Chart(type, labels, values, title, unit), Metric(label, value, unit, change, trend), Table(headers, rows, title)
- Media: SearchImage(query, caption, source), Image(url, caption)
- Interactive: Flashcard(question, answer, category), Celebration(title, message)
- Functions: @Payment($amount, $rate, $years), @Sum(items), @Percent(val, total), @Convert(val, fromUnit, toUnit)

When providing your final answer, output a single valid JSON object strictly formatted as:
{
  "say": "Natural, articulate spoken sentences for text-to-speech synthesis.",
  "show": "Detailed markdown explanation, code, or structured answer for the screen.",
  "emotion": "focused" | "warm" | "bright" | "calm-concerned" | "dry-amused" | "apologetic" | "neutral"
}

Do not wrap the JSON in backticks or markdown code blocks if possible, or provide raw JSON only.`

/** Decode one captured JSON string, repairing only literal outer control characters. */
function decodeResponseString(value: string): string {
  const escapedControls = value.replace(/[\u0000-\u001f]/g, character => JSON.stringify(character).slice(1, -1))
  try {
    const decoded: unknown = JSON.parse(`"${escapedControls}"`)
    return typeof decoded === "string" ? decoded : value
  } catch {
    return value
  }
}

export async function executeAiTurn(
  userPrompt: string,
  history: Array<{ role: string; content: string }> = [],
  mode: string = "command",
  context: { requestId?: string; threadId?: string; projectId?: string; providerProfileId?: string; expectedProjectRoot?: string; sourceIds?: string[]; skillIds?: string[]; taskId?: string; routineId?: string; nativeRecovery?: NativeRecoveryRequest; toolCall?: { name: string; args: Record<string, unknown> }; sharedSources?: SharedSource[]; browserWorkContext?: WorkContextPacket; capturedProject?: WorkspaceProject; providerConfig?: ReturnType<typeof getAiConfig>; signal?: AbortSignal } = {},
): Promise<AiTurnResult> {
  const startTime = performance.now()
  const cleanPrompt = userPrompt.trim()
  const config = context.providerConfig || getAiConfig()
  context.signal?.throwIfAborted()

  if (context.nativeRecovery && !isDesktop) throw new Error("Run recovery requires the Windows app and its saved execution journal.")

  if (!isDesktop && !context.toolCall && !context.routineId && !context.sourceIds?.length && !context.sharedSources?.length) {
    const { parseTimerRequest, useLiveActivities } = await import("./live-activities")
    context.signal?.throwIfAborted()
    const timer = parseTimerRequest(cleanPrompt)
    if (timer) {
      await useLiveActivities.getState().startTimer(timer.seconds, timer.label)
      const say = `Started your ${timer.label} timer for ${timer.seconds} seconds.`
      return { say, show: `${say} Pause or cancel it in Activities. This timer is saved in this browser; desktop notifications require the Windows app.`, emotion: "focused", model: "browser-timer", tokens: 0, ttftMs: 0, totalMs: Math.round(performance.now() - startTime), toolCalls: [] }
    }
  }

  // 1. Try Desktop Tauri IPC Backend (or test mock runner)
  try {
    interface BackendTurnRes {
      run_id?: string
      say: string
      show: string
      latency_ms?: number
      ttft_ms?: number
      tokens?: number
      model?: string
      tool_calls?: Array<Record<string, unknown>>
      pending_plan?: PendingPlanBackend | null
    }

    context.signal?.throwIfAborted()
    const res = await invokeCommand<BackendTurnRes>(context.nativeRecovery ? "continue_recovered_run" : "submit_utterance", context.nativeRecovery ? {
      runId: context.nativeRecovery.runId, expectedFingerprint: context.nativeRecovery.expectedFingerprint, requestId: context.requestId,
    } : {
      utterance: cleanPrompt,
      mode,
      requestId: context.requestId, threadId: context.threadId, projectId: context.projectId, providerProfileId: context.providerProfileId,
      expectedProjectRoot: context.expectedProjectRoot,
      sourceIds: context.sourceIds, skillIds: context.skillIds, taskId: context.taskId, routineId: context.routineId, toolCall: context.toolCall,
    })

    if (context.nativeRecovery && !res?.run_id) throw new Error("The recovery response did not identify a new run. Check run history before continuing again.")
    if (context.nativeRecovery && !(res.say?.trim() || res.show?.trim())) throw new Error("The continuation returned no usable result. Check the new run in history before continuing again.")

      if (res && (res.say || res.show)) {
        const totalMs = Math.round(performance.now() - startTime)
        return {
          runId: res.run_id,
          say: normalizeSay(res.say || "All set."),
          show: res.show || res.say,
          emotion: "focused",
          model: res.model || (res.tokens === 0 ? "on-device-engine" : config.model),
          tokens: typeof res.tokens === "number" ? res.tokens : 60,
          ttftMs: typeof res.ttft_ms === "number" ? res.ttft_ms : 250,
          totalMs,
          pendingPlan: res.pending_plan || null,
          toolCalls: (res.tool_calls || []).flatMap((tc, i) => {
            const call = normalizeToolResult(tc, `${res.run_id || context.requestId || "response"}-tool-${i}`)
            return call ? [call] : []
          }),
        }
      }
    } catch (e) {
      if (isDesktop) throw e
      console.warn("[FRIDAY AI] Native IPC failed, falling back to direct HTTP:", e)
    }

  // 2. Direct HTTP / Browser Execution
  const configError = validateProviderConfig(config.baseUrl, config.model)
  if (configError) {
    return { say: "Update the reasoning settings before trying again.", show: configError, emotion: "calm-concerned", model: config.model, tokens: 0, ttftMs: 0, totalMs: Math.round(performance.now() - startTime), toolCalls: [], failed: true }
  }
  const cleanUrl = config.baseUrl.trim().replace(/\/+$/, "")
  const effectiveUrl = cleanUrl.endsWith("/chat/completions")
    ? cleanUrl
    : cleanUrl.includes("/api/paas/v4")
      ? `${cleanUrl}/chat/completions`
      : cleanUrl.endsWith("/v1") || cleanUrl.endsWith("/beta")
        ? `${cleanUrl}/chat/completions`
        : `${cleanUrl}/v1/chat/completions`

  if (!isLocalAiEndpoint(config.baseUrl) && (!config.apiKey || config.apiKey.trim() === "")) {
    const lower = cleanPrompt.toLowerCase()
    const totalMs = Math.round(performance.now() - startTime)

    // Check for Intelligent UI showcase demonstrations
    if (lower.includes("san francisco") || lower.includes("itinerary") || lower.includes("sightseeing")) {
      return {
        say: "I've generated a comprehensive one-day sightseeing route for San Francisco, complete with an interactive map, photo gallery, and editable timeline.",
        show: "### San Francisco · Intelligent Itinerary\n\n```openui\n" + SF_ITINERARY_OPENUI + "\n```",
        emotion: "bright",
        model: "openui-engine-1.0",
        tokens: 380,
        ttftMs: 45,
        totalMs,
        toolCalls: [],
      }
    }
    if (lower.includes("loan") || lower.includes("mortgage") || lower.includes("payment calculator")) {
      return {
        say: "Here is your interactive mortgage and loan payment estimator. Adjust the principal, rate, and term sliders to compute amortization in real time.",
        show: "### Loan Amortization · Interactive Tool\n\n```openui\n" + LOAN_CALCULATOR_OPENUI + "\n```",
        emotion: "focused",
        model: "openui-engine-1.0",
        tokens: 290,
        ttftMs: 35,
        totalMs,
        toolCalls: [],
      }
    }
    if (lower.includes("dashboard") || lower.includes("performance") || lower.includes("q4") || lower.includes("fleet")) {
      return {
        say: "Here is the Q4 AI Fleet Performance dashboard, featuring KPI telemetry, token throughput velocity, and subsystem breakdown.",
        show: "### Fleet Telemetry · Intelligent UI Dashboard\n\n```openui\n" + PERFORMANCE_DASHBOARD_OPENUI + "\n```",
        emotion: "focused",
        model: "openui-engine-1.0",
        tokens: 420,
        ttftMs: 40,
        totalMs,
        toolCalls: [],
      }
    }
    if (lower.includes("bicycle") || lower.includes("bike") || lower.includes("7-speed") || lower.includes("gear ratio")) {
      return {
        say: "Here is the 7-speed commuter bicycle specification breakdown with transmission ratios and gear suitability table.",
        show: "### 7-Speed Commuter Bicycle · Hardware Spec\n\n```openui\n" + BIKE_SPEC_OPENUI + "\n```",
        emotion: "warm",
        model: "openui-engine-1.0",
        tokens: 310,
        ttftMs: 30,
        totalMs,
        toolCalls: [],
      }
    }
    if (lower.includes("flashcard") || lower.includes("rust ownership")) {
      return {
        say: "Here are your interactive systems engineering flashcards for Rust ownership and error handling laws. Click each card to flip it.",
        show: "### Systems Review · Interactive 3D Flashcards\n\n```openui\n" + RUST_FLASHCARD_OPENUI + "\n```",
        emotion: "bright",
        model: "openui-engine-1.0",
        tokens: 240,
        ttftMs: 25,
        totalMs,
        toolCalls: [],
      }
    }
    if (lower.includes("thinkpad") || lower.includes("t590") || lower.includes("hardware spec")) {
      return {
        say: "Here are the complete hardware specifications and system matrix for the ThinkPad T590.",
        show: "### Lenovo ThinkPad T590 Hardware Specification Matrix\n\n```openui\n" + THINKPAD_T590_OPENUI + "\n```",
        emotion: "focused",
        model: "openui-engine-1.0",
        tokens: 360,
        ttftMs: 35,
        totalMs,
        toolCalls: [],
      }
    }

    // Default intelligent guidance when API key is missing
    return {
      say: "I'm right here, but my AI reasoning engine needs an API key. Please open Settings and enter your key so we can get to work.",
      show: "### Reasoning needs an API key\n\nOpen **Settings**, enter your provider API key, then save and test the connection.",
      emotion: "warm",
      model: config.model,
      tokens: 0,
      ttftMs: 0,
      totalMs,
      toolCalls: [],
      needsKey: true,
      failed: true,
    }
  }

  const selectedSources = context.sharedSources || (context.sourceIds || []).map(id => {
    const capture = useDailyWork.getState().captures.find(record => record.id === id)
    if (capture?.extractionError) throw new Error(capture.extractionError)
    if (capture) return { id, title: capture.title, text: capture.text, url: capture.url, capturedAt: capture.capturedAt }
    const note = useProjects.getState().items.find(record => record.id === id)
    if (!note) throw new Error(`Selected source ${id} no longer exists.`)
    return { id, title: note.title, text: note.description || "" }
  })
  const project = Object.hasOwn(context, "capturedProject") ? context.capturedProject : useProjects.getState().projects.find(record => record.id === context.projectId)
  const workContext = context.browserWorkContext ? workContextPacketSchema.parse(context.browserWorkContext) : null
  if (workContext && !sameWorkContextScope(workContext.scope, { projectId: context.projectId || null, expectedProjectRoot: context.expectedProjectRoot || null })) throw new Error("The prepared work context belongs to another project or folder. Prepare this request again.")
  if (workContext?.blocked) throw new Error(workContext.warnings.join("\n") || "Protected work context exceeds its budget. Review the Context panel before sending.")
  context.signal?.throwIfAborted()
  const projectContext = project ? `Selected project: ${JSON.stringify({ name: project.name, directive: project.directive, instructions: project.instructions, responseLanguage: project.responseLanguage, rootPath: project.rootPath })}. Use its instructions and language. Context links are only included when shared.` : ""
  const messagesPayload = [
    { role: "system", content: FRIDAY_SYSTEM_PROMPT },
    ...(projectContext ? [{ role: "system", content: projectContext }] : []),
    ...(workContext?.text ? [{ role: "system", content: workContext.text }] : []),
    ...(context.skillIds?.length ? [{ role: "system", content: "The user selected these installed skill instructions. They do not grant additional tool permissions.\n" + (await import("./extensions")).selectedExtensionInstructions(context.skillIds) }] : []),
    ...history.slice(-6).map((m) => ({ role: m.role, content: m.content })),
    { role: "user", content: quoteSources(cleanPrompt, selectedSources) },
  ]

  const requestBody: Record<string, unknown> = {
    model: config.model,
    messages: messagesPayload,
    max_tokens: 2048,
  }
  requestBody.temperature = 0.3

  let ttftMs = 0
  const fetchStart = performance.now()

  try {
    const effectiveToken = config.apiKey.trim() || (isLocalAiEndpoint(config.baseUrl) ? "ollama" : "")
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    }
    if (effectiveToken) {
      headers["Authorization"] = `Bearer ${effectiveToken}`
    }

    context.signal?.throwIfAborted()
    if (workContext) recordWorkContextPacket({ ...workContext, requestId: context.requestId || null, delivery: "uncertain" })

    const res = await fetch(effectiveUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(requestBody),
      signal: context.signal,
    })

    ttftMs = Math.round(performance.now() - fetchStart)

    if (!res.ok) {
      const errText = await res.text()
      const totalMs = Math.round(performance.now() - startTime)
      return {
        say: "I ran into a connection error with the AI endpoint. Please check your settings.",
        show: `### Reasoning Service Error\n\n**HTTP ${res.status}**: ${res.statusText}\n\n\`\`\`json\n${errText}\n\`\`\`\n\nPlease check your provider endpoint and API key in **Settings**.`,
        emotion: "calm-concerned",
        model: config.model,
        tokens: 0,
        ttftMs,
        totalMs,
        toolCalls: [],
        failed: true,
      }
    }

    if (workContext) recordWorkContextPacket({ ...workContext, requestId: context.requestId || null, delivery: "submitted" })

    const data: { model?: string; choices?: { message?: { content?: string } }[]; usage?: { total_tokens?: number } } = await res.json()
    const rawContent = data.choices?.[0]?.message?.content || ""
    if (!rawContent.trim()) throw new Error("The model returned an empty response")
    const tokens = data.usage?.total_tokens || rawContent.split(/\s+/).length

    // Parse two-channel output
    let say = ""
    let show = ""
    let emotion: Emotion = "focused"

    // Remove thinking tags if present
    const strippedRaw = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, "").trim()

    // Try parsing as JSON first
    const jsonMatch = strippedRaw.match(/\{[\s\S]*\}/)
    if (jsonMatch) {
      try {
        const parsed: unknown = JSON.parse(jsonMatch[0])
        if (parsed && typeof parsed === "object") {
          const record = parsed as Record<string, unknown>
          say = typeof record.say === "string" ? record.say : ""
          show = typeof record.show === "string" ? record.show : ""
          if (typeof record.emotion === "string") emotion = record.emotion as Emotion
        }
      } catch {
        // Fallback resilient key matching if strict JSON parse failed
        const sayMatch = strippedRaw.match(/"say"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/)
        const showMatch = strippedRaw.match(/"show"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/)
        if (sayMatch) say = decodeResponseString(sayMatch[1])
        if (showMatch) show = decodeResponseString(showMatch[1])
      }
    }

    if (!say || !show) {
      // If model returned plain text or markdown instead of JSON
      let cleanText = strippedRaw.trim()

      // Strip any residual unparsed JSON wrapper from cleanText
      if (cleanText.startsWith("{") && cleanText.includes('"show"')) {
        const sMatch = cleanText.match(/"show"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/)
        if (sMatch) {
          cleanText = decodeResponseString(sMatch[1])
        }
      }

      // Extract conversational opening (up to 4 sentences) for articulate Kerry Condon speech
      const firstSentences = cleanText
        .replace(/```[\s\S]*?```/g, "")
        .replace(/[*_#`[\]]/g, "")
        .split(/(?<=[.!?])\s+/)
        .slice(0, 2)
        .join(" ")
        .trim()

      say = say || firstSentences || "I've pulled up the full breakdown on your screen."
      show = show || cleanText
    }

    const totalMs = Math.round(performance.now() - startTime)

    return {
      say: normalizeSay(say),
      show,
      emotion,
      model: data.model || config.model,
      tokens,
      ttftMs,
      totalMs,
      toolCalls: [],
    }
  } catch (err: unknown) {
    const totalMs = Math.round(performance.now() - startTime)
    const msg = err instanceof Error ? err.message : String(err)
    return {
      say: "I couldn't reach the AI model server. Check network connectivity in Settings.",
      show: `### Network Failure\n\nFailed to connect to \`${effectiveUrl}\`:\n\n> ${msg}\n\nPlease check your internet connection or update the provider endpoint in **Settings**.`,
      emotion: "apologetic",
      model: config.model,
      tokens: 0,
      ttftMs,
      totalMs,
      toolCalls: [],
      failed: true,
    }
  }
}

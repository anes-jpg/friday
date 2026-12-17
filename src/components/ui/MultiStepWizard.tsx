import type { ReactNode } from "react"
import { Check } from "lucide-react"
import "@/styles/multi-step-wizard.css"

export interface MultiStepWizardStep {
  label: string
  description?: string
}

interface MultiStepWizardProps {
  ariaLabel: string
  currentStep: number
  steps: readonly MultiStepWizardStep[]
  stepClassName: string
  sidebar?: ReactNode
  children: ReactNode
  onSelectStep?: (index: number) => void
  canSelectStep?: (index: number) => boolean
  disabled?: boolean
  className?: string
}

export function MultiStepWizard({ ariaLabel, currentStep, steps, stepClassName, sidebar, children, onSelectStep, canSelectStep, disabled = false, className = "" }: MultiStepWizardProps) {
  return <div className={`multi-step-wizard ${className}`}>
    <aside className="multi-step-wizard-rail">
      {sidebar && <div className="multi-step-wizard-context">{sidebar}</div>}
      <nav aria-label={ariaLabel}>
        <ol className={stepClassName}>
          {steps.map((step, index) => {
            const state = index < currentStep ? "complete" : index === currentStep ? "current" : "upcoming"
            const stepDisabled = disabled || !onSelectStep || Boolean(canSelectStep && !canSelectStep(index))
            return <li key={step.label} data-state={state} aria-current={index === currentStep ? "step" : undefined}>
              <button type="button" disabled={stepDisabled} onClick={() => onSelectStep?.(index)}>
                <span className="multi-step-wizard-marker" aria-hidden="true">{state === "complete" ? <Check size={14} /> : String(index + 1).padStart(2, "0")}</span>
                <span className="multi-step-wizard-label"><strong>{step.label}</strong>{step.description && <small>{step.description}</small>}</span>
              </button>
            </li>
          })}
        </ol>
      </nav>
    </aside>
    <div className="multi-step-wizard-main" key={currentStep} data-friday-motion="wizard-step">{children}</div>
  </div>
}

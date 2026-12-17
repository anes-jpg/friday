"use client"

import { useEffect, useRef, type ComponentPropsWithoutRef } from "react"
import { animate, useInView, useMotionValue } from "motion/react"

import { cn } from "@/lib/utils"
import { useAppMotion } from "@/components/motion/useAppMotion"

interface NumberTickerProps extends ComponentPropsWithoutRef<"span"> {
  value: number
  startValue?: number
  direction?: "up" | "down"
  delay?: number
  decimalPlaces?: number
}

export function NumberTicker({
  value,
  startValue = 0,
  direction = "up",
  delay = 0,
  className,
  decimalPlaces = 0,
  ...props
}: NumberTickerProps) {
  const ref = useRef<HTMLSpanElement>(null)
  const { reduced, transition } = useAppMotion()
  const destination = direction === "down" ? startValue : value
  const firstValue = reduced ? destination : direction === "down" ? value : startValue
  const initialValue = useRef(firstValue).current
  const motionValue = useMotionValue(initialValue)
  const isInView = useInView(ref, { once: true, margin: "0px" })

  useEffect(() => {
    if (ref.current) ref.current.textContent = formatNumber(motionValue.get(), decimalPlaces)
    const unsubscribe = motionValue.on("change", latest => {
      if (ref.current) ref.current.textContent = formatNumber(latest, decimalPlaces)
    })
    return unsubscribe
  }, [motionValue, decimalPlaces])

  useEffect(() => {
    if (reduced) {
      motionValue.jump(destination)
      return
    }
    if (!isInView) return

    let timer: ReturnType<typeof setTimeout> | null = null
    let animation: ReturnType<typeof animate> | null = null
    const start = () => {
      animation = animate(motionValue, destination, transition)
    }

    if (delay > 0) timer = setTimeout(start, delay * 1000)
    else start()

    return () => {
      if (timer !== null) {
        clearTimeout(timer)
      }
      animation?.stop()
    }
  }, [motionValue, isInView, delay, destination, reduced, transition])

  return (
    <span
      ref={ref}
      className={cn(
        "inline-block tracking-wider text-black tabular-nums dark:text-white",
        className
      )}
      {...props}
    >
      {formatNumber(initialValue, decimalPlaces)}
    </span>
  )
}

function formatNumber(value: number, decimalPlaces: number) {
  return Intl.NumberFormat("en-US", {
    minimumFractionDigits: decimalPlaces,
    maximumFractionDigits: decimalPlaces,
  }).format(Number(value.toFixed(decimalPlaces)))
}

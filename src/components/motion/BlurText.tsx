import React, { useMemo } from "react";
import { motion, type Transition } from "motion/react";
import { useWorkspaceMotion } from "@/components/workbench/WorkspaceNavigation";

interface BlurTextProps {
  text?: string;
  delay?: number;
  className?: string;
  animateBy?: "words" | "letters";
  direction?: "top" | "bottom";
  onAnimationComplete?: () => void;
}

export const BlurText: React.FC<BlurTextProps> = ({
  text = "",
  delay = 30,
  className = "",
  animateBy = "words",
  direction = "bottom",
  onAnimationComplete,
}) => {
  const elements = useMemo(() => {
    return animateBy === "words" ? text.split(" ") : text.split("");
  }, [text, animateBy]);

  // Honor prefers-reduced-motion
  const { reduced: prefersReduced, transition } = useWorkspaceMotion();

  const fromSnapshot = prefersReduced
    ? { opacity: 0 }
    : { opacity: 0, y: direction === "top" ? -8 : 8 };

  const toSnapshot = prefersReduced
    ? { opacity: 1 }
    : { opacity: 1, y: 0 };

  return (
    <p className={`inline-flex flex-wrap ${className}`}>
      {elements.map((segment, index) => {
        const spanTransition: Transition = {
          ...transition,
          duration: prefersReduced ? 0 : .16,
          delay: prefersReduced ? 0 : Math.min(.04, Math.max(0, index * delay / 1000)),
        };

        return (
          <motion.span
            key={index}
            initial={fromSnapshot}
            animate={toSnapshot}
            transition={spanTransition}
            onAnimationComplete={index === elements.length - 1 ? onAnimationComplete : undefined}
            className="inline-block"
          >
            {segment === " " ? "\u00A0" : segment}
            {animateBy === "words" && index < elements.length - 1 && "\u00A0"}
          </motion.span>
        );
      })}
    </p>
  );
};

export default BlurText;

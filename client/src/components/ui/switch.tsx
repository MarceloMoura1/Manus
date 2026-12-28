import * as React from "react";
import * as SwitchPrimitive from "@radix-ui/react-switch";

import { cn } from "@/lib/utils";

type SwitchProps = React.ComponentProps<typeof SwitchPrimitive.Root> & {
  variant?: "default" | "status";
};

function Switch({
  className,
  variant = "default",
  ...props
}: SwitchProps) {
  const isStatus = variant === "status";

  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-variant={variant}
      className={cn(
        isStatus
          ? "peer inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 shadow-inner transition-colors duration-200 outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-55 data-[state=checked]:border-emerald-600/50 data-[state=checked]:bg-emerald-500 dark:data-[state=checked]:border-emerald-400/60 dark:data-[state=checked]:bg-emerald-500 data-[state=unchecked]:border-rose-600/50 data-[state=unchecked]:bg-rose-500 dark:data-[state=unchecked]:border-rose-400/60 dark:data-[state=unchecked]:bg-rose-600"
          : "peer data-[state=checked]:bg-primary data-[state=unchecked]:bg-input focus-visible:border-ring focus-visible:ring-ring/50 dark:data-[state=unchecked]:bg-input/80 inline-flex h-[1.15rem] w-8 shrink-0 items-center rounded-full border border-transparent shadow-xs transition-all outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(
          isStatus
            ? "pointer-events-none block size-5 rounded-full bg-white shadow-md ring-0 transition-transform duration-200 data-[state=checked]:translate-x-5 data-[state=unchecked]:translate-x-0"
            : "bg-background dark:data-[state=unchecked]:bg-foreground dark:data-[state=checked]:bg-primary-foreground pointer-events-none block size-4 rounded-full ring-0 transition-transform data-[state=checked]:translate-x-[calc(100%-2px)] data-[state=unchecked]:translate-x-0"
        )}
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };

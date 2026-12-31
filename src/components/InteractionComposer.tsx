"use client";

import {
  type FormEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
} from "react";
import { Send } from "lucide-react";

import { Button } from "@/components/ui/button";
import { VoiceInputControl } from "@/components/VoiceInputControl";
import { cn } from "@/lib/utils";

type InteractionComposerProps = {
  value: string;
  placeholder: string;
  isSubmitting: boolean;
  isListening: boolean;
  isVoiceSupported: boolean;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onToggleVoiceInput: () => void;
  onCancelVoiceInput?: () => void;
  voicePreview?: string;
  inlineVoice?: boolean;
  leftAction?: ReactNode;
  rightAction?: ReactNode;
  inputRef?: Ref<HTMLInputElement>;
  inputDataAttribute?: string;
  onInputFocus?: () => void;
  onInputBlur?: () => void;
  onSendPointerDown?: (event: PointerEvent<HTMLButtonElement>) => void;
  errorMessage?: string;
  statusMessage?: string;
  submitLabel?: string;
  voiceSize?: "large" | "compact" | "mentor";
  className?: string;
  formClassName?: string;
  inputClassName?: string;
  sendButtonClassName?: string;
};

export function InteractionComposer({
  value,
  placeholder,
  isSubmitting,
  isListening,
  isVoiceSupported,
  onChange,
  onSubmit,
  onToggleVoiceInput,
  onCancelVoiceInput,
  voicePreview,
  inlineVoice = false,
  leftAction,
  rightAction,
  inputRef,
  inputDataAttribute,
  onInputFocus,
  onInputBlur,
  onSendPointerDown,
  errorMessage,
  statusMessage,
  submitLabel = "Send message",
  voiceSize = "mentor",
  className,
  formClassName,
  inputClassName,
  sendButtonClassName,
}: InteractionComposerProps) {
  const submitTyped = () => {
    if (!value.trim() || isSubmitting) return;
    onCancelVoiceInput?.();
    onSubmit();
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submitTyped();
  };

  return (
    <div className={className}>
      {errorMessage ? (
        <p className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm leading-5 text-red-700">
          {errorMessage}
        </p>
      ) : null}

      {!errorMessage && statusMessage ? (
        <p
          role="status"
          className="mt-4 rounded-xl border border-[var(--color-border)] bg-[var(--color-background)] px-3 py-2 text-sm leading-5 text-[var(--color-text-secondary)]"
        >
          {statusMessage}
        </p>
      ) : null}

      {isListening && onCancelVoiceInput ? (
        <div className="mt-1 flex min-w-0 items-center gap-3 rounded-xl bg-[var(--color-background)] px-3 py-1 text-sm">
          <span className="line-clamp-2 min-w-0 flex-1 break-words" role="status">
            {voicePreview || "Speak now. Your question sends when you finish speaking."}
          </span>
          <button
            type="button"
            aria-label="Cancel voice input"
            onClick={onCancelVoiceInput}
            className="min-h-11 shrink-0 font-semibold text-[var(--color-brand)] underline underline-offset-2"
          >
            Cancel
          </button>
        </div>
      ) : null}

      <form className={cn("mt-2 grid gap-2", inlineVoice && "grid-cols-[minmax(0,1fr)_auto] items-center", formClassName)} onSubmit={handleSubmit}>
        <div className={inlineVoice ? "order-last" : "grid grid-cols-[1fr_auto_1fr] items-center"}>
          <div className="justify-self-start">{leftAction}</div>
          <div className="justify-self-center">
            <VoiceInputControl
              size={voiceSize}
              isListening={isListening}
              isSupported={isVoiceSupported}
              isDisabled={isSubmitting}
              onToggle={onToggleVoiceInput}
            />
          </div>
          <div className="justify-self-end">{rightAction}</div>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_3rem] items-center gap-2">
          <input
            ref={inputRef}
            type="text"
            data-encounter-keyboard-input={
              inputDataAttribute === "encounter-keyboard-input" ? true : undefined
            }
            className={cn(
              "min-h-11 w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-background)] px-4 text-base outline-none transition focus:border-[var(--color-brand)] focus:ring-4 focus:ring-[color-mix(in_srgb,var(--color-brand)_14%,white)]",
              inputClassName,
            )}
            value={value}
            aria-label={placeholder}
            placeholder={placeholder}
            disabled={isSubmitting}
            onFocus={onInputFocus}
            onBlur={onInputBlur}
            onChange={(event) => {
              onCancelVoiceInput?.();
              onChange(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                submitTyped();
              }
            }}
          />
          <Button
            type="submit"
            size="icon-lg"
            className={cn(
              "min-h-11 rounded-xl bg-[var(--color-action)] text-white hover:bg-[color-mix(in_srgb,var(--color-action)_88%,black)]",
              sendButtonClassName,
            )}
            disabled={isSubmitting || value.trim().length === 0}
            aria-label={submitLabel}
            onPointerDown={onSendPointerDown}
          >
            <Send className="size-5" />
          </Button>
        </div>
      </form>
    </div>
  );
}

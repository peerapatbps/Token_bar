import { useTokenStore } from '../store'

declare global {
  interface Window {
    tokenBar: {
      onTokenUpdate:         (cb: (data: unknown) => void) => () => void
      onClickThroughChanged: (cb: (val: boolean) => void) => () => void
      onTokensReset:         (cb: (model: string) => void) => () => void
      toggleClickThrough:    () => void
      closeWindow:           () => void
      setOpacity:            (opacity: number) => void
      resetTokens:           (model: string) => void
      resize:                (height: number) => void
    }
  }
}

/** Minimal footer — just shows current mode and hotkey hint */
export function Controls() {
  const { isClickThrough } = useTokenStore()

  return (
    <div className="flex justify-between items-center mt-1.5 pt-1.5 border-t border-white/[0.06]">
      <span className="text-[7.5px] text-white/25 leading-none">
        ⌨ Ctrl+Shift+T  click-through
      </span>
      <span
        className={`text-[7.5px] font-mono leading-none ${
          isClickThrough ? 'text-yellow-400/70' : 'text-white/25'
        }`}
      >
        {isClickThrough ? 'PASS' : 'CLICK'}
      </span>
    </div>
  )
}

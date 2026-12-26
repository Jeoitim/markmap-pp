import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'

export interface GlassSelectOption {
  value: string
  label: string
}

export interface GlassSelectProps {
  value: string
  options: GlassSelectOption[]
  onChange: (value: string) => void
  ariaLabel: string
  disabled?: boolean
  className?: string
  size?: 'md' | 'sm'
  minMenuWidth?: number
  preserveSelection?: boolean
}

interface MenuPosition {
  style: CSSProperties
  placement: 'bottom' | 'top'
}

export function GlassSelect({
  value,
  options,
  onChange,
  ariaLabel,
  disabled = false,
  className = '',
  size = 'md',
  minMenuWidth,
  preserveSelection = false,
}: GlassSelectProps) {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<MenuPosition | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const isOpen = open && !disabled
  const selected = options.find((option) => option.value === value)

  const closeMenu = useCallback(() => {
    setOpen(false)
    setPosition(null)
  }, [])

  const computePosition = useCallback((): MenuPosition | null => {
    const trigger = triggerRef.current
    if (!trigger) return null
    const rect = trigger.getBoundingClientRect()
    const viewportWidth = window.innerWidth
    const viewportHeight = window.innerHeight
    const width = Math.min(viewportWidth - 16, Math.max(rect.width, minMenuWidth || 0))
    const left = Math.max(8, Math.min(rect.left, viewportWidth - width - 8))
    const spaceBelow = viewportHeight - rect.bottom - 10
    const spaceAbove = rect.top - 10
    if (spaceBelow >= 180 || spaceBelow >= spaceAbove) {
      return {
        placement: 'bottom',
        style: {
          top: rect.bottom + 6,
          left,
          width,
          maxHeight: Math.min(248, Math.max(120, spaceBelow - 6)),
        },
      }
    }
    return {
      placement: 'top',
      style: {
        bottom: viewportHeight - rect.top + 6,
        left,
        width,
        maxHeight: Math.min(248, Math.max(120, spaceAbove - 6)),
      },
    }
  }, [minMenuWidth])

  const openMenu = useCallback(() => {
    if (disabled) return
    setPosition(computePosition())
    setOpen(true)
  }, [computePosition, disabled])

  const toggleMenu = useCallback(() => {
    if (disabled) return
    if (isOpen) closeMenu()
    else openMenu()
  }, [closeMenu, disabled, isOpen, openMenu])

  useLayoutEffect(() => {
    if (!isOpen) return
    const handleResize = () => setPosition(computePosition())
    const handleScroll = (event: Event) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return
      const trigger = triggerRef.current
      if (!trigger) return
      const rect = trigger.getBoundingClientRect()
      if (rect.bottom < 0 || rect.top > window.innerHeight || rect.right < 0 || rect.left > window.innerWidth) {
        closeMenu()
        return
      }
      setPosition(computePosition())
    }
    window.addEventListener('resize', handleResize)
    window.addEventListener('scroll', handleScroll, true)
    return () => {
      window.removeEventListener('resize', handleResize)
      window.removeEventListener('scroll', handleScroll, true)
    }
  }, [closeMenu, computePosition, isOpen])

  useEffect(() => {
    if (!isOpen) return
    const frame = window.requestAnimationFrame(() => {
      menuRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
    })
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return
      closeMenu()
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      closeMenu()
      if (!preserveSelection) triggerRef.current?.focus()
    }
    document.addEventListener('pointerdown', handlePointerDown)
    window.addEventListener('keydown', handleKeyDown, true)
    return () => {
      window.cancelAnimationFrame(frame)
      document.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [closeMenu, isOpen, preserveSelection])

  const moveSelection = (nextIndex: number) => {
    if (!options.length) return
    const clamped = Math.max(0, Math.min(options.length - 1, nextIndex))
    const nextOption = options[clamped]
    if (nextOption && nextOption.value !== value) onChange(nextOption.value)
    const buttons = menuRef.current?.querySelectorAll<HTMLButtonElement>('button[role="option"]')
    buttons?.[clamped]?.focus()
  }

  const handleTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return
    const currentIndex = Math.max(0, options.findIndex((option) => option.value === value))
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!isOpen) openMenu()
      else moveSelection(currentIndex + 1)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (!isOpen) openMenu()
      else moveSelection(currentIndex - 1)
    } else if (event.key === 'Home') {
      event.preventDefault()
      if (isOpen) moveSelection(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      if (isOpen) moveSelection(options.length - 1)
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      toggleMenu()
    }
  }

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      moveSelection(index + 1)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      moveSelection(index - 1)
    } else if (event.key === 'Home') {
      event.preventDefault()
      moveSelection(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      moveSelection(options.length - 1)
    }
  }

  const handleTriggerPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (preserveSelection) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  const handleTriggerMouseDown = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (preserveSelection) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  const handleMenuPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (preserveSelection) event.preventDefault()
    event.stopPropagation()
  }

  const handleMenuMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (preserveSelection) event.preventDefault()
    event.stopPropagation()
  }

  const controlClasses = [
    'glass-select-control',
    size === 'sm' ? 'compact' : '',
    isOpen ? 'open' : '',
    disabled ? 'disabled' : '',
    className,
  ].filter(Boolean).join(' ')

  const menuClasses = [
    'glass-select-menu',
    size === 'sm' ? 'compact' : '',
    position?.placement === 'top' ? 'placement-top' : 'placement-bottom',
  ].filter(Boolean).join(' ')

  return (
    <div className={controlClasses} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="glass-select-trigger"
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        disabled={disabled}
        onPointerDown={handleTriggerPointerDown}
        onMouseDown={handleTriggerMouseDown}
        onClick={toggleMenu}
        onKeyDown={handleTriggerKeyDown}
      >
        <span>{selected?.label ?? value}</span>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="m7 10 5 5 5-5" />
        </svg>
      </button>
      {isOpen && typeof document !== 'undefined' && createPortal(
        <div
          ref={menuRef}
          className={menuClasses}
          role="listbox"
          aria-label={ariaLabel}
          style={position?.style ?? { visibility: 'hidden', position: 'fixed', top: 0, left: 0 }}
          onPointerDown={handleMenuPointerDown}
          onMouseDown={handleMenuMouseDown}
        >
          {options.map((option, index) => {
            const active = option.value === value
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={active}
                className={active ? 'selected' : ''}
                onClick={() => {
                  onChange(option.value)
                  closeMenu()
                  if (!preserveSelection) triggerRef.current?.focus()
                }}
                onKeyDown={(event) => handleMenuKeyDown(event, index)}
              >
                <span>{option.label}</span>
                {active && (
                  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="m5 12 4 4L19 6" />
                  </svg>
                )}
              </button>
            )
          })}
        </div>,
        document.body,
      )}
    </div>
  )
}

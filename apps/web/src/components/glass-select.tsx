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

export interface GlassComboboxOption {
  value: string
  label?: string
}

export interface GlassComboboxProps {
  value: string
  options: GlassComboboxOption[]
  onChange: (value: string) => void
  ariaLabel: string
  placeholder?: string
  disabled?: boolean
  className?: string
}

function computeDropdownPosition(element: HTMLElement | null, minMenuWidth = 0): MenuPosition | null {
  if (!element) return null
  const rect = element.getBoundingClientRect()
  const viewportWidth = window.innerWidth
  const viewportHeight = window.innerHeight
  const width = Math.min(viewportWidth - 16, Math.max(rect.width, minMenuWidth))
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
}

export function GlassCombobox({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder,
  disabled = false,
  className = '',
}: GlassComboboxProps) {
  const [open, setOpen] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [highlightIndex, setHighlightIndex] = useState(-1)
  const [position, setPosition] = useState<MenuPosition | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)

  const trimmed = value.trim().toLowerCase()
  const exactMatch = options.some((option) => option.value.toLowerCase() === trimmed)
  const filteredOptions = (showAll || !trimmed || exactMatch)
    ? options
    : options.filter((option) =>
      option.value.toLowerCase().includes(trimmed)
      || (option.label ? option.label.toLowerCase().includes(trimmed) : false),
    )

  const isOpen = open && !disabled && filteredOptions.length > 0
  const activeHighlight = highlightIndex >= 0 && highlightIndex < filteredOptions.length ? highlightIndex : -1

  const closeMenu = useCallback(() => {
    setOpen(false)
    setShowAll(false)
    setHighlightIndex(-1)
    setPosition(null)
  }, [])

  const openMenu = useCallback((browseAll: boolean) => {
    if (disabled || !options.length) return
    setShowAll(browseAll)
    setHighlightIndex(-1)
    setPosition(computeDropdownPosition(rootRef.current))
    setOpen(true)
  }, [disabled, options.length])

  const handleToggleClick = () => {
    if (disabled) return
    if (isOpen) {
      closeMenu()
    } else {
      inputRef.current?.focus()
      openMenu(true)
    }
  }

  useLayoutEffect(() => {
    if (!isOpen) return
    const handleResize = () => setPosition(computeDropdownPosition(rootRef.current))
    const handleScroll = (event: Event) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return
      const root = rootRef.current
      if (!root) return
      const rect = root.getBoundingClientRect()
      if (rect.bottom < 0 || rect.top > window.innerHeight || rect.right < 0 || rect.left > window.innerWidth) {
        closeMenu()
        return
      }
      setPosition(computeDropdownPosition(root))
    }
    window.addEventListener('resize', handleResize)
    window.addEventListener('scroll', handleScroll, true)
    return () => {
      window.removeEventListener('resize', handleResize)
      window.removeEventListener('scroll', handleScroll, true)
    }
  }, [closeMenu, isOpen])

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
      inputRef.current?.focus()
    }
    document.addEventListener('pointerdown', handlePointerDown)
    window.addEventListener('keydown', handleKeyDown, true)
    return () => {
      window.cancelAnimationFrame(frame)
      document.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [closeMenu, isOpen])

  const selectOption = (nextValue: string) => {
    onChange(nextValue)
    closeMenu()
    inputRef.current?.focus()
  }

  const handleInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (disabled) return
    if (event.key === 'ArrowDown') {
      if (!options.length) return
      event.preventDefault()
      if (!isOpen) {
        openMenu(true)
        const selectedIndex = options.findIndex((option) => option.value === value)
        setHighlightIndex(selectedIndex >= 0 ? selectedIndex : 0)
      } else {
        const next = activeHighlight < 0 ? 0 : (activeHighlight + 1) % filteredOptions.length
        setHighlightIndex(next)
        menuRef.current?.querySelectorAll<HTMLButtonElement>('button[role="option"]')[next]?.scrollIntoView({ block: 'nearest' })
      }
    } else if (event.key === 'ArrowUp') {
      if (!options.length) return
      event.preventDefault()
      if (!isOpen) {
        openMenu(true)
        setHighlightIndex(options.length - 1)
      } else {
        const next = activeHighlight <= 0 ? filteredOptions.length - 1 : activeHighlight - 1
        setHighlightIndex(next)
        menuRef.current?.querySelectorAll<HTMLButtonElement>('button[role="option"]')[next]?.scrollIntoView({ block: 'nearest' })
      }
    } else if (event.key === 'Enter' && isOpen && activeHighlight >= 0) {
      event.preventDefault()
      const picked = filteredOptions[activeHighlight]
      if (picked) selectOption(picked.value)
    }
  }

  const controlClasses = [
    'glass-select-control',
    'glass-combobox-control',
    isOpen ? 'open' : '',
    disabled ? 'disabled' : '',
    className,
  ].filter(Boolean).join(' ')

  const menuClasses = [
    'glass-select-menu',
    'glass-combobox-menu',
    position?.placement === 'top' ? 'placement-top' : 'placement-bottom',
  ].filter(Boolean).join(' ')

  return (
    <div className={controlClasses} ref={rootRef}>
      <input
        ref={inputRef}
        type="text"
        className="glass-combobox-input"
        role="combobox"
        aria-autocomplete="list"
        aria-label={ariaLabel}
        aria-expanded={isOpen}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => {
          onChange(event.target.value)
          if (options.length) {
            setShowAll(false)
            setHighlightIndex(-1)
            setPosition(computeDropdownPosition(rootRef.current))
            setOpen(true)
          }
        }}
        onFocus={() => {
          if (options.length && !isOpen) {
            openMenu(true)
          }
        }}
        onClick={() => {
          if (options.length && !isOpen) {
            openMenu(true)
          }
        }}
        onKeyDown={handleInputKeyDown}
      />
      {options.length > 0 && (
        <button
          type="button"
          className="glass-combobox-toggle"
          tabIndex={-1}
          aria-label={ariaLabel}
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={handleToggleClick}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="m7 10 5 5 5-5" />
          </svg>
        </button>
      )}
      {isOpen && typeof document !== 'undefined' && createPortal(
        <div
          ref={menuRef}
          className={menuClasses}
          role="listbox"
          aria-label={ariaLabel}
          style={position?.style ?? { visibility: 'hidden', position: 'fixed', top: 0, left: 0 }}
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => {
            event.preventDefault()
            event.stopPropagation()
          }}
        >
          {filteredOptions.map((option, index) => {
            const active = option.value === value
            const highlighted = index === activeHighlight
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={active}
                className={`glass-combobox-option${active ? ' selected' : ''}${highlighted ? ' highlighted' : ''}`}
                onMouseEnter={() => setHighlightIndex(index)}
                onClick={() => selectOption(option.value)}
              >
                <span className="glass-combobox-option-copy">
                  <strong>{option.value}</strong>
                  {option.label && option.label !== option.value && (
                    <small className="glass-combobox-meta">{option.label}</small>
                  )}
                </span>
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

import {
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type ReactNode,
  type RefObject,
  type SelectHTMLAttributes,
} from 'react'
import { ChevronDown, X } from 'lucide-react'

export function IconButton({
  label,
  className = '',
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      className={`icon-button ${className}`}
      aria-label={label}
      title={label}
      {...props}
    >
      {children}
    </button>
  )
}

export function Select({
  children,
  className = '',
  ...props
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={`select-wrap ${className}`}>
      <select {...props}>{children}</select>
      <ChevronDown size={14} aria-hidden="true" />
    </span>
  )
}

export function Modal({
  title,
  children,
  close,
  className,
  describedBy,
  initialFocus,
}: {
  title: string
  children: ReactNode
  close: () => void
  className?: string
  describedBy?: string
  initialFocus?: RefObject<HTMLElement | null>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const headingId = useId()
  useEffect(() => {
    const trigger = document.activeElement
    dialog.current?.showModal()
    initialFocus?.current?.focus()
    return () => {
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus()
    }
  }, [initialFocus])
  return (
    <dialog
      ref={dialog}
      className={className}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      aria-labelledby={headingId}
      aria-describedby={describedBy}
      onClick={(event) => {
        if (event.target === dialog.current) close()
      }}
    >
      <div className="dialog-content">
        <header className="dialog-header">
          <h2 id={headingId}>{title}</h2>
          <IconButton label="Close" onClick={close}>
            <X size={18} />
          </IconButton>
        </header>
        {children}
      </div>
    </dialog>
  )
}

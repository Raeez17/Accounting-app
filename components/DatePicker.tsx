'use client'

import { useEffect, useRef, useState } from 'react'
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

function parseDate(value: string) {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(year, month - 1, day, 12)
}

function toDateValue(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function sameDay(left: Date, right: Date) {
  return left.getFullYear() === right.getFullYear()
    && left.getMonth() === right.getMonth()
    && left.getDate() === right.getDate()
}

export default function DatePicker({
  value,
  onChange,
  disabled = false,
  label = 'Choose date',
}: {
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  label?: string
}) {
  const [open, setOpen] = useState(false)
  const [viewDate, setViewDate] = useState(() => value ? parseDate(value) : new Date())
  const pickerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const today = new Date()
  const selectedDate = value ? parseDate(value) : null
  const year = viewDate.getFullYear()
  const month = viewDate.getMonth()
  const monthLabel = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(viewDate)
  const selectedLabel = selectedDate
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'long' }).format(selectedDate)
    : ''
  const firstWeekday = new Date(year, month, 1).getDay()
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const cellCount = Math.ceil((firstWeekday + daysInMonth) / 7) * 7

  useEffect(() => {
    if (!open) return
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Node && !pickerRef.current?.contains(event.target)) {
        setOpen(false)
      }
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', closeOnOutsideClick)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [open])

  function chooseDate(date: Date) {
    onChange(toDateValue(date))
    setOpen(false)
    triggerRef.current?.focus()
  }

  return (
    <div className="review-date-picker" ref={pickerRef}>
      <button
        ref={triggerRef}
        type="button"
        className="review-date-trigger"
        aria-label={`${label}${selectedLabel ? `: ${selectedLabel}` : ''}`}
        aria-expanded={open}
        aria-controls="review-date-calendar"
        disabled={disabled}
        onClick={() => {
          if (!open) setViewDate(value ? parseDate(value) : new Date())
          setOpen((isOpen) => !isOpen)
        }}
      >
        <CalendarDays size={15} />
        <span>{selectedDate ? new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' }).format(selectedDate) : 'Select date'}</span>
        <ChevronDown size={14} className={open ? 'open' : ''} />
      </button>
      {open && (
        <div className="review-date-popover" id="review-date-calendar" role="dialog" aria-label={label}>
          <div className="review-date-heading">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => setViewDate(new Date(year, month - 1, 1, 12))}
            >
              <ChevronLeft size={16} />
            </button>
            <strong>{monthLabel}</strong>
            <button
              type="button"
              aria-label="Next month"
              onClick={() => setViewDate(new Date(year, month + 1, 1, 12))}
            >
              <ChevronRight size={16} />
            </button>
          </div>
          <div className="review-date-grid">
            {WEEKDAYS.map((day, index) => <span className="weekday" aria-label={['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][index]} key={`${day}-${index}`}>{day}</span>)}
            {Array.from({ length: cellCount }, (_, index) => {
              const day = index - firstWeekday + 1
              if (day < 1 || day > daysInMonth) return <span className="empty-day" key={`empty-${index}`} />
              const date = new Date(year, month, day, 12)
              const isSelected = selectedDate !== null && sameDay(date, selectedDate)
              const isToday = sameDay(date, today)
              return (
                <button
                  type="button"
                  key={day}
                  className={`${isSelected ? 'selected ' : ''}${isToday ? 'today' : ''}`.trim()}
                  aria-label={new Intl.DateTimeFormat(undefined, { dateStyle: 'full' }).format(date)}
                  aria-current={isToday ? 'date' : undefined}
                  aria-pressed={isSelected}
                  onClick={() => chooseDate(date)}
                >
                  {day}
                </button>
              )
            })}
          </div>
          <div className="review-date-footer">
            <button type="button" onClick={() => chooseDate(today)}>Today</button>
            <button
              type="button"
              disabled={!value}
              onClick={() => {
                onChange('')
                setOpen(false)
                triggerRef.current?.focus()
              }}
            >
              Clear
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
